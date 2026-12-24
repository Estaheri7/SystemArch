import type { ArchitectureDocument, ArtifactInput, Component, Definition, Group, Port, Relationship } from "@systemarch/domain";
import { entityIdSchema, interfaceDirections, interfaceInteractions, relationshipKinds } from "@systemarch/domain";
import { z } from "zod";
import { InterchangeError } from "../errors.js";
import { artifactBase, isObject, longText, own, parseSource, Report, string, title } from "./core.js";
import type { Candidate, ExportResult, ImportOptions, Structure } from "./core.js";

/** The parts of the official CALM 1.4 schema that SystemArch reads, checked without network access. */
export const calmVersion = "1.4";
export const calmSchema = `https://calm.finos.org/release/${calmVersion}/meta/calm.json`;
const text = z.string(), ids = z.array(text).min(1);
const endpoint = z.looseObject({ node: text, interfaces: z.array(text).optional() });
const container = z.looseObject({ container: text, nodes: ids });
const relationshipType = z.looseObject({
  interacts: z.looseObject({ actor: text, nodes: ids }).optional(),
  connects: z.looseObject({ source: endpoint, destination: endpoint }).optional(),
  "deployed-in": container.optional(), "composed-of": container.optional(), options: z.array(z.unknown()).optional(),
}).refine((value) => ["interacts", "connects", "deployed-in", "composed-of", "options"].filter((key) => Object.hasOwn(value, key)).length === 1, "Use exactly one relationship type.");
const metadata = z.union([z.array(z.record(text, z.unknown())), z.record(text, z.unknown())]);
const architectureSchema = z.looseObject({
  nodes: z.array(z.looseObject({
    "unique-id": text, "node-type": text, name: text, description: text,
    interfaces: z.array(z.looseObject({ "unique-id": text })).optional(), metadata: metadata.optional(),
  })).max(2_000).optional(),
  relationships: z.array(z.looseObject({ "unique-id": text, description: text.optional(), "relationship-type": relationshipType, metadata: metadata.optional() })).max(10_000).optional(),
  metadata: metadata.optional(),
});

const core = (slug: string) => `systemarch.core/${slug}`;
const definitionByType: Record<string, string> = {
  actor: core("actor"), ecosystem: core("external-system"), system: core("composite"), service: core("service"), database: core("relational-db"),
  network: core("network-segment"), ldap: core("identity-provider"), webclient: core("web-client"), "data-asset": core("object-store"),
};
const typeDefinition = (type: string) => string(own(definitionByType, type));
const typeByCategory: Record<string, string> = { Data: "database", Storage: "data-asset", Structure: "system" };
const typeByDefinition: Record<string, string> = Object.fromEntries(Object.entries(definitionByType).map(([type, id]) => [id, type]));

interface Context { newId: () => string; options: ImportOptions; resolve: (definitionId: string) => Definition | undefined; document: ArchitectureDocument }

