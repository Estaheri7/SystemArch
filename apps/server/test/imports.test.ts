import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { importsPath, projectsPath } from "@systemarch/local-http";
import { agentAdminPath } from "@systemarch/local-http/agent";
import { githubClient, parseRepositoryUrl } from "../src/features/imports/github.js";
import { readSource } from "../src/features/imports/source.js";
import { unattendedMilliseconds } from "../src/features/imports/service.js";
import { archive, commit, fakeGitHub } from "./support/github.js";
import { openLocal } from "./support/local.js";
import { requestId, startServer } from "./support/server.js";

const url = "https://github.com/acme/shop";

test("only addresses of a repository on github.com are accepted", () => {
  for (const [text, owner, repo] of [[url, "acme", "shop"], ["github.com/acme/shop.git", "acme", "shop"], ["https://www.github.com/a-b/c.d_e/", "a-b", "c.d_e"], ["https://github.com/acme/shop/tree/dev/src", "acme", "shop"]] as const) {
    assert.deepEqual(parseRepositoryUrl(text), { owner, repo }, text);
  }
  for (const text of ["", "https://gitlab.com/a/b", "https://github.com/acme", "http://github.com/a/b", "https://github.com.evil.example/a/b", "https://evil.example/github.com/a/b",
    "https://github.com/a/..", "https://user@github.com/a/b", "file:///etc/passwd", "https://github.com/a/b/issues"]) {
    assert.throws(() => parseRepositoryUrl(text), /repository address/, text);
  }
});

test("GitHub requests stay on GitHub and report their reasons", async () => {
  const away = fakeGitHub({ override: (address) => address.pathname.includes("/zipball/") ? new Response(null, { status: 302, headers: { location: "https://evil.example/code.zip" } }) : undefined });
  const client = githubClient(away.fetcher), found = await client.lookup({ owner: "acme", repo: "shop" });
  assert.deepEqual([found.commit, found.license, found.branch], [commit, "MIT", "main"]);
  await assert.rejects(client.download(found), /does not follow/);
  assert.ok(!away.requests.some((address) => address.includes("evil.example")));

  const answer = (status: number, headers: Record<string, string> = {}) => githubClient(fakeGitHub({ override: () => new Response("{}", { status, headers }) }).fetcher).lookup({ owner: "a", repo: "b" });
  await assert.rejects(answer(403, { "x-ratelimit-remaining": "0" }), /a few requests an hour/);
  await assert.rejects(answer(404), /No public repository/);
  await assert.rejects(answer(500), /could not complete/);
  await assert.rejects(githubClient(fakeGitHub({ private: true }).fetcher).lookup({ owner: "a", repo: "b" }), /Only public/);
  assert.equal((await githubClient(fakeGitHub({ license: "NOASSERTION" }).fetcher).lookup({ owner: "a", repo: "b" })).license, null);
});

test("a download keeps readable source and leaves the rest out without refusing it", () => {
  const source = readSource(archive({ "src/app.ts": "const a = 1;", "node_modules/x/index.js": "x", "dist/out.js": "x", "image.png": "x", "data.txt": "a\0b", "package-lock.json": "{}", "big.txt": "x".repeat(300 * 1024), "a:b.txt": "x", "Readme": "one", "readme": "two" }));
  assert.deepEqual([...source.files.keys()], ["Readme", "src/app.ts"]);
  assert.equal(source.skipped, 8);

  // Mark one entry as a symbolic link, as a Unix archive would.
  const bytes = Buffer.from(archive({ "link": "target", "real.txt": "text" }));
  const at = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  bytes[at + 5] = 3;
  bytes.writeUInt32LE((0xa1ff << 16) >>> 0, at + 38);
  assert.deepEqual([...readSource(bytes).files.keys()], ["real.txt"]);
  assert.throws(() => readSource(new Uint8Array([1, 2, 3])), /cannot be imported/);
});

