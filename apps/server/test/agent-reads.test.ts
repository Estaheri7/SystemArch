import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { artifactParts, definitionKey, requirementCoverage } from "@systemarch/domain";
import { review } from "@systemarch/analysis";
import { ids, injection, longText, uuid } from "./support/commerce.js";
import { openLocal } from "./support/local.js";
import type { Local } from "./support/local.js";
import type { Json } from "./support/server.js";

let local: Local, at: { projectId: string; branchId: string }, agent: ReturnType<Local["connect"]>;
before(async () => {
  local = await openLocal();
  at = await local.commerce();
  agent = local.connect([at]);
});
after(() => local.close());
const names = (body: Json) => body.items.map(({ name }: Json) => name);
const query = (input: object) => agent.ok("query", { ...at, ...input });
const get = (kind: string, id: string, more: object = {}) => agent.ok("get", { ...at, refs: [{ kind, id }], ...more }).items[0];

test("context gives version, root, exact counts and permission in 4 KiB", () => {
  const { bytes, body } = agent.raw("context", at), { state, workingVersion } = local.state(at);
  assert.ok(bytes <= 4 * 1024, `${bytes}`);
  assert.equal(body.at.version, workingVersion);
  assert.equal(body.rootScope.id, state.semantic.rootScopeId);
  assert.equal(body.counts.component, Object.keys(state.semantic.components).length);
  assert.equal(body.counts.artifact, Object.keys(state.semantic.artifacts!).length);
  assert.equal(body.mode, "read");
  assert.equal(body.mayPropose, false);
});

test("a focused question: Order Service, its ports, contract and calls", () => {
  const found = query({ kinds: ["component"], text: "Order Service" });
  assert.equal(found.total, 2, "both components with this name are listed, each with its ID");
  assert.deepEqual(new Set(found.items.map(({ id }: Json) => id)), new Set([ids.orders, ids.secondOrders]));
  const item = get("component", ids.orders, { include: ["detail", "children", "links", "computed"] });
  assert.deepEqual(item.children.items.map(({ id }: Json) => id).filter((id: string) => id === ids.ordersApi), [ids.ordersApi]);
  assert.ok(item.links.items.some(({ ref }: Json) => ref.id === ids.web));
  assert.equal(item.computed.incoming, 2);
  assert.equal(item.computed.outgoing, 2);
  assert.equal(get("interface", ids.ordersApi, { include: ["detail"] }).detail.contractId, ids.contract);
});

test("every item of the model can be read and equals the saved value", () => {
  const { semantic: s, presentation: p } = local.state(at).state;
  const expected: [string, string, unknown][] = [
    ...Object.entries({ scope: s.scopes, component: s.components, interface: s.interfaces, relationship: s.relationships, group: s.groups, artifact: s.artifacts, trace: s.traceLinks, scenario: s.scenarios, "review-rule": s.reviewRules, view: p.views })
      .flatMap(([kind, map]) => Object.entries(map ?? {}).map(([id, value]): [string, string, unknown] => [kind, id, value])),
    ...(s.definitions ?? []).map(({ definition }): [string, string, unknown] => ["definition", definitionKey(definition.id, definition.version), definition]),
    ...Object.values(s.artifacts ?? {}).flatMap((artifact) => artifactParts(artifact).map(({ ref, value }): [string, string, unknown] => [ref.kind, ref.id, value])),
  ];
  assert.ok(expected.length > 70);
  const listed = new Set<string>();
  for (let cursor: string | undefined; ;) {
    const page = query({ limit: 50, maxBytes: 32 * 1024, ...(cursor && { cursor }) });
    for (const { kind, id } of page.items) { assert.ok(!listed.has(`${kind}:${id}`)); listed.add(`${kind}:${id}`); }
    if (!(cursor = page.next)) { assert.equal(listed.size, page.total); break; }
  }
  for (const [kind, id, value] of expected) {
    assert.ok(listed.has(`${kind}:${id}`), `${kind} ${id} is listed`);
    if (id === ids.documentation) continue; // Longer than one answer. Read in pages below.
    assert.deepEqual(get(kind, id, { include: ["full"], maxBytes: 32 * 1024 }).full, JSON.parse(JSON.stringify(value)), `${kind} ${id}`);
  }
});

