import { engineeringLayoutIds,contractBindingIssue, artifactChildIds, artifactIssue, resolveTraceRef, relatedTraces, traceIssue } from "./artifacts.js";
import type { TraceRef, TraceLink } from "./artifact-schema.js";
import { scenarioIssue } from "./scenario-schema.js";
import { mappingIssue } from "./boundaries.js";
import { relationshipIssue } from "./links.js";
import { definitionKey, propertyMatches, propertyReferences } from "./definitions.js";
import { documentSchema, entityIdSchema, maxNestedScopes } from "./schema.js";
import type { ArchitectureDocument, Component, EntityId, EntityRef, Scope } from "./schema.js";

export interface ReferenceIndex {
  resolve(ref: TraceRef): ReturnType<typeof resolveTraceRef>;
  traces(ref: TraceRef): TraceLink[];
  childScope(componentId: EntityId): Scope | undefined;
}

export interface IntegrityIssue {
  kind: "integrity";
  code: "shape" | "id_mismatch" | "duplicate_id" | "missing_reference" |
    "invalid_owner" | "duplicate_owner" | "disconnected_scope" | "scope_depth";
  path: readonly PropertyKey[];
  message: string;
}

export type DocumentValidation =
  | { ok: true; document: ArchitectureDocument; references: ReferenceIndex }
  | { ok: false; issues: readonly IntegrityIssue[] };