test("from a link to a reviewed design", async () => {
  const github = fakeGitHub({ license: null }), server = await startServer({ fetcher: github.fetcher });
  try {
    await server.enable();
    const other = await server.project("Mine"), reader = await server.grant([other]), grant = await server.grant([other], { mode: "review" });
    assert.equal((await server.web(importsPath, { url, grantId: reader.id })).body.error.code, "connection_read_only");
    assert.equal((await server.web(importsPath, { url: "https://example.com/a/b", grantId: grant.id })).status, 400);
    assert.equal(github.requests.length, 0);

    const job = await server.must(importsPath, { url, grantId: grant.id });
    assert.deepEqual([job.state, job.projectName, job.source.license, job.source.commit, job.source.files], ["waiting", "shop", null, commit, 3]);
    assert.equal((await server.web(importsPath, { url, grantId: grant.id })).body.error.code, "import_open");
    const download = join(server.dataDirectory, "imports", `${job.id}.zip`);
    assert.ok(existsSync(download));
    const at = { projectId: job.projectId as string, branchId: job.branchId as string };
    const note = await server.must(`${projectsPath}/${job.projectId}/branches/${job.branchId}/state`);
    assert.match(Object.values<any>(note.state.semantic.artifacts)[0].body.markdown, /License: none was found/);

    const agent = async (tool: Parameters<typeof server.agent>[1], input: unknown) => {
      const answer = await server.agent(grant.token, tool, input);
      assert.equal(answer.status, 200, `${tool}: ${JSON.stringify(answer.body)}`);
      return answer.body;
    };
    assert.equal((await server.agent(grant.token, "source", { action: "list" })).body.error.code, "not_allowed");
    const started = await agent("import", {});
    assert.deepEqual([started.state, started.projectId, started.unattended], ["running", job.projectId, true]);
    assert.deepEqual((await agent("source", { action: "list" })).items.map((item: any) => item.path), ["README.md", "docker-compose.yml", "orders/"]);
    assert.deepEqual((await agent("source", { action: "search", text: "order_placed" })).items, [{ path: "orders/server.ts", line: 2, text: "return db.insert('orders'); // ORDER_PLACED" }]);
    assert.match((await agent("source", { action: "read", path: "docker-compose.yml" })).text, /postgres/);
    for (const path of ["../secret", "node_modules/left-pad/index.js", "/etc/passwd"]) assert.equal((await server.agent(grant.token, "source", { action: "read", path })).body.error.code, "not_found", path);
    await agent("import", { action: "stage", stage: "components" });

    let number = 0;
    const change = async (place: { projectId: string; branchId: string }, operations: unknown[]) => {
      const version = (await server.must(`${projectsPath}/${place.projectId}/branches/${place.branchId}/state`)).workingVersion;
      return agent("preview", { ...place, baseVersion: version, clientRequestId: `request-${++number}-${requestId().slice(0, 8)}`, operations });
    };
    const apply = async (operations: unknown[]) => {
      const proposal = await change(at, operations);
      assert.equal(proposal.state, "eligible_auto");
      return agent("apply", { ...at, proposalId: proposal.proposalId, digest: proposal.digest });
    };
    assert.equal((await agent("import", { action: "finish" })).finished, false);
    const service = { definitionRef: { definitionId: "systemarch.core/service", version: "1.0.0" }, scopeId: started.rootScopeId };
    const first = await apply([{ op: "view.create", input: { id: "$view", scopeId: started.rootScopeId, name: "Structure", kind: "structural" } },
      { op: "component.create", input: { ...service, id: "$orders", name: "Orders" } }, { op: "component.create", input: { ...service, id: "$extra", name: "Extra" } }]);
    // Inside its own import the agent also corrects and removes without asking.
    await apply([{ op: "component.delete", input: { id: first.created.$extra } }]);

    // Its other branch keeps the normal review.
    const rootScope = (await server.must(`${projectsPath}/${other.projectId}/branches/${other.branchId}/state`)).state.semantic.rootScopeId;
    assert.equal((await change(other, [{ op: "view.create", input: { id: "$view", scopeId: rootScope, name: "Structure", kind: "structural" } }])).state, "pending_review");

    await apply([{ op: "artifact.create", input: { id: "$flow", kind: "flow", title: "Place an order", ownerRef: { kind: "scope", id: started.rootScopeId },
      body: { steps: [{ id: "$start", name: "Start", kind: "start", description: "" }, { id: "$save", name: "Save", kind: "action", description: "", target: { kind: "component", id: first.created.$orders } }, { id: "$end", name: "End", kind: "end", description: "" }],
        edges: [{ id: "$a", fromId: "$start", toId: "$save", label: "", kind: "next", choice: "" }, { id: "$b", fromId: "$save", toId: "$end", label: "", kind: "next", choice: "" }] } } }]);
    const flowId = Object.values<any>((await server.must(`${projectsPath}/${job.projectId}/branches/${job.branchId}/state`)).state.semantic.artifacts).find((artifact) => artifact.kind === "flow").id;
    const load = { id: "$load", kind: "load", name: "Normal day", flowId, assumptions: "", loops: {}, seed: 1, duration: { value: 1, unit: "s" }, arrivals: { kind: "interval", start: { value: 0, unit: "s" }, interval: { value: 100, unit: "ms" }, count: 5 }, keys: 1, profiles: {}, calls: {}, faults: [], limits: { events: 10_000, trace: 1_000 } };
    const saved = await apply([{ op: "scenario.save", input: load }]);
    const refused = await agent("import", { action: "finish" });
    assert.equal(refused.finished, false);
    assert.ok(refused.problems.some((text: string) => text.includes("Assumed values")) && refused.problems.length > 1, JSON.stringify(refused.problems));
    await apply([{ op: "scenario.save", input: { ...load, id: saved.created.$load, assumptions: "Assumed values: 20 ms for each order, 2 at once.",
      profiles: { [first.created.$orders]: { kind: "service", capacity: 2, serviceTime: { kind: "fixed", value: { value: 20, unit: "ms" } }, queue: 50, onTimeout: "finish" } } } }]);
    assert.deepEqual(await agent("import", { action: "finish", note: "One service." }), { state: "review", finished: true, hint: "Tell the person to review the project in SystemArch and to keep or discard it." });
    const [listed] = await server.must(importsPath);
    assert.deepEqual([listed.state, listed.note], ["review", "One service."]);

    const kept = await server.must(`${importsPath}/${job.id}/keep`, {});
    assert.equal(kept.state, "kept");
    assert.ok(!existsSync(download));
    assert.equal((await server.agent(grant.token, "query", at)).body.error.code, "context_not_found");
    assert.equal((await server.agent(grant.token, "import", {})).body.error.code, "not_found");
    assert.equal((await server.web(`${importsPath}/${job.id}/discard`, {})).status, 409);
    // Proposals of the finished import keep their names for the person.
    assert.ok((await server.must(`${agentAdminPath}/proposals?branchId=${job.branchId}`)).items.every((item: any) => item.projectName === "shop" && item.branchName === "main"));

    const second = await server.must(importsPath, { url, grantId: grant.id });
    await server.must(`${importsPath}/${second.id}/discard`, {});
    assert.equal((await server.must(`${projectsPath}/${second.projectId}`)).archived, true);
  } finally { await server.close(); }
});

