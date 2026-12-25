import type { AgentError, AgentErrorCode } from "@systemarch/local-http/agent";
import { ProjectProblem } from "../../infra/db/project-problem.js";

const statuses: Partial<Record<AgentErrorCode, number>> = {
  integration_disabled: 503, unavailable: 503, unauthorized: 401, not_allowed: 403, context_not_found: 404, not_found: 404,
  stale_version: 409, stale_cursor: 409, stale_proposal: 409, approval_required: 409, proposal_denied: 409, proposal_expired: 409,
  digest_mismatch: 409, idempotency_mismatch: 409, too_many_proposals: 429, proposal_too_large: 413, result_too_large: 413,
  input_too_large: 413, rate_limited: 429, busy: 503, timeout: 503, internal_error: 500,
};

/** An error an agent can act on. It never carries a stack trace, SQL, a path or a token. */
export class AgentProblem extends Error {
  readonly body: AgentError;
  readonly status: number;
  constructor(code: AgentErrorCode, message: string, more: Pick<AgentError, "hint" | "operation" | "currentVersion"> = {}) {
    super(message);
    this.body = { code, message: message.slice(0, 1_000), ...more };
    this.status = statuses[code] ?? 422;
  }
}

/** Turns any failure into an error that is safe to send. */
export function toAgentProblem(error: unknown): AgentProblem {
  if (error instanceof AgentProblem) return error;
  if (error instanceof ProjectProblem) {
    if (error.code === "working_version_conflict") return new AgentProblem("stale_version", "The branch changed.", { hint: "Read the changes and preview again." });
    if (error.status === 404) return new AgentProblem("context_not_found", "This project and branch are not available to this connection.");
    if (error.status < 500) return new AgentProblem("invalid_operation", error.message);
  }
  if (error instanceof Error && "code" in error && typeof error.code === "string" && error.code.startsWith("SQLITE_BUSY")) {
    return new AgentProblem("busy", "Local storage is busy.", { hint: "Wait a moment, then retry." });
  }
  return new AgentProblem("internal_error", "SystemArch could not complete this request.");
}

/** Bounds the work of one request. Everything before a commit stops here when it takes too long or the client is gone. */
export class Deadline {
  private readonly end: number;
  constructor(milliseconds = 10_000, private readonly canceled: () => boolean = () => false) { this.end = performance.now() + milliseconds; }
  check() {
    if (this.canceled()) throw new AgentProblem("timeout", "The client closed the request before it finished.");
    if (performance.now() > this.end) throw new AgentProblem("timeout", "This request took too long.", { hint: "Ask for less at a time." });
  }
}
