import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { after, before, test } from "node:test";
import Database from "better-sqlite3";
import { journalRetention } from "../src/infra/db/change-journal.js";
import { ids } from "./support/commerce.js";
import { openLocal } from "./support/local.js";
import type { Local } from "./support/local.js";
import type { Json } from "./support/server.js";

let local: Local;
before(async () => { local = await openLocal(); });
after(() => local.close());
const open = async () => {
  const at = await local.commerce(), agent = local.connect([at]);
  return { at, agent, version: () => local.state(at).workingVersion, since: (sinceVersion: number) => agent.ok("changes", { ...at, sinceVersion }) };
};
const short = (body: Json) => body.changes.map(({ kind, id, change, area }: Json) => [kind, id, change, area].filter(Boolean));

test("no change gives an empty list, a future version an error", async () => {
  const { at, agent, since, version } = await open();
  assert.deepEqual(since(version()).changes, []);
  assert.equal(agent.code("changes", { ...at, sinceVersion: version() + 1 }), "invalid_input");
});

test("an edit names the changed parts, and undo and redo are edits too", async () => {
  const { at, since, version } = await open(), start = version(), { state } = local.state(at);
  const { createdAt: _c, updatedAt: _u, ...artifact } = structuredClone(state.semantic.artifacts![ids.requirement]!) as Json;
  artifact.body.criteria[0].statement = "Faster";
  local.edit(at, "artifact.update", artifact);
  assert.deepEqual(short(since(start)), [["criterion", ids.criterion, "updated"], ["artifact", ids.requirement, "updated"]].sort((a, b) => a[0]! < b[0]! ? -1 : 1));
  const edited = version();
  local.edit(at, "undo", {});
  assert.ok(short(since(edited)).some(([kind]: string[]) => kind === "criterion"));
  local.edit(at, "redo", {});
  assert.equal(since(start).at.version, start + 3);
});

test("a move is marked as layout, a delete lists everything that went with it", async () => {
  const { at, since, version } = await open(), start = version();
  local.edit(at, "view.layout", { id: ids.view, placements: [{ componentId: ids.web, position: { x: 5, y: 5 } }] });
  assert.deepEqual(short(since(start)), [["view", ids.view, "updated", "layout"]]);
  const moved = version();
  local.edit(at, "entity.remove", { target: { kind: "component", id: ids.billing }, deleteOwned: false, previewVersion: moved, confirm: true });
  const removed = short(since(moved)).filter(([, , change]: string[]) => change === "removed").map(([, id]: string[]) => id);
  for (const id of [ids.billing, ids.publish, ids.billingBack]) assert.ok(removed.includes(id));
});

test("changes are combined into their net result", async () => {
  const { at, since, version } = await open(), start = version(), id = randomUUID();
  local.edit(at, "group.create", { id, scopeId: local.state(at).state.semantic.rootScopeId, name: "Short", memberIds: [] });
  assert.deepEqual(short(since(start)), [["group", id, "added"]]);
  local.edit(at, "group.delete", { id });
  assert.deepEqual(short(since(start)).filter(([kind]: string[]) => kind === "group"), []);
});

test("a gap in the history asks for a new read instead of an incomplete list", async () => {
  const { at, since, version } = await open(), start = version();
  for (const tag of ["a", "b", "c"]) local.edit(at, "component.tags", { id: ids.web, tags: [tag] });
  assert.equal(since(start).changes.length, 1);
  // Versions from before the journal existed, and trimmed ones, have no row.
  const database = new Database(join(local.directory, "systemarch.sqlite"));
  try { assert.equal(database.prepare("DELETE FROM branch_changes WHERE branch_id = ? AND version = ?").run(at.branchId, start + 2).changes, 1); } finally { database.close(); }
  // A different question, so that no earlier answer is reused.
  const { resync, changes } = local.connect([at]).ok("changes", { ...at, sinceVersion: start });
  assert.equal(resync.reason, "history_gap");
  assert.equal(changes, undefined);
  assert.deepEqual(short(since(start + 2)), [["component", ids.web, "updated"]]);
});

test("an oversized edit asks for a new read", async () => {
  const { at, since, version } = await open(), start = version();
  const current = local.state(at), next = structuredClone(current.state) as Json, template = next.semantic.components[ids.web];
  for (let index = 0; index < 600; index += 1) { const id = randomUUID(); next.semantic.components[id] = { ...template, id }; }
  local.storage.repository.transact(() => local.storage.repository.working.replaceState(at.projectId, at.branchId, start, next, "Large edit"));
  assert.equal(since(start).resync.reason, "large_change");
  assert.ok(journalRetention.versions >= 100);
});

test("a failed edit leaves no entry", async () => {
  const { at, since, version } = await open(), start = version();
  assert.throws(() => local.edit(at, "component.tags", { id: ids.web, tags: ["x"] }, start - 1));
  assert.throws(() => local.edit(at, "component.delete", { id: randomUUID() }));
  assert.equal(version(), start);
  assert.deepEqual(since(start).changes, []);
});

test("answers are reused for the same version only, and never after a revoke", async () => {
  const { at, agent } = await open(), input = { ...at, kinds: ["component"] }, hits = () => local.service.overview().usage.find(({ tool }) => tool === "query")?.cacheHits ?? 0;
  const first = agent.ok("query", input), start = hits();
  assert.deepEqual(agent.ok("query", input), first);
  assert.equal(hits(), start + 1);
  // Another connection never receives this answer, although the text would be equal.
  local.connect([at]).ok("query", input);
  assert.equal(hits(), start + 1);
  local.edit(at, "component.tags", { id: ids.web, tags: ["fresh"] });
  assert.equal(agent.ok("query", { ...input, tag: "fresh" }).total, 1);
  assert.equal(agent.ok("query", input).at.version, first.at.version + 1);
  local.service.revoke(agent.id);
  assert.throws(() => agent.ok("query", input), /not valid/);
});

test("usage holds sizes and counts, and no content", async () => {
  const { at, agent } = await open();
  agent.ok("query", { ...at, text: "Storefront" });
  const usage = local.service.overview().usage;
  assert.ok(usage.every(({ requests, responseBytes }) => requests > 0 && responseBytes > 0));
  assert.ok(!JSON.stringify(usage).includes("Storefront"));
});
