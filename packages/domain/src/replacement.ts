import { z } from "zod";
import { planRemoval } from "./cascade.js";
import type { RemovalItem, RemovalPlan, RemovalTarget } from "./cascade.js";
import { childScopeOf } from "./boundaries.js";
import { instantiateComposite, validateCompositeDefinition } from "./composites.js";
import { definitionKey, propertyMatches } from "./definitions.js";
import type { DefinitionPin, PropertyValues } from "./definitions.js";
import { validateDocument } from "./document.js";
import { ownedEntities, remapIds } from "./entity-ids.js";
import { entityIdSchema } from "./identity.js";
import type { ArchitectureDocument, DefinitionRef } from "./schema.js";

/** Which old items keep their ID, and the template item that takes their place. */
export const replacementSchema = z.strictObject({
  components: z.record(entityIdSchema, entityIdSchema),
  /** Public ports of the instance, by the key of a port template. */
  ports: z.record(entityIdSchema, z.string().min(1).max(80)),
  deleteOwned: z.boolean(),
});
export type ReplacementChoices = z.infer<typeof replacementSchema>;
type Resolver = (ref: DefinitionRef) => DefinitionPin | undefined;
export interface ReplacementPlan extends RemovalPlan { kept: RemovalItem[]; added: number }

const inScope = (document: ArchitectureDocument, scopeId: string | undefined) => Object.values(document.semantic.components).filter((component) => component.scopeId === scopeId).sort((a, b) => a.id < b.id ? -1 : 1);
const portsOf = (document: ArchitectureDocument, ownerId: string) => Object.values(document.semantic.interfaces ?? {}).filter((port) => port.ownerComponentId === ownerId).sort((a, b) => a.id < b.id ? -1 : 1);

/** Every component below a component's interior, with its path for display. */
export function interiorComponents(document: ArchitectureDocument, ownerId: string, path: string[] = []): { id: string; name: string; path: string; parentId: string }[] {
  return inScope(document, childScopeOf(document.semantic, ownerId)?.id).flatMap((component) => {
    const names = [...path, component.name];
    return [{ id: component.id, name: component.name, path: names.join(" / "), parentId: ownerId }, ...interiorComponents(document, component.id, names)];
  });
}

/** Matches by name and definition. Every match is a suggestion the user can change. */
export function suggestReplacement(document: ArchitectureDocument, ownerId: string, pin: DefinitionPin, resolve: Resolver) {
  const template = validateCompositeDefinition(pin.definition, resolve), templateOwner = pin.definition.composite!.ownerId;
  const components: Record<string, string> = {}, ports: Record<string, string> = {};
  function match(oldOwner: string, newOwner: string) {
    const old = inScope(document, childScopeOf(document.semantic, oldOwner)?.id), next = inScope(template, childScopeOf(template.semantic, newOwner)?.id);
    for (const exact of [true, false]) for (const target of next) {
      if (Object.values(components).includes(target.id)) continue;
      const found = old.filter((entry) => !components[entry.id] && entry.definitionRef.definitionId === target.definitionRef.definitionId && (!exact || entry.name === target.name));
      if (exact ? found.length : found.length === 1) components[found[0]!.id] = target.id;
    }
    for (const entry of old) if (components[entry.id]) match(entry.id, components[entry.id]!);
  }
  match(ownerId, templateOwner);
  for (const port of portsOf(document, ownerId)) {
    const found = pin.definition.defaultInterfaces.find(({ key, label }) => (key === port.templateKey || label === port.name) && !Object.values(ports).includes(key));
    if (found) ports[port.id] = found.key;
  }
  return { choices: { components, ports, deleteOwned: false } satisfies ReplacementChoices, template, current: interiorComponents(document, ownerId), target: interiorComponents(template, templateOwner), ports: portsOf(document, ownerId) };
}

/**
 * Replace the whole interior of an instance. Matched items keep their ID, so everything that
 * refers to them stays linked. Other old items are removed and their references repaired.
 */