export function validateDocument(input: unknown): DocumentValidation {
  const parsed = documentSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map(({ path, message }) => ({
        kind: "integrity", code: "shape", path, message,
      })),
    };
  }

  const document = parsed.data;
  const { rootScopeId, scopes, components } = document.semantic;
  const scopeById = new Map(Object.entries(scopes));
  const componentById = new Map(Object.entries(components));
  const scopeByOwner = new Map<EntityId, Scope>();
  const childrenByScope = new Map<EntityId, EntityId[]>();
  const issues: IntegrityIssue[] = [];

  function report(code: IntegrityIssue["code"], path: string[], message: string) {
    issues.push({ kind: "integrity", code, path: ["semantic", ...path], message });
  }

  if (!scopeById.has(rootScopeId)) {
    report("missing_reference", ["rootScopeId"], "The root scope must exist.");
  }

  for (const [id, component] of componentById) {
    if (component.id !== id) {
      report("id_mismatch", ["components", id, "id"], "The component ID must match its map key.");
    }
    if (scopeById.has(id)) {
      report("duplicate_id", ["components", id, "id"], "A scope already uses this ID.");
    }
    if (!scopeById.has(component.scopeId)) {
      report("missing_reference", ["components", id, "scopeId"], "The containing scope must exist.");
    }
  }

  for (const [id, scope] of scopeById) {
    const ownerPath = ["scopes", id, "ownerComponentId"];
    if (scope.id !== id) {
      report("id_mismatch", ["scopes", id, "id"], "The scope ID must match its map key.");
    }
    if (id === rootScopeId) {
      if (scope.ownerComponentId !== null) {
        report("invalid_owner", ownerPath, "The root scope cannot have an owner.");
      }
      continue;
    }
    if (scope.ownerComponentId === null) {
      report("invalid_owner", ownerPath, "A nested scope must have an owner.");
      continue;
    }
    const owner = componentById.get(scope.ownerComponentId);
    if (!owner) {
      report("missing_reference", ownerPath, "The owning component must exist.");
      continue;
    }
    if (scopeByOwner.has(owner.id)) {
      report("duplicate_owner", ownerPath, "A component can own at most one scope.");
      continue;
    }

    scopeByOwner.set(owner.id, scope);
    const siblings = childrenByScope.get(owner.scopeId);
    if (siblings) siblings.push(id);
    else childrenByScope.set(owner.scopeId, [id]);
  }

  const allIds = new Set([...scopeById.keys(), ...componentById.keys()]);
  const pins = new Map<string, NonNullable<typeof document.semantic.definitions>[number]["definition"]>();
  for (const { definition } of document.semantic.definitions ?? []) {
    const key = definitionKey(definition.id, definition.version);
    if (pins.has(key)) report("duplicate_id", ["definitions"], "Definition version is pinned more than once.");
    pins.set(key, definition);
  }
  for (const component of componentById.values()) {
    if (component.values === undefined) continue;
    const def = pins.get(definitionKey(component.definitionRef.definitionId, component.definitionRef.version));
    const properties = new Map(def?.properties.map((property) => [property.key, property]));
    if (!def) report("missing_reference", ["components", component.id, "definitionRef"], "Component definition must be pinned.");
    for (const [key, value] of Object.entries(component.values)) {
      const path = ["components", component.id, "values", key];
      const property = properties.get(key);
      if (!property || !propertyMatches(property, value)) report("shape", path, "Invalid property value.");
      for (const ref of propertyReferences(value)) {
        const exists = ref.kind === "scope" ? scopeById.has(ref.id) : componentById.has(ref.id);
        if (!exists) report("missing_reference", path, "Property reference must exist.");
      }
    }
    for (const property of properties.values()) {
      if (property.required && !Object.hasOwn(component.values, property.key)) {
        report("shape", ["components", component.id, "values", property.key], "Required property is missing.");
      }
    }
  }

  for (const [id, entry] of Object.entries(document.semantic.interfaces ?? {})) {
    if (id !== entry.id) report("id_mismatch", ["interfaces", id], "Interface ID must match its map key.");
    if (allIds.has(id)) report("duplicate_id", ["interfaces", id], "Interface ID is already in use.");
    allIds.add(id);
    const invalidBinding=entry.contractId&&contractBindingIssue(document,{kind:"interface",id},entry.contractId);
    if(invalidBinding)report("missing_reference",["interfaces",id,"contractId"],invalidBinding);
    const invalidMapping=mappingIssue(document.semantic, entry);
    if(invalidMapping)report("missing_reference",["interfaces",id,"mapping"],invalidMapping);
    if (!componentById.has(entry.ownerComponentId)) {
      report("missing_reference", ["interfaces", id], "Interface owner must exist.");
    }
  }

  for (const field of ["relationshipKinds", "relationships"] as const) {
    for (const [id, entry] of Object.entries(document.semantic[field] ?? {})) {
      if (id !== entry.id) report("id_mismatch", [field, id], "ID must match its map key.");
      if (allIds.has(id)) report("duplicate_id", [field, id], "ID is already in use.");
      allIds.add(id);
    }
  }
  for (const edge of Object.values(document.semantic.relationships ?? {})) {
    const invalidBinding=edge.contractId&&contractBindingIssue(document,{kind:"relationship",id:edge.id},edge.contractId);
    if(invalidBinding)report("missing_reference",["relationships",edge.id,"contractId"],invalidBinding);
    const message = relationshipIssue(document.semantic, edge);
    if (message) report("missing_reference", ["relationships", edge.id], message);
  }

  for(const [id,group] of Object.entries(document.semantic.groups??{})){
    if(id!==group.id)report("id_mismatch",["groups",id],"Group ID must match key.");
    if(allIds.has(id))report("duplicate_id",["groups",id],"Group ID is already in use.");
    allIds.add(id);
    if(!scopeById.has(group.scopeId))report("missing_reference",["groups",id,"scopeId"],"Group scope must exist.");
    for(const memberId of group.memberIds)if(componentById.get(memberId)?.scopeId!==group.scopeId)
      report("missing_reference",["groups",id,"memberIds"],"Group members must be components in the same scope.");
  }
  for(const [id,artifact] of Object.entries(document.semantic.artifacts??{})){
    if(id!==artifact.id)report("id_mismatch",["artifacts",id],"Artifact ID must match key.");
    for(const used of [id,...artifactChildIds(artifact)]){
      if(allIds.has(used))report("duplicate_id",["artifacts",id],"Artifact or child ID already in use.");
      allIds.add(used);
    }
    const message=artifactIssue(document,artifact);if(message)report("missing_reference",["artifacts",id],message);
  }
  for(const [id,link] of Object.entries(document.semantic.traceLinks??{})){
    if(id!==link.id)report("id_mismatch",["traceLinks",id],"Trace ID must match key.");
    if(allIds.has(id))report("duplicate_id",["traceLinks",id],"Trace ID already in use.");
    allIds.add(id);
    const message=traceIssue(document,link);if(message)report("missing_reference",["traceLinks",id],message);
  }
  for (const [id, rule] of Object.entries(document.semantic.reviewRules ?? {})) {
    if (id !== rule.id) report("id_mismatch", ["reviewRules", id], "Rule ID must match its map key.");
    if (allIds.has(id)) report("duplicate_id", ["reviewRules", id], "Rule ID is already in use.");
    allIds.add(id);
  }
  for (const [id, scenario] of Object.entries(document.semantic.scenarios ?? {})) {
    if (id !== scenario.id) report("id_mismatch", ["scenarios", id], "Scenario ID must match its map key.");
    if (allIds.has(id)) report("duplicate_id", ["scenarios", id], "Scenario ID is already in use.");
    allIds.add(id);
    const message = scenarioIssue(document, scenario);
    if (message) report("missing_reference", ["scenarios", id], message);
  }
  for(const [id,positions] of Object.entries(document.presentation.engineeringLayouts??{})){
    const a=document.semantic.artifacts?.[id];
    if(!a||Object.keys(positions).some(node=>!engineeringLayoutIds(a).includes(node)))report("missing_reference",["presentation","engineeringLayouts",id],"Engineering layout refers to a missing graph node.");
  }
  for (const [id, view] of Object.entries(document.presentation.engineeringViews ?? {})) {
    const artifact = document.semantic.artifacts?.[view.artifactId], path = ["presentation", "engineeringViews", id];
    if (id !== view.id) report("id_mismatch", path, "Diagram layout ID must match its map key.");
    if (allIds.has(id) || document.presentation.views?.[id]) report("duplicate_id", path, "Diagram layout ID is already in use.");
    allIds.add(id);
    const nodes = new Set(artifact ? engineeringLayoutIds(artifact) : []);
    if (!artifact || Object.keys(view.layoutByNodeId).some((node) => !nodes.has(node))) report("missing_reference", path, "Diagram layout refers to a missing artifact or node.");
  }
  for (const [id, view] of Object.entries(document.presentation.views ?? {})) {
    const issue = (code: IntegrityIssue["code"], path: string[], message: string) =>
      issues.push({ kind: "integrity", code, path: ["presentation", "views", id, ...path], message });
    if (id !== view.id) issue("id_mismatch", [], "View ID must match its map key.");
    if (allIds.has(id)) issue("duplicate_id", [], "View ID is already in use.");
    if (!scopeById.has(view.scopeId)) issue("missing_reference", ["scopeId"], "View scope must exist.");
    for(const groupId of Object.keys(view.groupStateById??{}))if(document.semantic.groups?.[groupId]?.scopeId!==view.scopeId)
      issue("missing_reference",["groupStateById",groupId],"Group state must reference a group from the view scope.");
    for (const edgeId of Object.keys(view.routeByRelationshipId ?? {})) {
      const edge = document.semantic.relationships?.[edgeId];
      if (!edge || componentById.get(edge.source.componentId)?.scopeId !== view.scopeId) {
        issue("missing_reference", ["routeByRelationshipId", edgeId], "Route must reference a relationship in this scope.");
      }
    }
    for (const componentId of Object.keys(view.layoutByEntityId)) {
      if (componentById.get(componentId)?.scopeId !== view.scopeId) {
        issue("missing_reference", ["layoutByEntityId", componentId], "Placement must reference a component in the view scope.");
      }
    }
  }

  // Check reachability only after ownership is consistent. With one parent per
  // nonroot scope, any disconnected set of scopes necessarily contains a cycle.
  if (issues.length > 0) return { ok: false, issues };
  const reached = new Set<EntityId>();
  const pending = [{ id: rootScopeId, depth: 0 }];
  for (const { id, depth } of pending) {
    reached.add(id);
    if (depth > maxNestedScopes) {
      report("scope_depth", ["scopes", id], `Scopes support up to ${maxNestedScopes} levels below the root.`);
    }
    for (const child of childrenByScope.get(id) ?? []) {
      pending.push({ id: child, depth: depth + 1 });
    }
  }
  for (const id of scopeById.keys()) {
    if (!reached.has(id)) {
      report("disconnected_scope", ["scopes", id], "Scope is disconnected from the root by a containment cycle.");
    }
  }
  if (issues.length > 0) return { ok: false, issues };

  return {
    ok: true,
    document,
    references: {
      resolve: (ref) => resolveTraceRef(document,ref),
      traces: (ref)=>relatedTraces(document,ref),
      childScope: (componentId) => scopeByOwner.get(componentId),
    },
  };
}

export function createEmptyDocument(rootId: EntityId): ArchitectureDocument {
  const id = entityIdSchema.parse(rootId);
  return documentSchema.parse({
    schemaVersion: 1,
    semantic: {
      rootScopeId: id,
      scopes: { [id]: { id, name: "Root", ownerComponentId: null } },
      components: {},
    },
    presentation: {},
  });
}
