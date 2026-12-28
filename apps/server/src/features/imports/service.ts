import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchCommandSchema } from "@systemarch/domain";
import { importPrompt, importSourceSchema, openImportStates } from "@systemarch/local-http";
import type { CreateImport, FolderImport, ImportJob, ImportSource } from "@systemarch/local-http";
import { agentLimits } from "@systemarch/local-http/agent";
import type { importInput, sourceInput } from "@systemarch/local-http/agent";
import { compileScenario } from "@systemarch/simulation";
import type { z } from "zod";
import type { ImportRow } from "../../infra/db/imports.js";
import { ProjectProblem } from "../../infra/db/project-problem.js";
import { budgetOf, fitItems, textPage } from "../agents/paging.js";
import { grantStatus } from "../agents/policy.js";
import type { AgentPolicy, Caller, Context } from "../agents/policy.js";
import { AgentProblem } from "../agents/problem.js";
import type { Deadline } from "../agents/problem.js";
import type { Storage } from "../exchange/exchange.js";
import { githubClient, parseRepositoryUrl } from "./github.js";
import type { Fetcher } from "./github.js";
import { readFolder, readSource } from "./source.js";
import type { Source } from "./source.js";

/** How long after the agent started its changes apply without a review. */
export const unattendedMilliseconds = 2 * 60 * 60_000;

const steps = [
  "Do these steps in order. Before each one, report it with action stage.",
  "survey: list and read the README, manifests and entry points. If this is not a software project, use action fail and say why.",
  "components: create a view if the scope has none, then components and relationships for what the code really runs and calls. Name the source files in each component description. Use scope.createInterior for parts that have their own structure.",
  "engineering: add APIs, events, data models and a deployment, only where the files show them. Do not copy long passages of code or text; describe in your own words.",
  "flows: add the main flows of the system, with steps that target components.",
  "scenarios: with scenario.save, add path scenarios for real branches and failures, and one or two load scenarios. The code rarely states timings or capacity: choose plausible values and start assumptions with \"Assumed values\".",
  "checking: read the review findings, fix what is wrong, then use action finish with a short summary. If finish reports problems, fix them and finish again.",
  "Changes to this project need no approval: after systemarch_preview, call systemarch_apply at once. Each apply raises the version.",
];

const sourceOf = (row: ImportRow): ImportSource => importSourceSchema.parse(JSON.parse(row.source_json));

