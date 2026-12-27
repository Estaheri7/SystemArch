import { randomUUID } from "node:crypto";
import { canonicalJson, contractNotices, definitionKey, reduceEdit, relationshipNotices, validateDocument } from "@systemarch/domain";
import type { ArchitectureDocument, DefinitionPin, DefinitionRef, EditCommand } from "@systemarch/domain";
import { agentLimits, framedBytes, proposalChangeSchema, proposalSummarySchema, receiptSchema } from "@systemarch/local-http/agent";
import type { AgentErrorCode, AgentProposal, AgentReceipt, applyInput, previewInput, ProposalChange, proposalInput, ProposalState, ProposalSummary } from "@systemarch/local-http/agent";
import { z } from "zod";
import type { AgentRepository, AuditEntry, ProposalFilter, ProposalHead, ProposalRow } from "../../infra/db/agents.js";
import { ProjectProblem } from "../../infra/db/project-problem.js";
import type { Storage } from "../exchange/exchange.js";
import { stableIds } from "../exchange/interop.js";
import { aliasResolver } from "./aliases.js";
import { budgetOf, fitItems, jsonFits, sha256 } from "./paging.js";
import type { CursorSigner } from "./paging.js";
import { agentPolicyVersion, grantStatus } from "./policy.js";
import type { AgentPolicy, Caller, Context } from "./policy.js";
import { AgentProblem } from "./problem.js";
import type { Deadline } from "./problem.js";
import { autoOperations, Edit, inputProblem, operationByName, registryRevision } from "./registry.js";
import type { Command } from "./registry.js";
import { reviewDiff, summarize } from "./review-diff.js";
import type { SnapshotReader } from "./snapshots.js";

/** What an approval stands for. A changed rule or schema makes earlier approvals stale. */
export const policyRevision = `${agentPolicyVersion}.${registryRevision}`;
const lifetime = agentLimits.proposalMinutes * 60_000;
const changesSchema = z.array(proposalChangeSchema), commandsSchema = z.array(z.custom<Command>());
const riskOrder = ["additive", "change", "destructive"] as const;
const reviewPlace = "A person reviews it in SystemArch: Settings, External agents.";

/** The state that counts now. Stale and expired follow from the version and the clock, so they can never be forgotten. */
export function effectiveState(row: Pick<ProposalRow, "state" | "base_version" | "expires_at" | "policy">, currentVersion: number, now: number): ProposalState {
  if (row.state === "applied" || row.state === "denied") return row.state;
  if (row.base_version !== currentVersion || row.policy !== policyRevision) return "stale";
  return row.expires_at <= now ? "expired" : row.state;
}
const refusals: Partial<Record<ProposalState, [AgentErrorCode, string, string]>> = {
  pending_review: ["approval_required", "A person has to approve this proposal first.", `${reviewPlace} Do not ask repeatedly.`],
  denied: ["proposal_denied", "This proposal was denied.", "Ask the person what should change, then preview a new batch."],
  expired: ["proposal_expired", "This proposal expired.", "Preview the batch again with a new clientRequestId."],
  stale: ["stale_proposal", "The branch or the rules changed after this preview.", "Use systemarch_changes, then preview a new batch against the current version."],
};

