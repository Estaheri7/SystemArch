import { createHash } from "node:crypto";
import { captureBlueprint, validateDocument } from "@systemarch/domain";
import type { ArchitectureDocument, Blueprint, DefinitionPin, DefinitionRef } from "@systemarch/domain";

/** Stable IDs keep the built-in example identical on every computer. */
function exampleId(name: string) {
  const hex = createHash("sha256").update(`systemarch-example:${name}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

type Interaction = "sync-request" | "async-message" | "data-access";
const protocols = { "sync-request": "http", "async-message": "message", "data-access": "sql" };

export const examplePack = {
  packId: "systemarch.examples/order-campus", version: "1.0.0", name: "Order campus",
  description: "A small ordering system: web client, gateway, service, database, cache, broker, worker, and a composite data pipeline.",
  license: "Included with SystemArch", author: "SystemArch", provenance: "Built-in example. All values are illustrative, not measurements.",
};

export function exampleBlueprint(resolve: (ref: DefinitionRef) => DefinitionPin | undefined): Blueprint {
  const root = exampleId("root"), pipeline = exampleId("pipeline scope");
  const pins = new Map<string, DefinitionPin>();
  const components: Record<string, unknown> = {}, interfaces: Record<string, unknown> = {}, relationships: Record<string, unknown> = {};

  function component(name: string, slug: string, scopeId = root, values?: Record<string, unknown>) {
    const id = exampleId(name), definitionRef = { definitionId: `systemarch.core/${slug}`, version: "1.0.0" };
    const pin = resolve(definitionRef);
    if (!pin) throw new Error(`The example needs ${definitionRef.definitionId}.`);
    pins.set(definitionRef.definitionId, pin);
    components[id] = { id, scopeId, name, definitionRef, ...(values && { values }) };
    return id;
  }
  function port(owner: string, name: string, direction: "in" | "out", interaction: Interaction, mapping?: string) {
    const id = exampleId(`${owner} ${name}`);
    interfaces[id] = { id, ownerComponentId: owner, name, direction, interaction, protocol: protocols[interaction], ...(mapping && { mapping: { interfaceId: mapping } }) };
    return id;
  }
  function link(source: string, target: string, kind: string, label: string, interaction: Interaction, ports: { from?: string; to?: string } = {}) {
    const id = exampleId(`${source} ${kind} ${target}`);
    relationships[id] = {
      id, kind, label,
      source: { componentId: source, interfaceId: ports.from ?? port(source, `${label} (out)`, "out", interaction) },
      target: { componentId: target, interfaceId: ports.to ?? port(target, `${label} (in)`, "in", interaction) },
    };
    return id;
  }

  const web = component("Web", "web-client"), gateway = component("Gateway", "api-gateway", root, { authentication: "token" });
  const orders = component("Orders", "service", root, { replicas: 2 }), database = component("Orders database", "postgresql");
  const broker = component("Order events", "queue", root, { delivery: "at-least-once" }), worker = component("Fulfilment worker", "worker", root, { replicas: 1 });
  const cache = component("Order cache", "cache"), data = component("Data Pipeline", "composite");
  const ingest = component("Ingest", "etl-stage", pipeline, { stage: "extract" }), transform = component("Transform", "etl-stage", pipeline, { stage: "transform" });
  const store = component("Store", "object-store", pipeline);

  link(web, gateway, "calls", "Place order", "sync-request");
  const placeOrder = link(gateway, orders, "routes-to", "Create order", "sync-request");
  const save = link(orders, database, "writes", "Save order", "data-access");
  link(orders, cache, "reads", "Read order", "data-access");
  const publish = link(orders, broker, "publishes", "Order placed", "async-message");
  link(worker, broker, "consumes", "Take order events", "async-message");
  link(ingest, transform, "calls", "Raw records", "sync-request");
  link(transform, store, "writes", "Clean records", "data-access");
  const events = port(ingest, "Order feed", "in", "async-message"), results = port(store, "Clean data", "out", "data-access");
  link(broker, data, "publishes", "Order feed", "async-message", { to: port(data, "Order feed", "in", "async-message", events) });
  port(data, "Clean data", "out", "data-access", results);

  const artifact = (name: string, kind: string, ownerRef: unknown, description: string, body: unknown) => ({
    id: exampleId(name), title: name, kind, ownerRef, description, status: "draft", tags: [], provenance: { source: "authored" }, createdAt: 0, updatedAt: 0, body,
  });
  const requirement = artifact("Placed orders are stored", "requirement", { kind: "scope", id: root }, "", {
    category: "functional", priority: "high", source: "Example", rationale: "A confirmed order must not be lost.",
    criteria: [{ id: exampleId("criterion"), statement: "Every accepted order has one stored record.", metric: "" }],
  });
  const decision = artifact("Publish order events through a broker", "decision", { kind: "scope", id: root }, "", {
    decisionStatus: "accepted", context: "Fulfilment and reporting should not slow down ordering.",
    options: [{ id: exampleId("option broker"), name: "Message broker", description: "" }, { id: exampleId("option calls"), name: "Direct calls", description: "" }],
    decision: "Message broker", reason: "Consumers can fail or fall behind without blocking orders.",
    consequences: "Consumers must tolerate duplicate messages.", affected: [{ kind: "component", id: broker }],
  });
  const field = (name: string, type: string) => ({ id: exampleId(`field ${name}`), name, type, required: true, description: "" });
  const contract = artifact("Orders API", "contract", { kind: "component", id: orders }, "", {
    protocol: "http", version: "1", auth: "Token checked at the gateway", operations: [{
      id: exampleId("operation"), name: "createOrder", method: "POST", path: "/orders",
      request: [field("customerId", "string"), field("total", "number")], response: [field("orderId", "string")], errors: [],
    }],
  });
  const trace = (from: unknown, to: unknown, kind: string) => {
    const id = exampleId(`trace ${kind} ${JSON.stringify(to)}`);
    return [id, { id, from, to, kind, note: "" }] as const;
  };
  const edge = relationships[placeOrder] as object;
  relationships[placeOrder] = { ...edge, contractId: contract.id };

  const grid = [[web, 0, 0], [gateway, 3, 0], [orders, 6, 0], [database, 9, -2], [cache, 9, 1], [broker, 6, 4], [worker, 3, 4], [data, 9, 4]] as const;
  const view = (name: string, kind: string, scopeId: string, places: readonly (readonly [string, number, number])[], scale: readonly [number, number]) => ({
    id: exampleId(`view ${name}`), name, kind, scopeId, layoutByEntityId: Object.fromEntries(places.map(([id, x, y]) => [id, { x: x * scale[0], y: y * scale[1] }])),
  });
  const views = [
    view("World", "world", root, grid, [1, 1]), view("Structure", "structural", root, grid, [90, 90]),
    view("Pipeline", "world", pipeline, [[ingest, 0, 0], [transform, 3, 0], [store, 6, 0]], [1, 1]),
  ];
  const checked = validateDocument({
    schemaVersion: 1,
    semantic: {
      rootScopeId: root,
      scopes: { [root]: { id: root, ownerComponentId: null, name: "Order campus" }, [pipeline]: { id: pipeline, ownerComponentId: data, name: "Data Pipeline" } },
      components, interfaces, relationships, definitions: [...pins.values()],
      artifacts: Object.fromEntries([requirement, decision, contract].map((entry) => [entry.id, entry])),
      traceLinks: Object.fromEntries([
        trace({ kind: "component", id: orders }, { kind: "artifact", id: requirement.id }, "satisfies"),
        trace({ kind: "relationship", id: save }, { kind: "artifact", id: requirement.id }, "implements"),
        trace({ kind: "artifact", id: decision.id }, { kind: "relationship", id: publish }, "documents"),
      ]),
    },
    presentation: { views: Object.fromEntries(views.map((entry) => [entry.id, entry])) },
  });
  if (!checked.ok) throw new Error(`The built-in example is not valid: ${checked.issues[0]?.message}`);
  const document: ArchitectureDocument = checked.document;
  return captureBlueprint(document, {
    mode: "project", scopeId: root, componentIds: [], artifactIds: [], viewIds: views.map(({ id }) => id), omitIds: [],
    parameters: [{ key: "order-replicas", label: "Order service replicas", componentId: orders, propertyKey: "replicas" }],
  });
}
