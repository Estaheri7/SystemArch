import {
  artifactInputSchema, artifactParts, branchCommandSchema, canonicalJson, definitionRefSchema, entityIdSchema, isPlainObject,
  nextStructuralPosition, nextWorldPosition, partKindOf, previewScopeDelete, previewUpgrade, propertyValuesSchema, reduceEdit, relationshipPropertiesSchema, resolveTraceRef,
} from "@systemarch/domain";
import type { ArchitectureDocument, Artifact, DefinitionPin, DefinitionRef, EditCommand, PropertyValues } from "@systemarch/domain";
import { builtinRules } from "@systemarch/analysis";
import { z } from "zod";
import { sha256 } from "./paging.js";
import { AgentProblem } from "./problem.js";

export type Command = { [Kind in EditCommand["kind"]]: { kind: Kind; payload: Extract<EditCommand, { kind: Kind }>["payload"] } }[EditCommand["kind"]];
type Payload<Kind extends Command["kind"]> = Extract<Command, { kind: Kind }>["payload"];
type Resolve = (ref: DefinitionRef) => DefinitionPin | undefined;

/** Applies ordinary app commands to an isolated copy, with the same reducer the web app uses, and keeps the exact list. */
export class Edit {
  readonly commands: Command[] = [];
  constructor(public document: ArchitectureDocument, private readonly version: number, private readonly resolve: Resolve, private readonly newId: () => string, private readonly now: number) {}

  run<Kind extends Command["kind"]>(kind: Kind, payload: Payload<Kind>) {
    const parsed = branchCommandSchema.safeParse({ commandId: "00000000-0000-4000-8000-000000000000", expectedWorkingVersion: this.version, kind, payload });
    if (!parsed.success) throw inputProblem(parsed.error);
    const command = parsed.data as EditCommand, result = reduceEdit(this.document, command, this.resolve, this.newId, this.now);
    if (!result.ok) throw new AgentProblem("invalid_operation", result.message);
    this.document = result.document;
    this.commands.push({ kind: command.kind, payload: command.payload } as Command);
  }
  get baseVersion() { return this.version; }
  definition(ref: DefinitionRef) { return this.resolve(ref); }
}

export function inputProblem(error: z.ZodError) {
  const issues = error.issues.slice(0, 3).map(({ path, message }) => `${path.map(String).join(".") || "input"}: ${message}`);
  return new AgentProblem("invalid_input", issues.join(" ").slice(0, 600), { hint: "Use systemarch_schema to see the fields of this operation." });
}

type Risk = "additive" | "change" | "destructive";
export interface Operation {
  name: string;
  family: string;
  purpose: string;
  risk: Risk;
  input: z.ZodType;
  /** What has to be true, and what else happens. */
  notes?: string[];
  /** Synthetic values that pass the input schema. */
  example: Record<string, unknown>;
  /** Smaller schemas of an operation with several forms, such as one per artifact kind. */
  variants?: { key: string; values: Record<string, { input: z.ZodType; example: Record<string, unknown> }> };
  /** True when the `id` of the input names a new item. */
  creates?: boolean;
  run(edit: Edit, input: never): void;
}
const define = <Input>(operation: Omit<Operation, "input" | "run"> & { input: z.ZodType<Input>; run(edit: Edit, input: Input): void }): Operation => operation as unknown as Operation;

const payloads = new Map<string, z.ZodType>(branchCommandSchema.options.map((option) => [option.shape.kind.value, option.shape.payload as z.ZodType]));
const payloadOf = <Kind extends Command["kind"]>(kind: Kind) => payloads.get(kind) as unknown as z.ZodObject;
const id = entityIdSchema;
const newItem = <Kind extends Command["kind"]>(kind: Kind) => payloadOf(kind).extend({ id }) as unknown as z.ZodType<Payload<Kind>>;
const position = z.strictObject({ x: z.number().min(-1_000_000).max(1_000_000), y: z.number().min(-1_000_000).max(1_000_000) });
const missing = (what: string) => new AgentProblem("invalid_reference", `This ${what} does not exist in the branch.`, { hint: "Use a ref from systemarch_query." });

