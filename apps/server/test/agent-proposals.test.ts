import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { canonicalJson, reduceEdit } from "@systemarch/domain";
import type { DefinitionPin, EditCommand } from "@systemarch/domain";
import type { CreateGrant } from "@systemarch/local-http/agent";
import Database from "better-sqlite3";
import { autoOperations, operations } from "../src/features/agents/registry.js";
import { reviewDiff } from "../src/features/agents/review-diff.js";
import { ids, uuid } from "./support/commerce.js";
import { openLocal } from "./support/local.js";
import type { Local } from "./support/local.js";
import { temporaryDirectory } from "./support/server.js";
import type { Json } from "./support/server.js";

let local: Local;
before(async () => { local = await openLocal(); });
after(() => local.close());

const core = (name: string) => ({ definitionId: `systemarch.core/${name}`, version: "1.0.0" });
async function open(mode: CreateGrant["mode"] = "review") {
  const at = await local.commerce(), agent = local.connect([at], { mode, ...(mode === "auto" && { confirmAuto: true }) });
  const version = () => local.state(at).workingVersion;
  const batch = (list: [string, object][], more: object = {}) => ({ ...at, baseVersion: version(), clientRequestId: randomUUID(), operations: list.map(([op, input]) => ({ op, input })), ...more });
  return {
    at, agent, version, batch, root: local.state(at).state.semantic.rootScopeId,
    preview: (list: [string, object][], more: object = {}) => agent.ok("preview", batch(list, more)),
    failed: (list: [string, object][], more: object = {}) => agent.raw("preview", batch(list, more)).body.error,
    status: (proposalId: string, more: object = {}) => agent.ok("proposal", { ...at, proposalId, ...more }),
    apply: ({ proposalId, digest }: Json) => agent.ok("apply", { ...at, proposalId, digest }),
    applyCode: ({ proposalId, digest }: Json, more: object = {}) => agent.code("apply", { ...at, proposalId, digest, ...more }),
  };
}
const approve = ({ proposalId, digest }: Json) => local.service.decide(proposalId, "approve", digest);
const rename = (name: string): [string, object][] => [["component.update", { id: ids.orders, name }]];

test("a preview shows the exact result and changes nothing", async () => {
  const { at, root, preview, status, version } = await open(), before = canonicalJson(local.state(at) as Json);
  const proposal = preview([
    ["component.create", { id: "$cache", scopeId: root, definitionRef: core("redis"), name: "Order Cache" }],
    ["interface.create", { id: "$port", ownerComponentId: "$cache", name: "Lookup", direction: "in", interaction: "sync-request" }],
    ["relationship.create", { id: "$uses", source: { componentId: ids.orders }, target: { componentId: "$cache", interfaceId: "$port" }, kind: "reads", label: "Read order" }],
    ["artifact.create", { id: "$doc", kind: "documentation", title: "Cache notes", ownerRef: { kind: "component", id: "$cache" }, body: { markdown: "Costs $5 and $cache stays text." } }],
    ["trace.create", { id: "$link", from: { kind: "component", id: "$cache" }, to: { kind: "criterion", id: ids.criterion }, kind: "satisfies", note: "" }],
  ], { reason: "Faster reads" });
  assert.equal(proposal.state, "pending_review");
  assert.equal(proposal.summary.risk, "additive");
  assert.deepEqual(Object.keys(proposal.created).sort(), ["$cache", "$doc", "$link", "$port", "$uses"]);
  assert.equal(canonicalJson(local.state(at) as Json), before);
  const { changes } = status(proposal.proposalId, { diff: true, limit: 50 });
  assert.equal(changes.length, proposal.summary.total);
  const doc = changes.find(({ id }: Json) => id === proposal.created.$doc);
  assert.equal(doc.after.body.markdown, "Costs $5 and $cache stays text.");
  const base = version();
  approve(proposal);
  assert.equal(version(), base, "an approval alone changes nothing");
});

