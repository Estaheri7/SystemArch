import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { branchCommandSchema, entityIdSchema } from "@systemarch/domain";
import { agentLimits, framedBytes } from "@systemarch/local-http/agent";
import { z } from "zod";
import { aliasResolver, idFields, idLists, idMaps } from "../src/features/agents/aliases.js";
import { AgentProblem } from "../src/features/agents/problem.js";
import { autoOperations, excludedCommands, operationByName, operations } from "../src/features/agents/registry.js";
import type { Operation } from "../src/features/agents/registry.js";
import { readSchemas } from "../src/features/agents/schemas.js";
import type { Json } from "./support/server.js";

const forms = (operation: Operation) => operation.variants
  ? Object.entries(operation.variants.values).map(([form, value]) => ({ name: `${operation.name}#${form}`, operation, ...value }))
  : [{ name: operation.name, operation, input: operation.input, example: operation.example }];
const code = (action: () => unknown) => { try { action(); } catch (error) { if (error instanceof AgentProblem) return error.body.code; throw error; } return "ok"; };

test("every app command is offered or excluded with a reason", () => {
  const kinds = branchCommandSchema.options.map((option) => option.shape.kind.value as string);
  for (const kind of kinds) assert.ok(operationByName.has(kind) !== Object.hasOwn(excludedCommands, kind), `${kind} has to be in exactly one list`);
  for (const kind of Object.keys(excludedCommands)) assert.ok(kinds.includes(kind));
  assert.deepEqual(operations.map(({ name }) => name).filter((name) => !kinds.includes(name)), ["artifact.edit"]);
  assert.equal(new Set(operations.map(({ name }) => name)).size, operations.length);
});

test("automatic operations are additions only", () => {
  for (const name of autoOperations) assert.equal(operationByName.get(name)?.risk, "additive", name);
  for (const { name, risk } of operations) if (/delete|remove|upgrade/.test(name)) assert.equal(risk, "destructive", name);
});

test("every example is valid once its names are replaced, and unknown fields are refused", () => {
  for (const operation of operations) for (const { name, input, example } of forms(operation)) {
    const resolved = aliasResolver(randomUUID).resolve(operation, example, 0);
    assert.ok(!JSON.stringify(resolved).includes('"$'), `${name} keeps a name`);
    for (const schema of new Set([input, operation.input])) {
      const parsed = schema.safeParse(resolved);
      assert.ok(parsed.success, `${name}: ${parsed.error?.message}`);
      assert.ok(!schema.safeParse({ ...resolved, unexpected: 1 }).success, `${name} accepts an unknown field`);
    }
  }
});

test("the list of ID fields covers every ID in every schema", () => {
  const idText = JSON.stringify((z.toJSONSchema(entityIdSchema) as Json).pattern);
  const isId = (node: Json) => node && typeof node === "object" && JSON.stringify(node.pattern) === idText;
  const problems = new Set<string>();
  function walk(node: Json, key: string, path: string) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { for (const entry of node) walk(entry, key, path); return; }
    if (isId(node) && !idFields.has(key)) problems.add(`${path} (field)`);
    if (isId(node.items) || node.items?.anyOf?.some(isId)) { if (!idLists.has(key)) problems.add(`${path} (list)`); } else walk(node.items, `${key}[]`, `${path}[]`);
    if (isId(node.propertyNames)) {
      if (!idMaps.has(key)) problems.add(`${path} (map)`);
      if (key !== "choices" && !isId(node.additionalProperties)) walk(node.additionalProperties, `${key}{}`, `${path}{}`);
    } else walk(node.additionalProperties, `${key}{}`, `${path}{}`);
    for (const [name, child] of Object.entries(node.properties ?? {})) walk(child, name, `${path}.${name}`);
    for (const list of ["anyOf", "oneOf", "allOf"]) walk(node[list], key, path);
  }
  for (const operation of operations) for (const { name, input } of forms(operation)) walk(z.toJSONSchema(input, { io: "output", unrepresentable: "any", reused: "inline" }), "", name);
  assert.deepEqual([...problems], []);
});

