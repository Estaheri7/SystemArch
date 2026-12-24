import { artifactReferences, contractNotices, flowReadiness, isComposite, mappingNotices, requirementCoverage, sameTraceRef } from "@systemarch/domain";
import type { Component, ReviewSetting, TraceRef } from "@systemarch/domain";
import type { ReviewContext } from "./context.js";
import { cycles } from "./graph.js";

/** `invalid`: the model contradicts itself. `risk`: declared facts allow a problem. `unknown`: a needed fact is not declared. */
export type Certainty = "invalid" | "risk" | "unknown";
export type Severity = NonNullable<ReviewSetting["severity"]>;
export const ruleCategories = ["integrity", "consistency", "architecture", "security", "behavior", "custom"] as const;
export type RuleCategory = typeof ruleCategories[number];
export interface Observation {
  subjects: TraceRef[];
  evidence?: TraceRef[];
  certainty: Certainty;
  message: string;
  suggestion: string;
  /** Separates several observations about the same subjects. */
  detail?: string;
}
export interface BuiltinRule {
  id: string;
  version: number;
  name: string;
  description: string;
  category: RuleCategory;
  severity: Severity;
  enabled?: boolean;
  parameters?: Record<string, { label: string; default: number }>;
  check: (context: ReviewContext, parameters: Record<string, number>) => Observation[];
}

const component = (id: string): TraceRef => ({ kind: "component", id });
const relationship = (id: string): TraceRef => ({ kind: "relationship", id });
const port = (id: string): TraceRef => ({ kind: "interface", id });
const artifact = (id: string): TraceRef => ({ kind: "artifact", id });
const sync = new Set(["calls", "routes-to"]);
const communicating = new Set(["calls", "routes-to", "publishes", "consumes"]);
const expected: Record<string, string[]> = {
  calls: ["sync-request"], "routes-to": ["sync-request", "stream"], publishes: ["async-message", "stream"], consumes: ["async-message", "stream"],
  reads: ["data-access"], writes: ["data-access"],
};
const sensitive = new Set(["confidential", "restricted", "PII"]);
const isTimeout = (key: string) => key === "timeout" || key.endsWith("-timeout");
const isStore = (context: ReviewContext, entry: Component) => {
  const definition = context.definition(entry);
  return definition?.structuralProfile ? ["data", "storage"].includes(definition.structuralProfile.kind) : ["Data", "Storage"].includes(definition?.category ?? "");
};
const isBroker = (context: ReviewContext, entry: Component) => context.definition(entry)?.category === "Messaging";