test("an approved proposal applies once, as one version and one undo step", async () => {
  const { at, agent, preview, apply, version } = await open(), before = local.state(at), proposal = preview([["component.update", { id: ids.orders, name: "Orders" }], ["component.tags", { id: ids.orders, tags: ["core", "v2"] }]]);
  approve(proposal);
  const first = apply(proposal);
  assert.equal(first.receipt.fromVersion, before.workingVersion);
  assert.equal(first.receipt.toVersion, before.workingVersion + 1);
  assert.equal(local.state(at).state.semantic.components[ids.orders]!.name, "Orders");
  assert.deepEqual(agent.ok("changes", { ...at, sinceVersion: before.workingVersion }).changes.map(({ kind, id }: Json) => [kind, id]), [["component", ids.orders]]);
  // A repeated call returns the first receipt, also after later edits.
  local.edit(at, "component.tags", { id: ids.web, tags: ["later"] });
  const again = apply(proposal);
  assert.deepEqual(again.receipt, first.receipt);
  assert.equal(again.repeated, true);
  assert.equal(version(), before.workingVersion + 2);
  local.edit(at, "undo", {});
  local.edit(at, "undo", {});
  assert.deepEqual(local.state(at).state, before.state);
  local.edit(at, "redo", {});
  assert.deepEqual(local.state(at).state.semantic.components[ids.orders]!.tags, ["core", "v2"]);
});

test("the applied model equals the web app's own reducer and the reviewed difference", async () => {
  const { at, preview, apply, status } = await open(), before = local.state(at).state;
  const proposal = preview([["group.update", { id: ids.group, addMemberIds: [ids.billing] }], ["contract.bind", { id: ids.ordersApi, target: "interface", contractId: null }]]);
  const { changes } = status(proposal.proposalId, { diff: true });
  approve(proposal);
  apply(proposal);
  const resolve = (): DefinitionPin | undefined => undefined, commands = [
    { kind: "group.update", payload: { id: ids.group, name: "Core", memberIds: [ids.orders, ids.database, ids.billing] } },
    { kind: "contract.bind", payload: { id: ids.ordersApi, target: "interface", contractId: null } },
  ];
  const expected = commands.reduce((document, command) => {
    const result = reduceEdit(document, { commandId: randomUUID(), expectedWorkingVersion: 0, ...command } as EditCommand, resolve, randomUUID, 0);
    assert.ok(result.ok);
    return result.document;
  }, before);
  assert.deepEqual(local.state(at).state, JSON.parse(canonicalJson(expected)));
  assert.equal(reviewDiff(before, local.state(at).state).length, changes.length);
});

test("an error in any operation leaves no trace and names the operation", async () => {
  const { at, failed, agent } = await open(), before = canonicalJson(local.state(at) as Json), count = () => local.service.proposals.list({ grantId: agent.id }).total;
  const cases: [string, [string, object][], string, number][] = [
    ["a missing component", [...rename("A"), ["component.tags", { id: uuid(999), tags: [] }]], "invalid_operation", 1],
    ["an unknown name", [["group.update", { id: ids.group, addMemberIds: ["$x"] }]], "invalid_reference", 0],
    ["another scope", [["relationship.create", { source: { componentId: ids.orders }, target: { componentId: uuid(998) }, kind: "calls", label: "" }]], "invalid_operation", 0],
    ["an operation that does not exist", [["project.delete", { id: at.projectId }]], "unsupported_operation", 0],
    ["an excluded operation", [["undo", {}]], "unsupported_operation", 0],
    ["an unknown field", [["component.update", { id: ids.orders, secret: 1 }]], "invalid_input", 0],
    ["a used part", [["artifact.edit", { id: ids.data, edits: [{ action: "remove", target: { kind: "data-entity", id: ids.orderEntity } }] }]], "invalid_operation", 0],
    ["a used contract", [["artifact.delete", { id: ids.contract }]], "invalid_operation", 0],
    ["a full scope", [["scope.delete", { id: local.state(at).state.semantic.rootScopeId }]], "invalid_operation", 0],
  ];
  for (const [label, list, code, operation] of cases) {
    const error = failed(list);
    assert.equal(error?.code, code, `${label}: ${JSON.stringify(error)}`);
    assert.equal(error.operation, operation, label);
  }
  assert.equal(failed(rename("Order Service")).code, "no_change");
  assert.equal(count(), 0);
  assert.equal(canonicalJson(local.state(at) as Json), before);
});

