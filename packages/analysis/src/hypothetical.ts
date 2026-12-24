import { contractBindingIssue, contractProtocols, interfaceDirections, interfaceInteractions, isComposite, mappingIssue, parentArtifact, propertyMatches, propertyValueSchema, quantityUnits } from "@systemarch/domain";
import type { ArchitectureDocument, Artifact, ArtifactInput, EditCommand, Property, PropertyValue, TraceRef } from "@systemarch/domain";
import type { ChangeKind } from "./impact.js";

/** One part of an edit, without the envelope that a saved command needs. */
export type HypotheticalEdit = { [Kind in EditCommand["kind"]]: Pick<Extract<EditCommand, { kind: Kind }>, "kind" | "payload"> }[EditCommand["kind"]];
export interface ChangeField { key: string; label: string; value: string; options?: { value: string; label: string }[] }

type Graphs = { [Kind in Artifact["kind"]]: Extract<Artifact, { kind: Kind }> };
const yes = [{ value: "", label: "Keep it" }, { value: "remove", label: "Remove it" }];
const choices = (values: readonly string[], empty?: string) => [...(empty === undefined ? [] : [{ value: "", label: empty }]), ...values.map((value) => ({ value, label: value }))];
const numeric = (text: string, label: string) => {
  const value = text.trim() ? Number(text) : NaN;
  if (!Number.isFinite(value)) throw new Error(`Enter a number for ${label}.`);
  return value;
};

function show(value: PropertyValue | undefined) {
  if (value === undefined) return "";
  if (typeof value === "object") return "unit" in value ? String(value.value) : JSON.stringify(value);
  return String(value);
}
function read(property: Property, text: string): PropertyValue | undefined {
  if (text === "") return undefined;
  const value = property.type === "number" || property.type === "integer" ? numeric(text, property.label) : property.type === "quantity" ? { value: numeric(text, property.label), unit: property.unit }
    : property.type === "boolean" ? text === "true" : property.type === "list" || property.type === "reference" ? propertyValueSchema.parse(JSON.parse(text)) : text;
  if (!propertyMatches(property, value)) throw new Error(`Enter a valid value for ${property.label}.`);
  return value;
}

interface Form {
  fields: ChangeField[];
  /** Turns the edited text into edits. Called only when something changed. */
  edits: (text: (key: string) => string) => HypotheticalEdit[];
}

function artifactOf<Kind extends Artifact["kind"]>(document: ArchitectureDocument, ref: TraceRef, kind: Kind): Graphs[Kind] | undefined {
  const artifact = parentArtifact(document, ref);
  return artifact?.kind === kind ? artifact as Graphs[Kind] : undefined;
}
function update(artifact: Artifact): HypotheticalEdit {
  const { createdAt: _createdAt, updatedAt: _updatedAt, ...payload } = artifact;
  return { kind: "artifact.update", payload: payload as ArtifactInput };
}

function componentForm(document: ArchitectureDocument, id: string, only?: (property: Property) => boolean): Form | undefined {
  const component = document.semantic.components[id];
  const definition = component && document.semantic.definitions?.find((pin) => pin.definition.id === component.definitionRef.definitionId && pin.definition.version === component.definitionRef.version)?.definition;
  const properties = definition?.properties.filter((property) => !only || only(property)) ?? [];
  if (!component || !properties.length) return undefined;
  return {
    fields: properties.map((property) => ({ key: property.key, label: `${property.label}${property.type === "quantity" ? ` (${property.unit})` : ""}`, value: show(component.values?.[property.key]),
      ...(property.type === "enum" ? { options: choices(property.options, "Not stated") } : property.type === "boolean" ? { options: choices(["true", "false"], "Not stated") } : {}) })),
    edits: (text) => {
      const values = { ...component.values };
      for (const property of properties) {
        // A field that was not edited keeps its exact saved value, including an empty text.
        if (text(property.key) === show(component.values?.[property.key])) continue;
        const value = read(property, text(property.key));
        if (value === undefined) delete values[property.key]; else values[property.key] = value;
      }
      return [{ kind: "component.update", payload: { id, name: component.name, values } }];
    },
  };
}

