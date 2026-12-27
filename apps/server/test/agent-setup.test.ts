import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { agentAdminPath } from "@systemarch/local-http/agent";
import { agentConfigs } from "../src/features/agents/agent-config.js";
import { startServer, temporaryDirectory } from "./support/server.js";

const setup = `${agentAdminPath}/setup`;
const existing = '# mine\r\nmodel = "x"\r\n\r\n[mcp_servers.other]\r\ncommand = "other"\r\n\r\n# about the next one\r\n[profiles.work]\r\nmodel = "y"\r\n';

async function write(home: string, path: string, text: string) {
  await mkdir(join(home, path, ".."), { recursive: true });
  await writeFile(join(home, path), text);
}

test("only SystemArch's own entry changes in the settings of Codex", async () => {
  const own = await temporaryDirectory();
  try {
    const configs = agentConfigs(own.path), file = join(own.path, ".codex", "config.toml");
    await write(own.path, ".codex/config.toml", existing);
    const connect = async () => (await configs.prepare("codex", "C:\\app\\main.js"))("http://127.0.0.1:4173", "sag_token");

    await connect();
    const added = await readFile(file, "utf8");
    assert.ok(added.startsWith(existing.trimEnd()), added);
    assert.match(added, /\r\n\[mcp_servers\.systemarch\]\r\ncommand = "node"\r\nargs = \[\r\n {2}"C:\\\\app\\\\main\.js",/);
    assert.equal(await readFile(`${file}.before-systemarch`, "utf8"), existing);
    assert.equal(await configs.token("codex"), "sag_token");

    await connect();
    assert.equal(await readFile(file, "utf8"), added, "connecting again adds no second entry");

    await writeFile(file, `${added}\r\n[mcp_servers.systemarch.env]\r\nA = "1"\r\n`);
    await configs.remove("codex");
    assert.equal((await readFile(file, "utf8")).trim(), existing.trim());
    assert.ok(!existsSync(configs.tokenFile("codex")));

    // An entry written another way would be defined twice, so nothing changes.
    const inline = 'mcp_servers = { other = { command = "x" } }\n';
    await writeFile(file, inline);
    await assert.rejects(connect(), /cannot change this settings file/);
    assert.equal(await readFile(file, "utf8"), inline);
    assert.ok(!existsSync(configs.tokenFile("codex")));
  } finally { await own.remove(); }
});

test("one request connects an agent, and one removes it", async () => {
  const server = await startServer();
  try {
    const home = join(server.dataDirectory, "home"), project = await server.project("Mine");
    await write(home, ".claude.json", JSON.stringify({ theme: "dark", mcpServers: { other: { command: "other" } } }));
    const before = await server.must(setup);
    assert.deepEqual(before.map((entry: any) => [entry.agent, entry.found, entry.connection]), [["codex", false, null], ["claude", true, null]]);

    const claude = await server.must(`${setup}/claude`, { projects: true });
    assert.equal(claude.connection.lastUsedAt, null);
    const config = JSON.parse(await readFile(join(home, ".claude.json"), "utf8"));
    assert.equal(config.theme, "dark");
    assert.deepEqual(Object.keys(config.mcpServers), ["other", "systemarch"]);
    const tokenFile = config.mcpServers.systemarch.args.at(-1) as string, { token, url } = JSON.parse(await readFile(tokenFile, "utf8"));
    assert.equal(url, server.url);
    assert.ok(!JSON.stringify(config).includes(token) && !JSON.stringify(claude).includes(token), "the token stays in its own file");

    const answer = await server.agent(token, "context", {});
    assert.equal(answer.status, 200);
    assert.ok(JSON.stringify(answer.body).includes(project.projectId));
    assert.equal(typeof (await server.must(setup))[1].connection.lastUsedAt, "number");

    // Again: the same connection with a new token, waiting for the agent once more.
    const again = await server.must(`${setup}/claude`, {});
    assert.deepEqual([again.connection.grantId, again.connection.lastUsedAt], [claude.connection.grantId, null]);
    assert.equal((await server.agent(token, "context", {})).status, 401);

    const removed = await server.must(`${setup}/claude/remove`, undefined, "POST");
    assert.equal(removed.connection, null);
    assert.deepEqual(Object.keys(JSON.parse(await readFile(join(home, ".claude.json"), "utf8")).mcpServers), ["other"]);
    assert.ok((await server.must(agentAdminPath)).grants.every((grant: any) => grant.status === "revoked"));

    // Without the box, the connection sees no project.
    await server.must(`${setup}/codex`, {});
    assert.deepEqual((await server.must(agentAdminPath)).grants.find((grant: any) => grant.status === "active").contexts, []);

    await writeFile(join(home, ".claude.json"), "{ not json");
    assert.equal((await server.web(`${setup}/claude`, {})).body.error.code, "config_needs_hand");
    assert.equal((await server.web(`${setup}/unknown`, {})).status, 400);
    const stolen = await fetch(`${server.url}${setup}/codex`, { method: "POST", headers: { origin: "http://evil.example", "content-type": "application/json" }, body: "{}" });
    assert.equal(stolen.status, 403);
  } finally { await server.close(); }
});