test("only a person can approve", async () => {
  const { at, agent, preview, applyCode, version } = await open(), proposal = preview(rename("Sneaky")), start = version();
  assert.equal(applyCode(proposal), "approval_required");
  assert.equal(agent.code("apply", { ...at, proposalId: proposal.proposalId, digest: "0".repeat(64) }), "digest_mismatch");
  assert.equal(agent.code("apply", { ...at, proposalId: proposal.proposalId, digest: proposal.digest, approved: true }), "invalid_input");
  assert.throws(() => local.service.decide(proposal.proposalId, "approve", "0".repeat(64)), /not the proposal you reviewed/);
  local.service.decide(proposal.proposalId, "deny", proposal.digest);
  assert.equal(applyCode(proposal), "proposal_denied");
  assert.throws(() => approve(proposal), /denied/);
  assert.equal(version(), start);
});

test("a read connection cannot preview or apply", async () => {
  const { batch, agent, applyCode } = await open("read");
  assert.equal(agent.code("preview", batch(rename("X"))), "not_allowed");
  assert.equal(applyCode({ proposalId: uuid(1), digest: "0".repeat(64) }), "not_allowed");
});

test("proposals are private to their connection and branch", async () => {
  const { at, preview, applyCode } = await open(), other = await local.commerce("Other"), stranger = local.connect([at, other], { mode: "review" }), proposal = preview(rename("Mine"));
  approve(proposal);
  const input = { ...at, proposalId: proposal.proposalId };
  assert.deepEqual(stranger.raw("proposal", input).body, stranger.raw("proposal", { ...at, proposalId: uuid(12345) }).body);
  assert.equal(stranger.code("apply", { ...input, digest: proposal.digest }), "not_found");
  assert.equal(stranger.code("proposal", { ...other, proposalId: proposal.proposalId }), "not_found");
  assert.equal(applyCode(proposal), "ok");
  assert.equal(stranger.code("apply", { ...input, digest: proposal.digest }), "not_found", "a receipt is private too");
});

test("the same request returns the same proposal, a different one is refused", async () => {
  const { agent, batch, preview, applyCode } = await open(), input = batch(rename("Once"));
  const [first, second] = [agent.ok("preview", input), agent.ok("preview", input)];
  assert.equal(second.proposalId, first.proposalId);
  assert.equal(second.digest, first.digest);
  assert.equal(agent.code("preview", { ...input, operations: [{ op: "group.delete", input: { id: ids.group } }] }), "idempotency_mismatch");
  const other = preview(rename("Twice"));
  approve(first);
  assert.equal(applyCode(first, { idempotencyKey: "same-key-1" }), "ok");
  assert.equal(applyCode(other, { idempotencyKey: "same-key-1" }), "idempotency_mismatch");
});

test("when two writers meet, one wins and the other has to start again", async () => {
  const { at, preview, applyCode, status, failed, version } = await open(), second = local.connect([at], { mode: "review" });
  const mine = preview(rename("Mine")), theirs = second.ok("preview", { ...at, baseVersion: version(), clientRequestId: randomUUID(), operations: [{ op: "component.update", input: { id: ids.orders, name: "Theirs" } }] });
  approve(mine);
  approve(theirs);
  assert.equal(second.code("apply", { ...at, proposalId: theirs.proposalId, digest: theirs.digest }), "ok");
  assert.equal(applyCode(mine), "stale_proposal");
  assert.equal(status(mine.proposalId).state, "stale");
  assert.equal(local.state(at).state.semantic.components[ids.orders]!.name, "Theirs");
  // The same with a person editing in the web app, in both orders.
  const next = preview(rename("Next"));
  local.edit(at, "component.tags", { id: ids.web, tags: ["person"] });
  assert.throws(() => approve(next), /branch changed/);
  const stale = version(), last = preview(rename("Last"));
  approve(last);
  assert.equal(applyCode(last), "ok");
  assert.throws(() => local.edit(at, "component.tags", { id: ids.web, tags: ["late"] }, stale), /changed/);
  const error = failed(rename("Old"), { baseVersion: stale });
  assert.equal(error.code, "stale_version");
  assert.equal(error.currentVersion, version());
});