/** The same command as in the app, with the same fields. */
function direct<Kind extends Command["kind"]>(kind: Kind, more: Omit<Operation, "name" | "input" | "run">) {
  return define<Payload<Kind>>({ name: kind, input: payloadOf(kind) as unknown as z.ZodType<Payload<Kind>>, run: (edit, input) => edit.run(kind, input), ...more });
}
/** Merge a partial map. `null` removes a key. */
function merge<T>(current: Readonly<Record<string, T>> | undefined, changes: Record<string, T | null> | undefined) {
  const next = { ...current };
  for (const [key, value] of Object.entries(changes ?? {})) if (value === null) delete next[key]; else next[key] = value;
  return next as Record<string, T>;
}
const nullable = (schema: z.ZodType, inner: z.ZodType) => z.unknown().superRefine((value, context) => {
  if (!isPlainObject(value)) return context.addIssue({ code: "custom", message: "Send an object." });
  const checked = schema.safeParse(Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== null)));
  for (const issue of checked.success ? [] : checked.error.issues) context.addIssue({ code: "custom", path: issue.path, message: issue.message });
}).pipe(z.record(z.string(), inner.nullable()));
const valueChanges = nullable(propertyValuesSchema, z.union([z.string(), z.number(), z.boolean(), z.array(z.unknown()), z.record(z.string(), z.unknown())])) as unknown as z.ZodType<Record<string, PropertyValues[string] | null>>;
const propertyChanges = nullable(relationshipPropertiesSchema, z.union([z.string(), z.number(), z.boolean()])) as unknown as z.ZodType<Record<string, string | number | boolean | null>>;

// ---- Targeted edits inside an artifact ----
const fieldPath = z.string().min(1).max(120).regex(/^[A-Za-z]+(\.[A-Za-z]+)*$/);
const partRef = z.strictObject({ kind: z.string().max(40), id });
const artifactEditInput = z.strictObject({
  id,
  edits: z.array(z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("set"), target: partRef.optional().describe("A part of the artifact. Default: the artifact."), fields: z.record(fieldPath, z.json()).describe("Field path to new value. null clears an optional field.") }),
    z.strictObject({ action: z.literal("add"), target: partRef.optional(), list: z.string().max(40).describe("For example criteria, operations, request, steps."), item: z.record(z.string(), z.json()), before: id.optional() }),
    z.strictObject({ action: z.literal("remove"), target: partRef }),
  ])).min(1).max(20),
});
const fixedFields = new Set(["id", "kind", "createdAt", "updatedAt"]);

function editArtifact(edit: Edit, input: z.infer<typeof artifactEditInput>) {
  const current = edit.document.semantic.artifacts?.[input.id];
  if (!current) throw missing("artifact");
  const { createdAt: _created, updatedAt: _updated, ...copy } = structuredClone(current) as Artifact;
  const next = copy as unknown as Record<string, unknown> & { body: Record<string, unknown> };
  const target = (ref: z.infer<typeof partRef> | undefined) => {
    if (!ref || (ref.kind === "artifact" && ref.id === input.id)) return next;
    const part = artifactParts(next as unknown as Artifact).find((entry) => entry.ref.kind === ref.kind && entry.ref.id === ref.id);
    if (!part) throw new AgentProblem("invalid_reference", "This part does not exist in the artifact.", { hint: "Use systemarch_query with parent to list its parts." });
    return part.value;
  };
  for (const change of input.edits) {
    if (change.action === "set") {
      const object = target(change.target);
      for (const [path, value] of Object.entries(change.fields)) {
        const steps = path.split("."), last = steps.pop()!;
        // Only the artifact itself has a kind that is fixed. A flow step, for example, may change its kind.
        if (!steps.length && (object === next ? fixedFields.has(last) : last === "id")) throw new AgentProblem("invalid_input", `${path} cannot change.`);
        if (partKindOf(last) && (object === next ? steps[0] === "body" : true) && !(last === "payload" && !Array.isArray(value))) {
          throw new AgentProblem("invalid_input", `${path} holds parts with their own IDs.`, { hint: "Use the actions add, set with target, and remove for them." });
        }
        let container: Record<string, unknown> = object;
        for (const step of steps) {
          if (!isPlainObject(container[step])) throw new AgentProblem("invalid_input", `${path} does not exist here.`);
          container = container[step];
        }
        if (value === null) delete container[last]; else container[last] = value;
      }
    } else if (change.action === "add") {
      const object = target(change.target), container = object === next ? next.body : object, list = container[change.list];
      if (!partKindOf(change.list) || (list !== undefined && !Array.isArray(list))) throw new AgentProblem("invalid_input", `${change.list} is not a list of parts here.`);
      const items = (list ?? []) as Record<string, unknown>[], index = change.before === undefined ? items.length : items.findIndex((entry) => entry.id === change.before);
      if (index < 0) throw new AgentProblem("invalid_reference", "The item named in before is not in this list.");
      container[change.list] = [...items.slice(0, index), change.item, ...items.slice(index)];
    } else {
      const part = artifactParts(next as unknown as Artifact).find((entry) => entry.ref.kind === change.target.kind && entry.ref.id === change.target.id);
      if (!part) throw new AgentProblem("invalid_reference", "This part does not exist in the artifact.");
      const holder = part.parent.kind === "artifact" ? next.body : target(part.parent);
      holder[part.list] = (holder[part.list] as { id: string }[]).filter((entry) => entry.id !== change.target.id);
    }
  }
  const parsed = artifactInputSchema.safeParse(next);
  if (!parsed.success) throw inputProblem(parsed.error);
  edit.run("artifact.update", parsed.data);
}

