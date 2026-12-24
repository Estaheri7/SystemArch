import { z } from "zod";
import { artifactChildIds, resolveTraceRef } from "./artifacts.js";
import { assetMetaSchema, traceRefSchema } from "./artifact-schema.js";
import type { Artifact, TraceRef } from "./artifact-schema.js";
import { canonicalJson } from "./canonical.js";
import { definitionClosure } from "./composites.js";
import { isPlainObject } from "./diff.js";
import { definitionKey, pinSchema, propertyKeySchema, propertyMatches, propertyReferences, propertyValuesSchema } from "./definitions.js";
import type { DefinitionPin, PropertyValues } from "./definitions.js";
import { createEmptyDocument, validateDocument } from "./document.js";
import { mentionedIds, ownedEntities, remapIds } from "./entity-ids.js";
import { documentSchema, entityIdSchema } from "./schema.js";
import type { ArchitectureDocument } from "./schema.js";
import { completeViewLayout } from "./views.js";

const label = z.string().trim().min(1).max(256);
export const blueprintParameterSchema = z.strictObject({
  key: propertyKeySchema, label, componentId: entityIdSchema, propertyKey: propertyKeySchema,
});
export const blueprintSchema = z.strictObject({
  graph: z.json(),
  definitions: z.array(pinSchema).max(1_000),
  externals: z.array(z.strictObject({
    id: entityIdSchema, kind: z.string().min(1).max(64), label, usedBy: z.array(z.string().max(512)).max(10_000),
  })).max(10_000),
  parameters: z.array(blueprintParameterSchema).max(100),
  attachments: z.array(assetMetaSchema).max(5_000),
  omitted: z.array(z.string().max(1_024)).max(20_000),
});
export type Blueprint = z.infer<typeof blueprintSchema>;

export const blueprintSelectionSchema = z.strictObject({
  mode: z.enum(["project", "scope", "components"]),
  scopeId: entityIdSchema,
  componentIds: z.array(entityIdSchema).max(2_000),
  artifactIds: z.array(entityIdSchema).max(5_000),
  viewIds: z.array(entityIdSchema).max(100),
  omitIds: z.array(entityIdSchema).max(10_000),
  parameters: z.array(blueprintParameterSchema).max(100),
});
export type BlueprintSelection = z.infer<typeof blueprintSelectionSchema>;

const fail = (message: string): never => { throw new Error(message); };
type Entry = { area: "semantic" | "presentation"; collection: string; id: string; value: Record<string, unknown> };
type Entities = ReadonlyMap<string, { kind: string; label: string }>;

function entriesOf(document: ArchitectureDocument): Entry[] {
  return (["semantic", "presentation"] as const).flatMap((area) =>
    Object.entries(document[area]).flatMap(([collection, items]) => isPlainObject(items)
      ? Object.entries(items).map(([id, value]) => ({ area, collection, id, value: value as Record<string, unknown> })) : []));
}

function assemble(rootScopeId: string, entries: Entry[]) {
  const areas: Record<Entry["area"], Record<string, Record<string, unknown>>> = {
    semantic: { scopes: {}, components: {} }, presentation: {},
  };
  for (const { area, collection, id, value } of entries) (areas[area][collection] ??= {})[id] = value;
  return { schemaVersion: 1, semantic: { ...areas.semantic, rootScopeId }, presentation: areas.presentation };
}

const nameOf = (entry: Entry) => {
  const { name, title, label: text, kind } = entry.value;
  const candidate = [name, title, text, kind].find((part) => typeof part === "string" && part);
  return `${entry.collection} “${String(candidate ?? entry.id)}”`;
};

function withoutId(value: unknown, id: string): unknown {
  if (Array.isArray(value)) return value.filter((entry) => !(isPlainObject(entry) && entry.id === id)).map((entry) => withoutId(entry, id));
  return value;
}

/**
 * Remove the listed references. Optional links on an entry are cleared; an entry
 * whose meaning depends on the reference is dropped, as is anything needing it.
 */