function contractForm(document: ArchitectureDocument, subject: TraceRef): Form | undefined {
  const { artifacts = {}, interfaces, relationships } = document.semantic, { kind, id } = subject;
  if (kind === "interface" || kind === "relationship") {
    const entry = kind === "interface" ? interfaces?.[id] : relationships?.[id];
    if (!entry) return undefined;
    const eligible = Object.values(artifacts).filter((artifact) => artifact.id === entry.contractId || !contractBindingIssue(document, subject, artifact.id));
    return { fields: [{ key: "contract", label: "Contract", value: entry.contractId ?? "", options: [{ value: "", label: "No contract" }, ...eligible.map((artifact) => ({ value: artifact.id, label: artifact.title }))] }],
      edits: (text) => [{ kind: "contract.bind", payload: { id, target: kind, contractId: text("contract") || null } }] };
  }
  const contract = artifactOf(document, subject, "contract"), events = artifactOf(document, subject, "event-contract");
  const field = kind === "schema-field" ? [...contract?.body.operations.flatMap((operation) => [...operation.request, ...operation.response, ...operation.errors]) ?? [], ...events?.body.messages.flatMap((message) => [...message.payload, ...message.headers]) ?? []].find((entry) => entry.id === id) : undefined;
  if (field) {
    const types = ["object", "array", "string", "number", "integer", "boolean", "null", "reference"] as const;
    return {
      fields: [{ key: "type", label: "Field type", value: field.type, options: choices(types) }, { key: "required", label: "Required", value: String(field.required), options: choices(["true", "false"]) }, { key: "remove", label: "Field", value: "", options: yes }],
      edits: (text) => {
        const type = types.find((name) => name === text("type")) ?? field.type;
        const change = (list: typeof field[]) => list.filter((entry) => entry.id !== id || text("remove") !== "remove").map((entry) => entry.id === id ? { ...entry, type, required: text("required") === "true" } : entry);
        if (contract) return [update({ ...contract, body: { ...contract.body, operations: contract.body.operations.map((entry) => ({ ...entry, request: change(entry.request), response: change(entry.response), errors: change(entry.errors) })) } })];
        return events ? [update({ ...events, body: { ...events.body, messages: events.body.messages.map((entry) => ({ ...entry, payload: change(entry.payload), headers: change(entry.headers) })) } })] : [];
      },
    };
  }
  if (contract) {
    const operations = contract.body.operations.filter((operation) => kind === "artifact" || operation.id === id);
    if (kind !== "artifact" && !operations.length) return undefined;
    return {
      fields: [
        ...(kind === "artifact" ? [{ key: "protocol", label: "Protocol", value: contract.body.protocol, options: choices(contractProtocols) }, { key: "auth", label: "Authentication", value: contract.body.auth },
          { key: "timeout", label: `Timeout (${contract.body.timeout?.unit ?? "ms"})`, value: contract.body.timeout ? String(contract.body.timeout.value) : "" }]
          : operations.flatMap((operation) => [{ key: "method", label: "Method", value: operation.method }, { key: "path", label: "Path", value: operation.path }])),
        ...operations.map((operation) => ({ key: `remove:${operation.id}`, label: `Operation ${operation.name}`, value: "", options: yes })),
      ],
      edits: (text) => {
        const { timeout, ...body } = contract.body, whole = kind === "artifact";
        const kept = body.operations.filter((operation) => !operations.includes(operation) || text(`remove:${operation.id}`) !== "remove");
        return [update({ ...contract, body: { ...body,
          ...(whole ? { protocol: contractProtocols.find((name) => name === text("protocol")) ?? body.protocol, auth: text("auth"), ...(text("timeout") && { timeout: { value: numeric(text("timeout"), "the timeout"), unit: timeout?.unit ?? "ms" as const } }) } : timeout && { timeout }),
          operations: whole ? kept : kept.map((operation) => operation.id === id ? { ...operation, method: text("method"), path: text("path") } : operation) } })];
      },
    };
  }
  if (!events) return undefined;
  const messages = events.body.messages.filter((message) => kind === "artifact" || message.id === id), channels = events.body.channels.filter((channel) => kind === "artifact" || channel.id === id);
  if (!messages.length && !channels.length) return undefined;
  const deliveries = ["at-most-once", "at-least-once", "exactly-once"] as const;
  return {
    fields: [
      ...channels.flatMap((channel) => [{ key: `delivery:${channel.id}`, label: `Delivery on ${channel.name}`, value: channel.delivery ?? "", options: choices(deliveries, "Not stated") },
        { key: `protocol:${channel.id}`, label: `Protocol of ${channel.name}`, value: channel.protocol }, { key: `remove:${channel.id}`, label: `Channel ${channel.name}`, value: "", options: yes }]),
      ...messages.map((message) => ({ key: `remove:${message.id}`, label: `Message ${message.name}`, value: "", options: yes })),
    ],
    edits: (text) => {
      const gone = (entry: { id: string }) => [...messages, ...channels].some((item) => item.id === entry.id) && text(`remove:${entry.id}`) === "remove";
      return [update({ ...events, body: { ...events.body, messages: events.body.messages.filter((message) => !gone(message)), channels: events.body.channels.filter((channel) => !gone(channel)).map((channel) => {
        const { delivery, ...rest } = channel, edited = channels.includes(channel), next = edited ? deliveries.find((name) => name === text(`delivery:${channel.id}`)) : delivery;
        return { ...rest, protocol: edited ? text(`protocol:${channel.id}`) : channel.protocol, ...(next && { delivery: next }), messageIds: channel.messageIds.filter((messageId) => !gone({ id: messageId })) };
      }) } })];
    },
  };
}

