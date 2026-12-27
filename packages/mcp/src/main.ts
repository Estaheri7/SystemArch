#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { callGateway } from "./gateway.js";
import { readGrant, saveGrant, SetupError } from "./grant-file.js";
import { createMcpServer } from "./server.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
const help = `SystemArch MCP server ${version}

Start it from an MCP client:
  node main.js --grant-file <absolute path>

Set it up:
  --save-grant <absolute path> [--url http://127.0.0.1:4173]
      Ask for the token without showing it, and save it for you only.
  --check --grant-file <absolute path>
      Test the connection.

SYSTEMARCH_GRANT_FILE can name the file instead of --grant-file.
Never put the token itself in a command, a client configuration or a chat.
`;

/** Standard output belongs to the protocol, so messages for people go to standard error. */
const say = (text: string) => { process.stderr.write(`${text}\n`); };

function askToken(): Promise<string> {
  const terminal = process.stdin.isTTY === true;
  if (terminal) process.stderr.write("Paste the token (it stays hidden) and press Enter: ");
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() }), lines = createInterface({ input: process.stdin, output: silent, terminal });
  return new Promise((resolve, reject) => {
    lines.once("line", (line) => { resolve(line.trim()); lines.close(); });
    lines.once("close", () => { if (terminal) say(""); reject(new SetupError("No token was entered.")); });
    lines.once("SIGINT", () => lines.close());
  });
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { "grant-file": { type: "string" }, "save-grant": { type: "string" }, url: { type: "string" }, check: { type: "boolean" }, help: { type: "boolean" }, version: { type: "boolean" } },
  });
  if (values.help) { process.stdout.write(help); return; }
  if (values.version) { process.stdout.write(`${version}\n`); return; }
  if (values["save-grant"] !== undefined) {
    await saveGrant(values["save-grant"], values.url ?? "http://127.0.0.1:4173", await askToken());
    say("Saved. Now test it with --check --grant-file and the same path.");
    return;
  }
  const path = values["grant-file"] ?? process.env.SYSTEMARCH_GRANT_FILE;
  if (path === undefined) throw new SetupError("Name the connection file with --grant-file. Use --help for the setup.");
  const grant = await readGrant(path);
  if (values.check) {
    const { ok, text } = await callGateway(grant, "context", {}, new AbortController().signal);
    if (!ok) { const { error } = JSON.parse(text) as { error: { message: string; hint?: string } }; throw new SetupError([error.message, error.hint].filter(Boolean).join(" ")); }
    say("The connection works.");
    return;
  }
  // Clients end a server by closing its input. Leave at once, so that none stays behind.
  const leave = () => { process.exit(0); };
  process.stdin.once("end", leave).once("close", leave);
  process.once("SIGINT", leave).once("SIGTERM", leave);
  process.stdout.on("error", leave);
  serveStdio(() => createMcpServer(grant, version), { onerror: (error) => say(`SystemArch MCP: ${error.name}`) });
  // One small request, so that SystemArch can show the person that the agent has arrived. A failure shows up with the first real call.
  void callGateway(grant, "context", {}, new AbortController().signal, 5_000);
}

main().catch((error: unknown) => {
  const usage = error instanceof Error && "code" in error && typeof error.code === "string" && error.code.startsWith("ERR_PARSE_ARGS");
  say(`Error: ${error instanceof SetupError ? error.message : usage ? "Unknown option. Use --help." : "The server could not start."}`);
  process.exitCode = 1;
});
