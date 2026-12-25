import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { activitySchema, agentLimits, agentPath, framedBytes } from "@systemarch/local-http/agent";
import type { CreateGrant } from "@systemarch/local-http/agent";
import Database from "better-sqlite3";
import { Deadline } from "../src/features/agents/problem.js";
import { ids, uuid } from "./support/commerce.js";
import { openLocal } from "./support/local.js";
import type { Local } from "./support/local.js";
import { startServer } from "./support/server.js";
import type { Json } from "./support/server.js";

let local: Local;
before(async () => { local = await openLocal(); });
after(() => local.close());

async function open(mode: CreateGrant["mode"] = "review") {
  const at = await local.commerce(), agent = local.connect([at], { mode });
  const batch = (list: [string, object][], more: object = {}) => ({ ...at, baseVersion: local.state(at).workingVersion, clientRequestId: randomUUID(), operations: list.map(([op, input]) => ({ op, input })), ...more });
  return { at, agent, batch, preview: (list: [string, object][], more: object = {}) => agent.ok("preview", batch(list, more)) };
}
const rename = (name: string): [string, object][] => [["component.update", { id: ids.orders, name }]];

/** Sends the headers, waits for `between`, then sends the body. */
function slowly(url: string, token: string, path: string, body: string, between: () => Promise<unknown>) {
  return new Promise<{ status: number; body: Json }>((resolve, reject) => {
    const call = request(`${url}${agentPath}/${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "content-length": Buffer.byteLength(body) } }, (answer) => {
      let text = "";
      answer.on("data", (part) => { text += part; }).on("end", () => resolve({ status: answer.statusCode!, body: JSON.parse(text) }));
    });
    call.on("error", reject);
    call.write(body.slice(0, 1));
    // The token has to be checked before the connection changes.
    setTimeout(() => { between().then(() => call.end(body.slice(1)), reject); }, 100);
  });
}

test("a change of access also stops a request whose body is still on its way", async () => {
  const server = await startServer();
  try {
    await server.enable();
    const at = await server.project("Shop"), admin = "/api/v1/agents/grants";
    for (const path of ["context", "schema"]) {
      const control = await server.grant([at]);
      assert.equal((await slowly(server.url, control.token, path, "{}", async () => undefined)).status, 200);
      for (const action of ["revoke", "rotate"]) {
        const { id, token } = await server.grant([at]);
        const answer = await slowly(server.url, token, path, "{}", () => server.must(`${admin}/${id}/${action}`, {}));
        assert.equal(answer.status, 401, `${path} after ${action}`);
        assert.ok(!JSON.stringify(answer.body).includes("Shop"));
      }
    }
  } finally { await server.close(); }
});

test("an expired connection cannot finish a call that started earlier", async () => {
  const at = await local.commerce(), agent = local.connect([at], { expiresInDays: 1 }), caller = local.service.authenticate(`Bearer ${agent.token}`), start = local.time.now;
  try {
    local.time.now += 86_400_001;
    for (const path of ["context", "schema"] as const) assert.equal(local.service.call(caller, path, {}, 0, () => false).status, 401);
  } finally { local.time.now = start; }
});

test("invalid values never reach the activity list, so it stays readable and free of tokens", async () => {
  const { at, agent } = await open("read");
  assert.equal(agent.code("preview", { projectId: agent.token, branchId: "x".repeat(64), proposalId: `${agent.token}` }), "invalid_input");
  const activity = local.service.activity({ grantId: agent.id });
  assert.equal(activity.items[0]!.outcome, "invalid_input");
  assert.equal(activity.items[0]!.projectId, null);
  activitySchema.parse(activity);
  assert.ok(!JSON.stringify(activity).includes(agent.token));
  local.time.now += 60_000;
  assert.equal(agent.code("preview", { ...at, baseVersion: 0, clientRequestId: randomUUID(), operations: [{ op: "view.create", input: {} }] }), "not_allowed");
  assert.equal(local.service.activity({ grantId: agent.id }).items[0]!.projectId, at.projectId, "valid IDs are still recorded");
});

test("invalid requests count toward the limit", async () => {
  const { agent } = await open("read");
  for (let count = 0; count < agentLimits.requestsPerMinute; count += 1) assert.equal(agent.code("query", { nonsense: true }), "invalid_input");
  assert.equal(agent.code("query", { nonsense: true }), "rate_limited");
});

test("a connection has a limited number of requests in progress", async () => {
  const { agent } = await open("read"), caller = local.service.authenticate(`Bearer ${agent.token}`);
  const leave = Array.from({ length: agentLimits.concurrentRequests }, () => local.service.enter(caller));
  assert.throws(() => local.service.enter(caller), /too many requests in progress/);
  leave[0]!();
  leave[0]!();
  local.service.enter(caller);
  assert.throws(() => local.service.enter(caller), /too many requests in progress/, "leaving twice frees one place only");
});

test("a request that takes too long stops with a timeout", () => {
  assert.throws(() => new Deadline(-1).check(), /took too long/);
  new Deadline(1_000).check();
});

test("many new names never hide the proposal or its receipt", async () => {
  const { at, agent, batch } = await open(), sample = (local.state(at).state.semantic.artifacts![ids.events] as Json).body.messages[0].payload[0], contract = (part: number): [string, object] => ["artifact.create", {
    id: `$contract${part}`, kind: "event-contract", title: `Contract ${part}`, ownerRef: { kind: "component", id: ids.orders },
    body: { version: "1", channels: [], messages: [{ id: `$message${part}`, name: "Placed", description: "", headers: [],
      payload: Array.from({ length: 150 }, (_, field) => ({ ...sample, id: `$field_${part}_${field}`, name: `field${field}` })) }] },
  }];
  const input = batch([contract(1), contract(2)], { maxBytes: agentLimits.minBytes }), first = agent.raw("preview", input);
  assert.equal(first.status, 200, JSON.stringify(first.body).slice(0, 400));
  assert.ok(first.bytes <= agentLimits.minBytes, `${first.bytes}`);
  const { proposalId, digest } = first.body;
  assert.ok(proposalId && digest && first.body.createdOmitted > 0);
  for (const maxBytes of [agentLimits.minBytes, agentLimits.defaultBytes, agentLimits.maxBytes]) {
    const answer = agent.raw("proposal", { ...at, proposalId, maxBytes });
    assert.equal(answer.status, 200);
    assert.ok(answer.bytes <= maxBytes, `${answer.bytes} of ${maxBytes}`);
    assert.equal(Object.keys(answer.body.created).length + (answer.body.createdOmitted ?? 0), 304);
    const again = agent.raw("preview", { ...input, maxBytes });
    assert.deepEqual([again.status, again.body.proposalId], [200, proposalId]);
    assert.ok(again.bytes <= maxBytes);
  }
  local.service.decide(proposalId, "approve", digest);
  for (let round = 0; round < 2; round += 1) {
    const applied = agent.raw("apply", { ...at, proposalId, digest });
    assert.equal(applied.status, 200);
    assert.ok(applied.bytes <= agentLimits.defaultBytes, `${applied.bytes}`);
    assert.equal(applied.body.receipt.proposalId, proposalId);
  }
});

test("a value of control characters is shortened, so its proposal can always be read", async () => {
  const { at, agent, preview } = await open(), { proposalId } = preview([["component.update", { id: ids.orders, values: {}, description: "\u0001".repeat(3_000) }]]);
  const answer = agent.raw("proposal", { ...at, proposalId, diff: true, maxBytes: agentLimits.maxBytes });
  assert.equal(answer.status, 200, JSON.stringify(answer.body).slice(0, 300));
  assert.ok(answer.bytes <= agentLimits.maxBytes);
});

test("the reviewer sees where a new part goes", async () => {
  const { at, preview } = await open(), flow = local.state(at).state.semantic.artifacts![ids.flow] as Json, steps = flow.body.steps as Json[];
  const step = { id: "$step", kind: "action", name: "Check stock", description: "" };
  const lines = (place: object) => {
    const { proposalId } = preview([["artifact.edit", { id: ids.flow, edits: [{ action: "add", list: "steps", item: step, ...place }] }]]);
    return local.service.proposals.page(proposalId).changes;
  };
  const end = lines({}), start = lines({ before: steps[0]!.id });
  assert.deepEqual(end.map(({ change, field }) => field ?? change), ["added", "updatedAt"], "a part at the end needs no further line");
  const order = start.find(({ field }) => field?.endsWith("(order)"))!;
  assert.deepEqual((order.after as string[]).slice(1), steps.map(({ id }) => id));
  assert.deepEqual(order.before, steps.map(({ id }) => id));
});

test("new revisions appear at once, however the kind is written", async () => {
  const { at, agent } = await open("read"), count = (kinds: string[]) => agent.ok("query", { ...at, kinds }).items.length as number;
  const start = [count(["revision"]), count(["revision", "revision"])];
  assert.equal(start[0], start[1]);
  const { repository } = local.storage;
  repository.revisions.save(at.projectId, at.branchId, local.state(at).workingVersion, "Checkpoint", "");
  assert.equal(count(["revision"]), start[0]! + 1);
  assert.equal(count(["revision", "revision"]), start[0]! + 1);
});

test("turning the feature off ends every approval for good", async () => {
  const { at, agent, preview } = await open(), waiting = preview(rename("One")), approved = preview(rename("Two")), start = local.state(at).workingVersion;
  local.service.decide(approved.proposalId, "approve", approved.digest);
  local.service.setEnabled(false);
  local.service.setEnabled(true);
  for (const { proposalId, digest } of [waiting, approved]) {
    assert.equal(agent.code("apply", { ...at, proposalId, digest }), "proposal_denied");
    assert.throws(() => local.service.decide(proposalId, "approve-and-apply", digest), /denied/);
  }
  assert.equal(local.state(at).workingVersion, start);
});

test("the reviewer's list filters and pages by the current state", async () => {
  const { agent, at, preview } = await open(), list = (state?: "open" | "stale" | "denied" | "applied" | "expired" | "approved" | "pending_review") => local.service.proposals.list({ grantId: agent.id, state }).total;
  const denied = preview(rename("A")), approved = preview(rename("B"));
  preview(rename("C"));
  local.service.decide(denied.proposalId, "deny", denied.digest);
  local.service.decide(approved.proposalId, "approve", approved.digest);
  assert.deepEqual([list(), list("open"), list("approved"), list("pending_review"), list("denied"), list("stale")], [3, 2, 1, 1, 1, 0]);
  const now = local.time.now;
  local.time.now += 16 * 60_000;
  assert.deepEqual([list("open"), list("expired")], [0, 2]);
  local.time.now = now;
  agent.ok("apply", { ...at, proposalId: approved.proposalId, digest: approved.digest });
  assert.deepEqual([list("applied"), list("stale"), list("open")], [1, 1, 0]);
  for (const { state, id } of local.service.proposals.list({ grantId: agent.id }).items) assert.equal(local.service.proposals.page(id).proposal.state, state);
});

test("stored proposals are limited in number and size, and a full store stays fast", async () => {
  const { at, agent, preview } = await open(), kept = preview(rename("Kept")), db = new Database(join(local.directory, "systemarch.sqlite"));
  try {
    const row = db.prepare("SELECT * FROM agent_proposals WHERE id = ?").get(kept.proposalId) as Json, columns = Object.keys(row);
    const add = db.prepare(`INSERT INTO agent_proposals (${columns.join(", ")}) VALUES (${columns.map((name) => `@${name}`).join(", ")})`), size = 120 * 1024, large = JSON.stringify([{ filler: "x".repeat(size) }]);
    db.transaction(() => {
      // One is older than all others and still open. The rest is finished.
      db.prepare("UPDATE agent_proposals SET created_at = created_at - 100000 WHERE id = ?").run(kept.proposalId);
      for (let index = 0; index < 1_200; index += 1) add.run({ ...row, id: uuid(900_000 + index), client_request_id: `filler-${index}`, state: "denied", created_at: row.created_at - 5_000 - index, bytes: size, diff_json: large });
    })();
    preview(rename("Next"));
    const { count, bytes } = db.prepare("SELECT count(*) AS count, sum(bytes) AS bytes FROM agent_proposals").get() as Json;
    assert.ok(count <= 1_002 && bytes <= 65 * 1024 * 1024, `${count} proposals, ${bytes} bytes`);
    assert.equal(agent.ok("proposal", { ...at, proposalId: kept.proposalId }).state, "pending_review", "an open proposal is never removed for space");
    const plan = JSON.stringify(db.prepare("EXPLAIN QUERY PLAN SELECT count(*) FROM agent_proposals JOIN branches ON branches.id = branch_id WHERE state IN ('pending_review', 'eligible_auto', 'approved') AND expires_at > 1 AND base_version = working_version").all());
    assert.match(plan, /COVERING INDEX agent_proposals_by_expiry/);
    const start = performance.now();
    for (let round = 0; round < 10; round += 1) local.service.proposals.list({});
    // Far above the usual few milliseconds, and far below the 800 that reading every proposal took.
    assert.ok((performance.now() - start) / 10 < 100);
  } finally { db.close(); }
});