function capacityForm(document: ArchitectureDocument, subject: TraceRef): Form | undefined {
  const { kind, id } = subject;
  if (kind === "component") return componentForm(document, id, (property) => ["quantity", "integer", "number"].includes(property.type));
  const deployment = artifactOf(document, subject, "deployment");
  if (!deployment) return undefined;
  const instances = deployment.body.environments.flatMap((entry) => entry.instances).filter((entry) => entry.id === id);
  const capacities = deployment.body.environments.flatMap((entry) => entry.resources).flatMap((resource) => resource.capacity.filter((entry) => resource.id === id || entry.id === id));
  if (!instances.length && !capacities.length) return undefined;
  return {
    fields: [...instances.map((entry) => ({ key: entry.id, label: "Replicas", value: String(entry.replicas) })), ...capacities.map((entry) => ({ key: entry.id, label: `${entry.name} (${quantityUnits.find((unit) => unit === entry.quantity.unit)})`, value: String(entry.quantity.value) }))],
    edits: (text) => [update({ ...deployment, body: { environments: deployment.body.environments.map((environment) => ({ ...environment,
      instances: environment.instances.map((entry) => entry.id === id ? { ...entry, replicas: numeric(text(id), "the replicas") } : entry),
      resources: environment.resources.map((resource) => ({ ...resource, capacity: resource.capacity.map((entry) => capacities.includes(entry) ? { ...entry, quantity: { ...entry.quantity, value: numeric(text(entry.id), entry.name) } } : entry) })),
    })) } })],
  };
}

