#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { parseInvocation, UsageError } from "./options.js";
import type { Invocation } from "./options.js";
import { writeOutput } from "./output.js";
import type { Reply } from "./worker.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

/** Each command runs in a worker, so a slow or very large model can always be stopped. */
function run(invocation: Invocation): Promise<Reply> {
  return new Promise((resolve) => {
    const worker = new Worker(new URL("./worker.js", import.meta.url), { workerData: { invocation, version }, resourceLimits: { maxOldGenerationSizeMb: 2_048 } });
    const settle = (reply: Reply) => { clearTimeout(timer); resolve(reply); void worker.terminate(); };
    const stop = (error: string, message: string) => settle({ ok: false, code: 3, error, message });
    const timer = setTimeout(() => stop("timeout", `Stopped after ${invocation.timeout} seconds. Use --timeout to allow more time.`), invocation.timeout * 1_000);
    worker.once("message", settle);
    worker.once("error", (error: unknown) => stop("internal_error", `The command stopped. ${error instanceof Error ? error.message : ""}`.trim()));
    worker.once("exit", () => stop("internal_error", "The command ended without a result."));
  });
}

// Names come from the file, so control characters must not reach the terminal.
const plain = (text: string) => text.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ");
const print = (stream: NodeJS.WriteStream, text: string) => { if (text) stream.write(`${text}\n`); };

async function main(args: string[]): Promise<number> {
  const json = args.includes("--json");
  const fail = (code: 2 | 3, error: string, message: string) => {
    print(process.stderr, json ? JSON.stringify({ error: { code: error, message } }) : `Error: ${plain(message)}`);
    return code;
  };
  try {
    if (args[0] === "--version") { print(process.stdout, version); return 0; }
    const invocation = parseInvocation(args);
    if (typeof invocation === "string") { print(process.stdout, invocation); return 0; }
    const reply = await run(invocation);
    if (!reply.ok) return fail(reply.code, reply.error, reply.message);
    const { code, data, lines, notes = [], file } = reply.outcome;
    if (file) await writeOutput(file.path, file.bytes, file.force);
    if (json) print(process.stdout, JSON.stringify({ outputVersion: 1, command: invocation.command, exitCode: code, data }));
    else {
      print(process.stderr, plain(notes.join("\n")));
      print(process.stdout, plain(lines.join("\n")));
    }
    return code;
  } catch (error) {
    return error instanceof UsageError ? fail(2, "invalid_arguments", error.message) : fail(3, "internal_error", error instanceof Error ? error.message : "The command failed.");
  }
}

// A closed pipe, such as “| head”, is not a failure.
process.stdout.on("error", (error: NodeJS.ErrnoException) => { if (error.code !== "EPIPE") throw error; });
process.exitCode = await main(process.argv.slice(2));
