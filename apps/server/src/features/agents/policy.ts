import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { agentLimits, agentTokenPattern } from "@systemarch/local-http/agent";
import type { AgentGrant, CreateGrant, GrantMode } from "@systemarch/local-http/agent";
import type { AgentRepository, GrantRow } from "../../infra/db/agents.js";
import { ProjectProblem } from "../../infra/db/project-problem.js";
import { AgentProblem } from "./problem.js";

/** Changes whenever the meaning of an approval changes, which makes earlier approvals stale. */
export const agentPolicyVersion = 2;

export interface Caller { id: string; label: string; mode: GrantMode; generation: number }
export interface Context { projectId: string; branchId: string }

const hashToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");
const newToken = () => `sag_${randomBytes(32).toString("base64url")}`;

export function grantStatus(row: GrantRow, now: number): AgentGrant["status"] {
  return row.revoked_at !== null ? "revoked" : row.expires_at <= now ? "expired" : "active";
}

/** The one place that decides what a connection may do. Every read, preview and apply asks here, also inside the write transaction. */
export function agentPolicy(agents: AgentRepository, clock: () => number) {
  const windows = new Map<string, { start: number; count: number }>(), active = new Map<string, number>();

  function limited(key: string, perMinute: number) {
    const now = clock(), window = windows.get(key);
    if (!window || now - window.start >= 60_000) {
      if (windows.size > 500) for (const [name, entry] of windows) if (now - entry.start >= 60_000) windows.delete(name);
      windows.set(key, { start: now, count: 1 });
      return false;
    }
    window.count += 1;
    return window.count > perMinute;
  }

  function requireEnabled() {
    if (!agents.enabled()) throw new AgentProblem("integration_disabled", "External agents are turned off in SystemArch.", { hint: "A person can turn them on in Settings, External agents." });
  }

  function requireActive(row: GrantRow | undefined, generation?: number): GrantRow {
    if (!row || grantStatus(row, clock()) !== "active" || (generation !== undefined && row.generation !== generation)) {
      throw new AgentProblem("unauthorized", "This connection is not valid.", { hint: "It may be revoked, expired or replaced. Create a new one in SystemArch." });
    }
    return row;
  }

  function describe(row: GrantRow): AgentGrant {
    return {
      id: row.id, label: row.label, mode: row.mode, generation: row.generation, status: grantStatus(row, clock()),
      contexts: agents.contexts(row.id).map((entry) => ({ projectId: entry.project_id, branchId: entry.branch_id, projectName: entry.project_name, branchName: entry.branch_name })),
      createdAt: row.created_at, expiresAt: row.expires_at, revokedAt: row.revoked_at, lastUsedAt: row.last_used_at,
    };
  }

  function requireGrant(id: string) {
    const row = agents.grant(id);
    if (!row) throw new ProjectProblem(404, "connection_not_found", "This connection no longer exists.");
    return row;
  }

  return {
    requireEnabled,
    /** Finds the connection for a bearer header. The enabled state is checked first, so a turned-off gateway reveals nothing. */
    authenticate(header: string | undefined): Caller {
      requireEnabled();
      const token = header?.startsWith("Bearer ") ? header.slice(7) : "";
      const hash = hashToken(token), row = agentTokenPattern.test(token) ? agents.grantByHash(hash) : undefined;
      const valid = row !== undefined && timingSafeEqual(Buffer.from(row.token_hash, "hex"), Buffer.from(hash, "hex")) && grantStatus(row, clock()) === "active";
      if (!valid) {
        if (limited("failed", 60)) throw new AgentProblem("rate_limited", "Too many failed attempts. Wait a minute.");
        // One entry a minute is enough to notice a client that keeps using an old token.
        if (row && !limited(`audit:${row.id}`, 1)) agents.audit({ event: "connect", outcome: grantStatus(row, clock()), grantId: row.id, grantLabel: row.label }, clock());
      }
      const { id, label, mode, generation, last_used_at } = requireActive(valid ? row : undefined);
      // Only a note for the person. A busy database must not turn a read into an error.
      if (last_used_at === null || clock() - last_used_at > 30_000) try { agents.used(id, clock()); } catch { /* The next request writes it. */ }
      return { id, label, mode, generation };
    },
    /** Reads the connection again. The token was checked before the body arrived, and much can happen until then. */
    requireCurrent(caller: Caller) {
      requireEnabled();
      requireActive(agents.grant(caller.id), caller.generation);
    },
    /** Reads the connection again and checks the branch, whatever was true when the request started. */
    authorize(caller: Caller, { projectId, branchId }: Context, write = false): Caller {
      requireEnabled();
      const row = requireActive(agents.grant(caller.id), caller.generation);
      // The same answer for a missing branch and for one that belongs to somebody else.
      if (!agents.hasContext(row.id, projectId, branchId)) throw new AgentProblem("context_not_found", "This project and branch are not available to this connection.", { hint: "Use systemarch_context to list the choices." });
      if (write && row.mode === "read") throw new AgentProblem("not_allowed", "This connection can only read.", { hint: "A person can create a connection with review access in SystemArch." });
      return { id: row.id, label: row.label, mode: row.mode, generation: row.generation };
    },
    limit(caller: Caller, preview: boolean) {
      if (limited(`all:${caller.id}`, agentLimits.requestsPerMinute) || (preview && limited(`preview:${caller.id}`, agentLimits.previewsPerMinute))) {
        throw new AgentProblem("rate_limited", "This connection sent too many requests.", { hint: "Wait a minute." });
      }
    },
    enter(caller: Caller) {
      const count = active.get(caller.id) ?? 0;
      if (count >= agentLimits.concurrentRequests) throw new AgentProblem("rate_limited", "This connection has too many requests in progress.", { hint: "Send one request at a time." });
      active.set(caller.id, count + 1);
      let left = false;
      return () => {
        if (left) return;
        left = true;
        const remaining = (active.get(caller.id) ?? 1) - 1;
        if (remaining > 0) active.set(caller.id, remaining); else active.delete(caller.id);
      };
    },

    list: () => agents.grants().map(describe),
    /** The working connection of a token that a settings file on this computer names. It counts as no request. */
    find(token: string): AgentGrant | undefined {
      const row = agentTokenPattern.test(token) ? agents.grantByHash(hashToken(token)) : undefined;
      return row && grantStatus(row, clock()) === "active" ? describe(row) : undefined;
    },
    create(input: Required<Pick<CreateGrant, "label" | "contexts">> & { mode: GrantMode; expiresInDays: number }) {
      return agents.transact(() => {
        if (agents.grants().filter((row) => grantStatus(row, clock()) === "active").length >= agentLimits.grants) throw new ProjectProblem(409, "connection_limit", `SystemArch keeps up to ${agentLimits.grants} active connections. Revoke one first.`);
        const token = newToken(), id = randomUUID(), now = clock();
        agents.addGrant({ id, label: input.label, token_hash: hashToken(token), mode: input.mode, created_at: now, expires_at: now + input.expiresInDays * 86_400_000 }, input.contexts);
        agents.audit({ event: "connection.create", outcome: "ok", grantId: id, grantLabel: input.label, detail: `${input.mode}, ${input.contexts.length} branch(es), ${input.expiresInDays} days` }, now);
        return { grant: describe(requireGrant(id)), token };
      });
    },
    rotate(id: string) {
      return agents.transact(() => {
        const row = requireGrant(id), now = clock();
        if (grantStatus(row, now) !== "active") throw new ProjectProblem(409, "connection_inactive", "Only an active connection can get a new token.");
        const token = newToken();
        agents.rotate(id, hashToken(token));
        const denied = agents.denyOpen(id, "The connection got a new token.", now);
        agents.audit({ event: "connection.rotate", outcome: "ok", grantId: id, grantLabel: row.label, detail: `${denied} open proposal(s) denied` }, now);
        return { grant: describe(requireGrant(id)), token };
      });
    },
    revoke(id: string) {
      return agents.transact(() => {
        const row = requireGrant(id), now = clock();
        if (row.revoked_at === null) {
          agents.revoke(id, now);
          const denied = agents.denyOpen(id, "The connection was revoked.", now);
          agents.audit({ event: "connection.revoke", outcome: "ok", grantId: id, grantLabel: row.label, detail: `${denied} open proposal(s) denied` }, now);
        }
        return describe(requireGrant(id));
      });
    },
  };
}
export type AgentPolicy = ReturnType<typeof agentPolicy>;