test("names are declared once, before use, and only stand for IDs", () => {
  const group = operationByName.get("group.create")!, edge = operationByName.get("relationship.create")!, update = operationByName.get("group.update")!, component = operationByName.get("component.create")!;
  const scopeId = randomUUID(), make = () => aliasResolver(randomUUID);
  const names = make();
  const created = names.resolve(component, { id: "$a", scopeId, definitionRef: {}, name: "$a", description: "costs $a" }, 0);
  assert.match(created.id as string, /^[0-9a-f-]{36}$/);
  assert.equal(created.name, "$a", "a text stays a text");
  assert.equal(created.description, "costs $a");
  const link = names.resolve(edge, { id: "$e", source: { componentId: "$a" }, target: { componentId: "$a", interfaceId: scopeId }, kind: "calls", label: "" }, 1) as Json;
  assert.equal(link.source.componentId, created.id);
  assert.equal(link.target.interfaceId, scopeId);
  assert.equal(code(() => names.resolve(group, { id: "$a", scopeId }, 2)), "invalid_reference");
  assert.equal(code(() => make().resolve(group, { id: "$g", scopeId, memberIds: ["$later"] }, 0)), "invalid_reference");
  assert.equal(code(() => make().resolve(update, { id: "$unknown", name: "x" }, 0)), "invalid_reference");
  assert.equal(code(() => make().resolve(group, { id: "$a b", scopeId }, 0)), "invalid_reference");
  // Data written by people is never touched, also when a property is called id.
  const free = make().resolve(edge, { id: "$e", properties: { id: "$x", contractId: "$y" } }, 0) as Json;
  assert.deepEqual(free.properties, { id: "$x", contractId: "$y" });
  // Without an id the new item gets one, and the answer names it.
  const silent = make();
  const item = silent.resolve(group, { scopeId }, 3);
  assert.equal(silent.names().op3, item.id);
});

test("the schema tool stays small and pages what is long", () => {
  assert.ok(framedBytes(JSON.stringify(readSchemas({}))) <= agentLimits.defaultBytes);
  assert.equal((readSchemas({}) as Json).list.length, operations.length);
  assert.ok((readSchemas({ family: "trace" }) as Json).list.every(({ purpose }: Json) => purpose.length > 0));
  for (const operation of operations) for (const { name } of forms(operation)) {
    const text = JSON.stringify(readSchemas({ operations: [name], maxBytes: agentLimits.maxBytes }));
    assert.ok(framedBytes(text) <= agentLimits.maxBytes, name);
    // At the default size, a longer description comes in parts that join to the same text.
    let joined = "", offset: number | undefined = 0;
    while (offset !== undefined) {
      const page = readSchemas({ operations: [name], offset }) as Json;
      assert.ok(framedBytes(JSON.stringify(page)) <= agentLimits.defaultBytes);
      joined += page.part.text;
      offset = page.part.next;
    }
    assert.deepEqual(JSON.parse(joined), JSON.parse(text).items[0], name);
  }
  for (const name of ["project.delete", "undo", "artifact.create#secret", "constructor", "artifact.create#constructor", "sql"]) assert.equal(code(() => readSchemas({ operations: [name] })), "unsupported_operation", name);
});

test("described schemas have the fields of the real validator", () => {
  for (const operation of operations) for (const { name, input } of forms(operation)) {
    const described = JSON.parse(JSON.stringify(readSchemas({ operations: [name], maxBytes: agentLimits.maxBytes }))).items[0].input, real = z.toJSONSchema(input, { io: "output", unrepresentable: "any" }) as Json;
    if (!real.properties) continue;
    assert.deepEqual(Object.keys(described.properties).sort(), Object.keys(real.properties).sort(), name);
    assert.deepEqual(described.required ?? [], (real.required ?? []).filter((field: string) => !(operation.creates && field === "id")), name);
  }
});