function dropReferences(entries: Entry[], omitIds: ReadonlySet<string>, definitions: readonly DefinitionPin[]) {
  const omitted: string[] = [], missing = new Set(omitIds);
  let kept = entries, changed = true;
  while (changed) {
    changed = false;
    const next: Entry[] = [];
    for (const entry of kept) {
      if (entry.collection === "engineeringLayouts" && missing.has(entry.id) || entry.collection === "engineeringViews" && missing.has(String(entry.value.artifactId))) { changed = true; continue; }
      const refs = [...mentionedIds(entry.value)].filter((id) => missing.has(id));
      if (!refs.length) { next.push(entry); continue; }
      changed = true;
      if (["engineeringLayouts", "engineeringViews", "views"].includes(entry.collection)) {
        const prune = (value: unknown): unknown => isPlainObject(value)
          ? Object.fromEntries(Object.entries(value).filter(([key]) => !missing.has(key)).map(([key, item]) => [key, prune(item)])) : value;
        next.push({ ...entry, value: prune(entry.value) as Record<string, unknown> });
        continue;
      }
      const value = { ...entry.value };
      if (typeof value.contractId === "string" && missing.has(value.contractId)) delete value.contractId;
      if (isPlainObject(value.ownerRef) && missing.has(String(value.ownerRef.id))) delete value.ownerRef;
      if (isPlainObject(value.mapping) && missing.has(String(value.mapping.interfaceId))) delete value.mapping;
      if (Array.isArray(value.memberIds)) value.memberIds = value.memberIds.filter((id) => !missing.has(String(id)));
      if (entry.collection === "components" && isPlainObject(value.values)) {
        const ref = value.definitionRef as { definitionId: string; version: string };
        const properties = definitions.find(({ definition }) => definition.id === ref.definitionId && definition.version === ref.version)?.definition.properties;
        value.values = Object.fromEntries(Object.entries(value.values).flatMap(([key, item]) => {
          if (![...mentionedIds(item)].some((id) => missing.has(id))) return [[key, item]];
          const reduced = refs.reduce(withoutId, item);
          if (Array.isArray(reduced)) return [[key, reduced]];
          if (properties?.find((property) => property.key === key)?.required) fail(`${nameOf(entry)} requires the reference in ${key}. Bind it instead.`);
          return [];
        }));
      }
      if ([...mentionedIds(value)].some((id) => missing.has(id))) {
        omitted.push(`Dropped ${nameOf(entry)}: it depends on an omitted reference.`);
        missing.add(entry.id);
        if (entry.collection === "artifacts") for (const id of artifactChildIds(entry.value as unknown as Artifact)) missing.add(id);
      } else {
        omitted.push(`Cleared an omitted reference on ${nameOf(entry)}.`);
        next.push({ ...entry, value });
      }
    }
    kept = next;
  }
  return { entries: kept, omitted };
}

function findExternals(entries: Entry[], owned: ReadonlySet<string>, known: Entities) {
  const uses = new Map<string, string[]>();
  for (const entry of entries) for (const id of mentionedIds(entry.value)) {
    if (!owned.has(id) && known.has(id)) uses.set(id, [...uses.get(id) ?? [], nameOf(entry).slice(0, 512)]);
  }
  return [...uses].sort(([a], [b]) => a < b ? -1 : 1).map(([id, usedBy]) => ({ id, ...known.get(id)!, label: known.get(id)!.label.slice(0, 256) || id, usedBy }));
}

/** Entry IDs plus the children that belong to included artifacts. */
function ownedBy(entries: Entry[], source: ArchitectureDocument) {
  const owned = new Set(entries.map(({ id }) => id));
  for (const [id, artifact] of Object.entries(source.semantic.artifacts ?? {})) {
    if (owned.has(id)) for (const child of artifactChildIds(artifact)) owned.add(child);
  }
  return owned;
}

