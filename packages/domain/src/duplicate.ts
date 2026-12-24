import { artifactChildIds,remapArtifact,remapTraceLink } from "./artifacts.js";
import { remapIds } from "./entity-ids.js";
import type { Endpoint } from "./link-schema.js";
import { entityRefSchema } from "./identity.js";
import type { PropertyValue } from "./definitions.js";
import { validateDocument } from "./document.js";
import { entityIdSchema } from "./schema.js";
import type { ArchitectureDocument, EntityId } from "./schema.js";

export function duplicateDocument(
  source: ArchitectureDocument,
  newId: () => EntityId,
  onRemap?: (original:EntityId,replacement:EntityId)=>void,
): ArchitectureDocument {
  const validated = validateDocument(source);
  if (!validated.ok) throw new Error("Cannot duplicate a document with integrity errors.");

  const { semantic, presentation, schemaVersion } = validated.document;
  const originalIds = [...Object.keys(semantic.scopes), ...Object.keys(semantic.components),
    ...Object.keys(semantic.interfaces ?? {}), ...Object.keys(semantic.relationships ?? {}),
    ...Object.keys(semantic.artifacts??{}),...Object.values(semantic.artifacts??{}).flatMap(artifactChildIds),...Object.keys(semantic.traceLinks??{}),
    ...Object.keys(semantic.relationshipKinds ?? {}), ...Object.keys(semantic.reviewRules ?? {}), ...Object.keys(semantic.scenarios ?? {}), ...Object.keys(semantic.groups??{}), ...Object.keys(presentation.views ?? {}), ...Object.keys(presentation.engineeringViews ?? {})];
  const used = new Set(originalIds);
  const replacements = new Map<EntityId, EntityId>();
  for (const id of originalIds) {
    const replacement = entityIdSchema.parse(newId());
    if (used.has(replacement)) throw new Error("Duplicate document IDs must be fresh and unique.");
    used.add(replacement);
    replacements.set(id, replacement);
    onRemap?.(id,replacement);
  }

  function replaced(id: EntityId): EntityId {
    const result = replacements.get(id);
    if (result === undefined) throw new Error("Missing document ID during duplication.");
    return result;
  }

  const scopes = Object.fromEntries(Object.values(semantic.scopes).map((scope) => {
    const id = replaced(scope.id);
    return [id, {
      ...scope,
      id,
      ownerComponentId: scope.ownerComponentId === null ? null : replaced(scope.ownerComponentId),
    }];
  }));
  function remapValue(value: PropertyValue): PropertyValue {
    if (Array.isArray(value)) return value.map((entry) => {
      const ref = entityRefSchema.safeParse(entry);
      return ref.success ? { ...ref.data, id: replaced(ref.data.id) } : entry;
    });
    const ref = entityRefSchema.safeParse(value);
    return ref.success ? { ...ref.data, id: replaced(ref.data.id) } : value;
  }

  const components = Object.fromEntries(Object.values(semantic.components).map((component) => {
    const id = replaced(component.id);
    return [id, { ...component, id, scopeId: replaced(component.scopeId),
      ...(component.values && { values: Object.fromEntries(Object.entries(component.values)
        .map(([key, value]) => [key, remapValue(value)])) }),
    }];
  }));

  const remapEndpoint = (endpoint: Endpoint): Endpoint => ({
    componentId: replaced(endpoint.componentId),
    ...(endpoint.interfaceId && { interfaceId: replaced(endpoint.interfaceId) }),
  });

  const copy = validateDocument({
    schemaVersion,
    semantic: { ...semantic, rootScopeId: replaced(semantic.rootScopeId), scopes, components,
      ...(semantic.artifacts&&{artifacts:Object.fromEntries(Object.values(semantic.artifacts).map(a=>[replaced(a.id),remapArtifact(a,replaced)]))}),
      ...(semantic.traceLinks&&{traceLinks:Object.fromEntries(Object.values(semantic.traceLinks).map(l=>[replaced(l.id),remapTraceLink(l,replaced)]))}),
      ...(semantic.scenarios && { scenarios: remapIds(semantic.scenarios, replacements) }),
      ...(semantic.reviewRules && { reviewRules: remapIds(semantic.reviewRules, replacements) }),
      ...(semantic.groups&&{groups:Object.fromEntries(Object.values(semantic.groups).map(g=>[replaced(g.id),{...g,id:replaced(g.id),scopeId:replaced(g.scopeId),memberIds:g.memberIds.map(replaced)}]))}),
      ...(semantic.relationshipKinds && { relationshipKinds: Object.fromEntries(Object.values(semantic.relationshipKinds)
        .map((entry) => [replaced(entry.id), { ...entry, id: replaced(entry.id) }])) }),
      ...(semantic.relationships && { relationships: Object.fromEntries(Object.values(semantic.relationships)
        .map((edge) => {
          const id = replaced(edge.id);
          return [id, { ...edge, id, source: remapEndpoint(edge.source), target: remapEndpoint(edge.target),
            ...(edge.vocabularyId && { vocabularyId: replaced(edge.vocabularyId) }),...(edge.contractId&&{contractId:replaced(edge.contractId)}) }];
        })) }),
      ...(semantic.interfaces && { interfaces: Object.fromEntries(Object.values(semantic.interfaces).map((entry) => {
        const id = replaced(entry.id);
        return [id, { ...entry, id, ownerComponentId: replaced(entry.ownerComponentId),
          ...(entry.mapping&&{mapping:{interfaceId:replaced(entry.mapping.interfaceId)}}),...(entry.contractId&&{contractId:replaced(entry.contractId)}) }];
      })) }),
    },
    presentation: { ...(presentation.engineeringViews && { engineeringViews: remapIds(presentation.engineeringViews, replacements) }), ...(presentation.engineeringLayouts&&{engineeringLayouts:Object.fromEntries(Object.entries(presentation.engineeringLayouts).map(([id,nodes])=>[replaced(id),Object.fromEntries(Object.entries(nodes).map(([node,p])=>[replaced(node),p]))]))}), ...(presentation.views&&{views: Object.fromEntries(Object.values(presentation.views).map((view) => {
      const id = replaced(view.id);
      return [id, { ...view, id, scopeId: replaced(view.scopeId), layoutByEntityId: Object.fromEntries(
        Object.entries(view.layoutByEntityId).map(([componentId, point]) => [replaced(componentId), point]),
      ), ...(view.groupStateById&&{groupStateById:Object.fromEntries(Object.entries(view.groupStateById).map(([id,state])=>[replaced(id),state]))}), ...(view.routeByRelationshipId && { routeByRelationshipId: Object.fromEntries(
        Object.entries(view.routeByRelationshipId).map(([edgeId, route]) => [replaced(edgeId), route]),
      ) }) }];
    })) }) },
  });
  if (!copy.ok) throw new Error("Duplicated document did not pass integrity checks.");
  return copy.document;
}