export function agentProposals(storage: Storage, agents: AgentRepository, policy: AgentPolicy, snapshots: SnapshotReader, cursors: CursorSigner, clock: () => number,
  /** True inside a running import: its own new project is filled without a review of each change. */
  unattended: (grantId: string, context: Context) => boolean) {
  const { repository, catalog } = storage, { working } = repository;

  /** Definitions an agent may use: those that ship with the app and those the branch already uses, with their parts. */
  function resolver(document: ArchitectureDocument) {
    const pins = new Map((document.semantic.definitions ?? []).map((pin) => [definitionKey(pin.definition.id, pin.definition.version), pin]));
    const parts = new Set([...pins.values()].flatMap(({ definition }) => definition.composite?.dependencies.map((entry) => definitionKey(entry.definitionId, entry.version)) ?? []));
    return (ref: DefinitionRef): DefinitionPin | undefined => {
      const key = definitionKey(ref.definitionId, ref.version), pinned = pins.get(key);
      if (pinned) return pinned;
      const pin = catalog.resolve(ref);
      return pin && (pin.definition.provenance.source === "builtin" || parts.has(key)) ? pin : undefined;
    };
  }

  /** The exact saved commands again, with the same new IDs and time as in the preview. */
  function replay(row: ProposalRow, document: ArchitectureDocument, deadline: Deadline): ArchitectureDocument {
    const resolve = resolver(document), newId = stableIds(`${row.id}:edit`);
    return commandsSchema.parse(JSON.parse(row.commands_json)).reduce((current, { kind, payload }) => {
      deadline.check();
      const result = reduceEdit(current, { commandId: row.id, expectedWorkingVersion: row.base_version, kind, payload } as EditCommand, resolve, newId, row.created_at);
      if (!result.ok) throw new AgentProblem("stale_proposal", "The proposal no longer gives the reviewed result.", { hint: "Preview it again." });
      return result.document;
    }, document);
  }

  function digestOf(row: Pick<ProposalRow, "id" | "grant_id" | "generation" | "project_id" | "branch_id" | "base_version" | "created_at" | "policy">, commands: unknown, changes: unknown, summary: ProposalSummary) {
    return sha256(canonicalJson([row.id, row.grant_id, row.generation, row.project_id, row.branch_id, row.base_version, row.created_at, row.policy, commands, sha256(canonicalJson(changes)), summary.risk]));
  }
  const storedChanges = (row: ProposalRow) => changesSchema.parse(JSON.parse(row.diff_json));
  const storedSummary = (row: ProposalHead) => proposalSummarySchema.parse(JSON.parse(row.summary_json));
  const storedReceipt = (row: ProposalHead) => row.receipt_json === null ? null : receiptSchema.parse(JSON.parse(row.receipt_json));
  const operationsOf = (row: ProposalHead) => z.array(z.string()).parse(JSON.parse(row.operations_json));
  const stateOf = (row: ProposalHead) => effectiveState(row, working.version(row.project_id, row.branch_id), clock());
  const auditOf = (row: ProposalRow, label: string | undefined, event: string, outcome: string, detail = ""): AuditEntry =>
    ({ event, outcome, grantId: row.grant_id, ...(label !== undefined && { grantLabel: label }), projectId: row.project_id, branchId: row.branch_id, proposalId: row.id, detail });
  const counted = (operations: readonly string[]) => [...new Set(operations)].map((name) => `${name} ×${operations.filter((entry) => entry === name).length}`).join(", ");

  function notices(document: ArchitectureDocument, changes: readonly ProposalChange[]) {
    const touched = new Set(changes.filter(({ kind, change, field }) => kind === "relationship" && (field !== undefined || change === "added")).map(({ id }) => id));
    return [...touched].flatMap((id) => {
      const edge = document.semantic.relationships?.[id];
      return edge ? [...relationshipNotices(document, edge), ...(edge.contractId ? contractNotices(document, { kind: "relationship", id }, edge.contractId) : [])].map((notice) => `${edge.label || edge.kind}: ${notice}`) : [];
    });
  }

  /** Values too long for an agent answer are shortened with a visible mark. Reviewers always see them whole. */
  function forAgent(change: ProposalChange, budget: number) {
    const shorten = (value: unknown) => {
      const text = typeof value === "string" ? value : JSON.stringify(value), bytes = Buffer.byteLength(text);
      return !jsonFits(value, budget / 6) ? { $bytes: bytes, $start: [...text.slice(0, 200)].join("") } : value;
    };
    const { area, before, after, ...rest } = change;
    return { ...rest, ...(area === "presentation" && { area: "layout" }), ...(before !== undefined && { before: shorten(before) }), ...(after !== undefined && { after: shorten(after) }) };
  }

  /**
   * Adds the parts that can grow to an answer, as far as they fit. A proposal or a commit that happened is never
   * reported as an error because its description is long.
   */
  function withDetails(base: object, row: ProposalRow, budget: number) {
    const result: Record<string, unknown> = { ...base }, names = Object.entries(JSON.parse(row.aliases_json) as Record<string, string>);
    const { warnings } = storedSummary(row);
    for (const [key, value] of Object.entries({ operations: counted(operationsOf(row)), ...(warnings.length && { warnings }) })) {
      if (jsonFits({ ...result, [key]: value }, budget - 200)) result[key] = value;
    }
    const created: Record<string, string> = {}, empty = framedBytes("");
    let size = framedBytes(JSON.stringify(result)) + 200, count = 0;
    for (const [name, id] of names) {
      size += framedBytes(JSON.stringify({ [name]: id })) - empty;
      if (size > budget) break;
      created[name] = id;
      count += 1;
    }
    return { ...result, created, ...(count < names.length && { createdOmitted: names.length - count, createdHint: "After apply, find the other items with systemarch_query." }) };
  }

  function describe(row: ProposalRow, input: Pick<z.infer<typeof proposalInput>, "cursor" | "limit" | "maxBytes">, page?: { caller: Caller; optional?: boolean }) {
    const state = stateOf(row), receipt = storedReceipt(row), { warnings: _warnings, ...summary } = storedSummary(row), budget = budgetOf(input);
    const base = withDetails({
      at: { projectId: row.project_id, branchId: row.branch_id, version: working.version(row.project_id, row.branch_id) },
      proposalId: row.id, state, digest: row.digest, baseVersion: row.base_version, expiresAt: new Date(row.expires_at).toISOString(),
      summary,
      ...(row.decision_note && { note: row.decision_note }), ...(receipt && { receipt }),
      ...(state === "pending_review" && { review: `Not applied. ${reviewPlace}` }), ...((state === "eligible_auto" || state === "approved") && { review: "Ready for systemarch_apply with this digest." }),
    }, row, page ? budget / 2 : budget);
    if (!page) return base;
    const changes = storedChanges(row), { caller } = page, scope = cursors.scope("proposal", { projectId: row.project_id, branchId: row.branch_id }, 0, row.digest);
    const offset = cursors.read(caller, scope, input.cursor);
    let picked: unknown[] = [];
    try {
      picked = fitItems(base, "changes", changes.slice(offset), budget, input.limit ?? agentLimits.defaultItems, (change) => forAgent(change, budget), "Raise maxBytes.");
    } catch (error) {
      // The proposal is already stored. The agent gets its ID, and reads the changes with systemarch_proposal.
      if (!page.optional) throw error;
    }
    const next = offset + picked.length;
    return { ...base, changes: picked, ...(next < changes.length && { next: cursors.issue(caller, scope, next) }) };
  }

  /** The same answer for a proposal that does not exist and one of another connection. */
  function own(caller: Caller, { projectId, branchId }: Context, id: string) {
    const row = agents.proposal(id);
    if (!row || row.grant_id !== caller.id || row.project_id !== projectId || row.branch_id !== branchId) throw new AgentProblem("not_found", "This connection has no such proposal in this branch.");
    return row;
  }

  function preview(caller: Caller, input: z.infer<typeof previewInput>, deadline: Deadline) {
    const context = { projectId: input.projectId, branchId: input.branchId };
    if (Buffer.byteLength(JSON.stringify(input.operations)) > agentLimits.maxInputBytes) throw new AgentProblem("input_too_large", "The batch is larger than 128 KiB.", { hint: "Send a smaller batch." });
    const requestHash = sha256(canonicalJson([context.projectId, context.branchId, input.baseVersion, input.operations, input.reason ?? null, caller.generation]));
    const earlier = agents.proposalByRequest(caller.id, input.clientRequestId);
    if (earlier) {
      if (earlier.request_hash !== requestHash) throw new AgentProblem("idempotency_mismatch", "This clientRequestId was used for a different batch.", { hint: "Use a new clientRequestId." });
      return describe(earlier, input, { caller, optional: true });
    }
    const snapshot = snapshots.read(context), now = clock(), id = randomUUID();
    if (snapshot.version !== input.baseVersion) {
      throw new AgentProblem("stale_version", `The branch is at version ${snapshot.version}, not ${input.baseVersion}.`, { hint: "Use systemarch_changes, then preview against the current version.", currentVersion: snapshot.version });
    }
    if (agents.openProposals(now, caller.id) >= agentLimits.pendingProposals) throw new AgentProblem("too_many_proposals", `This connection has ${agentLimits.pendingProposals} open proposals.`, { hint: "Wait for a review, or let them expire." });

    const edit = new Edit(snapshot.document, snapshot.version, resolver(snapshot.document), stableIds(`${id}:edit`), now), aliases = aliasResolver(stableIds(`${id}:new`));
    let risk: ProposalSummary["risk"] = "additive";
    for (const [index, { op, input: raw }] of input.operations.entries()) {
      deadline.check();
      // `artifact.create#requirement` names a schema, but it is accepted here as well.
      const [name = "", form] = op.split("#"), operation = operationByName.get(name);
      if (!operation || (form !== undefined && raw[operation.variants?.key ?? ""] !== form)) throw new AgentProblem("unsupported_operation", `${op.slice(0, 80)} is not an operation.`, { operation: index, hint: "Use systemarch_schema for the list." });
      try {
        const parsed = operation.input.safeParse(aliases.resolve(operation, raw, index));
        if (!parsed.success) throw inputProblem(parsed.error);
        operation.run(edit, parsed.data as never);
      } catch (error) {
        if (error instanceof AgentProblem) throw new AgentProblem(error.body.code, error.message, { ...error.body, operation: index });
        throw error;
      }
      if (riskOrder.indexOf(operation.risk) > riskOrder.indexOf(risk)) risk = operation.risk;
    }
    const checked = validateDocument(edit.document);
    if (!checked.ok) {
      const issue = checked.issues[0];
      throw new AgentProblem("invalid_operation", `The result is not a valid model. ${issue?.path.map(String).join("/")}: ${issue?.message}`);
    }
    const { document } = working.renderCandidate(context.projectId, checked.document, false, snapshot.document);
    const changes = reviewDiff(snapshot.document, document), diffText = canonicalJson(changes);
    if (!changes.length) throw new AgentProblem("no_change", "The branch already has these values.");
    if (Buffer.byteLength(diffText) > agentLimits.maxDiffBytes) throw new AgentProblem("proposal_too_large", "The change is too large to review as one proposal.", { hint: "Split it into smaller batches." });
    if (changes.some(({ change, field }) => change === "removed" && field === undefined)) risk = "destructive";
    else if (risk === "additive" && changes.some(({ change }) => change !== "added")) risk = "change";

    const names = input.operations.map(({ op }) => op.split("#")[0]!);
    const automatic = unattended(caller.id, context) || (caller.mode === "auto" && names.length <= agentLimits.autoOperations && risk === "additive" && names.every((name) => autoOperations.has(name)));
    const summary = summarize(changes, risk, [...new Set(notices(document, changes))].slice(0, 5).map((notice) => notice.slice(0, 200)));
    const identity = { id, grant_id: caller.id, generation: caller.generation, project_id: context.projectId, branch_id: context.branchId, base_version: snapshot.version, created_at: now, policy: policyRevision };
    const commands = canonicalJson(edit.commands), aliasText = JSON.stringify(aliases.names());
    agents.transact(() => {
      policy.authorize(caller, context, true);
      if (working.version(context.projectId, context.branchId) !== snapshot.version) throw new AgentProblem("stale_version", "The branch changed during the preview.", { hint: "Preview again." });
      agents.sweep(now);
      agents.addProposal({
        ...identity, client_request_id: input.clientRequestId, request_hash: requestHash, state: automatic ? "eligible_auto" : "pending_review",
        bytes: Buffer.byteLength(commands) + Buffer.byteLength(aliasText) + Buffer.byteLength(diffText),
        operations_json: JSON.stringify(names), commands_json: commands, aliases_json: aliasText, diff_json: diffText, summary_json: JSON.stringify(summary),
        digest: digestOf(identity, edit.commands, changes, summary), reason: input.reason ?? null, expires_at: now + lifetime,
      });
      agents.audit(auditOf(agents.proposal(id)!, caller.label, "preview", "ok", `${counted(names)}; ${changes.length} change(s); base version ${snapshot.version}`), now);
    });
    return describe(agents.proposal(id)!, input, { caller, optional: true });
  }

  /**
   * The only place where a proposal becomes part of the model. Runs inside one immediate transaction:
   * every permission, state and version is read again, and the result has to equal the reviewed difference.
   */
  function commit(row: ProposalRow, by: AgentReceipt["by"], key: string | null, deadline: Deadline): AgentReceipt {
    const { state, workingVersion } = repository.readState(row.project_id, row.branch_id);
    if (workingVersion !== row.base_version) throw refuse("stale", workingVersion);
    const next = replay(row, state, deadline), { document } = working.renderCandidate(row.project_id, next, false, state);
    const changes = reviewDiff(state, document), summary = storedSummary(row);
    if (canonicalJson(changes) !== row.diff_json || digestOf(row, JSON.parse(row.commands_json), changes, summary) !== row.digest) {
      throw new AgentProblem("stale_proposal", "The result differs from the reviewed changes.", { hint: "Preview it again." });
    }
    if (row.state === "eligible_auto" && by === "agent" && !unattended(row.grant_id, { projectId: row.project_id, branchId: row.branch_id })
      && (summary.risk !== "additive" || changes.some(({ change }) => change !== "added") || operationsOf(row).some((name) => !autoOperations.has(name)))) {
      throw refuse("pending_review");
    }
    deadline.check();
    const now = clock(), names = operationsOf(row);
    const saved = working.replaceState(row.project_id, row.branch_id, row.base_version, document, `External agent: ${counted(names)}`.slice(0, 256));
    const receipt: AgentReceipt = { id: randomUUID(), proposalId: row.id, fromVersion: row.base_version, toVersion: saved.workingVersion, appliedAt: now, by };
    agents.applied(row.id, JSON.stringify(receipt), key);
    agents.audit(auditOf(row, agents.grant(row.grant_id)?.label, "apply", "ok", `${counted(names)}; version ${receipt.fromVersion} to ${receipt.toVersion}; by ${by}; receipt ${receipt.id}`), now);
    return receipt;
  }
  function refuse(state: ProposalState, currentVersion?: number) {
    const [code, message, hint] = refusals[state]!;
    return new AgentProblem(code, message, { hint, ...(currentVersion !== undefined && { currentVersion }) });
  }

  function apply(caller: Caller, input: z.infer<typeof applyInput>, deadline: Deadline) {
    const context = { projectId: input.projectId, branchId: input.branchId };
    const { receipt, repeated } = agents.transact(() => {
      const current = policy.authorize(caller, context, true), row = own(current, context, input.proposalId);
      if (row.generation !== current.generation) throw refuse("denied");
      if (row.digest !== input.digest) throw new AgentProblem("digest_mismatch", "This digest does not belong to the proposal.", { hint: "Read it again with systemarch_proposal." });
      const used = input.idempotencyKey === undefined ? undefined : agents.proposalByKey(current.id, input.idempotencyKey);
      if (used && used.id !== row.id) throw new AgentProblem("idempotency_mismatch", "This idempotencyKey was used for another proposal.", { hint: "Use a new key." });
      const earlier = storedReceipt(row);
      if (earlier) return { receipt: earlier, repeated: true };
      const state = stateOf(row);
      if (state !== "approved" && !(state === "eligible_auto" && (current.mode === "auto" || unattended(current.id, context)))) throw refuse(state === "eligible_auto" ? "pending_review" : state, working.version(context.projectId, context.branchId));
      return { receipt: commit(row, "agent", input.idempotencyKey ?? null, deadline), repeated: false };
    });
    return withDetails({
      at: { ...context, version: working.version(context.projectId, context.branchId) }, state: "applied", receipt, ...(repeated && { repeated }),
      hint: `Read the result with systemarch_changes, sinceVersion ${receipt.fromVersion}.`,
    }, agents.proposal(input.proposalId)!, agentLimits.defaultBytes);
  }

  function read(caller: Caller, input: z.infer<typeof proposalInput>) {
    const row = own(caller, { projectId: input.projectId, branchId: input.branchId }, input.proposalId);
    return describe(row, input, input.diff ? { caller } : undefined);
  }

  // ---- For the person reviewing in the web app ----
  function requireProposal(id: string) {
    const row = agents.proposal(id);
    if (!row) throw new ProjectProblem(404, "proposal_not_found", "This proposal no longer exists.");
    return row;
  }
  function forReviewer(row: ProposalHead): AgentProposal {
    // Read from the project itself, because a finished import takes the connection's access away again.
    const projectName = repository.get(row.project_id).name, branchName = repository.branches(row.project_id).find(({ id }) => id === row.branch_id)?.name ?? "";
    return {
      id: row.id, grantId: row.grant_id, grantLabel: agents.grant(row.grant_id)?.label ?? "", projectId: row.project_id, branchId: row.branch_id, projectName, branchName,
      baseVersion: row.base_version, currentVersion: working.version(row.project_id, row.branch_id), state: stateOf(row), operations: operationsOf(row), summary: storedSummary(row), digest: row.digest, policy: row.policy,
      reason: row.reason, decisionNote: row.decision_note, createdAt: row.created_at, expiresAt: row.expires_at, decidedAt: row.decided_at, receipt: storedReceipt(row),
    };
  }
  /** One decision about exactly the proposal that was shown, named by its digest. */
  function decide(id: string, decision: "approve" | "deny" | "approve-and-apply", digest: string, deadline: Deadline): AgentProposal {
    agents.transact(() => {
      const row = requireProposal(id), now = clock(), label = agents.grant(row.grant_id)?.label;
      if (row.digest !== digest) throw new ProjectProblem(409, "proposal_changed", "This is not the proposal you reviewed. Open it again.");
      const state = stateOf(row), open = state === "pending_review" || state === "eligible_auto" || state === "approved";
      if (!open) throw new ProjectProblem(409, "proposal_closed", state === "applied" ? "This proposal was already applied." : state === "stale" ? "The branch changed after this proposal. The agent has to preview it again." : `This proposal is ${state}.`);
      if (decision === "deny") {
        agents.decide(id, "denied", "Denied by a reviewer.", now);
        agents.audit(auditOf(row, label, "review", "denied", "Denied by the local reviewer."), now);
        return;
      }
      policy.requireEnabled();
      const grant = agents.grant(row.grant_id);
      if (!grant || grantStatus(grant, now) !== "active" || grant.generation !== row.generation || grant.mode === "read" || !agents.hasContext(grant.id, row.project_id, row.branch_id)) {
        throw new ProjectProblem(409, "connection_inactive", "The connection that made this proposal is no longer active.");
      }
      agents.decide(id, "approved", null, now, now + lifetime);
      agents.audit(auditOf(row, label, "review", "ok", `Approved by the local reviewer. Digest ${digest.slice(0, 12)}.`), now);
      if (decision === "approve-and-apply") commit(requireProposal(id), "reviewer", null, deadline);
    });
    return forReviewer(requireProposal(id));
  }

  return {
    preview, apply, read, decide,
    /** Records a refused write outside the transaction that was undone. */
    auditFailure(caller: Caller, tool: string, context: Partial<Context> & { proposalId?: string | undefined }, problem: AgentProblem) {
      agents.audit({ event: tool, outcome: problem.body.code, grantId: caller.id, grantLabel: caller.label, ...(context.projectId && { projectId: context.projectId }), ...(context.branchId && { branchId: context.branchId }), ...(context.proposalId && { proposalId: context.proposalId }) }, clock());
    },
    list({ offset = 0, ...filter }: ProposalFilter & { offset?: number | undefined }) {
      const { items, total } = agents.proposals(filter, policyRevision, clock(), offset, 20);
      return { items: items.map(forReviewer), total, next: offset + items.length < total ? offset + items.length : null };
    },
    page(id: string, offset = 0) {
      const row = requireProposal(id), changes = storedChanges(row), items: ProposalChange[] = [];
      for (let size = 0; offset + items.length < changes.length && items.length < 100;) {
        const change = changes[offset + items.length]!;
        size += JSON.stringify(change).length;
        if (items.length && size > 256 * 1024) break;
        items.push(change);
      }
      return { proposal: forReviewer(row), changes: items, next: offset + items.length < changes.length ? offset + items.length : null };
    },
  };
}
export type AgentProposals = ReturnType<typeof agentProposals>;
