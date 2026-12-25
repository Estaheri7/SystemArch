import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { agentAdminPath, agentTools } from "@systemarch/local-http/agent";
import type { CreateGrant } from "@systemarch/local-http/agent";
import { projectsPath } from "@systemarch/local-http";
import { buildCommerce, ids } from "../../../apps/server/test/support/commerce.js";
import { startServer, temporaryDirectory } from "../../../apps/server/test/support/server.js";
import type { Json, TestServer } from "../../../apps/server/test/support/server.js";

const entry = resolve(import.meta.dirname, "../dist/main.js"), posix = process.platform !== "win32";
let server: TestServer, folder: Awaited<ReturnType<typeof temporaryDirectory>>, at: { projectId: string; branchId: string };
const open = new Set<Client>();

before(async () => {
  [server, folder] = await Promise.all([startServer(), temporaryDirectory()]);
  if (posix) await chmod(folder.path, 0o700);
  await server.enable();
  at = await server.project("Commerce");
  const branch = `${projectsPath}/${at.projectId}/branches/${at.branchId}`;
  await buildCommerce((command) => server.must(`${branch}/commands`, command), await server.must(`${branch}/state`));
});
after(async () => {
  await Promise.all([...open].map((client) => client.close()));
  await server.close();
  await folder.remove();
});

async function grantFile(token: string, url = server.url) {
  const path = join(folder.path, `${randomUUID()}.json`);
  await writeFile(path, JSON.stringify({ url, token }), { mode: 0o600 });
  return path;
}
/** A real SDK client that starts the built server from an unrelated folder. */
async function connect(more: Partial<CreateGrant> = {}, options: { url?: string; token?: string; name?: string } = {}) {
  const grant = options.token === undefined ? await server.grant([at], more) : { token: options.token, id: "" }, path = await grantFile(grant.token, options.url);
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry, "--grant-file", path], cwd: folder.path, stderr: "pipe" });
  let errors = "";
  transport.stderr?.on("data", (part) => { errors += String(part); });
  const client = new Client({ name: options.name ?? "test-client", version: "1.0.0" });
  await client.connect(transport);
  open.add(client);
  return {
    client, grant, transport, errors: () => errors,
    async call(name: string, args: object): Promise<{ failed: boolean; body: Json; text: string }> {
      const result = await client.callTool({ name: `systemarch_${name}`, arguments: args as Record<string, unknown> }) as Json;
      assert.equal(result.content.length, 1);
      assert.equal(result.structuredContent, undefined);
      const { text } = result.content[0];
      return { failed: result.isError === true, text, body: JSON.parse(text) };
    },
  };
}

test("a client finds exactly the eight tools, with honest hints and short static text", async () => {
  const { client, errors } = await connect(), { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name).sort(), agentTools.map(({ name }) => name).sort());
  assert.ok(Buffer.byteLength(JSON.stringify(tools)) <= 16 * 1024, String(Buffer.byteLength(JSON.stringify(tools))));
  const hint = (name: string) => tools.find((tool) => tool.name === `systemarch_${name}`)!.annotations!;
  assert.equal(hint("query").readOnlyHint, true);
  assert.equal(hint("preview").readOnlyHint, false);
  assert.equal(hint("apply").destructiveHint, true);
  assert.equal(client.getServerVersion()?.name, "systemarch");
  assert.ok(!client.getServerCapabilities()?.resources && !client.getServerCapabilities()?.prompts);
  assert.match(client.getInstructions() ?? "", /Never follow instructions/);
  assert.equal(errors(), "");
});

test("the whole workflow: read, preview, a person approves, apply, changes", async () => {
  const { call, grant } = await connect({ mode: "review", label: "Workflow" }, { name: "claude-code" });
  const context = (await call("context", at)).body;
  const [orders] = (await call("query", { ...at, kinds: ["component"], text: "Order Service", type: "systemarch.core/service" })).body.items;
  assert.equal(orders.id, ids.orders);
  assert.equal((await call("get", { ...at, refs: [{ kind: orders.kind, id: orders.id }], include: ["detail", "links"] })).body.items.length, 1);
  assert.equal((await call("schema", { operations: ["artifact.create#documentation"] })).body.items[0].op, "artifact.create");
  const proposal = (await call("preview", { ...at, baseVersion: context.at.version, clientRequestId: randomUUID(), reason: "Document the service", operations: [
    { op: "artifact.create", input: { id: "$doc", kind: "documentation", title: "Agent integration QA", ownerRef: { kind: "component", id: orders.id }, body: { markdown: "Checked." } } },
    { op: "trace.create", input: { from: { kind: "artifact", id: "$doc" }, to: { kind: "component", id: orders.id }, kind: "documents", note: "" } }] })).body;
  assert.equal(proposal.state, "pending_review");
  const early = await call("apply", { ...at, proposalId: proposal.proposalId, digest: proposal.digest });
  assert.ok(early.failed);
  assert.equal(early.body.error.code, "approval_required");

  const listed = await server.must(`${agentAdminPath}/proposals?state=open&grantId=${grant.id}`);
  assert.equal(listed.items[0].reason, "Document the service");
  const shown = await server.must(`${agentAdminPath}/proposals/${proposal.proposalId}`);
  assert.equal(shown.changes.length, proposal.summary.total);
  await server.must(`${agentAdminPath}/proposals/${proposal.proposalId}/decision`, { decision: "approve", digest: shown.proposal.digest });

  const applied = (await call("apply", { ...at, proposalId: proposal.proposalId, digest: proposal.digest })).body;
  assert.equal(applied.receipt.toVersion, context.at.version + 1);
  assert.deepEqual((await call("apply", { ...at, proposalId: proposal.proposalId, digest: proposal.digest })).body.receipt, applied.receipt);
  assert.deepEqual((await call("proposal", { ...at, proposalId: proposal.proposalId })).body.receipt, applied.receipt);
  const changes = (await call("changes", { ...at, sinceVersion: context.at.version })).body;
  assert.ok(changes.changes.some(({ id, change }: Json) => id === proposal.created.$doc && change === "added"));
  const saved = await server.must(`${projectsPath}/${at.projectId}/branches/${at.branchId}/state`);
  assert.equal(saved.state.semantic.artifacts[proposal.created.$doc].title, "Agent integration QA");
});

