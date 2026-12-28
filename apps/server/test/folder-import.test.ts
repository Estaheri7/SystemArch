import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { archiveMime, folderImportsPath, importSourceSchema, importsPath, projectsPath, sessionHeader } from "@systemarch/local-http";
import { readZip } from "@systemarch/interchange";
import { selectSource, sourceLimits } from "@systemarch/interchange/source";
import { writeZip } from "@systemarch/interchange/zip";
import { startServer } from "./support/server.js";
import type { TestServer } from "./support/server.js";

const bytes = (text: string) => new TextEncoder().encode(text);
const select = (files: Record<string, string>) => selectSource(Object.entries(files).map(([path, text]) => ({ path, size: bytes(text).length, read: async () => bytes(text) })));
const reasons = async (files: Record<string, string>) => {
  const { files: kept, leftOut } = await select(files);
  return { kept: [...kept.keys()], left: Object.fromEntries(leftOut.map(({ path, reason }) => [path, reason])) };
};
// Built here, so that the repository itself holds nothing that looks like a secret.
const githubToken = `ghp_${"a1".repeat(18)}`, awsKey = `AKIA${"ABCD".repeat(4)}`, privateKey = `-----BEGIN ${"PRIVATE"} KEY-----\n${"MIIE".repeat(16)}\n`;

test("a folder is read by Git's ignore rules, without files that hold secrets", async () => {
  const { kept, left } = await reasons({
    ".gitignore": "*.log\n/local\nsettings.json\n",
    ".git/info/exclude": "notes.md\n",
    ".git/HEAD": "ref: refs/heads/main\n",
    "app/.gitignore": "!keep.log\ntmp/\n",
    "app/main.ts": "export const main = 1;",
    "app/keep.log": "kept again by the deeper file",
    "app/other.log": "x",
    "app/tmp/cache.ts": "x",
    "local/dev.ts": "x",
    "app/local/dev.ts": "only the folder at the top is ignored",
    "app/settings.json": "{}",
    "notes.md": "private notes",
    ".env": "PASSWORD=one",
    ".env.example": "PASSWORD=",
    "app/.env.production": "PASSWORD=two",
    "deploy/server.pem": "x",
    "deploy/prod.tfvars": "x",
    "deploy/secrets.yaml": "x",
    ".aws/config": "x",
    "app/token.ts": `const token = "${githubToken}";`,
    "app/aws.ts": `const key = "${awsKey}";`,
    "app/key.ts": `const key = \`${privateKey}\`;`,
    "app/secrets.ts": "export function readSecret() {}",
    "node_modules/x/.gitignore": "*",
    "node_modules/x/index.js": "x",
    "logo.png": "x",
    "data": "a\0b",
    "huge.sql": "x".repeat(sourceLimits.entryBytes + 1),
  });
  assert.deepEqual(kept, [".env.example", ".gitignore", "app/.gitignore", "app/keep.log", "app/local/dev.ts", "app/main.ts", "app/secrets.ts"]);
  assert.deepEqual(left, {
    ".aws/config": "secret", ".env": "secret", "app/.env.production": "secret", "app/aws.ts": "secret", "app/key.ts": "secret", "app/token.ts": "secret",
    "deploy/prod.tfvars": "secret", "deploy/secrets.yaml": "secret", "deploy/server.pem": "secret",
    "app/other.log": "ignored", "app/settings.json": "ignored", "app/tmp/cache.ts": "ignored", "local/dev.ts": "ignored", "notes.md": "ignored",
    "node_modules/x/.gitignore": "generated", "node_modules/x/index.js": "generated",
    "logo.png": "binary", data: "binary", "huge.sql": "large",
  });
});

test("a folder stops at the number and the size of files", async () => {
  const many = await select(Object.fromEntries(Array.from({ length: sourceLimits.files + 2 }, (_, index) => [`f${index}.ts`, "x"])));
  assert.equal(many.files.size, sourceLimits.files);
  assert.equal(many.leftOut.filter(({ reason }) => reason === "limit").length, 2);
});

const upload = async (server: TestServer, files: Record<string, string>, query: Record<string, string>, root = "shop") => {
  const zip = writeZip(new Map(Object.entries(files).map(([path, text]) => [root ? `${root}/${path}` : path, bytes(text)])));
  const response = await fetch(`${server.url}${folderImportsPath}?${new URLSearchParams(query)}`, {
    method: "POST", headers: { origin: server.url, [sessionHeader]: server.session, "content-type": archiveMime }, body: zip,
  });
  return { status: response.status, body: await response.json() as any };
};

test("from a chosen folder to a design, with the same job as a repository", async () => {
  const server = await startServer({ fetcher: (async () => { throw new Error("A folder needs no network."); }) as typeof fetch });
  try {
    await server.enable();
    const grant = await server.grant([await server.project("Mine")], { mode: "review" });
    // A browser applies the same rules. The server does not rely on that.
    const files = { ".gitignore": "private/\n", "src/api.ts": "export const api = 1;", "private/plan.md": "x", ".env": "A=1", "src/key.ts": `"${githubToken}"` };
    const commit = "a".repeat(40);

    for (const bad of [{}, { "a.ts": "x" }] as Record<string, string>[]) {
      assert.equal((await upload(server, bad, { grantId: grant.id }, "")).status, 422);
    }
    assert.equal((await upload(server, { ".env": "A=1" }, { grantId: grant.id })).body.error.code, "source_unreadable");
    assert.equal((await upload(server, files, { grantId: grant.id, commit: "main" })).status, 400);
    assert.equal((await server.web(folderImportsPath, { grantId: grant.id })).status, 400);

    const { status, body: job } = await upload(server, files, { grantId: grant.id, commit, skipped: "7" });
    assert.equal(status, 201, JSON.stringify(job));
    assert.deepEqual([job.state, job.projectName, job.source], ["waiting", "shop", { kind: "folder", name: "shop", commit, files: 2, skipped: 10 }]);
    const stored = join(server.dataDirectory, "imports", `${job.id}.zip`);
    assert.deepEqual([...readZip(readFileSync(stored)).keys()], ["source/.gitignore", "source/src/api.ts"]);
    const state = await server.must(`${projectsPath}/${job.projectId}/branches/${job.branchId}/state`);
    const note = Object.values<any>(state.state.semantic.artifacts)[0].body.markdown;
    assert.match(note, /^Folder: shop\n\nCommit: a{40}\n\nAn external agent/);
    assert.doesNotMatch(note, /License/);

    const started = await server.agent(grant.token, "import", {});
    assert.deepEqual(started.body.source, { folder: "shop", commit, files: 2, skipped: 10 });
    assert.deepEqual((await server.agent(grant.token, "source", { action: "list" })).body.items.map((item: any) => item.path), [".gitignore", "src/"]);
    for (const path of [".env", "private/plan.md", "src/key.ts"]) {
      assert.equal((await server.agent(grant.token, "source", { action: "read", path })).body.error.code, "not_found", path);
    }
    await server.must(`${importsPath}/${job.id}/discard`, {});
    assert.ok(!existsSync(stored));
  } finally { await server.close(); }
});

test("a job stored before folders could be imported still reads as a repository", () => {
  const old = { owner: "acme", repo: "shop", url: "https://github.com/acme/shop", branch: "main", commit: "a".repeat(40), license: null, files: 3, skipped: 0 };
  assert.deepEqual(importSourceSchema.parse(old), { kind: "github", ...old });
});