test("time, revoke, rotation and the off switch all stop an approved proposal", async () => {
  const late = await open(), expired = late.preview(rename("Late"));
  approve(expired);
  local.time.now += 16 * 60_000;
  assert.equal(late.applyCode(expired), "proposal_expired");
  assert.equal(late.status(expired.proposalId).state, "expired");

  const gone = await open(), revoked = gone.preview(rename("Gone"));
  approve(revoked);
  local.service.revoke(gone.agent.id);
  assert.throws(() => gone.applyCode(revoked), /not valid/);
  assert.throws(() => approve(revoked), /denied/);

  const turned = await open(), rotated = turned.preview(rename("Turned"));
  approve(rotated);
  turned.agent.token = local.service.rotate(turned.agent.id).token;
  assert.equal(turned.applyCode(rotated), "proposal_denied");

  const off = await open(), waiting = off.preview(rename("Off")), start = off.version();
  approve(waiting);
  local.service.setEnabled(false);
  assert.throws(() => off.applyCode(waiting), /turned off/);
  local.service.setEnabled(true);
  assert.equal(off.version(), start);
});

test("a failed write leaves the model, the proposal and the change list as they were", async () => {
  const { at, agent, preview, applyCode, status, version } = await open(), proposal = preview(rename("Broken")), before = canonicalJson(local.state(at) as Json), start = version();
  approve(proposal);
  // A second connection makes the last statement of the transaction fail.
  const file = local.storage.repository, saboteur = new Database(join(local.directory, "systemarch.sqlite"));
  saboteur.exec("CREATE TRIGGER broken BEFORE UPDATE OF receipt_json ON agent_proposals BEGIN SELECT RAISE(ABORT, 'disk path C:\\secret'); END");
  const answer = agent.raw("apply", { ...at, proposalId: proposal.proposalId, digest: proposal.digest });
  assert.equal(answer.body.error.code, "internal_error");
  assert.ok(!JSON.stringify(answer.body).includes("secret"));
  assert.equal(canonicalJson(local.state(at) as Json), before);
  assert.deepEqual(agent.ok("changes", { ...at, sinceVersion: start }).changes, []);
  assert.equal(status(proposal.proposalId).state, "approved");
  saboteur.exec("DROP TRIGGER broken");
  // Approve-and-apply is one step too: without the write there is no approval.
  saboteur.exec("CREATE TRIGGER locked BEFORE UPDATE OF working_version ON branches BEGIN SELECT RAISE(ABORT, 'no'); END");
  assert.throws(() => local.service.decide(proposal.proposalId, "approve-and-apply", proposal.digest));
  saboteur.exec("DROP TRIGGER locked");
  saboteur.close();
  assert.ok(file);
  assert.equal(applyCode(proposal), "ok");
  assert.equal(version(), start + 1);
});

test("a database that another program holds is reported as busy, and nothing is saved", async () => {
  const at = await local.commerce(), agent = local.connect([at], { mode: "review" }), version = local.state(at).workingVersion;
  const input = { ...at, baseVersion: version, clientRequestId: randomUUID(), operations: [{ op: "component.update", input: { id: ids.web, name: "Later", values: {} } }] };
  agent.ok("context", at);
  const other = new Database(join(local.directory, "systemarch.sqlite"));
  try {
    other.exec("BEGIN IMMEDIATE");
    assert.equal(agent.code("preview", input), "busy");
    assert.equal(agent.code("query", { ...at, text: "Order" }), "ok");
    other.exec("ROLLBACK");
  } finally { other.close(); }
  assert.equal(local.state(at).workingVersion, version);
  assert.equal(agent.ok("preview", input).state, "pending_review");
});