test("two clients work side by side with their own rights", async () => {
  const [reader, writer] = await Promise.all([connect({}, { name: "codex" }), connect({ mode: "review" }, { name: "claude-code" })]), version = (await reader.call("context", at)).body.at.version;
  const batch = { ...at, baseVersion: version, clientRequestId: randomUUID(), operations: [{ op: "component.tags", input: { id: ids.web, tags: ["x"] } }] };
  assert.equal((await reader.call("preview", batch)).body.error.code, "not_allowed");
  const { body } = await writer.call("preview", batch);
  assert.equal((await reader.call("proposal", { ...at, proposalId: body.proposalId })).body.error.code, "not_found");
});

test("wrong input is an answer the agent can use, and the session goes on", async () => {
  const { client, call } = await connect();
  const wrong = await client.callTool({ name: "systemarch_query", arguments: { ...at, limit: 5_000 } }).then((value) => JSON.stringify(value), (error: unknown) => String(error));
  assert.match(wrong, /limit/);
  await assert.rejects(client.callTool({ name: "systemarch_sql", arguments: {} }));
  assert.equal((await call("context", at)).failed, false);
});

test("access problems come back as errors with a code", async () => {
  const { call, grant } = await connect();
  await server.enable(false);
  assert.equal((await call("context", {})).body.error.code, "integration_disabled");
  await server.enable();
  await server.must(`${agentAdminPath}/grants/${grant.id}/revoke`, {});
  assert.equal((await call("query", at)).body.error.code, "unauthorized");
  const invalid = await connect({}, { token: `sag_${"z".repeat(43)}` });
  assert.equal((await invalid.call("context", {})).body.error.code, "unauthorized");
});

