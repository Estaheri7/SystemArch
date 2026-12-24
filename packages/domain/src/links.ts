import { engineeringBlockers } from "./artifacts.js";
import { mappingIssue, mappingParents, resolveRelationshipPaths } from "./boundaries.js";
import { z } from "zod";
import { entityIdSchema } from "./identity.js";
import { portFields, relationshipFields, vocabularyFields } from "./link-schema.js";
import type { Endpoint, Relationship } from "./link-schema.js";
import type { ArchitectureDocument } from "./schema.js";

export const linkPayloads = {
  "interface.create": portFields.extend({ id: entityIdSchema, ownerComponentId: entityIdSchema }),
  "interface.update": portFields.extend({ id: entityIdSchema }),
  "interface.map": z.strictObject({ id: entityIdSchema, targetInterfaceId: entityIdSchema.nullable() }),
  "interface.delete": z.strictObject({ id: entityIdSchema, removeRelationshipIds: z.array(entityIdSchema).max(10_000).optional() }),
  "relationship.create": relationshipFields.extend({ id: entityIdSchema }),
  "relationship.update": relationshipFields.extend({ id: entityIdSchema }),
  "relationship.delete": z.strictObject({ id: entityIdSchema }),
  "relationship-kind.create": vocabularyFields.extend({ id: entityIdSchema }),
};

type LinkCommand = {
  [K in keyof typeof linkPayloads]: { kind: K; payload: z.infer<typeof linkPayloads[K]> }
}[keyof typeof linkPayloads];

