import { traceRefLabel, traceRefs } from "./artifacts.js";
import { entityIdSchema } from "./identity.js";
import type { ArchitectureDocument } from "./schema.js";

/** Every project-specific ID a document owns, with a kind and label for reports. */
export function ownedEntities(document: ArchitectureDocument) {
  const { semantic, presentation } = document;
  const owned = new Map<string, { kind: string; label: string }>();
  for (const ref of traceRefs(document)) owned.set(ref.id, { kind: ref.kind, label: traceRefLabel(document, ref) });
  for (const entry of Object.values(semantic.relationshipKinds ?? {})) owned.set(entry.id, { kind: "relationship-kind", label: entry.name });
  for (const link of Object.values(semantic.traceLinks ?? {})) owned.set(link.id, { kind: "trace", label: link.customKind ?? link.kind });
  for (const rule of Object.values(semantic.reviewRules ?? {})) owned.set(rule.id, { kind: "review-rule", label: rule.name });
  for (const scenario of Object.values(semantic.scenarios ?? {})) {
    owned.set(scenario.id, { kind: "scenario", label: scenario.name });
    if (scenario.kind === "load") for (const fault of scenario.faults) owned.set(fault.id, { kind: "fault", label: scenario.name });
  }
  for (const view of Object.values(presentation.views ?? {})) owned.set(view.id, { kind: "view", label: view.name });
  for (const view of Object.values(presentation.engineeringViews ?? {})) owned.set(view.id, { kind: "diagram-layout", label: view.name });
  return owned;
}

/** IDs written into a value, either as map keys or as string fields. */
export function mentionedIds(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value === "string") {
    if (value.length === 36 && entityIdSchema.safeParse(value).success) found.add(value);
  } else if (Array.isArray(value)) {
    for (const entry of value) mentionedIds(entry, found);
  } else if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      mentionedIds(key, found);
      mentionedIds(entry, found);
    }
  }
  return found;
}

/** Replace mapped IDs wherever they occur. IDs outside the map stay unchanged. */
export function remapIds<T>(value: T, replacements: ReadonlyMap<string, string>): T {
  function visit(input: unknown): unknown {
    if (typeof input === "string") return replacements.get(input) ?? input;
    if (Array.isArray(input)) return input.map(visit);
    if (input && typeof input === "object") {
      return Object.fromEntries(Object.entries(input).map(([key, entry]) => [replacements.get(key) ?? key, visit(entry)]));
    }
    return input;
  }
  return visit(value) as T;
}