test("a restart keeps proposals and receipts, and still applies only once", async () => {
  const folder = await temporaryDirectory();
  let run = await openLocal(folder.path);
  const at = await run.commerce(), agent = run.connect([at], { mode: "review" });
  const make = (name: string, connection: typeof agent) => connection.ok("preview", { ...at, baseVersion: run.state(at).workingVersion, clientRequestId: randomUUID(), operations: [{ op: "component.update", input: { id: ids.orders, name } }] });
  const proposal = make("Kept", agent);
  run.service.decide(proposal.proposalId, "approve", proposal.digest);
  await run.close();
  const next = async () => {
    run = await openLocal(folder.path);
    return (input: object) => {
      const { status, body } = run.service.call(run.service.authenticate(`Bearer ${agent.token}`), "apply", input, 0, () => false);
      assert.equal(status, 200, body);
      return JSON.parse(body) as Json;
    };
  };
  const input = { ...at, proposalId: proposal.proposalId, digest: proposal.digest }, first = (await next())(input), version = run.state(at).workingVersion;
  await run.close();
  const second = (await next())(input);
  assert.deepEqual(second.receipt, first.receipt);
  assert.equal(run.state(at).workingVersion, version);
  await run.close();
  await folder.remove();
});

test("a client that is gone before the commit changes nothing", async () => {
  const { at, agent, preview, version } = await open(), proposal = preview(rename("Gone")), start = version();
  approve(proposal);
  const { body } = local.service.call(local.service.authenticate(`Bearer ${agent.token}`), "apply", { ...at, proposalId: proposal.proposalId, digest: proposal.digest }, 0, () => true);
  assert.equal(JSON.parse(body).error.code, "timeout");
  assert.equal(version(), start);
});

test("automatic apply takes additions from its list and nothing else", async () => {
  const { root, preview, apply, applyCode } = await open("auto");
  const plain = preview([["artifact.create", { id: "$n", kind: "documentation", title: "Note", ownerRef: { kind: "component", id: ids.orders }, body: { markdown: "x" } }], ["trace.create", { from: { kind: "artifact", id: "$n" }, to: { kind: "component", id: ids.orders }, kind: "documents", note: "" }]]);
  assert.equal(plain.state, "eligible_auto");
  assert.equal(apply(plain).receipt.by, "agent");
  const reviewed: [string, object][][] = [
    rename("Auto"), [["group.delete", { id: ids.group }]], [["trace.delete", { id: ids.trace }]], [["entity.remove", { target: { kind: "component", id: ids.web } }]],
    [["artifact.edit", { id: ids.requirement, edits: [{ action: "set", fields: { status: "accepted" } }] }]],
    Array.from({ length: 11 }, (_, index): [string, object] => ["group.create", { scopeId: root, name: `G${index}`, memberIds: [] }]),
  ];
  for (const list of reviewed) {
    const proposal = preview(list);
    assert.equal(proposal.state, "pending_review", list[0]![0]);
    assert.equal(applyCode(proposal), "approval_required");
    local.service.decide(proposal.proposalId, "deny", proposal.digest);
  }
  // A person may still stop an automatic one before the agent applies it.
  const stopped = preview([["group.create", { scopeId: root, name: "Stopped", memberIds: [] }]]);
  assert.equal(stopped.state, "eligible_auto");
  local.service.decide(stopped.proposalId, "deny", stopped.digest);
  assert.equal(applyCode(stopped), "proposal_denied");
});

test("a new component can be automatic, because its position is an addition", async () => {
  const { root, preview } = await open("auto"), proposal = preview([["component.create", { scopeId: root, definitionRef: core("redis"), name: "Cache" }]]);
  assert.equal(proposal.state, "eligible_auto", JSON.stringify(proposal.summary));
});