// ---- Examples use IDs that do not exist anywhere. ----
const sample = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
const [a, b, c] = ["a", "b", "c"].map(sample) as [string, string, string];
const owner = { kind: "component", id: a };
const artifactBase = (kind: string, title: string) => ({ id: "$new", kind, title, ownerRef: owner });
const artifactExamples: Record<string, Record<string, unknown>> = {
  documentation: { ...artifactBase("documentation", "Operating notes"), body: { markdown: "How to restart the service." } },
  requirement: { ...artifactBase("requirement", "Orders are fast"), body: { category: "nonfunctional", rationale: "", priority: "high", source: "", criteria: [{ id: "$fast", statement: "95% finish in time", metric: "latency", comparison: "lte", threshold: { value: 300, unit: "ms" } }] } },
  contract: { ...artifactBase("contract", "Order API"), body: { protocol: "http", version: "1", auth: "", operations: [{ id: "$create", name: "Create order", method: "POST", path: "/orders", request: [{ id: "$sku", name: "sku", type: "string", required: true, description: "" }], response: [], errors: [] }] } },
  "event-contract": { ...artifactBase("event-contract", "Order events"), body: { version: "1", messages: [{ id: "$placed", name: "OrderPlaced", description: "", payload: [], headers: [] }], channels: [{ id: "$orders", name: "orders", protocol: "kafka", messageIds: ["$placed"], publishers: [owner], subscribers: [], ordering: "", retention: "", deduplication: "", correlation: "", deadLetter: "" }] } },
  "data-model": { ...artifactBase("data-model", "Order data"), body: { entities: [{ id: "$order", name: "Order", classification: "internal", attributes: [{ id: "$key", name: "id", type: "uuid", nullable: false, classification: "internal", description: "" }], primaryKeyIds: ["$key"] }], relations: [], mappings: [] } },
  flow: { ...artifactBase("flow", "Place an order"), body: { steps: [{ id: "$start", name: "Start", kind: "start", description: "" }, { id: "$end", name: "End", kind: "end", description: "" }], edges: [{ id: "$go", fromId: "$start", toId: "$end", label: "", kind: "next", choice: "" }] } },
  deployment: { ...artifactBase("deployment", "Production"), body: { environments: [{ id: "$prod", name: "Production", description: "", zones: [], resources: [], instances: [{ id: "$run", name: "orders", componentId: a, replicas: 2, configuration: "" }], routes: [] }] } },
  decision: { ...artifactBase("decision", "Use one database"), body: { decisionStatus: "proposed", context: "Two services share orders.", options: [], decision: "", reason: "", consequences: "", affected: [owner] } },
  verification: { ...artifactBase("verification", "Enough replicas"), body: { mode: "static", readiness: "draft", requirements: [], expectedEvidence: "" } },
};
/** The app's own schema. Only fields with an obvious empty value may be left out. */
const artifactForms = artifactInputSchema.options.map((option) => {
  const { description, status, tags, provenance } = option.shape;
  return (option as z.ZodObject).extend({ description: description.optional(), status: status.optional().describe("Default: draft."), tags: tags.optional(), provenance: provenance.optional() });
});
const artifactCreate = z.discriminatedUnion("kind", artifactForms as unknown as [z.ZodObject<{ kind: z.ZodLiteral<string> }>, ...z.ZodObject<{ kind: z.ZodLiteral<string> }>[]]);
const artifactVariants = Object.fromEntries(artifactInputSchema.options.map((option, index) => [option.shape.kind.value, { input: artifactForms[index] as z.ZodType, example: artifactExamples[option.shape.kind.value]! }]));