export function importCalm(source: string, { newId, options, resolve, document }: Context): Candidate {
  const root = parseSource(source), report = new Report(), schema = string(root.$schema);
  if (schema?.startsWith("https://calm.finos.org/") && !schema.startsWith(`https://calm.finos.org/release/${calmVersion}/`)) {
    throw new InterchangeError(`This file uses ${schema}. Only CALM ${calmVersion} is supported.`, "unsupported_version");
  }
  if (!schema?.startsWith("https://calm.finos.org/")) report.info("$schema", "CALM version", schema ? `${schema} was not fetched.` : "The file does not declare one.", `Read as CALM ${calmVersion}.`);
  const parsed = architectureSchema.safeParse(root);
  if (!parsed.success) throw new InterchangeError(`This is not a supported CALM architecture. ${parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join("/")}: ${issue.message}`).join(" ")}`);
  const { nodes = [], relationships = [] } = parsed.data;
  if (!nodes.length) throw new InterchangeError("This file has no nodes to import.");
  report.unknown("", root, ["$schema", "$id", "title", "nodes", "relationships"]);

  const semantic = document.semantic, scopeId = options.owner.id;
  const taken = new Set([...Object.keys(semantic.components), ...Object.keys(semantic.interfaces ?? {}), ...Object.keys(semantic.relationships ?? {})]);
  /** A source ID that is already a free native ID stays the same. */
  const identity = (sourceId: string, path: string) => {
    if (entityIdSchema.safeParse(sourceId).success) {
      if (!taken.has(sourceId)) { taken.add(sourceId); return sourceId; }
      report.info(path, "Existing ID", `${sourceId} is already used in this branch.`, "A new ID is assigned.");
    }
    return newId();
  };
  const structure: Structure = { components: [], ports: [], relationships: [], groups: [] }, artifacts: ArtifactInput[] = [];
  const componentBySource = new Map<string, string>(), portBySource = new Map<string, Map<string, string>>(), omitted = new Set<string>(), seen = new Set<string>();

  for (const [index, node] of nodes.entries()) {
    const path = `nodes/${index}`, sourceId = node["unique-id"], choice = (options.nodes && Object.hasOwn(options.nodes, sourceId) ? options.nodes[sourceId] : undefined) ?? { action: "create" as const };
    if (seen.has(sourceId)) throw new InterchangeError(`${path}: the ID “${sourceId}” is used twice.`);
    seen.add(sourceId);
    if (choice.action === "omit") { omitted.add(sourceId); continue; }
    report.unknown(path, node, ["unique-id", "node-type", "name", "description", "interfaces"]);
    const name = title(report, path, node.name, title(report, path, sourceId, "Node"));
    let componentId: string;
    if (choice.action === "match") {
      const component = semantic.components[choice.componentId];
      if (component?.scopeId !== scopeId) throw new InterchangeError(`Choose a component in the selected scope for “${name}”.`, "invalid_mapping");
      componentId = component.id;
      report.map(path, "Existing component", component.name, componentId);
    } else {
      const definitionId = choice.definitionId ?? typeDefinition(node["node-type"]) ?? core("service"), definition = resolve(definitionId);
      if (!definition) throw new InterchangeError(`The definition ${definitionId} is not available.`, "definition_not_found");
      if (!choice.definitionId && !typeDefinition(node["node-type"])) report.info(path, `Node type ${node["node-type"]}`, "It is not a standard CALM type.", `Mapped to ${definition.name}. Choose another type if needed.`);
      const required = definition.properties.filter((property) => property.required && property.default === undefined);
      if (required.length) throw new InterchangeError(`${definition.name} needs values for ${required.map(({ label }) => label).join(", ")}. Choose another type for “${name}”.`, "invalid_mapping");
      componentId = identity(sourceId, path);
      const component: Component = {
        id: componentId, scopeId, name, definitionRef: { definitionId: definition.id, version: definition.version },
        values: Object.fromEntries(definition.properties.flatMap((property) => property.default === undefined ? [] : [[property.key, property.default]])),
      };
      structure.components.push(component);
      report.map(path, "Component", name, componentId);
      if (node.description.trim() && node.description.length <= 4_096) {
        structure.components[structure.components.length - 1] = { ...component, description: node.description.trim() };
        report.map(`${path}/description`, "Component description", name, componentId);
      } else if (node.description.trim()) {
        const id = newId(), documentTitle = `${name.slice(0, 240)} description`;
        artifacts.push({ ...artifactBase(id, documentTitle, "", `CALM ${calmVersion}`), ownerRef: { kind: "component", id: componentId }, kind: "documentation", body: { markdown: longText(report, `${path}/description`, node.description) } });
        report.map(`${path}/description`, "Documentation", documentTitle, id);
      }
    }
    componentBySource.set(sourceId, componentId);

    const ports = new Map<string, string>();
    portBySource.set(sourceId, ports);
    for (const [at, item] of (node.interfaces ?? []).entries()) {
      const where = `${path}/interfaces/${at}`, itemId = item["unique-id"];
      if (ports.has(itemId)) { report.warn(where, "Interface", `The ID “${itemId}” is used twice on this node.`); continue; }
      report.unknown(where, item, ["unique-id", "name", "direction", "interaction", "protocol"]);
      const portId = identity(itemId, where), protocol = title(report, where, item.protocol, "", 80);
      const direction = interfaceDirections.find((value) => value === item.direction), interaction = interfaceInteractions.find((value) => value === item.interaction);
      if (!direction) report.info(where, "Interface direction", "CALM does not state one.", "Set to bidirectional.");
      const port: Port = {
        id: portId, ownerComponentId: componentId, name: title(report, where, item.name, title(report, where, itemId, "Port")),
        direction: direction ?? "bidirectional", interaction: interaction ?? "generic", ...(protocol && { protocol }),
      };
      ports.set(itemId, portId);
      structure.ports.push(port);
      report.map(where, "Port", port.name, portId);
    }
  }

  for (const [index, item] of relationships.entries()) {
    const path = `relationships/${index}`, type = item["relationship-type"];
    report.unknown(path, item, ["unique-id", "description", "relationship-type", ...(own(item.metadata, "systemarch") ? ["metadata"] : [])]);
    const connect = (from: string, to: string, fallback: Relationship["kind"], ports: { from?: string[]; to?: string[] } = {}, repeated = false) => {
      const skipped = [from, to].filter((id) => omitted.has(id));
      if (skipped.length) { report.info(path, "Relationship", `It uses ${skipped.join(" and ")}, which you left out.`, "Not included."); return; }
      const source = componentBySource.get(from), target = componentBySource.get(to);
      if (!source || !target) { report.warn(path, "Relationship", `It names an unknown node: ${source ? to : from}.`); return; }
      const end = (componentId: string, nodeId: string, list: string[] = []) => {
        if (list.length > 1) report.warn(path, "Several interfaces", "A relationship uses one port at each end.", `Only ${list[0]} is kept.`);
        const interfaceId = list[0] === undefined ? undefined : portBySource.get(nodeId)?.get(list[0]);
        if (list[0] !== undefined && !interfaceId) report.warn(path, "Interface", `${list[0]} does not exist on ${nodeId}.`, "Connected without a port.");
        return { componentId, ...(interfaceId && { interfaceId }) };
      };
      const saved = own(own(item.metadata, "systemarch"), "kind"), kind = relationshipKinds.find((value) => value === saved && value !== "custom") ?? fallback;
      const label = title(report, path, item.description, ""), id = repeated ? newId() : identity(item["unique-id"], path);
      if (kind === fallback && !saved && kind === "calls") report.info(path, "Relationship kind", "CALM does not say what kind of connection this is.", "Set to calls.");
      structure.relationships.push({ id, source: end(source, from, ports.from), target: end(target, to, ports.to), kind, label });
      report.map(path, "Relationship", label || kind, id);
    };
    if (type.connects) connect(type.connects.source.node, type.connects.destination.node, "calls", { from: type.connects.source.interfaces, to: type.connects.destination.interfaces });
    if (type.interacts) for (const [at, node] of type.interacts.nodes.entries()) connect(type.interacts.actor, node, "calls", {}, at > 0);
    if (type["deployed-in"]) for (const [at, node] of type["deployed-in"].nodes.entries()) connect(node, type["deployed-in"].container, "deploys-on", {}, at > 0);
    if (type["composed-of"]) {
      const { container: parent, nodes: members } = type["composed-of"];
      const memberIds = [...new Set(members.flatMap((node) => componentBySource.get(node) ?? []))], name = `Parts of ${title(report, path, nodes.find((node) => node["unique-id"] === parent)?.name ?? parent, "system", 240)}`;
      if (!memberIds.length) { report.warn(path, "Composition", "None of its nodes are imported."); continue; }
      const group: Group = { id: newId(), scopeId, name, memberIds };
      structure.groups.push(group);
      report.map(path, "Group", name, group.id);
      report.info(path, "Composition", "All nodes are imported into one scope.", "The parts are kept as a group.");
    }
    if (type.options) report.warn(path, "Options", "Undecided alternatives have no native relationship.");
  }
  return { title: title(report, "title", root.title, "CALM architecture"), format: `CALM ${calmVersion}`, report, artifacts, structure };
}

/** The selected scope and everything inside it. */
export function exportCalm(document: ArchitectureDocument, scopeId: string): ExportResult {
  const { semantic } = document, report = new Report(), scope = semantic.scopes[scopeId];
  if (!scope) throw new InterchangeError("This scope no longer exists.", "scope_not_found");
  const byName = <T extends { id: string }>(items: Iterable<T>) => [...items].sort((a, b) => a.id < b.id ? -1 : 1);
  const scopes = new Set([scopeId]);
  for (const id of scopes) for (const child of Object.values(semantic.scopes)) if (child.ownerComponentId && semantic.components[child.ownerComponentId]?.scopeId === id) scopes.add(child.id);
  const components = byName(Object.values(semantic.components).filter((component) => scopes.has(component.scopeId)));
  if (!components.length) throw new InterchangeError("This scope has no components to export.", "nothing_to_export");
  const included = new Set(components.map(({ id }) => id));
  const documents = Object.values(semantic.artifacts ?? {}).filter((artifact) => artifact.kind === "documentation");

  const nodes = components.map((component) => {
    const definition = semantic.definitions?.find(({ definition: { id, version } }) => id === component.definitionRef.definitionId && version === component.definitionRef.version)?.definition;
    const written = documents.filter((artifact) => artifact.ownerRef?.kind === "component" && artifact.ownerRef.id === component.id);
    const type = typeByDefinition[component.definitionRef.definitionId] ?? typeByCategory[definition?.category ?? ""] ?? "service";
    if (!component.description && !written.length) report.info(component.name, "Description", "Nothing describes this component.", "The description of its type is used.");
    if (written.length > (component.description ? 0 : 1)) report.warn(component.name, "Documentation", "CALM nodes have one description.", component.description ? "Only the component's own description is included." : "Only the first document is included.");
    if (!typeByDefinition[component.definitionRef.definitionId]) report.info(component.name, `Type ${definition?.name ?? component.definitionRef.definitionId}`, "CALM has no such node type.", `Written as ${type}.`);
    if (Object.keys(component.values ?? {}).length) report.warn(component.name, "Property values", "They are not part of the CALM node model.");
    if (component.tags?.length) report.warn(component.name, "Tags", "They are not part of the CALM node model.");
    const ports = byName(Object.values(semantic.interfaces ?? {}).filter((port) => port.ownerComponentId === component.id));
    if (ports.some((port) => port.mapping || port.contractId)) report.warn(component.name, "Port mapping and contracts", "They have no matching CALM field.");
    return {
      "unique-id": component.id, "node-type": type, name: component.name, description: component.description || (written[0]?.kind === "documentation" && written[0].body.markdown) || definition?.description || component.name,
      ...(ports.length && { interfaces: ports.map(({ id, name, direction, interaction, protocol }) => ({ "unique-id": id, name, direction, ...(interaction && { interaction }), ...(protocol && { protocol }) })) }),
    };
  });
  const relationships: object[] = byName(Object.values(semantic.relationships ?? {}).filter(({ source, target }) => included.has(source.componentId) && included.has(target.componentId))).map((edge) => {
    const vocabulary = edge.vocabularyId && semantic.relationshipKinds?.[edge.vocabularyId];
    if (edge.contractId) report.warn(edge.label || edge.id, "Relationship contract", "It has no matching CALM field.");
    if (edge.properties) report.warn(edge.label || edge.id, "Relationship properties", "They are not part of the CALM relationship model.");
    if (vocabulary) report.warn(edge.label || edge.id, `Relationship kind ${vocabulary.name}`, "Custom kinds are not part of CALM.", "Only the name is kept as metadata.");
    const end = ({ componentId, interfaceId }: Relationship["source"]) => ({ node: componentId, ...(interfaceId && { interfaces: [interfaceId] }) });
    const deployed = edge.kind === "deploys-on" && !edge.source.interfaceId && !edge.target.interfaceId;
    return {
      "unique-id": edge.id, ...(edge.label && { description: edge.label }),
      "relationship-type": deployed ? { "deployed-in": { container: edge.target.componentId, nodes: [edge.source.componentId] } } : { connects: { source: end(edge.source), destination: end(edge.target) } },
      metadata: { systemarch: { kind: edge.kind, ...(vocabulary && { name: vocabulary.name }) } },
    };
  });
  for (const id of scopes) {
    const owner = semantic.scopes[id]?.ownerComponentId, members = components.filter((component) => component.scopeId === id);
    if (id !== scopeId && owner && members.length) relationships.push({ "unique-id": id, "relationship-type": { "composed-of": { container: owner, nodes: members.map((component) => component.id) } } });
  }
  const groups = Object.values(semantic.groups ?? {}).filter((group) => scopes.has(group.scopeId)).length;
  if (groups) report.warn("Groups", `${groups} groups`, "Groups have no matching CALM relationship.");
  report.info("Architecture", "SystemArch details", "Contracts, data models, flows, requirements, decisions, traces, scenarios and layout are not included.", "Use the project file to keep everything.");
  return { diagnostics: report.diagnostics, content: `${JSON.stringify({ $schema: calmSchema, title: scope.name, nodes, relationships }, null, 2)}\n` };
}
export const calmNodeTypes = (source: string) => {
  const { nodes } = parseSource(source);
  return Array.isArray(nodes) ? nodes.filter(isObject).flatMap((node) => typeof node["unique-id"] === "string" ? [{ id: node["unique-id"], name: string(node.name) ?? "", type: string(node["node-type"]) ?? "" }] : []) : [];
};
