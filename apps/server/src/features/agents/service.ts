import { existsSync } from "node:fs";
import { join } from "node:path";
import { canonicalJson } from "@systemarch/domain";
import { agentLimits, agentPath, agentTools, setupAgents } from "@systemarch/local-http/agent";
import type { AgentActivity, AgentKind, AgentOverview, AgentRef, AgentSetup, AgentToolPath, createGrantSchema, SetupAgent } from "@systemarch/local-http/agent";
import type { z } from "zod";
import { ProjectProblem } from "../../infra/db/project-problem.js";
import type { Storage } from "../exchange/exchange.js";
import { importService } from "../imports/service.js";
import type { Fetcher } from "../imports/github.js";
import { agentConfigs } from "./agent-config.js";
import { agentMetrics } from "./metrics.js";
import { cursorSigner } from "./paging.js";
import { agentPolicy } from "./policy.js";
import type { Caller, Context } from "./policy.js";
import { Deadline, toAgentProblem } from "./problem.js";
import { agentProposals } from "./proposals.js";
import { agentReads } from "./reads.js";
import { autoOperations, inputProblem } from "./registry.js";
import { readSchemas } from "./schemas.js";
import { BoundedCache, snapshotReader } from "./snapshots.js";

const tools = new Map(agentTools.map((tool) => [tool.path as string, tool]));
/** Runs and revisions can change without a new model version, so their answers are never kept. */
function unversioned(input: { kinds?: AgentKind[]; refs?: AgentRef[]; parent?: AgentRef; related?: { ref: AgentRef } }) {
  const kinds = [...(input.kinds ?? []), ...(input.refs ?? []).map(({ kind }) => kind), input.parent?.kind, input.related?.ref.kind];
  return kinds.includes("run") || kinds.includes("revision");
}
const idPattern = /^[0-9a-f-]{36}$/;
const loggedDenials = new Set(["not_allowed", "context_not_found", "rate_limited"]);

interface Options { host: string; workspaceRoot: string; clock?: () => number; fetcher?: Fetcher | undefined; agentHome?: string | undefined }
const agentNames: Record<SetupAgent, string> = { codex: "Codex", claude: "Claude Code" };

