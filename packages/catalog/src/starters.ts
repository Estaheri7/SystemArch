import type { Definition, Property } from "./index.js";

function choice(key: string, label: string, description: string, options: string[], defaultValue?: string): Property {
  return { key, label, description, options, required: false, type: "enum",
    ...(defaultValue === undefined ? {} : { default: defaultValue }) };
}

function quantity(key: string, label: string, description: string, unit: "s" | "GiB"): Property {
  return { key, label, description, unit, required: false, type: "quantity" };
}

const protocol = choice("protocol", "Protocol", "Protocol used for requests.", ["http", "grpc", "tcp"], "http");
const retention = quantity("retention", "Retention period", "How long data is retained.", "s");
const capacity = quantity("capacity", "Storage capacity", "Configured storage limit.", "GiB");
const replicas: Property = { key: "replicas", label: "Replica count", type: "integer", required: false,
  description: "Number of configured replicas." };

const inbound = { key: "inbound", label: "Inbound requests", direction: "in", protocol: "http" } as const;
const outbound = { key: "outbound", label: "Outbound requests", direction: "out", protocol: "http" } as const;
const routing = [inbound, outbound];

function starter(
  slug: string, name: string, category: string, description: string,
  capabilities: string[], properties: Property[] = [], defaultInterfaces: Definition["defaultInterfaces"] = [],
  kind: Definition["kind"] = "generic",
): Definition {
  return {
    id: `systemarch.core/${slug}`, version: "1.0.0", name, category, description, kind,
    capabilities, properties, defaultInterfaces,
    visualRef: { id: `systemarch.visual/${category.toLowerCase()}`, version: "1.0.0" },
    provenance: { source: "builtin" },
  };
}

export const starters = [
  starter("actor", "Actor", "Clients", "A person or role interacting with the architecture.", ["initiate-interaction"]),
  starter("web-client", "Web client", "Clients", "An application running in a browser.", ["send-requests"], [protocol], [outbound]),
  starter("mobile-client", "Mobile client", "Clients", "An application running on a mobile device.", ["send-requests"], [protocol], [outbound]),
  starter("cli-client", "CLI client", "Clients", "A command line application.", ["send-requests"], [], [outbound]),
  starter("service", "Service", "Compute", "A process exposing application behavior.", ["handle-requests"], [protocol, replicas], [inbound]),
  starter("worker", "Worker", "Compute", "A process consuming background work.", ["consume-jobs"], [replicas]),
  starter("batch-job", "Batch job", "Compute", "A job processing a bounded set of inputs.", ["batch-processing"], [quantity("timeout", "Timeout", "Maximum job duration.", "s")]),
  starter("function", "Function", "Compute", "A runtime invoked by a request or event.", ["on-demand-execution"], [quantity("timeout", "Timeout", "Maximum invocation duration.", "s")]),
  starter("api-gateway", "API gateway", "Routing", "An entry point that routes requests and can apply policy.", ["route-requests", "authenticate"],
    [protocol, choice("authentication", "Authentication", "Policy applied at the gateway.", ["none", "token", "mutual-tls"])], routing),
  starter("reverse-proxy", "Reverse proxy", "Routing", "A proxy forwarding requests to upstream services.", ["forward-requests"], [protocol], routing),
  starter("load-balancer", "Load balancer", "Routing", "Distributes requests across targets.", ["balance-requests"],
    [choice("strategy", "Strategy", "How targets are selected.", ["round-robin", "least-connections", "hash"])], routing),
  starter("relational-db", "Relational database", "Data", "A database organized around relational tables.", ["transactions", "sql"], [capacity, replicas]),
  starter("nosql-db", "NoSQL database", "Data", "A database using a nonrelational data model.", ["store-records"], [capacity, replicas,
    choice("consistency", "Consistency", "Configured read consistency policy.", ["strong", "eventual"])]),
  starter("cache", "Cache", "Data", "Temporary storage for reusable values.", ["cache-values"],
    [quantity("ttl", "Time to live", "How long entries remain valid.", "s"),
      choice("eviction", "Eviction policy", "How entries are selected for eviction.", ["lru", "lfu", "fifo"])]),
  starter("search", "Search index", "Data", "An index for retrieving matching records.", ["index-records", "search-records"], [capacity]),
  starter("queue", "Queue", "Messaging", "Buffers messages for consumers.", ["buffer-messages"], [retention,
    choice("delivery", "Delivery", "Expected delivery guarantee.", ["at-most-once", "at-least-once"])]),
  starter("event-stream", "Event stream", "Messaging", "An ordered event log supporting replay.", ["append-events", "replay-events"], [retention]),
  starter("object-store", "Object store", "Storage", "Stores objects addressed by keys.", ["store-objects"], [capacity, retention]),
  starter("external-system", "External system", "Structure", "A dependency operated outside the modeled system.", ["integrate"], [protocol], [inbound]),
  starter("composite", "Composite system", "Structure", "A system grouping related architecture elements.", ["contain-components"], [], [], "composite"),
  starter("boundary", "Boundary", "Structure", "A logical separation between parts of an architecture.", ["separate-contexts"]),
  starter("deployment-node", "Deployment node", "Platform", "A host or runtime that can run deployed workloads.", ["host-workloads"],
    [quantity("memory", "Memory", "Configured memory available to workloads.", "GiB")]),
  starter("monitor", "Monitor", "Observability", "A collector that receives telemetry and evaluates signals.", ["collect-telemetry", "evaluate-signals"], [retention]),
];
