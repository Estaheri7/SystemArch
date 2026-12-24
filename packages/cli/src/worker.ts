import { parentPort, workerData } from "node:worker_threads";
import { InterchangeError } from "@systemarch/interchange";
import { runCommand } from "./commands.js";
import type { Outcome } from "./commands.js";
import { UsageError } from "./options.js";
import type { Invocation } from "./options.js";

export type Reply = { ok: true; outcome: Outcome } | { ok: false; code: 2 | 3; error: string; message: string };

const { invocation, version } = workerData as { invocation: Invocation; version: string };
let reply: Reply;
try { reply = { ok: true, outcome: await runCommand(invocation, version) }; } catch (error) {
  if (error instanceof UsageError) reply = { ok: false, code: 2, error: "invalid_arguments", message: error.message };
  else if (error instanceof InterchangeError) reply = { ok: false, code: 2, error: error.code, message: error.message };
  else reply = { ok: false, code: 3, error: "internal_error", message: `The command stopped because of an internal error. ${error instanceof Error ? error.message : ""}`.trim() };
}
parentPort?.postMessage(reply);