test("changes without review end with time, and a failed job takes the access away", async () => {
  const local = await openLocal(undefined, fakeGitHub().fetcher);
  try {
    const agent = local.connect([local.project()], { mode: "review" });
    const job = await local.service.imports.create({ url, grantId: agent.id });
    const at = { projectId: job.projectId, branchId: job.branchId };
    const root = local.state(at).state.semantic.rootScopeId;
    const view = (name: string) => agent.ok("preview", { ...at, baseVersion: local.state(at).workingVersion, clientRequestId: `request-${name}`, operations: [{ op: "view.create", input: { id: "$view", scopeId: root, name, kind: "structural" } }] });

    assert.equal(view("before-start").state, "pending_review", "a job that no agent began grants nothing");
    agent.ok("import", {});
    const ready = view("in-time");
    assert.equal(ready.state, "eligible_auto");
    local.time.now += unattendedMilliseconds;
    assert.equal(view("too-late").state, "pending_review");
    assert.equal(agent.code("apply", { ...at, proposalId: ready.proposalId, digest: ready.digest }), "proposal_expired");

    assert.equal(agent.ok("import", { action: "fail", note: "This is not a software project." }).state, "failed");
    assert.equal(agent.code("query", at), "context_not_found");
    assert.deepEqual(local.service.imports.list().map(({ state, note }) => [state, note]), [["failed", "This is not a software project."]]);
    assert.equal(local.service.imports.decide(job.id, "discard").state, "discarded");
    assert.equal(local.storage.repository.get(job.projectId).archived, true);
  } finally { await local.close(); }
});