const scenarioOptions = (payloads.get("scenario.save") as unknown as { options: z.ZodObject[] }).options;
const scenarioExamples: Record<string, Record<string, unknown>> = {
  behavior: { id: "$walk", kind: "behavior", name: "Happy path", flowId: a, assumptions: "", loops: {}, choices: {}, outcomes: { [b]: "success" }, maxSteps: 100 },
  load: { id: "$load", kind: "load", name: "Normal day", flowId: a, assumptions: "", loops: {}, seed: 1, duration: { value: 10, unit: "s" }, arrivals: { kind: "interval", start: { value: 0, unit: "s" }, interval: { value: 100, unit: "ms" }, count: 100 }, keys: 1, profiles: { [b]: { kind: "service", capacity: 2, serviceTime: { kind: "fixed", value: { value: 20, unit: "ms" } }, queue: 50, onTimeout: "finish" } }, calls: {}, faults: [], limits: { events: 10_000, trace: 1_000 } },
};
const scenarioVariants = Object.fromEntries(scenarioOptions.map((option) => {
  const kind = (option.shape.kind as z.ZodLiteral<string>).value;
  return [kind, { input: option as z.ZodType, example: scenarioExamples[kind]! }];
}));

const componentCreate = z.strictObject({
  id, scopeId: id, definitionRef: definitionRefSchema, name: z.string().min(1).max(256).optional().describe("Default: the definition name."),
  description: z.string().max(4_096).optional(), values: propertyValuesSchema.optional(), tags: z.array(z.string()).max(32).optional(),
  viewId: id.optional().describe("Default: the first view of the scope."), position: position.optional().describe("Default: a free place."),
});
const portFields = payloadOf("interface.update").shape, edgeFields = payloadOf("relationship.update").shape, traceFields = payloadOf("trace.update").shape;

