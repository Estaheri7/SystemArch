import type { GrantMode, ProposalState } from "@systemarch/local-http/agent";
import type Database from "better-sqlite3";

export interface GrantRow {
  id: string; label: string; token_hash: string; mode: GrantMode; generation: number;
  created_at: number; expires_at: number; revoked_at: number | null; last_used_at: number | null;
}
export interface GrantContextRow { grant_id: string; project_id: string; branch_id: string; project_name: string; branch_name: string; working_version: number }
export type StoredState = "pending_review" | "eligible_auto" | "approved" | "denied" | "applied";
export interface ProposalRow {
  id: string; grant_id: string; generation: number; project_id: string; branch_id: string; base_version: number;
  client_request_id: string; request_hash: string; state: StoredState;
  /** Size of the three large values, to limit the total. */
  bytes: number;
  operations_json: string; commands_json: string; aliases_json: string; diff_json: string; summary_json: string;
  digest: string; policy: string; reason: string | null; decision_note: string | null;
  created_at: number; expires_at: number; decided_at: number | null; idempotency_key: string | null; receipt_json: string | null;
}
/** A proposal without its large values. */
export type ProposalHead = Omit<ProposalRow, "commands_json" | "aliases_json" | "diff_json">;
export interface ProposalFilter { grantId?: string | undefined; branchId?: string | undefined; state?: "open" | ProposalState | undefined }
export interface AuditEntry {
  event: string; outcome: string; grantId?: string; grantLabel?: string; projectId?: string; branchId?: string; proposalId?: string; detail?: string;
}
export interface AuditRow {
  id: number; at: number; event: string; outcome: string; grant_id: string | null; grant_label: string | null;
  project_id: string | null; branch_id: string | null; proposal_id: string | null; detail: string;
}

const maxAudit = 5_000, proposalAge = 30 * 86_400_000, maxProposals = 1_000, maxProposalBytes = 64 * 1024 * 1024;
const open = "state IN ('pending_review', 'eligible_auto', 'approved')";
const headColumns = "agent_proposals.id, grant_id, generation, agent_proposals.project_id, branch_id, base_version, client_request_id, request_hash, state, bytes, operations_json, summary_json, digest, policy, reason, decision_note, agent_proposals.created_at, expires_at, decided_at, idempotency_key, receipt_json";

