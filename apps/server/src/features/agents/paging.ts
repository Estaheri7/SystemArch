import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { canonicalJson } from "@systemarch/domain";
import { agentLimits, framedBytes } from "@systemarch/local-http/agent";
import type { Caller, Context } from "./policy.js";
import { AgentProblem } from "./problem.js";

export const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/**
 * Cursors belong to one connection, query and model version. The key lives in memory only, so a restart ends them.
 * Every mismatch gives the same answer, because a cursor says nothing about what exists.
 */
export function cursorSigner(clock: () => number) {
  const key = randomBytes(32);
  const sign = (caller: Caller, scope: string, offset: number, expires: number) =>
    createHmac("sha256", key).update(JSON.stringify([caller.id, caller.generation, scope, offset, expires])).digest("base64url").slice(0, 32);
  return {
    scope: (tool: string, context: Partial<Context>, version: number, query: unknown) => sha256(canonicalJson([tool, context.projectId ?? "", context.branchId ?? "", version, query ?? null])),
    issue(caller: Caller, scope: string, offset: number) {
      const expires = Math.floor(clock() / 1000) + agentLimits.cursorMinutes * 60;
      return `${offset.toString(36)}.${expires.toString(36)}.${sign(caller, scope, offset, expires)}`;
    },
    read(caller: Caller, scope: string, cursor: string | undefined): number {
      if (cursor === undefined) return 0;
      const parts = cursor.split("."), [offset, expires] = [parseInt(parts[0] ?? "", 36), parseInt(parts[1] ?? "", 36)];
      const expected = Buffer.from(sign(caller, scope, offset, expires)), given = Buffer.from(parts[2] ?? "");
      if (parts.length !== 3 || !Number.isSafeInteger(offset) || !Number.isSafeInteger(expires) || expected.length !== given.length || !timingSafeEqual(expected, given) || expires * 1000 < clock()) {
        throw new AgentProblem("stale_cursor", "This cursor no longer matches.", { hint: "The model or the arguments changed, or it expired. Start again without a cursor." });
      }
      return offset;
    },
  };
}
export type CursorSigner = ReturnType<typeof cursorSigner>;

const cursorRoom = 80;
const inner = (json: string) => framedBytes(json) - framedBytes("");
export const budgetOf = (input: { maxBytes?: number | undefined }) => input.maxBytes ?? agentLimits.defaultBytes;
export const jsonFits = (value: unknown, budget: number) => framedBytes(JSON.stringify(value)) <= budget;

export function tooLarge(what: string, hint: string) {
  return new AgentProblem("result_too_large", `${what} does not fit in this result.`, { hint });
}

/** Takes items in order until the limit or the byte budget is reached. A single item that cannot fit is an error, never a silent gap. */
export function fitItems<T>(base: object, key: string, items: readonly T[], budget: number, limit: number, describe: (item: T) => unknown, hint: string) {
  const picked: unknown[] = [];
  let size = framedBytes(JSON.stringify({ ...base, [key]: [] })) + cursorRoom;
  for (const item of items.slice(0, limit)) {
    const value = describe(item), next = size + inner(JSON.stringify(value)) + 1;
    if (next > budget) {
      if (!picked.length) throw tooLarge("The next item", hint);
      break;
    }
    size = next;
    picked.push(value);
  }
  return picked;
}

/** One page of a long text, cut between characters. Offsets count UTF-8 bytes. */
export function textPage(value: string, offset: number, wrap: (page: object) => object, budget: number) {
  const bytes = Buffer.from(value, "utf8");
  const boundary = (position: number) => position >= bytes.length || (bytes[position]! & 0xc0) !== 0x80;
  if (offset > bytes.length || !boundary(offset)) throw new AgentProblem("invalid_input", "This offset is not the start of a character.", { hint: "Use the `next` value from the page before." });
  for (let length = Math.min(bytes.length - offset, budget); ; length = Math.floor(length * 0.8)) {
    let end = offset + length;
    while (end > offset && !boundary(end)) end -= 1;
    const result = wrap({ offset, bytes: bytes.length, text: bytes.toString("utf8", offset, end), ...(end < bytes.length && { next: end }) });
    if (jsonFits(result, budget) && (end > offset || offset === bytes.length)) return result;
    if (length < 4) throw tooLarge("This text", "Raise maxBytes.");
  }
}