test("a connection keeps a limited number of open proposals", async () => {
  const { preview, failed } = await open();
  for (let index = 0; index < 10; index += 1) preview(rename(`N${index}`));
  assert.equal(failed(rename("One more")).code, "too_many_proposals");
  local.time.now += 16 * 60_000;
  preview(rename("After they expired"));
});

test("large changes are refused as a whole, and long differences are paged completely", async () => {
  const { failed, preview, status, root } = await open();
  const text = "x".repeat(60_000), doc = (index: number): [string, object] => ["artifact.create", { kind: "documentation", title: `D${index}`, ownerRef: { kind: "component", id: ids.orders }, body: { markdown: text } }];
  assert.equal(failed([doc(1), doc(2), doc(3)]).code, "input_too_large");
  const many = preview(Array.from({ length: 25 }, (_, index): [string, object] => ["component.create", { scopeId: root, definitionRef: core("redis"), name: `Cache ${index}` }]));
  const seen: Json[] = [];
  for (let cursor: string | undefined; ;) {
    const page = status(many.proposalId, { diff: true, ...(cursor && { cursor }) });
    seen.push(...page.changes);
    if (!(cursor = page.next)) break;
  }
  assert.equal(seen.length, many.summary.total);
  // A long value is marked for the agent and complete for the reviewer.
  const long = preview([doc(1)]), change = status(long.proposalId, { diff: true }).changes.find(({ kind }: Json) => kind === "artifact");
  assert.ok(change.after.$bytes > 60_000);
  assert.equal((local.service.proposals.page(long.proposalId).changes.find(({ kind }) => kind === "artifact")!.after as Json).body.markdown, text);
});

test("a definition made by a person is not offered or usable unless the branch uses it", async () => {
  const { root, failed, agent, at } = await open(), source = local.storage.catalog.resolve({ definitionId: "systemarch.core/service", version: "1.0.0" })!.definition;
  local.storage.catalog.save({ ...source, id: `systemarch.custom/${uuid(700)}`, name: "Secret box", provenance: { source: "custom" } });
  assert.equal(agent.ok("query", { ...at, kinds: ["definition"], text: "Secret box" }).total, 0);
  assert.ok(failed([["component.create", { scopeId: root, definitionRef: { definitionId: `systemarch.custom/${uuid(700)}`, version: source.version } }]]).code === "invalid_operation");
});

test("activity names what happened without tokens or model text", async () => {
  const { agent, preview, apply, applyCode } = await open(), proposal = preview(rename("Private name"), { reason: "Private reason" });
  applyCode(proposal);
  applyCode(proposal);
  approve(proposal);
  apply(proposal);
  const { items } = local.service.activity({ grantId: agent.id }), text = JSON.stringify(items);
  assert.deepEqual(items.map(({ event, outcome }) => `${event} ${outcome}`), ["apply ok", "review ok", "apply approval_required", "preview ok", "connection.create ok"], "the repeated refusal is written once");
  for (const secret of [agent.token, "sag_", "Private name", "Private reason"]) assert.ok(!text.includes(secret));
});