/** Storage for connections, proposals and activity. None of it is part of a project, a revision or an export. */
export function agentRepository(db: Database.Database) {
  const contexts = db.prepare<[string], GrantContextRow>(`
    SELECT grant_id, agent_grant_contexts.project_id, branch_id, json_extract(metadata_json, '$.name') AS project_name, branches.name AS branch_name, working_version
    FROM agent_grant_contexts JOIN projects ON projects.id = agent_grant_contexts.project_id JOIN branches ON branches.id = branch_id
    WHERE grant_id = ? ORDER BY project_name, branch_name, branch_id
  `);
  const context = db.prepare<[string, string, string], { found: 1 }>("SELECT 1 AS found FROM agent_grant_contexts WHERE grant_id = ? AND project_id = ? AND branch_id = ?");
  const grant = db.prepare<[string], GrantRow>("SELECT * FROM agent_grants WHERE id = ?");
  const byHash = db.prepare<[string], GrantRow>("SELECT * FROM agent_grants WHERE token_hash = ?");
  const addAudit = db.prepare("INSERT INTO agent_audit (at, event, outcome, grant_id, grant_label, project_id, branch_id, proposal_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const trimAudit = db.prepare("DELETE FROM agent_audit WHERE id <= ?");
  const proposal = db.prepare<[string], ProposalRow>("SELECT * FROM agent_proposals WHERE id = ?");

  return {
    transact: <T>(action: () => T): T => db.transaction(action).immediate(),
    enabled: () => db.prepare<[], { enabled: 0 | 1 }>("SELECT enabled FROM agent_settings WHERE singleton = 1").get()?.enabled === 1,
    setEnabled: (enabled: boolean) => { db.prepare("UPDATE agent_settings SET enabled = ? WHERE singleton = 1").run(enabled ? 1 : 0); },

    grants: () => db.prepare<[], GrantRow>("SELECT * FROM agent_grants ORDER BY created_at DESC, id").all(),
    grant: (id: string) => grant.get(id),
    grantByHash: (hash: string) => byHash.get(hash),
    contexts: (grantId: string) => contexts.all(grantId),
    hasContext: (grantId: string, projectId: string, branchId: string) => context.get(grantId, projectId, branchId) !== undefined,
    addGrant(row: Pick<GrantRow, "id" | "label" | "token_hash" | "mode" | "created_at" | "expires_at">, items: readonly { projectId: string; branchId: string }[]) {
      db.prepare("INSERT INTO agent_grants (id, label, token_hash, mode, generation, created_at, expires_at) VALUES (?, ?, ?, ?, 1, ?, ?)")
        .run(row.id, row.label, row.token_hash, row.mode, row.created_at, row.expires_at);
      const add = db.prepare("INSERT INTO agent_grant_contexts (grant_id, project_id, branch_id) VALUES (?, ?, ?)");
      for (const { projectId, branchId } of items) add.run(row.id, projectId, branchId);
    },
    /** Access to one branch, given and taken back by an import. */
    addContext: (grantId: string, projectId: string, branchId: string) => { db.prepare("INSERT OR IGNORE INTO agent_grant_contexts (grant_id, project_id, branch_id) VALUES (?, ?, ?)").run(grantId, projectId, branchId); },
    removeContext: (grantId: string, branchId: string) => { db.prepare("DELETE FROM agent_grant_contexts WHERE grant_id = ? AND branch_id = ?").run(grantId, branchId); },
    rotate: (id: string, hash: string) => { db.prepare("UPDATE agent_grants SET token_hash = ?, generation = generation + 1, last_used_at = NULL WHERE id = ?").run(hash, id); },
    revoke: (id: string, now: number) => { db.prepare("UPDATE agent_grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(now, id); },
    used: (id: string, now: number) => { db.prepare("UPDATE agent_grants SET last_used_at = ? WHERE id = ?").run(now, id); },

    proposal: (id: string) => proposal.get(id),
    proposalByRequest: (grantId: string, requestId: string) => db.prepare<[string, string], ProposalRow>("SELECT * FROM agent_proposals WHERE grant_id = ? AND client_request_id = ?").get(grantId, requestId),
    proposalByKey: (grantId: string, key: string) => db.prepare<[string, string], { id: string }>("SELECT id FROM agent_proposals WHERE grant_id = ? AND idempotency_key = ?").get(grantId, key),
    addProposal(row: Omit<ProposalRow, "decision_note" | "decided_at" | "idempotency_key" | "receipt_json">) {
      const columns = Object.keys(row);
      db.prepare(`INSERT INTO agent_proposals (${columns.join(", ")}) VALUES (${columns.map((name) => `@${name}`).join(", ")})`).run(row);
    },
    decide(id: string, state: StoredState, note: string | null, now: number, expiresAt?: number) {
      db.prepare("UPDATE agent_proposals SET state = ?, decision_note = ?, decided_at = ?, expires_at = coalesce(?, expires_at) WHERE id = ?").run(state, note, now, expiresAt ?? null, id);
    },
    applied: (id: string, receipt: string, key: string | null) => { db.prepare("UPDATE agent_proposals SET state = 'applied', receipt_json = ?, idempotency_key = ? WHERE id = ?").run(receipt, key, id); },
    /** Open proposals lose their approval when the token or access of their connection changes, or for all of them (null) when the feature is turned off. */
    denyOpen: (grantId: string | null, note: string, now: number) =>
      db.prepare(`UPDATE agent_proposals SET state = 'denied', decision_note = @note, decided_at = @now WHERE (@grant IS NULL OR grant_id = @grant) AND ${open}`).run({ note, now, grant: grantId }).changes,
    /** Open proposals of one branch lose their approval when the access to it ends. */
    denyBranch: (grantId: string, branchId: string, note: string, now: number) =>
      db.prepare(`UPDATE agent_proposals SET state = 'denied', decision_note = @note, decided_at = @now WHERE grant_id = @grant AND branch_id = @branch AND ${open}`).run({ note, now, grant: grantId, branch: branchId }).changes,
    /** One page for the reviewer. The state is worked out as in `effectiveState`. */
    proposals(filter: ProposalFilter, policy: string, now: number, offset: number, limit: number): { items: ProposalHead[]; total: number } {
      const source = `FROM agent_proposals JOIN branches ON branches.id = branch_id
        WHERE (@grant IS NULL OR grant_id = @grant) AND (@branch IS NULL OR branch_id = @branch) AND (@state IS NULL OR @state =
          CASE WHEN state IN ('applied', 'denied') THEN state WHEN base_version <> working_version OR policy <> @policy THEN 'stale' WHEN expires_at <= @now THEN 'expired'
            WHEN @state = 'open' THEN 'open' ELSE state END)`;
      const values = { grant: filter.grantId ?? null, branch: filter.branchId ?? null, state: filter.state ?? null, policy, now };
      return {
        items: db.prepare<[object], ProposalHead>(`SELECT ${headColumns} ${source} ORDER BY agent_proposals.created_at DESC, agent_proposals.id DESC LIMIT @limit OFFSET @offset`).all({ ...values, limit, offset }),
        total: db.prepare<[object], { count: number }>(`SELECT count(*) AS count ${source}`).get(values)!.count,
      };
    },
    /** Proposals that a person or the agent can still act on. */
    openProposals: (now: number, grantId?: string) => db.prepare<[Record<string, string | number | null>], { count: number; }>(`
      SELECT count(*) AS count FROM agent_proposals JOIN branches ON branches.id = branch_id
      WHERE ${open} AND expires_at > @now AND base_version = working_version AND (@grant IS NULL OR grant_id = @grant)
    `).get({ now, grant: grantId ?? null })!.count,
    sweep(now: number) {
      db.prepare("DELETE FROM agent_proposals WHERE created_at < ?").run(now - proposalAge);
      // The oldest go first, but never one that still waits for a person or the agent.
      db.prepare(`DELETE FROM agent_proposals WHERE id IN (
        SELECT id FROM (
          SELECT id, ${open} AND expires_at > @now AS waiting, row_number() OVER newest AS position, sum(bytes) OVER newest AS total
          FROM agent_proposals WINDOW newest AS (ORDER BY created_at DESC, id DESC ROWS UNBOUNDED PRECEDING)
        ) WHERE NOT waiting AND (position > @count OR total > @bytes)
      )`).run({ now, count: maxProposals, bytes: maxProposalBytes });
    },

    audit(entry: AuditEntry, now: number) {
      const { lastInsertRowid } = addAudit.run(now, entry.event, entry.outcome, entry.grantId ?? null, entry.grantLabel ?? null, entry.projectId ?? null, entry.branchId ?? null, entry.proposalId ?? null, (entry.detail ?? "").slice(0, 500));
      trimAudit.run(Number(lastInsertRowid) - maxAudit);
    },
    activity: (filter: { grantId?: string | undefined; branchId?: string | undefined; outcome?: "ok" | "failed" | undefined; before?: number | undefined }, limit: number) =>
      db.prepare<[Record<string, string | number | null>], AuditRow>(`
        SELECT * FROM agent_audit WHERE (@grant IS NULL OR grant_id = @grant) AND (@branch IS NULL OR branch_id = @branch)
          AND (@outcome IS NULL OR (@outcome = 'ok') = (outcome = 'ok')) AND (@before IS NULL OR id < @before)
        ORDER BY id DESC LIMIT @limit
      `).all({ grant: filter.grantId ?? null, branch: filter.branchId ?? null, outcome: filter.outcome ?? null, before: filter.before ?? null, limit }),
  };
}
export type AgentRepository = ReturnType<typeof agentRepository>;