/** Capture a self-describing template. References that leave the selection are always reported. */
export function captureBlueprint(document: ArchitectureDocument, selection: BlueprintSelection): Blueprint {
  const { semantic, presentation } = document;
  const project = selection.mode === "project";
  const rootScopeId = project ? semantic.rootScopeId : selection.scopeId;
  if (!semantic.scopes[rootScopeId]) fail("Choose an existing scope.");
  const scopes = new Set(project ? Object.keys(semantic.scopes) : [rootScopeId]);
  const chosen = new Set(selection.componentIds);
  const components = new Set<string>();
  for (let size = -1; size !== components.size + scopes.size;) {
    size = components.size + scopes.size;
    for (const component of Object.values(semantic.components)) {
      if (scopes.has(component.scopeId) && (selection.mode !== "components" || component.scopeId !== rootScopeId || chosen.has(component.id))) components.add(component.id);
    }
    for (const scope of Object.values(semantic.scopes)) if (scope.ownerComponentId && components.has(scope.ownerComponentId)) scopes.add(scope.id);
  }
  if (!components.size) fail("Select at least one component.");
  const artifacts = new Set(project ? Object.keys(semantic.artifacts ?? {}) : selection.artifactIds);
  const views = new Set(selection.viewIds);

  const layouts = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).filter(([id]) => components.has(id)));
  const known = ownedEntities(document), cleared: string[] = [];
  let entries = entriesOf(document).flatMap((entry): Entry[] => {
    const { collection, id, value } = entry;
    const relation = value as { source?: { componentId: string }; target?: { componentId: string } };
    switch (collection) {
      case "scopes": return scopes.has(id) ? [id === rootScopeId ? { ...entry, value: { ...value, ownerComponentId: null } } : entry] : [];
      case "components": return components.has(id) ? [entry] : [];
      case "interfaces": return components.has(String(value.ownerComponentId)) ? [entry] : [];
      case "relationships": return components.has(relation.source!.componentId) || components.has(relation.target!.componentId) ? [entry] : [];
      case "groups": {
        const memberIds = (value.memberIds as string[]).filter((member) => components.has(member));
        return scopes.has(String(value.scopeId)) && (memberIds.length || project) ? [{ ...entry, value: { ...value, memberIds } }] : [];
      }
      case "artifacts": {
        const body = value.body as { scenarioId?: string };
        if (!artifacts.has(id) || project || body.scenarioId === undefined) return artifacts.has(id) ? [entry] : [];
        // Scenarios belong to the whole project, so a partial template cannot carry the link.
        const { scenarioId: _scenarioId, ...rest } = body;
        cleared.push(`Cleared the scenario of ${nameOf(entry)}.`);
        return [{ ...entry, value: { ...value, body: rest } }];
      }
      case "engineeringLayouts": return artifacts.has(id) ? [entry] : [];
      case "engineeringViews": return artifacts.has(String(value.artifactId)) ? [entry] : [];
      case "views": {
        if (!views.has(id) || !scopes.has(String(value.scopeId))) return [];
        const routes = Object.fromEntries(Object.entries(value.routeByRelationshipId as object ?? {}).filter(([edge]) => {
          const { source, target } = semantic.relationships![edge]!;
          return components.has(source.componentId) && components.has(target.componentId);
        }));
        const groups = Object.fromEntries(Object.entries(value.groupStateById as object ?? {}).filter(([group]) =>
          project || semantic.groups?.[group]?.memberIds.some((member) => components.has(member))));
        return [{ ...entry, value: { ...value, layoutByEntityId: layouts(value.layoutByEntityId as Record<string, unknown>),
          ...(value.routeByRelationshipId !== undefined && { routeByRelationshipId: routes }),
          ...(value.groupStateById !== undefined && { groupStateById: groups }) } }];
      }
      case "traceLinks": case "relationshipKinds": return [];
      // Other collections are configuration of the whole project.
      default: return project ? [entry] : [];
    }
  });

  let owned = ownedBy(entries, document);
  for (const link of Object.values(semantic.traceLinks ?? {})) {
    if (project || (owned.has(link.from.id) || owned.has(link.to.id))) {
      entries.push({ area: "semantic", collection: "traceLinks", id: link.id, value: { ...link } });
    }
  }
  const usedKinds = mentionedIds(entries.filter(({ collection }) => collection === "relationships").map(({ value }) => value.vocabularyId ?? null));
  for (const kind of Object.values(semantic.relationshipKinds ?? {})) {
    if (project || usedKinds.has(kind.id)) entries.push({ area: "semantic", collection: "relationshipKinds", id: kind.id, value: { ...kind } });
  }

  const allPins = semantic.definitions ?? [];
  const outside = new Set(selection.omitIds.filter((id) => !ownedBy(entries, document).has(id)));
  const dropped = dropReferences(entries, outside, allPins);
  entries = dropped.entries;
  owned = ownedBy(entries, document);
  const externals = findExternals(entries, owned, known);

  const refs = entries.filter(({ collection }) => collection === "components").map(({ value }) => value.definitionRef as { definitionId: string; version: string });
  const unpinned = refs.find((ref) => !allPins.some(({ definition }) => definition.id === ref.definitionId && definition.version === ref.version));
  if (unpinned) fail(`Definition ${unpinned.definitionId}@${unpinned.version} is not pinned in this branch.`);
  const definitions = definitionClosure(refs, (ref) => allPins.find(({ definition }) => definition.id === ref.definitionId && definition.version === ref.version));
  const attachments = new Map(entries.flatMap(({ collection, value }) => collection === "artifacts" && value.kind === "documentation"
    ? ((value.body as { attachments?: { hash: string; mime: string; size: number }[] }).attachments ?? []).map(({ hash, mime, size }) => [hash, { hash, mime, size }] as const) : []));
  const blueprint = blueprintSchema.parse({
    graph: JSON.parse(canonicalJson(assemble(rootScopeId, entries))) as unknown,
    definitions, externals, parameters: selection.parameters, attachments: [...attachments.values()], omitted: [...cleared, ...dropped.omitted],
  });
  checkBlueprint(blueprint);
  return blueprint;
}

