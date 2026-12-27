import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { agentAdminPath, agentPath } from "@systemarch/local-http/agent";
import { projectsPath } from "@systemarch/local-http";
import Database from "better-sqlite3";
import { migrateDatabase } from "../src/infra/db/migrations.js";
import { openStorage } from "../src/infra/db/storage.js";
import { errorOf, send, startServer, temporaryDirectory, workspaceRoot } from "./support/server.js";
import type { TestServer } from "./support/server.js";

let server: TestServer;
before(async () => { server = await startServer(); });
after(() => server.close());

const raw = async (headers: Record<string, string>, body = "{}", method = "POST", path = `${agentPath}/context`) => {
  const answer = await send(server.port, path, headers, body, method);
  return { status: answer.status, text: JSON.stringify(answer.body) ?? "" };
};

test("a new installation has the integration off and answers nothing", async () => {
  const overview = await server.must(agentAdminPath);
  assert.equal(overview.enabled, false);
  assert.deepEqual(overview.grants, []);
  const answer = await server.agent(`sag_${"a".repeat(43)}`, "context", {});
  assert.equal(answer.status, 503);
  assert.equal(errorOf(answer).code, "integration_disabled");
});

test("tokens: valid, wrong, missing, rotated, revoked", async () => {
  await server.enable();
  const context = await server.project("Tokens"), { token, id } = await server.grant([context]);
  assert.match(token, /^sag_[A-Za-z0-9_-]{43}$/);
  assert.equal((await server.agent(token, "context", {})).status, 200);
  for (const bad of ["", "x", `sag_${"b".repeat(43)}`, `${token}x`]) assert.equal(errorOf(await server.agent(bad, "context", {})).code, "unauthorized");
  const missing = await raw({ host: server.host, "content-type": "application/json" });
  assert.equal(missing.status, 401);

  const rotated = await server.must(`${agentAdminPath}/grants/${id}/rotate`, {});
  assert.equal(rotated.grant.generation, 2);
  assert.equal((await server.agent(token, "context", {})).status, 401);
  assert.equal((await server.agent(rotated.token, "context", {})).status, 200);
  await server.must(`${agentAdminPath}/grants/${id}/revoke`, {});
  assert.equal(errorOf(await server.agent(rotated.token, "context", {})).code, "unauthorized");
  assert.equal((await server.web(`${agentAdminPath}/grants/${id}/rotate`, {})).status, 409);
});

test("hostile browser and network requests are refused before anything else", async () => {
  const { token } = await server.grant([await server.project("Origins")]), good = { host: server.host, authorization: `Bearer ${token}`, "content-type": "application/json" };
  assert.equal((await raw(good)).status, 200);
  for (const extra of [{ origin: "https://evil.example" }, { origin: server.url }, { origin: "null" }, { "sec-fetch-site": "same-origin" }, { "sec-fetch-mode": "no-cors" }] as Record<string, string>[]) {
    assert.equal((await raw({ ...good, ...extra })).status, 403, JSON.stringify(extra));
  }
  // DNS rebinding reaches the socket, but with the attacker's name.
  for (const host of ["evil.example", `localhost:${server.port}`, `127.0.0.1:${server.port + 1}`]) assert.equal((await raw({ ...good, host })).status, 403, host);
  // A forwarded header is never a reason to trust a request.
  assert.equal((await raw({ ...good, host: "evil.example", "x-forwarded-host": server.host, "x-forwarded-for": "127.0.0.1" })).status, 403);
  const preflight = await raw({ host: server.host, origin: "https://evil.example", "access-control-request-method": "POST" }, "", "OPTIONS");
  assert.ok(preflight.status >= 400);
  assert.ok(!preflight.text.includes("access-control-allow"));
});

test("an agent token opens no administration, project or model route", async () => {
  const context = await server.project("Admin"), { token, id } = await server.grant([context], { mode: "review" }), authorization = `Bearer ${token}`;
  const paths: [string, string][] = [
    ["GET", agentAdminPath], ["PATCH", agentAdminPath], ["POST", `${agentAdminPath}/grants`], ["POST", `${agentAdminPath}/grants/${id}/rotate`], ["GET", `${agentAdminPath}/proposals`], ["GET", `${agentAdminPath}/activity`],
    ["GET", projectsPath], ["GET", `${projectsPath}/${context.projectId}/branches/${context.branchId}/state`], ["POST", `${projectsPath}/${context.projectId}/branches/${context.branchId}/commands`],
  ];
  for (const [method, path] of paths) assert.equal((await raw({ host: server.host, authorization, "content-type": "application/json" }, method === "GET" ? "" : "{}", method, path)).status, 403, `${method} ${path}`);
  // Without the session of the web app, administration is closed as well.
  for (const headers of [{ origin: server.url }, { origin: "https://evil.example" }] as Record<string, string>[]) {
    assert.equal((await raw({ host: server.host, "content-type": "application/json", ...headers }, '{"enabled":true}', "PATCH", agentAdminPath)).status, 403);
  }
});

test("a connection sees its own branches only", async () => {
  const mine = await server.project("Mine"), other = await server.project("Secret plan"), { token } = await server.grant([mine]);
  const context = await server.agent(token, "context", {});
  assert.ok(!JSON.stringify(context.body).includes("Secret plan"));
  const missing = { projectId: "00000000-0000-4000-8000-00000000dead", branchId: "00000000-0000-4000-8000-00000000beef" };
  const answers = await Promise.all([other, { projectId: mine.projectId, branchId: other.branchId }, { projectId: other.projectId, branchId: mine.branchId }, missing].map((place) => server.agent(token, "query", place)));
  // The answer for a hidden branch equals the one for a branch that does not exist.
  for (const answer of answers) assert.deepEqual(answer.body, answers.at(-1)!.body);
  assert.equal(errorOf(answers[0]!).code, "context_not_found");
});