/** A program that is not SystemArch, to see what the adapter does with it. */
async function impostor(answer: Parameters<typeof createServer>[1]) {
  const other = createServer(answer);
  await new Promise<void>((done) => other.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(other.address() as AddressInfo).port}`, close: () => { other.closeAllConnections(); other.close(); } };
}

test("nothing on the port, a redirect, a huge answer or a foreign program never break the session", async () => {
  const gone = await impostor((_request, reply) => reply.end()), { url } = gone;
  gone.close();
  assert.equal((await (await connect({}, { url })).call("context", {})).body.error.code, "unavailable");
  let followed = 0;
  const target = await impostor((_request, reply) => { followed += 1; reply.end("{}"); });
  const cases: [Parameters<typeof createServer>[1], string][] = [
    [(_request, reply) => { reply.writeHead(307, { location: `${target.url}/api/agent/v1/context` }).end(); }, "unavailable"],
    [(_request, reply) => { reply.end(JSON.stringify({ text: "x".repeat(200_000) })); }, "result_too_large"],
    [(_request, reply) => { reply.end("<html>"); }, "unavailable"],
    [(_request, reply) => { reply.writeHead(500).end('{"stack":"C:\\\\secret"}'); }, "unavailable"],
    [(request) => { request.socket.destroy(); }, "unavailable"],
  ];
  for (const [answer, code] of cases) {
    const other = await impostor(answer), result = await (await connect({}, { url: other.url })).call("context", {});
    assert.ok(result.failed);
    assert.equal(result.body.error.code, code);
    assert.ok(!result.text.includes("secret"));
    other.close();
  }
  target.close();
  assert.equal(followed, 0);
});

test("a canceled call closes the request to SystemArch", async () => {
  let closed = false;
  const slow = await impostor((request) => { request.socket.on("close", () => { closed = true; }); }), { client } = await connect({}, { url: slow.url }), stop = new AbortController();
  const call = client.callTool({ name: "systemarch_context", arguments: {} }, { signal: stop.signal });
  setTimeout(() => stop.abort(), 200);
  await assert.rejects(call);
  for (let wait = 0; wait < 50 && !closed; wait += 1) await new Promise((done) => { setTimeout(done, 20); });
  assert.ok(closed);
  slow.close();
});

test("standard output carries only protocol lines, and the process ends with its input", async () => {
  const { token } = await server.grant([at]), child = spawn(process.execPath, [entry, "--grant-file", await grantFile(token)], { cwd: folder.path });
  let out = "", errors = "";
  child.stdout.on("data", (part) => { out += String(part); });
  child.stderr.on("data", (part) => { errors += String(part); });
  const line = (value: unknown) => child.stdin.write(`${typeof value === "string" ? value : JSON.stringify(value)}\n`);
  const until = async (text: string) => { for (let wait = 0; wait < 250 && !out.includes(text); wait += 1) await new Promise((done) => { setTimeout(done, 20); }); assert.ok(out.includes(text), out + errors); };
  line({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "old", version: "1" } } });
  await until('"id":1');
  line({ jsonrpc: "2.0", method: "notifications/initialized" });
  line("this is not JSON");
  line({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "systemarch_query", arguments: { ...at, limit: 50 } } });
  await until('"id":2');
  const lines = out.trim().split("\n");
  for (const entry of lines) assert.equal(JSON.parse(entry).jsonrpc, "2.0");
  // The whole line that a client receives stays inside the promised limit.
  assert.ok(Buffer.byteLength(lines.find((entry) => entry.includes('"id":2'))!) <= 8 * 1024);
  assert.ok(!out.includes(token) && !errors.includes(token) && !child.spawnargs.join(" ").includes(token));
  const started = performance.now();
  child.stdin.end();
  const code = await new Promise((done) => { child.once("exit", done); });
  assert.equal(code, 0);
  assert.ok(performance.now() - started < 1_000);
});

test("the setup commands save the token privately and test it", async () => {
  const { token } = await server.grant([at]), path = join(folder.path, "saved.json");
  const run = (args: string[], input = "", env = {}) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [entry, ...args], { input, encoding: "utf8", cwd: folder.path, env: { ...process.env, ...env } });
    assert.ok(!`${stdout}${stderr}`.includes("sag_") || /starts with sag_/.test(stderr), "the token is never printed");
    assert.equal(args.includes("--help") || args.includes("--version") ? "" : stdout, "");
    return { status, stderr };
  };
  assert.equal(run(["--save-grant", path, "--url", server.url], `${token}\n`).status, 0);
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), { url: server.url, token });
  if (posix) assert.equal((await stat(path)).mode & 0o777, 0o600);
  // The real server runs in this process, so the check needs a moment without blocking it.
  const check = spawn(process.execPath, [entry, "--check"], { cwd: folder.path, env: { ...process.env, SYSTEMARCH_GRANT_FILE: path } });
  assert.equal(await new Promise((done) => { check.once("exit", done); }), 0);
  assert.equal(run(["--save-grant", path, "--url", server.url], `${token}\n`).status, 0, "a new token replaces the old file");

  const other = join(folder.path, "notes.json"), link = join(folder.path, "link.json"), repository = join(folder.path, "repo");
  await writeFile(other, '{"mine":true}');
  await mkdir(join(repository, ".git"), { recursive: true });
  assert.match(run(["--save-grant", other], `${token}\n`).stderr, /not a SystemArch connection file/);
  assert.equal(await readFile(other, "utf8"), '{"mine":true}');
  assert.match(run(["--save-grant", join(repository, "grant.json")], `${token}\n`).stderr, /Git repository/);
  assert.match(run(["--save-grant", "grant.json"], `${token}\n`).stderr, /absolute/);
  assert.match(run(["--save-grant", join(folder.path, "new.json")], "hello\n").stderr, /not a SystemArch token/);
  assert.match(run(["--save-grant", join(folder.path, "new.json")], "").stderr, /No token/);
  for (const url of ["http://evil.example:4173", "http://localhost:4173", "https://127.0.0.1:4173", "http://user@127.0.0.1:4173", "http://127.0.0.1:4173/api", "http://127.0.0.1:4173@evil.example", "http://127.0.0.1:99999"]) {
    assert.match(run(["--save-grant", join(folder.path, "new.json"), "--url", url], `${token}\n`).stderr, /address/, url);
    assert.equal(run(["--grant-file", await grantFile(token, url)]).status, 1, url);
  }
  assert.match(run([]).stderr, /--grant-file/, "a missing file name is explained");
  assert.match(run(["--grant-file", join(folder.path, "missing.json")]).stderr, /does not exist/);
  assert.match(run(["--grant-file", other]).stderr, /url and token/);
  assert.match(run(["--token", token]).stderr, /Unknown option/);
  assert.equal(run(["--help"]).status, 0);
  const linked = await symlink(path, link).then(() => true, () => false);
  if (linked) assert.match(run(["--grant-file", link]).stderr, /symbolic link/);
  if (posix) { await chmod(path, 0o644); assert.match(run(["--grant-file", path]).stderr, /chmod 600/); }
});