/** Validate shape, exact dependencies and declared external references of a template. */
export function checkBlueprint(blueprint: Blueprint): ArchitectureDocument {
  const { graph, definitions, externals, parameters } = blueprint;
  if (!isPlainObject(graph) || !isPlainObject(graph.semantic) || Object.hasOwn(graph.semantic, "definitions")) return fail("The blueprint graph is not valid.");
  const parsed = documentSchema.safeParse({ ...graph, semantic: { ...graph.semantic, definitions } });
  if (!parsed.success) return fail(`The blueprint graph is not valid: ${parsed.error.issues[0]?.path.join("/")} ${parsed.error.issues[0]?.message}`);
  const document = parsed.data;
  const owned = ownedEntities(document);
  if (externals.some(({ id }) => owned.has(id)) || new Set(externals.map(({ id }) => id)).size !== externals.length) return fail("External references overlap the blueprint content.");
  if (!externals.length) {
    const valid = validateDocument(document);
    if (!valid.ok) return fail(`The blueprint is incomplete: ${valid.issues[0]?.message}`);
  }
  const keys = new Set<string>(), targets = new Set<string>();
  for (const parameter of parameters) {
    const property = parameterProperty(document, parameter);
    const target = `${parameter.componentId}/${parameter.propertyKey}`;
    if (!property || property.type === "reference" || property.type === "list" || keys.has(parameter.key) || targets.has(target)) {
      return fail(`Parameter “${parameter.label}” does not match one unique component property.`);
    }
    keys.add(parameter.key);
    targets.add(target);
  }
  return document;
}

export function parameterProperty(document: ArchitectureDocument, parameter: z.infer<typeof blueprintParameterSchema>) {
  const component = document.semantic.components[parameter.componentId];
  return component && document.semantic.definitions?.find(({ definition }) =>
    definition.id === component.definitionRef.definitionId && definition.version === component.definitionRef.version)
    ?.definition.properties.find(({ key }) => key === parameter.propertyKey);
}

export const instantiateOptionsSchema = z.strictObject({
  bindings: z.record(entityIdSchema, traceRefSchema),
  omitIds: z.array(entityIdSchema).max(10_000),
  values: propertyValuesSchema,
});
export type InstantiateOptions = z.infer<typeof instantiateOptionsSchema>;