/** Everything behind the agent routes. Both the gateway and the web app's administration go through this one object. */
export function agentService(storage: Storage, { host, workspaceRoot, clock = Date.now, fetcher, agentHome }: Options) {
  const { agents, repository } = storage;
  const policy = agentPolicy(agents, clock), snapshots = snapshotReader(repository, clock), cursors = cursorSigner(clock), metrics = agentMetrics(clock);
  const imports = importService(storage, policy, { clock, fetcher });
  const reads = agentReads(storage, agents, snapshots, cursors), proposals = agentProposals(storage, agents, policy, snapshots, cursors, clock, imports.unattended);
  const answers = new BoundedCache<string>({ entries: 200, size: 4 * 1024 * 1024, age: 5 * 60_000 }, clock);
  const forget = () => { answers.clear(); snapshots.clear(); };
  const adapterPath = join(workspaceRoot, "packages", "mcp", "dist", "main.js");
  const loopbackOnly = /^127\.0\.0\.1(:\d+)?$/.test(host);
  const configs = agentConfigs(agentHome);

  function setEnabled(enabled: boolean) {
    if (enabled && !loopbackOnly) throw new ProjectProblem(409, "not_local", "External agents need SystemArch to listen on 127.0.0.1 only.");
    if (enabled !== agents.enabled()) {
      agents.transact(() => {
        agents.setEnabled(enabled);
        // Turning it on again must not bring an old approval back.
        const denied = enabled ? 0 : agents.denyOpen(null, "External agents were turned off.", clock());
        agents.audit({ event: enabled ? "integration.enable" : "integration.disable", outcome: "ok", ...(!enabled && { detail: `${denied} open proposal(s) denied` }) }, clock());
      });
    }
    forget();
  }

  const connectionOf = async (agent: SetupAgent) => policy.find(await configs.token(agent) ?? "");
  async function setup(agent: SetupAgent): Promise<AgentSetup> {
    const grant = await connectionOf(agent);
    return {
      agent, found: await configs.found(agent), file: configs.file(agent),
      connection: grant ? { grantId: grant.id, label: grant.label, lastUsedAt: grant.lastUsedAt, expiresAt: grant.expiresAt } : null,
    };
  }

  /** Makes a connection, saves its token and adds SystemArch to the agent's settings, all from one request of the person. */
  async function connect(agent: SetupAgent, projects: boolean) {
    if (!loopbackOnly) throw new ProjectProblem(409, "not_local", "External agents need SystemArch to listen on 127.0.0.1 only.");
    if (!existsSync(adapterPath)) throw new ProjectProblem(409, "adapter_missing", "The connector is not built yet. Run npm run build, then start SystemArch again.");
    const save = await configs.prepare(agent, adapterPath), current = await connectionOf(agent);
    const contexts = !projects ? [] : repository.list().filter((project) => !project.archived).slice(0, agentLimits.grantContexts)
      .map((project) => ({ projectId: project.id, branchId: repository.branches(project.id)[0]!.id }));
    setEnabled(true);
    // Connecting again keeps the connection, with what it may read and what it is working on, under a new token.
    const { grant, token } = current ? policy.rotate(current.id) : policy.create({ label: agentNames[agent], mode: "review", contexts, expiresInDays: 90 });
    if (current) for (const { projectId, branchId } of contexts) {
      if (agents.contexts(grant.id).length < agentLimits.grantContexts) agents.addContext(grant.id, projectId, branchId);
    }
    try {
      await save(`http://${host}`, token);
    } catch (error) {
      policy.revoke(grant.id);
      if (error instanceof ProjectProblem) throw error;
      throw new ProjectProblem(500, "config_not_saved", "The settings file could not be written. Nothing is connected.");
    }
    forget();
    return setup(agent);
  }

  async function disconnect(agent: SetupAgent) {
    const current = await connectionOf(agent);
    if (current) policy.revoke(current.id);
    await configs.remove(agent);
    forget();
    return setup(agent);
  }

  function answer(caller: Caller, path: AgentToolPath, input: unknown, deadline: Deadline): { body: string; cached: boolean } {
    // Counted first, so that invalid requests are limited too.
    policy.limit(caller, path === "preview");
    const tool = tools.get(path)!, parsed = tool.input.safeParse(input);
    if (!parsed.success) throw inputProblem(parsed.error);
    const data = parsed.data as never, context = parsed.data as Partial<Context>;
    if (path === "context" || path === "schema") {
      if (context.projectId && context.branchId) policy.authorize(caller, context as Context); else policy.requireCurrent(caller);
      return { body: JSON.stringify(path === "context" ? reads.context(caller, data) : readSchemas(data)), cached: false };
    }
    // An import names no branch: the connection has at most one, and the job checks the access itself.
    if (path === "import" || path === "source") {
      policy.requireCurrent(caller);
      return { body: JSON.stringify(path === "import" ? imports.job(caller, data) : imports.read(caller, data, deadline)), cached: false };
    }
    const place = { projectId: context.projectId!, branchId: context.branchId! };
    // Permission comes before every cached answer, stored proposal and receipt.
    policy.authorize(caller, place, path === "preview" || path === "apply");
    if (path === "preview") return { body: JSON.stringify(proposals.preview(caller, data, deadline)), cached: false };
    if (path === "apply") return { body: JSON.stringify(proposals.apply(caller, data, deadline)), cached: false };
    if (path === "proposal") return { body: JSON.stringify(proposals.read(caller, data)), cached: false };
    const request = canonicalJson(parsed.data), key = unversioned(parsed.data as Parameters<typeof unversioned>[0]) ? undefined
      : `${caller.id}:${caller.generation}:${path}:${repository.working.version(place.projectId, place.branchId)}:${request}`;
    const known = key === undefined ? undefined : answers.get(key);
    if (known !== undefined) return { body: known, cached: true };
    const result = path === "query" ? reads.query(caller, data, deadline) : path === "get" ? reads.get(data, deadline) : reads.changes(caller, data);
    const body = JSON.stringify(result);
    if (key !== undefined) answers.set(key, body, body.length);
    return { body, cached: false };
  }

  const denials = new Map<string, number>();
  /** Runs one tool call. Every failure becomes a safe error; refused writes and denials are logged. */
  function call(caller: Caller, path: AgentToolPath, input: unknown, requestBytes: number, canceled: () => boolean): { status: number; body: string } {
    const started = performance.now(), deadline = new Deadline(10_000, canceled);
    let status = 200, body: string, cached = false;
    try {
      deadline.check();
      ({ body, cached } = answer(caller, path, input, deadline));
    } catch (error) {
      const problem = toAgentProblem(error);
      status = problem.status;
      body = JSON.stringify({ error: problem.body });
      const given = (input ?? {}) as Record<string, unknown>, text = (key: string) => typeof given[key] === "string" && idPattern.test(given[key]) ? given[key] : undefined;
      const minute = Math.floor(clock() / 60_000), key = `${caller.id}:${path}:${problem.body.code}`;
      // The same refusal is written once a minute, so a loop cannot fill the log.
      if (problem.body.code !== "busy" && (path === "apply" || path === "preview" || loggedDenials.has(problem.body.code)) && denials.get(key) !== minute) {
        if (denials.size > 1_000) denials.clear();
        denials.set(key, minute);
        // The agent gets its answer even when the note cannot be saved.
        try { proposals.auditFailure(caller, path, { projectId: text("projectId"), branchId: text("branchId"), proposalId: text("proposalId") } as Partial<Context>, problem); } catch { denials.delete(key); }
      }
    }
    metrics.record(path, { ok: status === 200, requestBytes, responseBytes: Buffer.byteLength(body), cached, milliseconds: performance.now() - started });
    return { status, body };
  }

  function overview(): AgentOverview {
    return {
      enabled: agents.enabled(), available: loopbackOnly, endpoint: `http://${host}${agentPath}`, adapterPath, adapterBuilt: existsSync(adapterPath),
      grants: policy.list(), pending: agents.openProposals(clock()), autoOperations: [...autoOperations], usage: metrics.list(), usageSince: metrics.since,
    };
  }

  return {
    authenticate: policy.authenticate, enter: policy.enter, call, overview, proposals, imports, connect, disconnect,
    setups: () => Promise.all(setupAgents.map(setup)),
    setEnabled(enabled: boolean) {
      setEnabled(enabled);
      return overview();
    },
    createGrant(input: z.output<typeof createGrantSchema>) {
      for (const { projectId, branchId } of input.contexts) repository.working.version(projectId, branchId);
      return policy.create(input);
    },
    rotate(id: string) { forget(); return policy.rotate(id); },
    revoke(id: string) { forget(); return policy.revoke(id); },
    decide: (id: string, decision: Parameters<typeof proposals.decide>[1], digest: string) => proposals.decide(id, decision, digest, new Deadline()),
    activity(filter: Parameters<typeof agents.activity>[0]): AgentActivity {
      const rows = agents.activity(filter, 51), items = rows.slice(0, 50);
      return {
        items: items.map((row) => ({ id: row.id, at: row.at, event: row.event, outcome: row.outcome, grantId: row.grant_id, grantLabel: row.grant_label, projectId: row.project_id, branchId: row.branch_id, proposalId: row.proposal_id, detail: row.detail })),
        next: rows.length > items.length ? items.at(-1)!.id : null,
      };
    },
    cacheStats: () => answers.stats,
  };
}
export type AgentService = ReturnType<typeof agentService>;