/** Every operation once, with real input on the shop. This is the evidence behind the coverage table. */
const everyOperation = (root: string): Record<string, object> => ({
  "scope.update": { id: root, name: "Shop" }, "scope.createInterior": { id: "$in", ownerComponentId: "$box", name: "Inside", viewId: "$inView" }, "scope.delete": { id: ids.interior },
  "component.create": { scopeId: root, definitionRef: core("redis"), name: "Cache" }, "component.update": { id: ids.orders, description: "" }, "component.tags": { id: ids.web, tags: ["zone:edge"] },
  "component.delete": { id: ids.secondOrders }, "component.upgrade": { id: ids.secondOrders, target: core("service") },
  "interface.create": { ownerComponentId: ids.billing, name: "In", direction: "in", interaction: "async-message" }, "interface.update": { id: ids.webOut, protocol: null }, "interface.map": { id: "$outer", targetInterfaceId: "$innerPort" },
  "interface.delete": { id: ids.webOut, removeRelationshipIds: [ids.callOrders] },
  "relationship.create": { source: { componentId: ids.web }, target: { componentId: ids.billing }, kind: "calls", label: "Pay" }, "relationship.update": { id: ids.callOrders, properties: { timeout: "2 s" } }, "relationship.delete": { id: ids.billingBack },
  "relationship-kind.create": { name: "approves", directionMeaning: "The source approves." },
  "group.create": { scopeId: root, name: "Edge", memberIds: [ids.web] }, "group.update": { id: ids.group, name: "Heart" }, "group.delete": { id: ids.group }, "group.collapse": { id: ids.group, viewId: ids.view, collapsed: true },
  "view.create": { scopeId: root, name: "World", kind: "world" }, "view.rename": { id: ids.view, name: "All" }, "view.duplicate": { id: ids.view, newId: "$copy", name: "Copy" }, "view.delete": { id: "$gone" },
  "view.layout": { id: ids.view, placements: [{ componentId: ids.web, position: { x: 1, y: 2 } }] }, "view.route": { id: ids.view, relationshipId: ids.callOrders, route: { style: "orthogonal", waypoints: [{ x: 1, y: 1 }] } }, "view.reveal": { id: "$fresh" },
  "engineering-view.create": { artifactId: ids.flow, name: "Wide" }, "engineering-view.rename": { id: "$diagram", name: "Wider" }, "engineering-view.delete": { id: "$diagram" }, "engineering.layout": { id: ids.flow, nodeId: ids.submit, position: { x: 9, y: 9 } },
  "artifact.create": { kind: "documentation", title: "Note", ownerRef: { kind: "scope", id: root }, body: { markdown: "x" } },
  "artifact.edit": { id: ids.contract, edits: [{ action: "add", target: { kind: "operation", id: ids.createOrder }, list: "response", item: { id: "$field", name: "total", type: "number", required: true, description: "" } }] },
  "artifact.delete": { id: ids.documentation }, "contract.bind": { id: ids.callOrders, target: "relationship", contractId: ids.contract },
  "trace.create": { from: { kind: "component", id: ids.database }, to: { kind: "artifact", id: ids.requirement }, kind: "satisfies", note: "" }, "trace.update": { id: ids.trace, note: "Checked" }, "trace.delete": { id: ids.trace },
  "review.configure": { ruleId: "missing-timeout", setting: { enabled: false } }, "review-rule.save": { id: "$rule", name: "R", enabled: true, severity: "warning", selector: {}, condition: { op: "property", key: "owner", test: "missing" }, message: "m", suggestion: "" }, "review-rule.delete": { id: ids.rule },
  "scenario.save": { id: "$walk", kind: "behavior", name: "Second", flowId: ids.flow, assumptions: "", loops: {}, choices: {}, outcomes: { [ids.submit]: "failure" }, maxSteps: 10 }, "scenario.delete": { id: ids.scenario },
  "entity.remove": { target: { kind: "component", id: ids.orders } },
});
const preparation = (root: string): Record<string, [string, object][]> => ({
  "scope.createInterior": [["component.create", { id: "$box", scopeId: root, definitionRef: core("composite") }]],
  "interface.map": [["interface.create", { id: "$outer", ownerComponentId: ids.composite, name: "Out", direction: "in", interaction: "sync-request" }], ["component.create", { id: "$inner", scopeId: ids.interior, definitionRef: core("service") }], ["interface.create", { id: "$innerPort", ownerComponentId: "$inner", name: "In", direction: "in", interaction: "sync-request" }]],
  "view.delete": [["view.create", { id: "$gone", scopeId: root, name: "Short", kind: "structural" }], ["view.create", { id: "$stays", scopeId: root, name: "Stays", kind: "structural" }]],
  "view.reveal": [["view.create", { id: "$fresh", scopeId: root, name: "Fresh", kind: "structural" }]],
  "engineering-view.rename": [["engineering-view.create", { id: "$diagram", artifactId: ids.flow, name: "Wide" }]],
  "engineering-view.delete": [["engineering-view.create", { id: "$diagram", artifactId: ids.flow, name: "Wide" }], ["group.create", { scopeId: root, name: "Kept", memberIds: [] }]],
});