export const builtinRules: BuiltinRule[] = [
  {
    id: "port-mismatch", version: 1, category: "consistency", name: "Port mismatch", severity: "error",
    description: "A relationship uses a port in the wrong direction, or its ports declare different protocols or interactions.",
    check: (context) => context.relationships.flatMap((edge) => {
      const from = context.port(edge.source.interfaceId), to = context.port(edge.target.interfaceId), interactions = expected[edge.kind];
      if (!interactions) return [];
      const problems: [string, string][] = [];
      // Consumers and readers take data against the arrow, so both port directions are reasonable for them.
      const directed = edge.kind !== "consumes" && edge.kind !== "reads";
      if (directed && from?.direction === "in") problems.push(["source-direction", `${from.name} only accepts input`]);
      if (directed && to?.direction === "out") problems.push(["target-direction", `${to.name} only provides output`]);
      if (from?.protocol && to?.protocol && from.protocol.toLowerCase() !== to.protocol.toLowerCase()) problems.push(["protocol", `protocols differ: ${from.protocol} and ${to.protocol}`]);
      for (const entry of [from, to]) {
        if (entry?.interaction && entry.interaction !== "generic" && !interactions.includes(entry.interaction)) problems.push([`interaction-${entry.id}`, `${entry.name} declares ${entry.interaction}, not ${interactions.join(" or ")}`]);
      }
      return problems.map(([detail, text]) => ({
        subjects: [relationship(edge.id)], evidence: [from, to].flatMap((entry) => entry ? [port(entry.id)] : []), certainty: "invalid" as const, detail,
        message: `${context.name(relationship(edge.id))}: ${text}.`, suggestion: "Correct the port declaration or choose another port.",
      }));
    }),
  },
  {
    id: "missing-port", version: 1, category: "consistency", name: "Endpoint without a port", severity: "info",
    description: "A communicating relationship does not say which port it uses.",
    check: (context) => context.relationships.filter(({ kind, source, target }) => expected[kind] && (!source.interfaceId || !target.interfaceId)).map((edge) => ({
      subjects: [relationship(edge.id)], evidence: [component(edge.source.componentId), component(edge.target.componentId)], certainty: "unknown",
      message: `${context.name(relationship(edge.id))} has no port at ${!edge.source.interfaceId && !edge.target.interfaceId ? "either end" : edge.source.interfaceId ? "its target" : "its source"}.`,
      suggestion: "Select a port at both ends.",
    })),
  },
  {
    id: "unbound-boundary", version: 1, category: "consistency", name: "Public port not connected inside", severity: "warning",
    description: "A composite's public port has no matching interior port, or the two disagree.",
    check: (context) => Object.values(context.document.semantic.interfaces ?? {}).filter((entry) => isComposite(context.document.semantic, entry.ownerComponentId))
      .flatMap((entry) => mappingNotices(context.document.semantic, entry).map((message) => ({
        subjects: [port(entry.id)], evidence: [component(entry.ownerComponentId), ...(entry.mapping ? [port(entry.mapping.interfaceId)] : [])],
        certainty: entry.mapping ? "invalid" as const : "unknown" as const, detail: message,
        message: `${context.name(component(entry.ownerComponentId))}, port ${context.name(port(entry.id))}: ${message}`, suggestion: "Map the public port to a compatible interior port.",
      }))),
  },
  {
    id: "missing-contract", version: 1, category: "consistency", name: "Missing contract", severity: "info",
    description: "Calls and messages without a bound interface or event contract.",
    check: (context) => context.relationships.filter((edge) => communicating.has(edge.kind) && !edge.contractId && !context.port(edge.source.interfaceId)?.contractId && !context.port(edge.target.interfaceId)?.contractId)
      .map((edge) => ({
        subjects: [relationship(edge.id)], evidence: [component(edge.source.componentId), component(edge.target.componentId)], certainty: "unknown",
        message: `No contract describes ${context.name(relationship(edge.id))}.`, suggestion: "Bind a contract to the relationship or one of its ports.",
      })),
  },
  {
    id: "contract-mismatch", version: 1, category: "consistency", name: "Contract mismatch", severity: "error",
    description: "A bound contract declares something its port or relationship contradicts.",
    check: (context) => [
      ...context.relationships.map((edge) => ({ ref: relationship(edge.id), contractId: edge.contractId })),
      ...Object.values(context.document.semantic.interfaces ?? {}).map((entry) => ({ ref: port(entry.id), contractId: entry.contractId })),
    ].flatMap(({ ref, contractId }) => contractId ? contractNotices(context.document, ref, contractId).filter((message) => !message.endsWith("has no subscriber.")).map((message) => ({
      subjects: [ref], evidence: [artifact(contractId)], certainty: "invalid" as const, detail: message,
      message: `${context.name(ref)}: ${message}`, suggestion: "Make the contract and the port agree.",
    })) : []),
  },
  {
    id: "missing-configuration", version: 1, category: "integrity", name: "Required value missing", severity: "warning",
    description: "A component has no value for a property its definition requires.",
    check: (context) => context.components.flatMap((entry) => {
      const missing = context.definition(entry)?.properties.filter(({ key, required }) => required && entry.values?.[key] === undefined) ?? [];
      return missing.length ? [{
        subjects: [component(entry.id)], certainty: "invalid" as const, message: `${context.name(component(entry.id))} has no value for ${missing.map(({ label }) => label).join(", ")}.`,
        suggestion: "Enter the required values in the inspector.",
      }] : [];
    }),
  },
  {
    id: "default-configuration", version: 1, category: "integrity", name: "Unreviewed defaults", severity: "info", enabled: false,
    description: "Values that still equal the definition's default assumption.",
    check: (context) => context.components.flatMap((entry) => {
      const same = context.definition(entry)?.properties.filter(({ key, default: initial }) => initial !== undefined && JSON.stringify(entry.values?.[key]) === JSON.stringify(initial)) ?? [];
      return same.length ? [{
        subjects: [component(entry.id)], certainty: "unknown" as const, message: `${context.name(component(entry.id))} uses the default for ${same.map(({ label }) => label).join(", ")}.`,
        suggestion: "Confirm that the defaults describe this system.",
      }] : [];
    }),
  },
  {
    id: "missing-capacity", version: 1, category: "behavior", name: "Capacity or timing not declared", severity: "info",
    description: "Quantitative inputs that the component definition asks for but nobody entered.",
    check: (context) => context.components.flatMap((entry) => {
      const definition = context.definition(entry);
      const missing = definition?.quantitativeProfile?.inputs.filter(({ propertyKey }) => entry.values?.[propertyKey] === undefined) ?? [];
      return missing.length ? [{
        subjects: [component(entry.id)], certainty: "unknown" as const,
        message: `${context.name(component(entry.id))} does not declare ${missing.map(({ propertyKey }) => definition?.properties.find(({ key }) => key === propertyKey)?.label ?? propertyKey).join(", ")}.`,
        suggestion: "Enter an assumption, or leave it unknown on purpose.",
      }] : [];
    }),
  },
  {
    id: "missing-timeout", version: 1, category: "behavior", name: "Synchronous call without a timeout", severity: "warning",
    description: "Neither the calling component nor a bound contract declares how long a call may wait.",
    check: (context) => context.relationships.filter((edge) => sync.has(edge.kind)).flatMap((edge) => {
      const caller = context.component(edge.source.componentId);
      const declared = caller && context.value(caller, isTimeout) !== undefined || context.contracts(edge).some((entry) => entry.kind === "contract" && entry.body.timeout);
      return declared ? [] : [{
        subjects: [relationship(edge.id)], evidence: [component(edge.source.componentId), component(edge.target.componentId)], certainty: "unknown" as const,
        message: `No timeout is declared for ${context.name(relationship(edge.id))}, called by ${context.name(component(edge.source.componentId))}.`,
        suggestion: "Declare a timeout on the contract or on the caller.",
      }];
    }),
  },
  {
    id: "retry-without-limit", version: 1, category: "behavior", name: "Retry without a limit", severity: "warning",
    description: "A component declares retry behavior but no maximum number of attempts.",
    check: (context) => context.components.flatMap((entry) => {
      const limited = context.value(entry, (key) => ["max-retries", "retry-limit", "max-attempts", "retry-count"].includes(key)) !== undefined;
      const retries = context.value(entry, (key) => key.startsWith("retry"));
      return retries === undefined || retries === false || retries === "none" || limited ? [] : [{
        subjects: [component(entry.id)], certainty: "risk" as const, message: `${context.name(component(entry.id))} retries without a declared limit.`, suggestion: "Declare the maximum number of attempts.",
      }];
    }),
  },
  {
    id: "synchronous-cycle", version: 1, category: "architecture", name: "Cycle of synchronous calls", severity: "error",
    description: "Components that call each other in a loop. A request may wait on itself.",
    check: (context) => cycles(context.graph, sync).map(({ components, relationships }) => ({
      subjects: components.map(component), evidence: relationships.map(relationship), certainty: "risk",
      message: `Synchronous calls form a cycle: ${components.map((id) => context.name(component(id))).join(", ")}.`, suggestion: "Break the loop, or make one step asynchronous.",
    })),
  },
  {
    id: "dependency-cycle", version: 1, category: "architecture", name: "Dependency cycle", severity: "warning",
    description: "Components that depend on each other through calls, data access or declared dependencies.",
    check: (context) => {
      const kinds = new Map(context.relationships.map(({ id, kind }) => [id, kind]));
      return cycles(context.graph, new Set(["calls", "routes-to", "depends-on", "reads", "writes", "deploys-on"]))
        .filter(({ relationships }) => !relationships.every((id) => sync.has(kinds.get(id)!))).map(({ components, relationships }) => ({
          subjects: components.map(component), evidence: relationships.map(relationship), certainty: "risk" as const,
          message: `Dependencies form a cycle: ${components.map((id) => context.name(component(id))).join(", ")}.`, suggestion: "Decide which component owns the shared behavior or data.",
        }));
    },
  },
  {
    id: "missing-consumer", version: 1, category: "behavior", name: "Messages without a consumer", severity: "warning",
    description: "A broker receives messages that no component takes, or an event channel lists no subscriber.",
    check: (context) => [
      ...context.components.filter((entry) => isBroker(context, entry)).flatMap((entry) => {
        const inbound = context.relationships.filter(({ kind, target }) => kind === "publishes" && target.componentId === entry.id);
        const taken = context.relationships.some(({ kind, source, target }) => kind === "consumes" && target.componentId === entry.id || kind === "publishes" && source.componentId === entry.id);
        return inbound.length && !taken ? [{
          subjects: [component(entry.id)], evidence: inbound.map(({ id }) => relationship(id)), certainty: "risk" as const,
          message: `${context.name(component(entry.id))} receives messages, but no component consumes them.`, suggestion: "Connect a consumer, or remove the unused path.",
        }] : [];
      }),
      ...context.artifactsOf("event-contract").flatMap((entry) => entry.body.channels.filter(({ subscribers }) => !subscribers.length).map((channel) => ({
        subjects: [{ kind: "channel" as const, id: channel.id }], evidence: [artifact(entry.id)], certainty: "unknown" as const,
        message: `Channel “${channel.name}” in “${entry.title}” lists no subscriber.`, suggestion: "Add the subscribers to the event contract.",
      }))),
    ],
  },
  {
    id: "missing-failure-route", version: 1, category: "behavior", name: "No failure path in a flow", severity: "info",
    description: "A flow step uses another component but declares no failure or timeout path.",
    check: (context) => context.artifactsOf("flow").flatMap((flow) => flow.body.steps
      .filter((step) => ["action", "send"].includes(step.kind) && step.target && !flow.body.edges.some((edge) => edge.fromId === step.id && ["failure", "timeout"].includes(edge.kind)))
      .map((step) => ({
        subjects: [{ kind: "flow-step" as const, id: step.id }], evidence: [artifact(flow.id), step.target!], certainty: "unknown" as const,
        message: `Step “${step.name}” in “${flow.title}” does not say what happens when it fails.`, suggestion: "Add a failure or timeout edge.",
      }))),
  },
  {
    id: "flow-not-ready", version: 1, category: "behavior", name: "Incomplete flow", severity: "info", description: "Structural gaps that stop a flow from being simulated.",
    check: (context) => context.artifactsOf("flow").flatMap((flow) => {
      const issues = flowReadiness(flow);
      return issues.length ? [{
        subjects: [artifact(flow.id)], certainty: "unknown" as const, message: `“${flow.title}” is incomplete: ${issues.slice(0, 5).join(" ")}${issues.length > 5 ? ` And ${issues.length - 5} more.` : ""}`,
        suggestion: "Complete the flow in Engineering.",
      }] : [];
    }),
  },
  {
    id: "unlinked-artifact", version: 1, category: "consistency", name: "Unlinked engineering document", severity: "info", description: "A document with no owner, reference or trace link.",
    check: (context) => context.artifacts.filter((entry) => {
      const ref = artifact(entry.id);
      const outside = [...context.graph.in(ref), ...context.graph.out(ref)].some(({ family, kind }) => family === "trace" || family === "contracts" || kind !== "artifact member");
      return !entry.ownerRef && !artifactReferences(entry).length && !outside;
    }).map((entry) => ({
      subjects: [artifact(entry.id)], certainty: "risk", message: `“${entry.title}” is not linked to any part of the architecture.`, suggestion: "Set an owner or add a trace link.",
    })),
  },
  {
    id: "requirement-coverage", version: 1, category: "consistency", name: "Requirement coverage", severity: "warning",
    description: "Requirements that nothing implements, and requirements that nothing verifies.",
    check: (context) => {
      const checks = context.artifactsOf("verification");
      return context.artifactsOf("requirement").flatMap((entry): Observation[] => {
        const ref = artifact(entry.id), { links } = requirementCoverage(context.document, entry);
        if (!links.length) return [{
          subjects: [ref], certainty: "risk", detail: "coverage", message: `Nothing is linked as implementing “${entry.title}”.`, suggestion: "Link the parts of the design that satisfy it.",
        }];
        const covered = [ref, ...entry.body.criteria.map(({ id }): TraceRef => ({ kind: "criterion", id }))];
        const verified = links.some(({ kind }) => kind === "verifies") || checks.some(({ body }) => body.requirements.some((target) => covered.some((candidate) => sameTraceRef(candidate, target))));
        return verified ? [] : [{
          subjects: [ref], evidence: links.flatMap(({ from, to }) => [from, to]).filter((target) => !sameTraceRef(target, ref)), certainty: "unknown", detail: "verification",
          message: `“${entry.title}” is linked to the design, but nothing verifies it.`, suggestion: "Define a verification for it.",
        }];
      });
    },
  },
  {
    id: "zone-crossing", version: 1, category: "security", name: "Connection between trust zones", severity: "warning",
    description: "A relationship between components with different zone:<name> tags, where authentication is off or not declared. Tags on a composite apply to its interior.",
    check: (context) => context.relationships.filter(({ kind }) => expected[kind]).flatMap((edge) => {
      const source = context.component(edge.source.componentId)!, target = context.component(edge.target.componentId)!;
      const [from, to] = [context.zone(source), context.zone(target)];
      if (!from || !to || from === to) return [];
      const mode = context.authentication(target);
      if (context.contracts(edge).some((entry) => entry.kind === "contract" && entry.body.auth.trim()) || (mode !== undefined && mode !== "none")) return [];
      return [{
        subjects: [relationship(edge.id)], evidence: [component(source.id), component(target.id)], certainty: mode === "none" ? "risk" as const : "unknown" as const,
        message: `${context.name(relationship(edge.id))} crosses from zone ${from} to ${to}, and authentication is ${mode === "none" ? "declared as none" : "not declared"}.`,
        suggestion: "Declare authentication on the target or its contract. This is a statement about the model, not a security test.",
      }];
    }),
  },
  {
    id: "sensitive-storage", version: 1, category: "security", name: "Sensitive data without declared encryption", severity: "warning",
    description: "Data classified as confidential, restricted or PII in a component that does not declare encryption at rest.",
    check: (context) => context.artifactsOf("data-model").flatMap((model) => {
      const stores = new Map<string, Set<string>>();
      for (const entity of model.body.entities) {
        if (!sensitive.has(entity.classification) && !entity.attributes.some(({ classification }) => sensitive.has(classification))) continue;
        const owners = [entity.ownerRef, ...model.body.mappings.filter(({ entityId }) => entityId === entity.id).map(({ ownerRef }) => ownerRef)];
        for (const owner of owners) if (owner?.kind === "component") stores.set(owner.id, new Set([...stores.get(owner.id) ?? [], entity.id]));
      }
      return [...stores].flatMap(([id, entities]) => {
        const store = context.component(id)!, encrypted = context.value(store, (key) => key === "encryption-at-rest");
        if (!isStore(context, store) || encrypted === true) return [];
        return [{
          subjects: [component(id)], evidence: [...entities].map((entity): TraceRef => ({ kind: "data-entity", id: entity })), certainty: encrypted === false ? "risk" as const : "unknown" as const, detail: model.id,
          message: `${context.name(component(id))} holds sensitive data from “${model.title}”, and encryption at rest is ${encrypted === false ? "declared off" : "not declared"}.`,
          suggestion: "Declare how the data is protected at rest.",
        }];
      });
    }),
  },
  {
    id: "unclassified-data", version: 1, category: "security", name: "Stored data not described", severity: "info",
    description: "A data or storage component that no data model names as an owner.",
    check: (context) => {
      const owners = new Set(context.artifactsOf("data-model").flatMap(({ body }) => [...body.entities, ...body.mappings]).map(({ ownerRef }) => ownerRef?.id));
      return context.components.filter((entry) => isStore(context, entry) && !owners.has(entry.id)).map((entry) => ({
        subjects: [component(entry.id)], certainty: "unknown", message: `No data model says what ${context.name(component(entry.id))} stores or how sensitive it is.`,
        suggestion: "Add its entities and classifications to a data model.",
      }));
    },
  },
  {
    id: "connection-count", version: 1, category: "architecture", name: "Many connections", severity: "info", description: "Components with more direct relationships than the chosen limit.",
    parameters: { limit: { label: "Most relationships allowed", default: 15 } },
    check: (context, { limit = 15 }) => context.components.flatMap((entry) => {
      const links = context.relationships.filter(({ source, target }) => source.componentId === entry.id || target.componentId === entry.id);
      return links.length > limit ? [{
        subjects: [component(entry.id)], evidence: links.map(({ id }) => relationship(id)), certainty: "risk" as const,
        message: `${context.name(component(entry.id))} has ${links.length} relationships, more than the chosen limit of ${limit}.`, suggestion: "Check whether it has too many responsibilities.",
      }] : [];
    }),
  },
];