test("requests have to be small, valid JSON", async () => {
  const context = await server.project("Bodies"), { token } = await server.grant([context], { mode: "review" });
  assert.equal(errorOf(await server.agent(token, "query", "{broken")).code, "invalid_input");
  assert.equal(errorOf(await server.agent(token, "query", {}, { "content-type": "text/plain" })).code, "invalid_input");
  assert.equal(errorOf(await server.agent(token, "query", { ...context, text: "x".repeat(40_000) })).code, "input_too_large");
  const large = { ...context, baseVersion: 0, clientRequestId: "large-one", operations: [{ op: "scope.update", input: { name: "x".repeat(140_000) } }] };
  assert.equal(errorOf(await server.agent(token, "preview", large)).code, "input_too_large");
  assert.equal((await raw({ host: server.host, authorization: `Bearer ${token}` }, "", "GET")).status, 403);
  const unknown = errorOf(await server.agent(token, "query", { ...context, sql: "DROP TABLE" }));
  assert.equal(unknown.code, "invalid_input");
});

test("too many requests are refused, and other connections keep working", async () => {
  const context = await server.project("Rate"), [busy, calm] = [await server.grant([context]), await server.grant([context])];
  let refused = 0;
  for (let round = 0; round < 25; round += 1) {
    const answers = await Promise.all(Array.from({ length: 10 }, () => server.agent(busy.token, "context", {})));
    refused += answers.filter(({ status }) => status === 429).length;
  }
  assert.ok(refused > 0);
  assert.equal((await server.agent(calm.token, "context", {})).status, 200);
});

test("tokens are stored as hashes only and survive a restart", async () => {
  const own = await temporaryDirectory();
  let first = await startServer({ dataDirectory: own.path });
  await first.enable();
  const context = await first.project("Restart"), { token } = await first.grant([context]);
  await first.agent(token, "context", {});
  const activity = JSON.stringify(await first.must(`${agentAdminPath}/activity`)), overview = JSON.stringify(await first.must(agentAdminPath));
  const backup = await first.web(`${projectsPath}/${context.projectId}/branches/${context.branchId}/state`);
  for (const text of [activity, overview, JSON.stringify(backup.body)]) assert.ok(!text.includes(token) && !text.includes("sag_"));
  await first.close();
  for (const name of await readdir(own.path, { recursive: true, withFileTypes: true })) {
    if (name.isFile()) assert.ok(!(await readFile(join(name.parentPath, name.name))).includes(token), name.name);
  }
  first = await startServer({ dataDirectory: own.path });
  assert.equal((await first.agent(token, "context", {})).status, 200);
  assert.equal((await first.must(agentAdminPath)).enabled, true);
  await first.enable(false);
  assert.equal((await first.agent(token, "context", {})).status, 503);
  await first.close();
  await own.remove();
});

test("the migration from version 7 is backed up and keeps every row", async () => {
  const own = await temporaryDirectory();
  // Build a database as the previous release left it: the first seven migrations and real content.
  const storage = await openStorage(workspaceRoot, own.path, "0.1.0"), project = storage.repository.create("Kept", "Old text");
  const [branch] = storage.repository.branches(project.id);
  storage.close();
  const file = (await readdir(own.path)).find((name) => name.endsWith(".sqlite"))!, path = join(own.path, file), old = new Database(path);
  const added = ["import_jobs", "agent_audit", "agent_proposals", "agent_grant_contexts", "agent_grants", "agent_settings", "branch_changes"];
  for (const table of added) old.exec(`DROP TABLE ${table}`);
  old.exec("DELETE FROM schema_migrations WHERE version >= 8");
  old.pragma("user_version = 7");
  const tables = old.prepare<[], { name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'").all().map(({ name }) => name);
  const rows = () => tables.map((name) => [name, old.prepare(`SELECT * FROM "${name}"`).all()]);
  const before = rows();
  await migrateDatabase(old, path, own.path);
  assert.equal(old.pragma("user_version", { simple: true }), 9);
  assert.deepEqual(rows(), before);
  assert.equal(old.prepare<[], { enabled: number }>("SELECT enabled FROM agent_settings").get()?.enabled, 0);
  old.close();
  assert.equal((await readdir(join(own.path, "backups"))).filter((name) => name.startsWith("before-v8-")).length, 1);
  const reopened = await openStorage(workspaceRoot, own.path, "0.1.0");
  assert.equal(reopened.repository.get(project.id).name, "Kept");
  assert.equal(reopened.repository.readState(project.id, branch!.id).workingVersion, 0);
  reopened.close();
  await own.remove();
});

test("the web app's own requests still work", async () => {
  const context = await server.project("Normal"), path = `${projectsPath}/${context.projectId}/branches/${context.branchId}`;
  assert.equal((await server.must(`${path}/version`)).workingVersion, 0);
  assert.equal((await server.must(`${path}/state`)).workingVersion, 0);
  assert.equal((await raw({ host: server.host, "content-type": "application/json", origin: "https://evil.example" }, '{"name":"x"}', "POST", projectsPath)).status, 403);
});