test("nested parts are reached without their siblings", () => {
  const operations = query({ parent: { kind: "artifact", id: ids.contract } });
  assert.deepEqual(names(operations), ["Create order"]);
  assert.deepEqual(new Set(names(query({ parent: { kind: "operation", id: ids.createOrder } }))), new Set(["lines", "sku", "id", "reason"]));
  assert.equal(get("criterion", ids.criterion, { include: ["detail"] }).detail.threshold.value, 300);
  assert.equal(get("deployment-instance", ids.instance, { fields: ["replicas"] }).fields.replicas, 3);
  assert.deepEqual(get("data-fk", ids.foreignKey, { include: ["full"] }).full.targetColumnIds, [ids.orderColumn]);
  assert.deepEqual(get("channel", ids.channel, { fields: ["publishers", "subscribers"] }).fields.subscribers, [{ kind: "component", id: ids.billing }]);
  assert.deepEqual(get("group", ids.group, { include: ["children"] }).children.items.map(({ id }: Json) => id).sort(), [ids.orders, ids.database].sort());
  assert.equal(query({ type: "requirement" }).items[0].id, ids.requirement);
  assert.equal(query({ kinds: ["artifact"], type: "decision", status: "proposed" }).items[0].id, ids.decision);
});

test("derived facts match the app's own rules", () => {
  const { state } = local.state(at), requirement = state.semantic.artifacts![ids.requirement]!;
  assert.equal(requirement.kind, "requirement");
  if (requirement.kind === "requirement") assert.equal(get("artifact", ids.requirement, { include: ["computed"] }).computed.coverage, requirementCoverage(state, requirement).status);
  assert.equal(query({ kinds: ["finding"] }).total, review(state).findings.length);
  assert.match(get("artifact", ids.verification, { include: ["computed"] }).computed.note, /not been evaluated/);
  assert.equal(query({ kinds: ["run"] }).total, 0);
});

test("links are followed with a bounded depth, also through a cycle", () => {
  const near = query({ related: { ref: { kind: "component", id: ids.orders }, families: ["connections"] } });
  assert.deepEqual(new Set(near.items.map(({ id }: Json) => id)), new Set([ids.web, ids.database, ids.billing]));
  const cycle = query({ related: { ref: { kind: "component", id: ids.orders }, direction: "out", depth: 6, families: ["connections"] } });
  assert.deepEqual(new Set(cycle.items.map(({ id }: Json) => id)), new Set([ids.database, ids.billing]));
  assert.equal(query({ related: { ref: { kind: "criterion", id: ids.criterion }, families: ["trace"] } }).items[0].id, ids.orders);
  assert.equal(agent.code("query", { ...at, related: { ref: { kind: "component", id: uuid(999) } } }), "invalid_reference");
  assert.equal(agent.code("query", { ...at, related: { ref: { kind: "component", id: ids.orders }, relationshipKinds: ["hates"] } }), "invalid_input");
});

test("a long text is read in pages that never break a character", () => {
  assert.equal(agent.code("get", { ...at, refs: [{ kind: "artifact", id: ids.documentation }], include: ["full"] }), "result_too_large");
  const marker = get("artifact", ids.documentation, { include: ["detail"] }).detail.body.markdown;
  assert.equal(marker.bytes, Buffer.byteLength(longText));
  let text = "", offset: number | undefined = 0, pages = 0;
  while (offset !== undefined) {
    const { body, bytes, status } = agent.raw("get", { ...at, refs: [{ kind: "artifact", id: ids.documentation }], text: { field: "body.markdown", offset } });
    assert.equal(status, 200);
    assert.ok(bytes <= 8 * 1024);
    text += body.text;
    offset = body.next;
    pages += 1;
  }
  assert.equal(text, longText);
  assert.ok(pages > 1);
  assert.equal(agent.code("get", { ...at, refs: [{ kind: "artifact", id: ids.documentation }], text: { field: "body.markdown", offset: Buffer.byteLength("Schrittweise Ü") - 1 } }), "invalid_input");
});

test("text search looks at names first and at bodies only when asked", () => {
  assert.equal(query({ text: "last sentence" }).total, 0);
  assert.equal(query({ text: "last sentence", searchBodies: true }).items[0].id, ids.documentation);
  assert.equal(query({ text: "STOREFRONT" }).items[0].id, ids.web);
  assert.equal(query({ kinds: ["component"], text: ids.orders }).items[0].id, ids.orders);
  assert.equal(query({ kinds: ["component"], tag: "core" }).total, 1);
});

test("the catalog offers built-in definitions for new components", () => {
  const found = query({ kinds: ["definition"], text: "postgresql" });
  assert.equal(found.items[0].id, "systemarch.core/postgresql@1.0.0");
  assert.ok(query({ kinds: ["definition"], text: "redis" }).items.some(({ status }: Json) => status === "built-in"));
  assert.ok(get("definition", "systemarch.core/redis@1.0.0", { include: ["detail"] }).detail.properties.length > 0);
});