export function importService(storage: Storage, policy: AgentPolicy, { clock = Date.now, fetcher }: { clock?: () => number; fetcher?: Fetcher | undefined } = {}) {
  const { agents, imports, repository, directory } = storage, github = githubClient(fetcher);
  const folder = join(directory, "imports"), archive = (id: string) => join(folder, `${id}.zip`);
  const sources = new Map<string, Source>(), creating = new Set<string>();

  /** The connection that may run an import, or the reason why it cannot. */
  function usableGrant(id: string) {
    if (!agents.enabled()) throw new ProjectProblem(409, "agents_disabled", "Turn External agents on first, in a project under Settings, External agents.");
    const grant = agents.grant(id);
    if (!grant || grantStatus(grant, clock()) !== "active") throw new ProjectProblem(409, "connection_inactive", "This connection is not active. Choose another one.");
    if (grant.mode === "read") throw new ProjectProblem(409, "connection_read_only", "This connection can only read. Create one that may propose changes.");
    if (imports.openForGrant(id)) throw new ProjectProblem(409, "import_open", "This connection already has an import. Keep or discard it first.");
    if (agents.contexts(id).length >= agentLimits.grantContexts) throw new ProjectProblem(409, "connection_full", `This connection already covers ${agentLimits.grantContexts} branches. Create a new connection.`);
    return grant;
  }

  function sourceFiles(id: string) {
    let source = sources.get(id);
    if (!source) {
      try { source = readSource(readFileSync(archive(id))); }
      catch { throw new AgentProblem("unavailable", "The files of this import are no longer there.", { hint: "Ask the person to discard this import and start it again." }); }
      if (sources.size >= 2) sources.delete(sources.keys().next().value!);
      sources.set(id, source);
    }
    return source;
  }
  function forget(id: string) {
    sources.delete(id);
    try { rmSync(archive(id), { force: true }); } catch { /* A file that stays does no harm. */ }
  }

  function describe(row: ImportRow): ImportJob {
    const grant = agents.grant(row.grant_id), project = repository.get(row.project_id);
    return {
      id: row.id, projectId: row.project_id, branchId: row.branch_id, projectName: project.name, grantId: row.grant_id, grantLabel: grant?.label ?? "",
      connectionActive: agents.enabled() && grant !== undefined && grantStatus(grant, clock()) === "active",
      state: row.state, stage: row.stage, note: row.note, source: sourceOf(row), createdAt: row.created_at, startedAt: row.started_at, finishedAt: row.finished_at,
    };
  }
  const audit = (row: ImportRow, event: string, outcome: string, detail = "") =>
    agents.audit({ event, outcome, grantId: row.grant_id, grantLabel: agents.grant(row.grant_id)?.label ?? "", projectId: row.project_id, branchId: row.branch_id, detail }, clock());

  interface Prepared { zip: Uint8Array; source: Source; stored: ImportSource; name: string; description: string; origin: string[]; detail: string }

  /** Stores the files and creates the new project with its job. */
  async function start(grantId: string, prepare: () => Promise<Prepared>): Promise<ImportJob> {
    usableGrant(grantId);
    if (creating.has(grantId)) throw new ProjectProblem(409, "import_open", "This connection is already starting an import.");
    creating.add(grantId);
    const id = randomUUID();
    try {
      const { zip, source, stored, name, description, origin, detail } = await prepare();
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      writeFileSync(archive(id), zip, { mode: 0o600 });
      agents.transact(() => {
        // Much can have changed while the files were read.
        usableGrant(grantId);
        const project = repository.create(name.slice(0, 256), description.slice(0, 4096)), branchId = repository.branches(project.id)[0]!.id;
        const { state, workingVersion } = repository.readState(project.id, branchId);
        // Where the design came from travels with the project, also into exports.
        repository.executeCommand(project.id, branchId, branchCommandSchema.parse({
          commandId: randomUUID(), expectedWorkingVersion: workingVersion, kind: "artifact.create",
          payload: {
            id: randomUUID(), kind: "documentation", title: "Source code", ownerRef: { kind: "scope", id: state.semantic.rootScopeId },
            description: "", status: "draft", tags: [], provenance: { source: "authored" },
            body: { markdown: [...origin, "An external agent builds this design from the code. Check it before you rely on it."].join("\n\n") },
          },
        }));
        repository.working.clearHistory(project.id, branchId);
        agents.addContext(grantId, project.id, branchId);
        imports.add({ id, grant_id: grantId, project_id: project.id, branch_id: branchId, source_json: JSON.stringify(stored), created_at: clock() });
        audit(imports.get(id)!, "import.create", "ok", detail);
      });
      sources.clear();
      sources.set(id, source);
      return describe(imports.get(id)!);
    } catch (error) {
      forget(id);
      throw error;
    } finally {
      creating.delete(grantId);
    }
  }

  async function create({ url, grantId }: CreateImport): Promise<ImportJob> {
    const repositoryName = parseRepositoryUrl(url);
    return start(grantId, async () => {
      const found = await github.lookup(repositoryName), zip = await github.download(found), source = readSource(zip);
      if (!source.files.size) throw new ProjectProblem(422, "source_unreadable", "This repository has no readable files.");
      return {
        zip, source, name: found.repo, description: `Built from ${found.url}`,
        stored: { kind: "github", owner: found.owner, repo: found.repo, url: found.url, branch: found.branch, commit: found.commit, license: found.license, files: source.files.size, skipped: source.skipped },
        origin: [
          `Repository: ${found.url}`, `Commit: ${found.commit} (branch ${found.branch})`,
          found.license ? `License: ${found.license}` : "License: none was found, or GitHub does not recognize it. The author may keep all rights. Check before you share this design.",
        ],
        detail: `${found.owner}/${found.repo} at ${found.commit.slice(0, 12)}; license ${found.license ?? "unknown"}`,
      };
    });
  }

  async function createFolder(upload: Uint8Array, { grantId, commit, skipped = 0 }: FolderImport): Promise<ImportJob> {
    return start(grantId, async () => {
      const { name, zip, leftOut } = await readFolder(upload), source = readSource(zip);
      return {
        zip, source, name, description: `Built from the folder ${name}`,
        stored: { kind: "folder", name, commit: commit ?? null, files: source.files.size, skipped: skipped + leftOut },
        origin: [`Folder: ${name}`, ...(commit ? [`Commit: ${commit}`] : [])],
        detail: `folder ${name}; ${source.files.size} files`,
      };
    });
  }

  /** Ends a job: the access and open proposals go, and the download is deleted. */
  function close(row: ImportRow, state: "kept" | "discarded" | "failed", note: string) {
    imports.update(row.id, { state, note, finished_at: clock() });
    agents.removeContext(row.grant_id, row.branch_id);
    agents.denyBranch(row.grant_id, row.branch_id, "The import ended.", clock());
  }

  function decide(id: string, decision: "keep" | "discard"): ImportJob {
    agents.transact(() => {
      const row = imports.get(id);
      if (!row) throw new ProjectProblem(404, "import_not_found", "This import no longer exists.");
      const open = openImportStates.includes(row.state);
      if (!open && !(row.state === "failed" && decision === "discard")) throw new ProjectProblem(409, "import_closed", "This import is already closed.");
      close(row, decision === "keep" ? "kept" : "discarded", row.note);
      if (decision === "discard") {
        const project = repository.get(row.project_id);
        if (!project.archived) repository.change(project.id, project.metaVersion, { archived: true });
      }
      audit(row, `import.${decision}`, "ok");
    });
    forget(id);
    return describe(imports.get(id)!);
  }

  // ---- For the agent ----
  function openJob(caller: Caller) {
    const row = imports.openForGrant(caller.id);
    if (!row) throw new AgentProblem("not_found", "This connection has no import to run.", { hint: "A person starts one on the SystemArch start page, with From code." });
    policy.authorize(caller, { projectId: row.project_id, branchId: row.branch_id }, true);
    return row;
  }

  /** What still has to be fixed before the job can be reviewed. */
  function problems(row: ImportRow) {
    const document = repository.readState(row.project_id, row.branch_id).state, { semantic } = document, found: string[] = [];
    if (!Object.keys(semantic.components).length) found.push("The design has no components.");
    for (const scenario of Object.values(semantic.scenarios ?? {})) {
      if (scenario.kind !== "load") continue;
      if (!scenario.assumptions.startsWith("Assumed values")) found.push(`Scenario “${scenario.name}”: start assumptions with "Assumed values" and say which values you chose.`);
      for (const { severity, message } of compileScenario(document, scenario).diagnostics) if (severity === "error") found.push(`Scenario “${scenario.name}”: ${message}`);
    }
    return found;
  }

  function job(caller: Caller, input: z.infer<typeof importInput>) {
    const action = input.action ?? "get";
    return agents.transact(() => {
      let row = openJob(caller);
      const place = { projectId: row.project_id, branchId: row.branch_id };
      if (row.state === "waiting") {
        imports.update(row.id, { state: "running", started_at: clock() });
        audit(row, "import.start", "ok");
        row = imports.get(row.id)!;
      }
      if (action === "stage") {
        if (!input.stage) throw new AgentProblem("invalid_input", "Send stage with action stage.");
        imports.update(row.id, { stage: input.stage });
        return { state: row.state, stage: input.stage };
      }
      if (action === "finish") {
        const found = problems(row);
        if (found.length) return { state: row.state, finished: false, problems: found.slice(0, 12).map((text) => text.slice(0, 300)), ...(found.length > 12 && { more: found.length - 12 }) };
        imports.update(row.id, { state: "review", stage: null, note: input.note ?? "", finished_at: clock() });
        audit(row, "import.finish", "ok");
        return { state: "review", finished: true, hint: "Tell the person to review the project in SystemArch and to keep or discard it." };
      }
      if (action === "fail") {
        if (!input.note) throw new AgentProblem("invalid_input", "Send the reason in note.");
        close(row, "failed", input.note);
        audit(row, "import.fail", "failed", input.note);
        forget(row.id);
        return { state: "failed" };
      }
      const source = sourceOf(row), { state, workingVersion } = repository.readState(row.project_id, row.branch_id);
      return {
        state: row.state, stage: row.stage, ...place, version: workingVersion, rootScopeId: state.semantic.rootScopeId,
        source: source.kind === "folder"
          ? { folder: source.name, commit: source.commit, files: source.files, skipped: source.skipped }
          : { repository: source.url, commit: source.commit, license: source.license, files: source.files, skipped: source.skipped },
        unattended: unattended(caller.id, place), steps, typed: importPrompt,
      };
    });
  }

  function read(caller: Caller, input: z.infer<typeof sourceInput>, deadline: Deadline) {
    const row = openJob(caller);
    if (row.state === "waiting") throw new AgentProblem("not_allowed", "Call systemarch_import first.");
    const { files } = sourceFiles(row.id), budget = budgetOf(input), offset = input.offset ?? 0;
    const path = (input.path ?? "").replace(/^\.?\/+|\/+$/g, ""), prefix = path && `${path}/`;
    if (input.action === "read") {
      const content = files.get(path);
      if (content === undefined) throw new AgentProblem("not_found", "No readable file has this path.", { hint: "Use action list or search." });
      return textPage(content, offset, (page) => ({ path, ...page }), budget);
    }
    const inside = [...files].filter(([name]) => name === path || name.startsWith(prefix));
    if (path && !inside.length) throw new AgentProblem("not_found", "No readable file is at this path.", { hint: "Use action list without a path." });
    let items: object[];
    if (input.action === "list") {
      const entries = new Map<string, { path: string; files?: number; bytes?: number }>();
      for (const [name, content] of inside) {
        const rest = name.slice(prefix.length), slash = rest.indexOf("/");
        if (slash < 0) entries.set(name, { path: name, bytes: Buffer.byteLength(content) });
        else {
          const key = `${prefix}${rest.slice(0, slash + 1)}`, entry = entries.get(key) ?? { path: key, files: 0 };
          entry.files! += 1;
          entries.set(key, entry);
        }
      }
      items = [...entries.values()];
    } else {
      if (!input.text) throw new AgentProblem("invalid_input", "Send text with action search.");
      const needle = input.text.toLowerCase(), enough = offset + (input.limit ?? agentLimits.defaultItems) + 1;
      items = [];
      for (const [name, content] of inside) {
        if (items.length >= enough) break;
        deadline.check();
        for (const [index, line] of content.split("\n").entries()) {
          const at = line.toLowerCase().indexOf(needle);
          if (at < 0) continue;
          items.push({ path: name, line: index + 1, text: line.slice(Math.max(0, at - 80), at + 160).trim() });
          if (items.length >= enough) break;
        }
      }
    }
    const rest = items.slice(offset), base = { path };
    const picked = fitItems(base, "items", rest, budget, input.limit ?? agentLimits.defaultItems, (item) => item, "Raise maxBytes.");
    return { ...base, items: picked, ...(picked.length < rest.length && { next: offset + picked.length }) };
  }

  /** Whether changes of this connection to this branch apply without a review: only inside its running import. */
  function unattended(grantId: string, { projectId, branchId }: Context) {
    const row = imports.openForBranch(branchId);
    return row !== undefined && row.grant_id === grantId && row.project_id === projectId && row.state !== "waiting"
      && row.started_at !== null && clock() - row.started_at < unattendedMilliseconds;
  }

  return { create, createFolder, decide, list: () => imports.list().map(describe), job, read, unattended };
}
export type ImportService = ReturnType<typeof importService>;