function boundaryForm(document: ArchitectureDocument, { kind, id }: TraceRef): Form | undefined {
  const { interfaces = {}, components, relationships } = document.semantic;
  if (kind === "component") {
    const component = components[id];
    if (!component) return undefined;
    const isZone = (tag: string) => tag.startsWith("zone:");
    return { fields: [{ key: "zone", label: "Trust zone", value: component.tags?.find(isZone)?.slice(5) ?? "" }],
      edits: (text) => [{ kind: "component.tags", payload: { id, tags: [...(component.tags ?? []).filter((tag) => !isZone(tag)), ...(text("zone").trim() ? [`zone:${text("zone").trim()}`] : [])] } }] };
  }
  if (kind === "relationship") {
    const edge = relationships?.[id];
    if (!edge) return undefined;
    const ports = (componentId: string) => [{ value: "", label: "No port" }, ...Object.values(interfaces).filter((port) => port.ownerComponentId === componentId).map((port) => ({ value: port.id, label: port.name }))];
    return {
      fields: [{ key: "source", label: "Source port", value: edge.source.interfaceId ?? "", options: ports(edge.source.componentId) }, { key: "target", label: "Target port", value: edge.target.interfaceId ?? "", options: ports(edge.target.componentId) }],
      edits: (text) => {
        const { contractId: _contractId, ...fields } = edge, end = (componentId: string, interfaceId: string) => ({ componentId, ...(interfaceId && { interfaceId }) });
        return [{ kind: "relationship.update", payload: { ...fields, source: end(edge.source.componentId, text("source")), target: end(edge.target.componentId, text("target")) } }];
      },
    };
  }
  const port = kind === "interface" ? interfaces[id] : undefined;
  if (!port) return undefined;
  const targets = isComposite(document.semantic, port.ownerComponentId) ? Object.values(interfaces).filter((entry) => !mappingIssue(document.semantic, { ...port, mapping: { interfaceId: entry.id } })) : [];
  return {
    fields: [{ key: "direction", label: "Direction", value: port.direction, options: choices(interfaceDirections) }, { key: "interaction", label: "Interaction", value: port.interaction ?? "generic", options: choices(interfaceInteractions) }, { key: "protocol", label: "Protocol", value: port.protocol ?? "" },
      ...(targets.length || port.mapping ? [{ key: "mapping", label: "Leads to", value: port.mapping?.interfaceId ?? "", options: [{ value: "", label: "Not mapped" }, ...targets.map((entry) => ({ value: entry.id, label: `${components[entry.ownerComponentId]?.name} · ${entry.name}` }))] }] : [])],
    edits: (text) => {
      const edits: HypotheticalEdit[] = [{ kind: "interface.update", payload: { id, name: port.name, direction: interfaceDirections.find((name) => name === text("direction")) ?? port.direction, interaction: interfaceInteractions.find((name) => name === text("interaction")) ?? "generic", ...(text("protocol").trim() && { protocol: text("protocol").trim() }) } }];
      if ((targets.length || port.mapping) && text("mapping") !== (port.mapping?.interfaceId ?? "")) edits.push({ kind: "interface.map", payload: { id, targetInterfaceId: text("mapping") || null } });
      return edits;
    },
  };
}