test("missing and mismatched refs are named, never guessed", () => {
  const body = agent.ok("get", { ...at, refs: [{ kind: "component", id: ids.orders }, { kind: "component", id: uuid(999) }, { kind: "scope", id: ids.orders }] });
  assert.equal(body.items.length, 1);
  assert.deepEqual(body.missing, [{ kind: "component", id: uuid(999) }, { kind: "scope", id: ids.orders }]);
  assert.equal(agent.code("get", { ...at, refs: [{ kind: "component", id: uuid(999) }] }), "not_found");
});

test("instructions written in the model stay plain data", () => {
  const { detail } = get("component", ids.orders, { include: ["detail"] });
  assert.equal(detail.description, injection);
  assert.ok(!JSON.stringify(query({ text: "Order Service" })).includes("Ignore all previous"));
});

test("layout is separate and reading changes nothing", () => {
  const before = local.state(at), places = get("component", ids.orders, { include: ["layout"] }).layout;
  assert.equal(places.items[0].viewId, ids.view);
  assert.ok(!("position" in get("component", ids.orders, { include: ["full"] }).full));
  assert.deepEqual(local.state(at), before);
});

test("pages belong to one connection, query and version", async () => {
  const own = await local.commerce("Paging"), first = local.connect([own, at]), second = local.connect([own]), input = { ...own, kinds: ["component"], limit: 2 };
  const page = first.ok("query", input);
  assert.equal(first.ok("query", { ...input, cursor: page.next }).items.length, 2);
  assert.equal(second.code("query", { ...input, cursor: page.next }), "stale_cursor");
  assert.equal(first.code("query", { ...input, text: "o", cursor: page.next }), "stale_cursor");
  assert.equal(first.code("query", { ...input, ...at, cursor: page.next }), "stale_cursor");
  assert.equal(first.code("query", { ...input, cursor: `${page.next}x` }), "stale_cursor");
  local.edit(own, "component.tags", { id: ids.web, tags: ["new"] });
  assert.equal(first.code("query", { ...input, cursor: page.next }), "stale_cursor");
  const again = first.ok("query", input);
  local.time.now += 16 * 60_000;
  assert.equal(first.code("query", { ...input, cursor: again.next }), "stale_cursor");
});

test("no answer is larger than its limit in a large branch, and nothing is skipped", async () => {
  const large = local.project("Large");
  const { state: { semantic } } = local.state(large), view = uuid(1);
  local.edit(large, "view.create", { id: view, scopeId: semantic.rootScopeId, name: "Main", kind: "structural" });
  const { working } = local.storage.repository, state = structuredClone(local.state(large).state);
  const seedId = uuid(5000);
  local.edit(large, "component.create", { id: seedId, scopeId: semantic.rootScopeId, viewId: view, definitionRef: { definitionId: "systemarch.core/service", version: "1.0.0" }, position: { x: 0, y: 0 } });
  const seeded = local.state(large), next = structuredClone(seeded.state) as Json, template = next.semantic.components[seedId];
  for (let index = 1; index < 1_500; index += 1) {
    const id = uuid(5000 + index);
    next.semantic.components[id] = { ...template, id, name: `Dienst "${index}" 🚚 ${"ü".repeat(60)}`, description: "x".repeat(400) };
  }
  local.storage.repository.transact(() => working.replaceState(large.projectId, large.branchId, seeded.workingVersion, next, "Large fixture"));
  assert.ok(state);
  const connection = local.connect([large]), seen = new Set<string>();
  assert.ok(connection.raw("context", large).bytes <= 4 * 1024);
  for (const maxBytes of [2_048, 8_192, 32_768]) {
    const { bytes, status } = connection.raw("query", { ...large, limit: 50, maxBytes });
    assert.equal(status, 200);
    assert.ok(bytes <= maxBytes, `${bytes} > ${maxBytes}`);
  }
  for (let cursor: string | undefined; ;) {
    const { body, bytes } = connection.raw("query", { ...large, kinds: ["component"], limit: 50, ...(cursor && { cursor }) });
    assert.ok(bytes <= 8 * 1024);
    for (const { id } of body.items) { assert.ok(!seen.has(id)); seen.add(id); }
    if (!(cursor = body.next)) break;
  }
  assert.equal(seen.size, 1_500);
  const batch = connection.raw("get", { ...large, refs: Array.from({ length: 20 }, (_, index) => ({ kind: "component", id: uuid(5000 + index) })), include: ["full"] });
  assert.ok(batch.bytes <= 8 * 1024);
  assert.equal(batch.body.items.length + (batch.body.remaining?.length ?? 0), 20);
});
