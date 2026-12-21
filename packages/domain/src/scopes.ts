import { engineeringBlockers } from "./artifacts.js";
import { z } from "zod";
import { propertyReferences } from "./definitions.js";
import { editFailure, editSuccess } from "./edit-result.js";
import { entityIdSchema, maxNestedScopes, maxViews, nameSchema } from "./schema.js";
import type { ArchitectureDocument, Scope } from "./schema.js";
import { emptyStructuralView } from "./views.js";

export const scopePayloads = {
  "scope.createInterior": z.strictObject({
    id: entityIdSchema, ownerComponentId: entityIdSchema, name: nameSchema, viewId: entityIdSchema,
  }),
  "scope.delete": z.strictObject({
    id: entityIdSchema, previewFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  }),
};

type ScopeCommand = {
  [K in keyof typeof scopePayloads]: { kind: K; payload: z.infer<typeof scopePayloads[K]> }
}[keyof typeof scopePayloads];

export function scopePath(document: ArchitectureDocument, scopeId: string): Scope[] {
  const { scopes, components } = document.semantic;
  const path: Scope[] = [];
  let scope: Scope | undefined = scopes[scopeId];
  const visited = new Set<string>();
  while (scope && !visited.has(scope.id)) {
    visited.add(scope.id);
    path.unshift(scope);
    const parentId = scope.ownerComponentId && components[scope.ownerComponentId]?.scopeId;
    scope = parentId ? scopes[parentId] : undefined;
  }
  return path;
}

export function previewScopeDelete(document: ArchitectureDocument, id: string) {
  const { scopes, components, rootScopeId } = document.semantic;
  const scope = scopes[id];
  if (!scope) return undefined;
  const entries = (items: { id: string; name: string }[]) =>
    items.map(({ id, name }) => ({ id, name })).sort((a, b) => a.id.localeCompare(b.id));
  const contained = Object.values(components).filter((component) => component.scopeId === id);
  const references = Object.values(components).filter((component) => Object.values(component.values ?? {}).some((value) =>
    propertyReferences(value).some((ref) => ref.kind === "scope" && ref.id === id)));
  return {
    id, name: scope.name, isRoot: id === rootScopeId,
    components: entries(contained),
    engineeringReferences: engineeringBlockers(document,[{kind:"scope",id},...Object.values(document.semantic.groups??{}).filter(g=>g.scopeId===id).map(g=>({kind:"group" as const,id:g.id}))]),
    references: entries(references),
    groups: entries(Object.values(document.semantic.groups??{}).filter(g=>g.scopeId===id)),
    views: entries(Object.values(document.presentation.views ?? {}).filter((view) => view.scopeId === id)),
  };
}

export function interiorBlocker(document: ArchitectureDocument, ownerComponentId: string) {
  const { scopes, components, definitions } = document.semantic;
  const owner = components[ownerComponentId];
  if (!owner) return "The owning component no longer exists.";
  const { definitionId, version } = owner.definitionRef;
  const definition = definitions?.find(({ definition }) => definition.id === definitionId && definition.version === version);
  if (definition?.definition.kind !== "composite") return "Select a composite component to create an interior.";
  if (Object.values(scopes).some((scope) => scope.ownerComponentId === owner.id)) return "This component already has an interior.";
  if (Object.keys(document.presentation.views ?? {}).length >= maxViews) return `Remove a view before creating an interior. A branch supports up to ${maxViews} saved views.`;
  if (scopePath(document, owner.scopeId).length > maxNestedScopes) return `This interior would exceed the ${maxNestedScopes}-level nesting limit.`;
}

export function reduceScope(document: ArchitectureDocument, command: ScopeCommand) {
  const { semantic, presentation } = document;
  const { scopes } = semantic;
  const { id } = command.payload;
  if (command.kind === "scope.createInterior") {
    const { ownerComponentId, name, viewId } = command.payload;
    const blocker = interiorBlocker(document, ownerComponentId);
    if (blocker) return editFailure("invalid_scope_owner", blocker);
    if (scopes[id] || presentation.views?.[viewId]) {
      return editFailure("duplicate_id", "This scope or view ID is already in use.");
    }
    return editSuccess({
      ...document,
      semantic: { ...semantic, scopes: { ...scopes, [id]: { id, ownerComponentId, name } } },
      presentation: { ...presentation, views: { ...presentation.views, [viewId]: emptyStructuralView(viewId, id) } },
    }, "Create interior and structural view");
  }

  const plan = previewScopeDelete(document, id);
  if (!plan) return editFailure("scope_not_found", "This scope no longer exists.");
  if (plan.isRoot) return editFailure("root_scope", "The root scope cannot be deleted.");
  if (plan.components.length || plan.references.length || plan.engineeringReferences.length) {
    return editFailure("scope_referenced", "Empty the scope and repair its references before deleting it.");
  }
  const remainingScopes = { ...scopes };
  const remainingGroups={...semantic.groups};
  for(const group of plan.groups)delete remainingGroups[group.id];
  const remainingViews = { ...presentation.views };
  delete remainingScopes[id];
  for (const view of plan.views) delete remainingViews[view.id];
  return editSuccess({
    ...document,
    semantic: { ...semantic, scopes: remainingScopes,...(semantic.groups&&{groups:remainingGroups}) },
    presentation: { ...presentation, views: remainingViews },
  }, "Delete empty interior and its views");
}