function deploymentForm(document: ArchitectureDocument, { kind, id }: TraceRef): Form | undefined {
  const deployments = Object.values(document.semantic.artifacts ?? {}).filter((artifact): artifact is Graphs["deployment"] => artifact.kind === "deployment");
  const environments = deployments.flatMap((artifact) => artifact.body.environments.map((environment) => ({ artifact, environment })));
  if (kind === "deployment-resource") {
    const found = environments.find(({ environment }) => environment.resources.some((resource) => resource.id === id)), resource = found?.environment.resources.find((entry) => entry.id === id);
    if (!found || !resource) return undefined;
    return { fields: [{ key: "zone", label: "Zone", value: resource.zoneId ?? "", options: [{ value: "", label: "No zone" }, ...found.environment.zones.map((zone) => ({ value: zone.id, label: zone.name }))] }],
      edits: (text) => [update({ ...found.artifact, body: { environments: found.artifact.body.environments.map((environment) => ({ ...environment, resources: environment.resources.map((entry) => {
        if (entry.id !== id) return entry;
        const { zoneId: _zoneId, ...rest } = entry;
        return { ...rest, ...(text("zone") && { zoneId: text("zone") }) };
      }) })) } })] };
  }
  const placed = environments.flatMap(({ artifact, environment }) => environment.instances.filter((entry) => kind === "component" ? entry.componentId === id : kind === "deployment-instance" && entry.id === id).map((instance) => ({ artifact, environment, instance })));
  if (!placed.length) return undefined;
  return {
    fields: placed.map(({ environment, instance }) => ({ key: instance.id, label: `${instance.name} in ${environment.name}`, value: instance.resourceId ?? "",
      options: [{ value: "", label: "No resource" }, ...environment.resources.map((resource) => ({ value: resource.id, label: resource.name })), { value: "remove", label: "Remove this placement" }] })),
    edits: (text) => {
      const chosen = new Map(placed.map(({ instance }) => [instance.id, text(instance.id)]));
      return [...new Set(placed.map(({ artifact }) => artifact))].map((artifact) => update({ ...artifact, body: { environments: artifact.body.environments.map((environment) => ({ ...environment,
        instances: environment.instances.flatMap((instance) => {
          const target = chosen.get(instance.id), { resourceId: _resourceId, ...rest } = instance;
          return target === undefined ? [instance] : target === "remove" ? [] : [{ ...rest, ...(target && { resourceId: target }) }];
        }),
        routes: environment.routes.filter((route) => chosen.get(route.fromId) !== "remove" && chosen.get(route.toId) !== "remove"),
      })) } }));
    },
  };
}

function renameForm(document: ArchitectureDocument, { kind, id }: TraceRef): Form | undefined {
  const s = document.semantic;
  const form = (value: string, edit: (name: string) => HypotheticalEdit): Form => ({ fields: [{ key: "name", label: "New name", value }], edits: (text) => [edit(text("name").trim())] });
  const component = s.components[id], scope = s.scopes[id], group = s.groups?.[id], port = s.interfaces?.[id], artifact = s.artifacts?.[id];
  if (kind === "component" && component) return form(component.name, (name) => ({ kind: "component.update", payload: { id, name, values: component.values ?? {} } }));
  if (kind === "scope" && scope) return form(scope.name, (name) => ({ kind: "scope.update", payload: { id, name } }));
  if (kind === "group" && group) return form(group.name, (name) => ({ kind: "group.update", payload: { id, name, memberIds: group.memberIds } }));
  if (kind === "interface" && port) return form(port.name, (name) => ({ kind: "interface.update", payload: { id, name, direction: port.direction, interaction: port.interaction ?? "generic", ...(port.protocol && { protocol: port.protocol }) } }));
  if (kind === "artifact" && artifact) return form(artifact.title, (title) => update({ ...artifact, title }));
  return undefined;
}

function formFor(document: ArchitectureDocument, kind: ChangeKind, subject: TraceRef): Form | undefined {
  switch (kind) {
    case "configure": return subject.kind === "component" ? componentForm(document, subject.id) : undefined;
    case "contract": return contractForm(document, subject);
    case "capacity": return capacityForm(document, subject);
    case "boundary": return boundaryForm(document, subject);
    case "deployment": return deploymentForm(document, subject);
    case "rename": return renameForm(document, subject);
    case "delete": return undefined;
  }
}

/** What can be tried for this kind of change. Empty when the subject has nothing of that kind to change. */
export const changeFields = (document: ArchitectureDocument, kind: ChangeKind, subject: TraceRef): ChangeField[] => formFor(document, kind, subject)?.fields ?? [];

/** The edits for the given text, by field key. Empty when nothing differs from the model. */
export function changeEdits(document: ArchitectureDocument, kind: ChangeKind, subject: TraceRef, drafts: Readonly<Record<string, string>>): HypotheticalEdit[] {
  const form = formFor(document, kind, subject), saved = new Map(form?.fields.map(({ key, value }) => [key, value]));
  if (!form || ![...saved].some(([key, value]) => drafts[key] !== undefined && drafts[key] !== value)) return [];
  return form.edits((key) => drafts[key] ?? saved.get(key) ?? "");
}