/** Add an independent copy to a scope, or create a document when no target is given. */
export function instantiateBlueprint(
  target: { document: ArchitectureDocument; scopeId: string } | undefined, blueprint: Blueprint, options: InstantiateOptions, newId: () => string,
): { document: ArchitectureDocument; omitted: string[] } {
  const source = checkBlueprint(blueprint);
  const base = target?.document ?? createEmptyDocument(newId());
  const scopeId = target?.scopeId ?? base.semantic.rootScopeId;
  if (!base.semantic.scopes[scopeId]) return fail("The target scope no longer exists.");
  const omitIds = new Set(options.omitIds);
  const replacements = new Map<string, string>();
  for (const { id, kind, label: name } of blueprint.externals) {
    const binding = options.bindings[id];
    if (omitIds.has(id) === !!binding) return fail(`Bind or omit the external ${kind} “${name}”.`);
    if (!binding) continue;
    if (binding.kind !== kind || !resolveTraceRef(base, binding as TraceRef)) return fail(`“${name}” must be bound to an existing ${kind}.`);
    replacements.set(id, binding.id);
  }

  const values: PropertyValues = options.values;
  const known = new Set(blueprint.parameters.map(({ key }) => key));
  for (const key of Object.keys(values)) if (!known.has(key)) return fail(`Unknown parameter ${key}.`);
  const components = { ...source.semantic.components };
  for (const parameter of blueprint.parameters) {
    const value = values[parameter.key];
    if (value === undefined) continue;
    if (!propertyMatches(parameterProperty(source, parameter)!, value) || propertyReferences(value).length) return fail(`Enter a valid value for ${parameter.label}.`);
    const component = components[parameter.componentId]!;
    components[component.id] = { ...component, values: { ...component.values, [parameter.propertyKey]: value } };
  }

  const used = new Set([...ownedEntities(base).keys(), ...ownedEntities(source).keys()]);
  for (const id of ownedEntities(source).keys()) {
    if (id === source.semantic.rootScopeId) { replacements.set(id, scopeId); continue; }
    const fresh = newId();
    if (used.has(fresh)) return fail("New IDs must be unique.");
    used.add(fresh);
    replacements.set(id, fresh);
  }
  const { definitions: _pins, ...semantic } = source.semantic;
  const dropped = dropReferences(entriesOf({ ...source, semantic: { ...semantic, components } }), omitIds, blueprint.definitions);
  const entries = dropped.entries.filter(({ collection, id }) => collection !== "scopes" || id !== source.semantic.rootScopeId)
    .map((entry) => ({ ...entry, id: replacements.get(entry.id) ?? entry.id, value: remapIds(entry.value, replacements) }));

  const pins = new Map((base.semantic.definitions ?? []).map((pin) => [definitionKey(pin.definition.id, pin.definition.version), pin]));
  for (const pin of blueprint.definitions) {
    const key = definitionKey(pin.definition.id, pin.definition.version);
    if (pins.has(key) && pins.get(key)!.hash !== pin.hash) return fail(`${key} is already pinned with different content.`);
    pins.set(key, pin);
  }
  const added = assemble(scopeId, entries);
  const merged = { ...base, semantic: { ...base.semantic, definitions: [...pins.values()] }, presentation: { ...base.presentation } };
  for (const area of ["semantic", "presentation"] as const) for (const [collection, items] of Object.entries(added[area])) {
    if (!isPlainObject(items) || (target && collection === "reviewSettings")) continue;
    const section = merged[area] as Record<string, unknown>;
    section[collection] = { ...section[collection] as object, ...items };
  }
  if (!target) {
    const root = source.semantic.scopes[source.semantic.rootScopeId]!;
    merged.semantic = { ...merged.semantic, scopes: { ...merged.semantic.scopes, [scopeId]: { ...root, id: scopeId, ownerComponentId: null } } };
  }
  merged.presentation = { ...merged.presentation, views: Object.fromEntries(Object.entries(merged.presentation.views ?? {})
    .map(([id, view]) => [id, view.scopeId === scopeId ? completeViewLayout(merged, view) : view])) };
  const result = validateDocument(merged);
  if (!result.ok) return fail(`This copy would not be valid: ${result.issues[0]?.message}`);
  return { document: result.document, omitted: dropped.omitted };
}