test("every operation works from preview to receipt", async () => {
  const { at, root, preview, apply, version } = await open(), start = local.state(at);
  assert.deepEqual(Object.keys(everyOperation(root)).sort(), operations.map(({ name }) => name).sort());
  for (const [name, input] of Object.entries(everyOperation(root))) {
    // Each operation starts from the same shop.
    local.storage.repository.transact(() => local.storage.repository.working.replaceState(at.projectId, at.branchId, version(), start.state, "Reset"));
    const proposal = preview([...preparation(root)[name] ?? [], [name, input]]), before = local.state(at).state;
    const { changes } = local.service.proposals.page(proposal.proposalId);
    approve(proposal);
    apply(proposal);
    assert.deepEqual(reviewDiff(before, local.state(at).state), changes, name);
    if (!autoOperations.has(name)) assert.notEqual(proposal.state, "eligible_auto");
    local.time.now += 61_000;
  }
});

test("each kind of document can be added and edited", async () => {
  const { at, preview, apply, version } = await open(), variants = operations.find(({ name }) => name === "artifact.create")!.variants!;
  for (const [kind, { example }] of Object.entries(variants.values)) {
    // The examples name components that do not exist. Point them at the shop.
    const input = JSON.parse(JSON.stringify(example).replaceAll("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", ids.orders)) as Json;
    const created = preview([["artifact.create", input]]);
    approve(created);
    apply(created);
    const id = created.created.$new as string, start = version(), edited = preview([["artifact.edit", { id, edits: [{ action: "set", fields: { title: `${kind} two`, tags: ["edited"] } }] }]]);
    approve(edited);
    apply(edited);
    const saved = local.state(at).state.semantic.artifacts![id]!;
    assert.equal(saved.kind, kind);
    assert.equal(saved.title, `${kind} two`);
    assert.equal(version(), start + 1);
    local.time.now += 61_000;
  }
});

test("targeted document edits keep everything they do not name", async () => {
  const { at, preview, apply, failed, status } = await open(), before = structuredClone(local.state(at).state.semantic.artifacts![ids.data]!) as Json;
  const proposal = preview([["artifact.edit", { id: ids.data, edits: [
    { action: "set", target: { kind: "data-attribute", id: ids.lineOrder }, fields: { classification: "confidential" } },
    { action: "add", target: { kind: "data-entity", id: ids.lineEntity }, list: "attributes", before: ids.lineOrder, item: { id: "$price", name: "price", type: "decimal", nullable: false, classification: "internal", description: "" } },
  ] }]]);
  assert.deepEqual(status(proposal.proposalId, { diff: true }).changes.map(({ change, kind, field }: Json) => [change, kind, field ?? ""]).sort(), [["added", "data-attribute", ""], ["changed", "artifact", "updatedAt"], ["changed", "data-attribute", "classification"], ["changed", "data-entity", "attributes (order)"]].sort());
  approve(proposal);
  apply(proposal);
  const saved = local.state(at).state.semantic.artifacts![ids.data]! as Json, line = saved.body.entities[1];
  assert.deepEqual(line.attributes.map(({ name }: Json) => name), ["id", "price", "orderId"]);
  assert.deepEqual(saved.body.mappings, before.body.mappings);
  assert.deepEqual(saved.body.entities[0], before.body.entities[0]);
  for (const edits of [[{ action: "set", fields: { kind: "flow" } }], [{ action: "set", fields: { "body.entities": [] } }], [{ action: "set", fields: { "body.nothing.here": 1 } }], [{ action: "set", fields: { "__proto__.x": 1 } }], [{ action: "add", list: "constructor", item: {} }]]) {
    assert.equal(failed([["artifact.edit", { id: ids.data, edits }]]).code, "invalid_input", JSON.stringify(edits));
  }
});