export function planReplacement(
  document: ArchitectureDocument, ownerId: string, pin: DefinitionPin, values: PropertyValues, choices: ReplacementChoices, resolve: Resolver, newId: () => string, now: number,
): ReplacementPlan {
  const { definition } = pin, blocked = (...blockers: string[]): ReplacementPlan => ({ removed: [], repaired: [], owned: [], kept: [], added: 0, blockers });
  const owner = document.semantic.components[ownerId];
  if (!owner || !definition.composite) return blocked("The instance or the reusable interior no longer exists.");
  for (const [key, value] of Object.entries(values)) {
    const property = definition.properties.find((entry) => entry.key === key);
    if (!property || !propertyMatches(property, value)) return blocked(`Enter a valid value for ${property?.label ?? key}.`);
  }
  for (const property of definition.properties) if (property.required && !Object.hasOwn(values, property.key)) return blocked(`Enter a value for ${property.label}.`);

  const template = validateCompositeDefinition(definition, resolve), templateOwner = definition.composite.ownerId;
  const old = document.semantic, next = template.semantic;
  const oldItems = interiorComponents(document, ownerId), newItems = interiorComponents(template, templateOwner);
  /** Old ID to template ID. The instance itself always stays. */
  const matched = new Map([[ownerId, templateOwner]]), taken = new Set([templateOwner]);
  const pair = (from: string, to: string) => { if (matched.has(from) || taken.has(to)) return false; matched.set(from, to); taken.add(to); return true; };
  for (const [from, to] of Object.entries(choices.components)) {
    const source = oldItems.find(({ id }) => id === from), target = newItems.find(({ id }) => id === to);
    if (!source || !target || !pair(from, to)) return blocked("Match each interior component once, to a component that exists.");
  }
  for (const { id, parentId, path } of oldItems) {
    const target = matched.get(id);
    if (target && matched.get(parentId) !== newItems.find((item) => item.id === target)!.parentId) return blocked(`“${path}” can only match a component inside the matched parent.`);
  }
  for (const [from, key] of Object.entries(choices.ports)) {
    const target = portsOf(template, templateOwner).find(({ templateKey }) => templateKey === key);
    if (old.interfaces?.[from]?.ownerComponentId !== ownerId || !target || !pair(from, target.id)) return blocked("Match each public port once, to a port that exists.");
  }
  for (const [from, to] of [...matched]) if (old.components[from]) {
    const oldScope = childScopeOf(old, from), newScope = childScopeOf(next, to);
    if (oldScope && newScope) {
      pair(oldScope.id, newScope.id);
      for (const group of Object.values(old.groups ?? {}).filter(({ scopeId }) => scopeId === oldScope.id)) {
        const same = Object.values(next.groups ?? {}).find((entry) => entry.scopeId === newScope.id && entry.name === group.name && !taken.has(entry.id));
        if (same) pair(group.id, same.id);
      }
    }
    if (from !== ownerId) for (const port of portsOf(document, from)) {
      const same = portsOf(template, to).find((entry) => !taken.has(entry.id) && (entry.templateKey ?? entry.name) === (port.templateKey ?? port.name));
      if (same) pair(port.id, same.id);
    }
  }
  const interior = new Set(oldItems.map(({ id }) => id)), oldScopes = new Set(Object.values(old.scopes).filter(({ ownerComponentId }) => ownerComponentId && (ownerComponentId === ownerId || interior.has(ownerComponentId))).map(({ id }) => id));
  const edges = Object.values(old.relationships ?? {}).filter(({ source }) => interior.has(source.componentId));
  for (const edge of edges) {
    const same = Object.values(next.relationships ?? {}).find((entry) => !taken.has(entry.id) && entry.kind === edge.kind && entry.label === edge.label &&
      entry.source.componentId === matched.get(edge.source.componentId) && entry.target.componentId === matched.get(edge.target.componentId) &&
      entry.source.interfaceId === (edge.source.interfaceId && matched.get(edge.source.interfaceId)) && entry.target.interfaceId === (edge.target.interfaceId && matched.get(edge.target.interfaceId)));
    if (same) pair(edge.id, same.id);
  }

  const unmatched = (kind: RemovalTarget["kind"], ids: Iterable<string>) => [...ids].filter((id) => !matched.has(id)).map((id): RemovalTarget => ({ kind, id }));
  const oldPorts = Object.values(old.interfaces ?? {}).filter(({ ownerComponentId }) => ownerComponentId === ownerId || interior.has(ownerComponentId)).map(({ id }) => id);
  const oldGroups = Object.values(old.groups ?? {}).filter(({ scopeId }) => oldScopes.has(scopeId)).map(({ id }) => id);
  const removal = planRemoval(document, [...unmatched("component", interior), ...unmatched("scope", oldScopes), ...unmatched("interface", oldPorts), ...unmatched("relationship", edges.map(({ id }) => id)), ...unmatched("group", oldGroups)], { deleteOwned: choices.deleteOwned, now, replaced: new Set([ownerId, ...[...interior].filter((id) => matched.has(id))]) });
  const labels = ownedEntities(document);
  const kept = [...matched.keys()].filter((id) => id !== ownerId).map((id) => ({ id, kind: labels.get(id)!.kind, label: labels.get(id)!.label }));
  // Views belong to the replaced interior even where its scope keeps an ID.
  const views = Object.values(document.presentation.views ?? {}).filter(({ scopeId }) => oldScopes.has(scopeId)), listed = new Set(removal.removed.map(({ id }) => id));
  const removed = [...removal.removed, ...views.filter(({ id }) => !listed.has(id)).map(({ id, name }) => ({ kind: "view", id, label: name }))];
  const report = { ...removal, removed, kept, added: 0 };
  if (!removal.document) return report;
  const { document: cleaned, ...withoutDocument } = report;

  const pins = cleaned!.semantic.definitions ?? [], key = definitionKey(definition.id, definition.version), pinned = pins.find((entry) => definitionKey(entry.definition.id, entry.definition.version) === key);
  if (pinned && pinned.hash !== pin.hash) return { ...withoutDocument, blockers: ["This version is already used in the branch with different content."] };
  const without = <T>(entries: Readonly<Record<string, T>> | undefined) => Object.fromEntries(Object.entries(entries ?? {}).filter(([id]) => id === ownerId || !matched.has(id)));
  const s = cleaned!.semantic;
  const base: ArchitectureDocument = { ...cleaned!, semantic: { ...s, scopes: without(s.scopes), interfaces: without(s.interfaces), relationships: without(s.relationships), groups: without(s.groups), definitions: pinned ? pins : [...pins, pin],
    components: { ...without(s.components), [ownerId]: { ...s.components[ownerId]!, definitionRef: { definitionId: definition.id, version: definition.version }, values } } },
    presentation: { ...cleaned!.presentation, views: Object.fromEntries(Object.entries(cleaned!.presentation.views ?? {}).filter(([, view]) => !oldScopes.has(view.scopeId))) } };
  try {
    const fresh = new Map<string, string>();
    const copied = instantiateComposite(base, ownerId, definition, values, resolve, newId, (template, copy) => fresh.set(template, copy));
    const back = new Map([...matched].filter(([id]) => id !== ownerId).map(([id, templateId]) => [fresh.get(templateId)!, id]));
    const result = remapIds(copied, back);
    // A contract bound to a kept port or relationship stays, unless the new interior brings its own.
    const bound = <T extends { contractId?: string | undefined }>(entries: Readonly<Record<string, T>> | undefined, before: Readonly<Record<string, { contractId?: string | undefined }>> | undefined) =>
      Object.fromEntries(Object.entries(entries ?? {}).map(([id, entry]) => { const contractId = matched.has(id) ? before?.[id]?.contractId : undefined; return [id, contractId && !entry.contractId ? { ...entry, contractId } : entry]; }));
    const checked = validateDocument({ ...result, semantic: { ...result.semantic, interfaces: bound(result.semantic.interfaces, s.interfaces), relationships: bound(result.semantic.relationships, s.relationships) } });
    if (!checked.ok) return { ...withoutDocument, blockers: checked.issues.slice(0, 20).map(({ message }) => message) };
    return { ...withoutDocument, added: fresh.size - 2 - (matched.size - 1), document: checked.document };
  } catch (error) { return { ...withoutDocument, blockers: [error instanceof Error ? error.message : "The interior could not be replaced."] }; }
}