export function portRelationships(document: ArchitectureDocument, id: string) {
  return Object.values(document.semantic.relationships ?? {})
    .filter(({ source, target }) => source.interfaceId === id || target.interfaceId === id)
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function endpointIssue(semantic: ArchitectureDocument["semantic"], endpoint: Endpoint) {
  if (!semantic.components[endpoint.componentId]) return "Endpoint component does not exist.";
  if (endpoint.interfaceId && semantic.interfaces?.[endpoint.interfaceId]?.ownerComponentId !== endpoint.componentId) {
    return "Endpoint port must belong to its component.";
  }
}

export function relationshipIssue(semantic: ArchitectureDocument["semantic"], relationship: Relationship) {
  const { source, target, kind, vocabularyId } = relationship;
  const invalidEndpoint = endpointIssue(semantic, source) ?? endpointIssue(semantic, target);
  if (invalidEndpoint) return invalidEndpoint;
  if (semantic.components[source.componentId]?.scopeId !== semantic.components[target.componentId]?.scopeId) {
    return "Relationship endpoints must be in the same scope.";
  }
  if (kind === "custom" ? !vocabularyId || !semantic.relationshipKinds?.[vocabularyId] : vocabularyId !== undefined) {
    return "Custom relationships require a saved vocabulary entry, and built-in kinds cannot reference one.";
  }
}

export function relationshipNotices(document: ArchitectureDocument, relationship: Relationship) {
  const expected = {
    calls: ["sync-request"], publishes: ["async-message", "stream"], consumes: ["async-message", "stream"],
    reads: ["data-access"], writes: ["data-access"], "routes-to": ["sync-request", "stream"],
  } as Partial<Record<Relationship["kind"], string[]>>;
  const interactions = expected[relationship.kind];
  const paths=resolveRelationshipPaths(document,relationship);
  const boundaryNotices=[paths.source,paths.target].flatMap((p,i)=>p.status==="unresolved"?[`${i===0?"Source":"Target"}: ${p.reason}`]:[]);
  if (!interactions) return boundaryNotices;
  const { source, target } = relationship;
  const ports = document.semantic.interfaces;
  const from = source.interfaceId && ports?.[source.interfaceId];
  const to = target.interfaceId && ports?.[target.interfaceId];
  const notices: string[] = [...boundaryNotices];
  if (!from || !to) notices.push("A communication endpoint has no port selected.");
  if (from && from.direction === "in") notices.push("The source port accepts input only.");
  if (to && to.direction === "out") notices.push("The target port provides output only.");
  if ([from, to].some((port) => port && (!port.interaction || port.interaction === "generic"))) {
    notices.push("A port interaction is unspecified.");
  }
  if ([from, to].some((port) => port && port.interaction && port.interaction !== "generic" &&
      !interactions.includes(port.interaction))) {
    notices.push("A port interaction differs from the declared relationship kind.");
  }
  if (from && to && (!from.protocol || !to.protocol)) notices.push("A port protocol is unspecified.");
  if (from && to && from.protocol && to.protocol && from.protocol.toLowerCase() !== to.protocol.toLowerCase()) {
    notices.push("The endpoint protocols differ.");
  }
  return notices;
}

const fail = (code: string, message: string) => ({ ok: false as const, code, message });

export function reduceLink(document: ArchitectureDocument, command: LinkCommand) {
  const { semantic } = document;
  const interfaces = semantic.interfaces ?? {};
  const relationships = semantic.relationships ?? {};
  const vocabulary = semantic.relationshipKinds ?? {};
  const success = (changes: Partial<typeof semantic>, summary: string, presentation = document.presentation) =>
    ({ ok: true as const, document: { ...document, semantic: { ...semantic, ...changes }, presentation }, summary });
  const { id } = command.payload;

  switch (command.kind) {
    case "interface.create":
      if (interfaces[id]) return fail("duplicate_interface", "This port ID is already in use.");
      if (!semantic.components[command.payload.ownerComponentId]) return fail("component_not_found", "The port owner no longer exists.");
      return success({ interfaces: { ...interfaces, [id]: command.payload } }, "Add port");
    case "interface.update": {
      const current = interfaces[id];
      if (!current) return fail("interface_not_found", "This port no longer exists.");
      const port = { ...command.payload, ownerComponentId: current.ownerComponentId,
        ...(current.templateKey === undefined ? {} : { templateKey: current.templateKey }),
        ...(current.contractId&&{contractId:current.contractId}),
        ...(current.mapping && {mapping:current.mapping}) };
      return success({ interfaces: { ...interfaces, [id]: port } }, "Update port");
    }
    case "interface.map": {
      const current=interfaces[id];
      if(!current)return fail("interface_not_found","This port no longer exists.");
      const {mapping:previous,...base}=current;
      const port={...base,...(command.payload.targetInterfaceId&&{mapping:{interfaceId:command.payload.targetInterfaceId}})};
      const issue=mappingIssue(semantic,port);
      if(issue)return fail("invalid_mapping",issue);
      return success({interfaces:{...interfaces,[id]:port}},"Update public port mapping");
    }
    case "interface.delete": {
      if (!interfaces[id]) return fail("interface_not_found", "This port no longer exists.");
      if(mappingParents(document,id).length)return fail("interface_mapped","Clear public mappings to this port before deleting it.");
      const affected = portRelationships(document, id);
      if(engineeringBlockers(document,[{kind:"interface",id},...affected.map(edge=>({kind:"relationship" as const,id:edge.id}))]).length)return fail("engineering_reference","Remove engineering references to this port and its relationships first.");
      const approved = new Set(command.payload.removeRelationshipIds ?? []);
      if (affected.length !== approved.size || affected.some((edge) => !approved.has(edge.id)) ||
          approved.size !== (command.payload.removeRelationshipIds?.length ?? 0)) {
        return fail("interface_referenced", "Review the port’s current relationships and explicitly approve their removal.");
      }
      const remainingPorts = { ...interfaces };
      delete remainingPorts[id];
      const remainingEdges = { ...relationships };
      for (const edge of affected) delete remainingEdges[edge.id];
      return success({ interfaces: remainingPorts, relationships: remainingEdges }, "Delete port and approved relationships",
        removeRoutes(document, approved));
    }
    case "relationship.create":
    case "relationship.update": {
      const creating = command.kind === "relationship.create";
      if (creating && relationships[id]) return fail("duplicate_relationship", "This relationship ID is already in use.");
      if (!creating && !relationships[id]) return fail("relationship_not_found", "This relationship no longer exists.");
      const issue = relationshipIssue(semantic, command.payload);
      if (issue) return fail("invalid_endpoint", issue);
      const previous=relationships[id];
      // An edit without properties keeps the saved ones; an empty map clears them.
      const {properties=previous?.properties,...fields}=command.payload;
      return success({ relationships: { ...relationships, [id]: {...fields,...(properties&&Object.keys(properties).length&&{properties}),...(previous?.contractId&&{contractId:previous.contractId})} } },
        creating ? "Add relationship" : "Update relationship",
        creating ? document.presentation : removeChangedRoute(document, relationships[id], command.payload));
    }
    case "relationship.delete": {
      if (!relationships[id]) return fail("relationship_not_found", "This relationship no longer exists.");
      if(engineeringBlockers(document,[{kind:"relationship",id}]).length)return fail("engineering_reference","Remove engineering references to this relationship first.");
      const remaining = { ...relationships };
      delete remaining[id];
      return success({ relationships: remaining }, "Delete relationship", removeRoutes(document, new Set([id])));
    }
    case "relationship-kind.create":
      if (vocabulary[id]) return fail("duplicate_relationship_kind", "This relationship kind ID is already in use.");
      return success({ relationshipKinds: { ...vocabulary, [id]: command.payload } }, "Add relationship kind");
  }
}

function removeChangedRoute(document: ArchitectureDocument, previous: Relationship | undefined, next: Relationship) {
  return previous && (previous.source.componentId !== next.source.componentId ||
    previous.source.interfaceId !== next.source.interfaceId || previous.target.componentId !== next.target.componentId ||
    previous.target.interfaceId !== next.target.interfaceId)
    ? removeRoutes(document, new Set([next.id])) : document.presentation;
}

export function removeRoutes(document: ArchitectureDocument, ids: ReadonlySet<string>) {
  const views = document.presentation.views;
  if (!views || !ids.size) return document.presentation;
  return { ...document.presentation, views: Object.fromEntries(Object.entries(views).map(([id, view]) => [id, {
    ...view,
    ...(view.routeByRelationshipId && { routeByRelationshipId: Object.fromEntries(
      Object.entries(view.routeByRelationshipId).filter(([edgeId]) => !ids.has(edgeId)),
    ) }),
  }])) };
}