export const operations: readonly Operation[] = [
  direct("scope.update", { family: "scope", purpose: "Change the name or description of a scope.", risk: "change", example: { id: a, name: "Order system" } }),
  define<Payload<"scope.createInterior">>({ name: "scope.createInterior", family: "scope", creates: true, risk: "additive", purpose: "Give a composite component an interior scope with a first view.", input: newItem("scope.createInterior"),
    notes: ["The owner needs a definition of kind composite and no interior yet.", "Only for review: it is not on the automatic list."], example: { id: "$inside", ownerComponentId: a, name: "Order interior", viewId: "$view" }, run: (edit, input) => edit.run("scope.createInterior", input) }),
  define({ name: "scope.delete", family: "scope", risk: "destructive", purpose: "Delete an empty interior scope with its views and groups.", input: z.strictObject({ id }), notes: ["The root scope, scopes with components and referenced scopes are refused.", "Use entity.remove to delete a scope with its contents."], example: { id: a },
    run: (edit, input) => {
      const plan = previewScopeDelete(edit.document, input.id);
      if (!plan) throw missing("scope");
      edit.run("scope.delete", { id: input.id, previewFingerprint: sha256(canonicalJson(plan)) });
    } }),

  define({ name: "component.create", family: "component", creates: true, risk: "additive", purpose: "Add a component to a scope and place it in its views.", input: componentCreate,
    notes: ["Find a definitionRef with systemarch_query, kinds [definition]. Its ID has the form definitionId@version.", "Standard ports of the definition are added. A reusable template also brings its interior.", "The scope needs a view. Create one with view.create first if it has none."],
    example: { id: "$orders", scopeId: a, definitionRef: { definitionId: "systemarch.core/service", version: "1.0.0" }, name: "Order service" },
    run: (edit, { name, description, tags, values, viewId, position: place, ...input }) => {
      const views = Object.values(edit.document.presentation.views ?? {}).filter(({ scopeId }) => scopeId === input.scopeId).sort((x, y) => x.id < y.id ? -1 : 1);
      const view = viewId === undefined ? views[0] : views.find((entry) => entry.id === viewId);
      if (!view) throw new AgentProblem("invalid_reference", viewId === undefined ? "This scope has no view." : "This view does not belong to the scope.", { hint: "Create one with view.create before this operation." });
      const spot = place ?? (view.kind === "world" ? nextWorldPosition(view.layoutByEntityId) : nextStructuralPosition(view.layoutByEntityId));
      edit.run("component.create", { ...input, viewId: view.id, position: { x: spot.x, y: spot.y }, ...(values && { values }) });
      const created = edit.document.semantic.components[input.id]!;
      if ((name !== undefined && name !== created.name) || description) edit.run("component.update", { id: input.id, name: name ?? created.name, values: created.values ?? {}, ...(description && { description }) });
      if (tags?.length) edit.run("component.tags", { id: input.id, tags });
    } }),
  define({ name: "component.update", family: "component", risk: "change", purpose: "Change the name, description or some property values of a component.",
    input: z.strictObject({ id, name: z.string().min(1).max(256).optional(), description: z.string().max(4_096).optional().describe("An empty text clears it."), values: valueChanges.optional().describe("Only the values to change. null removes one.") }),
    notes: ["Values that you leave out stay as they are."], example: { id: a, values: { replicas: 3 } },
    run: (edit, { id: componentId, name, description, values }) => {
      const current = edit.document.semantic.components[componentId];
      if (!current) throw missing("component");
      edit.run("component.update", { id: componentId, name: name ?? current.name, values: merge(current.values, values), ...(description !== undefined && { description }) });
    } }),
  direct("component.tags", { family: "component", purpose: "Replace the tags of a component.", risk: "change", example: { id: a, tags: ["zone:internal"] } }),
  direct("component.delete", { family: "component", purpose: "Delete a component with its ports and relationships.", risk: "destructive", notes: ["Refused while an interior or an engineering document refers to it. entity.remove repairs such references."], example: { id: a } }),
  define({ name: "component.upgrade", family: "component", risk: "destructive", purpose: "Change a component to another definition or version.",
    input: z.strictObject({ id, target: definitionRefSchema, values: propertyValuesSchema.optional(), removeRelationshipIds: z.array(id).max(10_000).optional(), replacement: payloadOf("component.upgrade").shape.replacement as z.ZodType<Payload<"component.upgrade">["replacement"]> }),
    notes: ["Relationships on ports that the new definition does not have must be listed in removeRelationshipIds.", "replacement is required when the new definition is a reusable template: it maps old interior items to template items."],
    example: { id: a, target: { definitionId: "systemarch.core/service", version: "1.0.0" } },
    run: (edit, { id: componentId, target, values, removeRelationshipIds, replacement }) => {
      const pin = edit.definition(target);
      if (!pin) throw new AgentProblem("invalid_reference", "This definition version is not available.");
      const plan = previewUpgrade(edit.document, componentId, pin);
      if (!plan) throw missing("component");
      edit.run("component.upgrade", { id: componentId, target, previewVersion: edit.baseVersion, confirm: true, values: { ...plan.values, ...values }, removeRelationshipIds: removeRelationshipIds ?? [], ...(replacement && { replacement }) });
    } }),

  define<Payload<"interface.create">>({ name: "interface.create", family: "interface", creates: true, risk: "additive", purpose: "Add a port to a component.", input: newItem("interface.create"), example: { id: "$api", ownerComponentId: a, name: "Orders API", direction: "in", interaction: "sync-request", protocol: "https" }, run: (edit, input) => edit.run("interface.create", input) }),
  define({ name: "interface.update", family: "interface", risk: "change", purpose: "Change some fields of a port.",
    input: z.strictObject({ id, name: portFields.name!.optional(), direction: portFields.direction!.optional(), interaction: portFields.interaction!.optional(), protocol: portFields.protocol!.unwrap().nullable().optional() }) as unknown as z.ZodType<Partial<Omit<Payload<"interface.update">, "protocol">> & { id: string; protocol?: string | null }>,
    notes: ["Fields that you leave out stay as they are. null clears the protocol."], example: { id: a, protocol: "https" },
    run: (edit, { id: portId, protocol, ...changes }) => {
      const current = edit.document.semantic.interfaces?.[portId];
      if (!current) throw missing("port");
      const nextProtocol = protocol === undefined ? current.protocol : protocol ?? undefined;
      edit.run("interface.update", { id: portId, name: changes.name ?? current.name, direction: changes.direction ?? current.direction, interaction: changes.interaction ?? current.interaction ?? "generic", ...(nextProtocol && { protocol: nextProtocol }) });
    } }),
  direct("interface.map", { family: "interface", purpose: "Connect a public port to a port inside the component, or clear that with null.", risk: "change", example: { id: a, targetInterfaceId: b } }),
  direct("interface.delete", { family: "interface", purpose: "Delete a port and the relationships you list.", risk: "destructive", notes: ["removeRelationshipIds must name exactly the relationships that use this port."], example: { id: a, removeRelationshipIds: [b] } }),

  define<Payload<"relationship.create">>({ name: "relationship.create", family: "relationship", creates: true, risk: "additive", purpose: "Connect two components in the same scope.", input: newItem("relationship.create"),
    notes: ["A port must belong to its component.", "Kind custom needs a vocabularyId from relationship-kind.create."], example: { id: "$call", source: { componentId: a }, target: { componentId: b, interfaceId: c }, kind: "calls", label: "Create order" }, run: (edit, input) => edit.run("relationship.create", input) }),
  define({ name: "relationship.update", family: "relationship", risk: "change", purpose: "Change some fields of a relationship.",
    input: z.strictObject({ id, source: edgeFields.source!.optional(), target: edgeFields.target!.optional(), kind: edgeFields.kind!.optional(), label: edgeFields.label!.optional(), vocabularyId: edgeFields.vocabularyId!, properties: propertyChanges.optional().describe("Only the properties to change. null removes one.") }) as unknown as z.ZodType<Partial<Omit<Payload<"relationship.update">, "properties">> & { id: string; properties?: Record<string, string | number | boolean | null> }>,
    notes: ["A new endpoint resets the drawn route."], example: { id: a, properties: { timeout: "2 s" } },
    run: (edit, { id: edgeId, properties, ...changes }) => {
      const current = edit.document.semantic.relationships?.[edgeId];
      if (!current) throw missing("relationship");
      const kind = changes.kind ?? current.kind, vocabularyId = kind === "custom" ? changes.vocabularyId ?? current.vocabularyId : changes.vocabularyId;
      edit.run("relationship.update", { id: edgeId, source: changes.source ?? current.source, target: changes.target ?? current.target, kind, label: changes.label ?? current.label, ...(vocabularyId && { vocabularyId }), ...(properties && { properties: merge(current.properties, properties) }) });
    } }),
  direct("relationship.delete", { family: "relationship", purpose: "Delete a relationship.", risk: "destructive", notes: ["Refused while an engineering document refers to it."], example: { id: a } }),
  define<Payload<"relationship-kind.create">>({ name: "relationship-kind.create", family: "relationship", creates: true, risk: "additive", purpose: "Add a custom relationship kind.", input: newItem("relationship-kind.create"), example: { id: "$approves", name: "approves", directionMeaning: "The source approves work of the target." }, run: (edit, input) => edit.run("relationship-kind.create", input) }),

  define<Payload<"group.create">>({ name: "group.create", family: "group", creates: true, risk: "additive", purpose: "Group components of one scope.", input: newItem("group.create"), example: { id: "$core", scopeId: a, name: "Core", memberIds: [b, c] }, run: (edit, input) => edit.run("group.create", input) }),
  define({ name: "group.update", family: "group", risk: "change", purpose: "Rename a group, or add and remove members.", input: z.strictObject({ id, name: z.string().min(1).max(256).optional(), addMemberIds: z.array(id).max(500).optional(), removeMemberIds: z.array(id).max(500).optional() }), example: { id: a, addMemberIds: [b] },
    run: (edit, { id: groupId, name, addMemberIds = [], removeMemberIds = [] }) => {
      const current = edit.document.semantic.groups?.[groupId];
      if (!current) throw missing("group");
      const removed = new Set(removeMemberIds);
      edit.run("group.update", { id: groupId, name: name ?? current.name, memberIds: [...new Set([...current.memberIds, ...addMemberIds])].filter((entry) => !removed.has(entry)) });
    } }),
  direct("group.delete", { family: "group", purpose: "Delete a group. Its members stay.", risk: "destructive", example: { id: a } }),
  direct("group.collapse", { family: "layout", purpose: "Collapse or expand a group in one view.", risk: "change", example: { id: a, viewId: b, collapsed: true } }),

  define<Payload<"view.create">>({ name: "view.create", family: "layout", creates: true, risk: "additive", purpose: "Add a structural or 3D world view of a scope.", input: newItem("view.create"), example: { id: "$view", scopeId: a, name: "Structure", kind: "structural" }, run: (edit, input) => edit.run("view.create", input) }),
  direct("view.rename", { family: "layout", purpose: "Rename a view.", risk: "change", example: { id: a, name: "Overview" } }),
  direct("view.duplicate", { family: "layout", purpose: "Copy a view with its layout.", risk: "additive", notes: ["newId names the copy.", "Only for review: it is not on the automatic list."], example: { id: a, newId: "$copy", name: "Copy" } }),
  direct("view.delete", { family: "layout", purpose: "Delete a view. The components stay.", risk: "destructive", example: { id: a } }),
  direct("view.layout", { family: "layout", purpose: "Move components in a view.", risk: "change", notes: ["rotation (0, 90, 180 or 270) applies to world views only."], example: { id: a, placements: [{ componentId: b, position: { x: 0, y: 0 } }] } }),
  direct("view.route", { family: "layout", purpose: "Set how a relationship is drawn, or reset it with null.", risk: "change", example: { id: a, relationshipId: b, route: { style: "orthogonal", waypoints: [] } } }),
  direct("view.reveal", { family: "layout", purpose: "Place every component that has no position yet.", risk: "change", example: { id: a } }),
  define<Payload<"engineering-view.create">>({ name: "engineering-view.create", family: "layout", creates: true, risk: "additive", purpose: "Add a named layout of a data model, flow or deployment.", input: newItem("engineering-view.create"), example: { id: "$layout", artifactId: a, name: "Compact" }, run: (edit, input) => edit.run("engineering-view.create", input) }),
  direct("engineering-view.rename", { family: "layout", purpose: "Rename a diagram layout.", risk: "change", example: { id: a, name: "Wide" } }),
  direct("engineering-view.delete", { family: "layout", purpose: "Delete a diagram layout.", risk: "destructive", example: { id: a } }),
  direct("engineering.layout", { family: "layout", purpose: "Move one node of a data model, flow or deployment diagram.", risk: "change", notes: ["id is the artifact. nodeId is an entity, step, resource or instance."], example: { id: a, nodeId: b, position: { x: 0, y: 0 } } }),

  define({ name: "artifact.create", family: "artifact", creates: true, risk: "additive", purpose: "Add an engineering document.", input: artifactCreate, variants: { key: "kind", values: artifactVariants },
    notes: ["Give every new part its own \"$name\".", "ownerRef must be a scope, component, interface, relationship or group."], example: artifactExamples.documentation!,
    run: (edit, input) => edit.run("artifact.create", { description: "", status: "draft", tags: [], provenance: { source: "authored" }, ...input } as unknown as Payload<"artifact.create">) }),
  define({ name: "artifact.edit", family: "artifact", risk: "change", purpose: "Change fields or parts of an engineering document. Everything else stays.", input: artifactEditInput,
    notes: ["Paths look like title, status or body.rationale. Inside a part they look like name or required.", "The result is checked like every other save. A part that something refers to cannot be removed."],
    example: { id: a, edits: [{ action: "set", fields: { status: "reviewed", "body.rationale": "Agreed in review." } }, { action: "add", list: "criteria", item: { id: "$new", statement: "Works offline", metric: "" } }] }, run: editArtifact }),
  direct("artifact.delete", { family: "artifact", purpose: "Delete an engineering document.", risk: "destructive", notes: ["Refused while something refers to it. entity.remove repairs such references."], example: { id: a } }),
  direct("contract.bind", { family: "artifact", purpose: "Bind a contract to a port or relationship, or clear it with null.", risk: "change", notes: ["The contract owner and the target must be in the same scope."], example: { id: a, target: "interface", contractId: b } }),

  define<Payload<"trace.create">>({ name: "trace.create", family: "trace", creates: true, risk: "additive", purpose: "Link two items, for example a component that satisfies a criterion.", input: newItem("trace.create"), example: { id: "$link", from: owner, to: { kind: "criterion", id: b }, kind: "satisfies", note: "" }, run: (edit, input) => edit.run("trace.create", input) }),
  define({ name: "trace.update", family: "trace", risk: "change", purpose: "Change some fields of a trace link.", input: z.strictObject({ id, from: traceFields.from!.optional(), to: traceFields.to!.optional(), kind: traceFields.kind!.optional(), customKind: traceFields.customKind!.unwrap().nullable().optional(), note: traceFields.note!.optional() }) as unknown as z.ZodType<Partial<Omit<Payload<"trace.update">, "customKind">> & { id: string; customKind?: string | null }>, example: { id: a, note: "Checked in review." },
    run: (edit, { id: traceId, customKind, ...changes }) => {
      const current = edit.document.semantic.traceLinks?.[traceId];
      if (!current) throw missing("trace link");
      const kind = changes.kind ?? current.kind, custom = customKind === undefined ? (kind === "custom" ? current.customKind : undefined) : customKind ?? undefined;
      edit.run("trace.update", { id: traceId, from: changes.from ?? current.from, to: changes.to ?? current.to, kind, note: changes.note ?? current.note, ...(custom && { customKind: custom }) });
    } }),
  direct("trace.delete", { family: "trace", purpose: "Delete a trace link.", risk: "destructive", example: { id: a } }),

  define<Payload<"review.configure">>({ name: "review.configure", family: "review", purpose: "Turn a review rule on or off, or change its severity. null restores the default.", risk: "change", input: payloads.get("review.configure") as z.ZodType<Payload<"review.configure">>,
    notes: ["ruleId is the type of a finding. Custom rules have their own enabled field."], example: { ruleId: "missing-timeout", setting: { enabled: false } },
    run: (edit, input) => {
      if (!builtinRules.some((rule) => rule.id === input.ruleId)) throw missing("built-in review rule");
      edit.run("review.configure", input);
    } }),
  direct("review-rule.save", { family: "review", purpose: "Add a custom review rule, or replace one.", risk: "change", notes: ["Use \"$name\" as id for a new rule. An existing id replaces the whole rule."], example: { id: "$rule", name: "Services have an owner", enabled: true, severity: "warning", selector: { category: "Compute" }, condition: { op: "property", key: "owner", test: "missing" }, message: "No owner is set.", suggestion: "Add one." } }),
  direct("review-rule.delete", { family: "review", purpose: "Delete a custom review rule.", risk: "destructive", example: { id: a } }),
  define<Payload<"scenario.save">>({ name: "scenario.save", family: "scenario", risk: "change", purpose: "Add a simulation scenario, or replace one.", input: payloads.get("scenario.save") as z.ZodType<Payload<"scenario.save">>, variants: { key: "kind", values: scenarioVariants },
    notes: ["Use \"$name\" as id for a new scenario. An existing id replaces the whole scenario, so read it with include full first.", "This saves inputs. Runs are started by a person in SystemArch."], example: scenarioExamples.behavior!, run: (edit, input) => edit.run("scenario.save", input) }),
  direct("scenario.delete", { family: "scenario", purpose: "Delete a scenario.", risk: "destructive", example: { id: a } }),

  define({ name: "entity.remove", family: "removal", risk: "destructive", purpose: "Delete an item with its contents and repair everything that refers to it.", input: z.strictObject({ target: payloadOf("entity.remove").shape.target as z.ZodType<Payload<"entity.remove">["target"]>, deleteOwned: z.boolean().optional().describe("Also delete documents owned by removed items. Default: they move to the nearest owner that stays.") }),
    notes: ["The preview lists every removed and repaired item."], example: { target: owner },
    run: (edit, { target, deleteOwned }) => {
      if (!resolveTraceRef(edit.document, target)) throw missing(target.kind);
      edit.run("entity.remove", { target, deleteOwned: deleteOwned ?? false, previewVersion: edit.baseVersion, confirm: true });
    } }),
];

export const operationByName = new Map(operations.map((operation) => [operation.name, operation]));

/** App commands that agents cannot use by name, with the reason. A new command must be added here or to the list above. */
export const excludedCommands: Readonly<Record<string, string>> = {
  "view.open": "Opens the first view while a person navigates. view.create covers the edit.",
  "component.move": "The same change as view.layout, for one component.",
  "artifact.update": "Replaces a whole document. artifact.edit builds it from the saved one, so nothing is lost.",
  undo: "History belongs to the person using the app.",
  redo: "History belongs to the person using the app.",
};

/**
 * Operations that may run without a review when a person chose that for a connection.
 * Each one only adds something new, and the exact diff is checked again for additions only.
 */
export const autoOperations = new Set([
  "component.create", "interface.create", "relationship.create", "relationship-kind.create", "group.create", "view.create", "engineering-view.create", "artifact.create", "trace.create",
]);

/** Changes with any schema, risk or policy change, so that an old approval cannot cover new behavior. */
export const registryRevision = sha256(JSON.stringify(operations.map(({ name, risk, input, notes }) => [name, risk, autoOperations.has(name), notes, z.toJSONSchema(input, { io: "output", unrepresentable: "any" })]))).slice(0, 12);
