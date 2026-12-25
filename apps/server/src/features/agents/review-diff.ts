import { canonicalJson, diffDocuments, isPlainObject, partKindOf } from "@systemarch/domain";
import type { ArchitectureDocument, DiffEntry } from "@systemarch/domain";
import type { ProposalChange, ProposalSummary } from "@systemarch/local-http/agent";

const kinds: Record<string, string> = {
  scopes: "scope", components: "component", interfaces: "interface", relationships: "relationship", relationshipKinds: "relationship-kind", groups: "group", definitions: "definition",
  artifacts: "artifact", traceLinks: "trace", scenarios: "scenario", reviewRules: "review-rule", reviewSettings: "review-setting",
  views: "view", engineeringViews: "diagram-layout", engineeringLayouts: "artifact",
};
type Part = Record<string, unknown> & { id: string };
const isParts = (list: string, value: unknown): value is Part[] => partKindOf(list) !== undefined && Array.isArray(value) && value.every((entry) => isPlainObject(entry) && typeof entry.id === "string");
const nameOf = (value: unknown, fallback: string) => {
  if (!isPlainObject(value)) return fallback;
  const name = value.name || value.title || value.label || value.statement || value.kind;
  return typeof name === "string" ? name.slice(0, 256) : fallback;
};
/** A definition is fixed content, so its hash says exactly what was added. */
const short = (value: unknown) => isPlainObject(value) && isPlainObject(value.definition) ? { definitionId: value.definition.id, version: value.definition.version, name: value.definition.name, hash: value.hash } : value;

/**
 * The exact difference as a reviewer reads it. It comes from the same comparison as saved revisions,
 * and lists inside documents are taken apart so that one changed field is one line.
 */
export function reviewDiff(before: ArchitectureDocument, after: ArchitectureDocument): ProposalChange[] {
  const changes: ProposalChange[] = [];
  const push = (area: DiffEntry["area"], kind: string, id: string, name: string, field: string | undefined, left: unknown, right: unknown) => changes.push({
    area, change: left === undefined ? "added" : right === undefined ? "removed" : "changed", kind, id, name, ...(field && { field }),
    ...(left !== undefined && { before: short(left) as ProposalChange["before"] }), ...(right !== undefined && { after: short(right) as ProposalChange["after"] }),
  });
  function compareParts(area: DiffEntry["area"], list: string, left: Part[], right: Part[], holder: { kind: string; id: string; name: string; field: string }) {
    const old = new Map(left.map((entry) => [entry.id, entry])), next = new Map(right.map((entry) => [entry.id, entry])), kind = partKindOf(list)!;
    for (const id of new Set([...old.keys(), ...next.keys()])) {
      const a = old.get(id), b = next.get(id), name = nameOf(b ?? a, id);
      if (!a || !b) push(area, kind, id, name, undefined, a, b);
      else fields(area, a, b, { kind, id, name });
    }
    // Parts that stay keep their order and new ones follow. Anything else is shown with the complete order.
    const [a, b] = [left.map(({ id }) => id), right.map(({ id }) => id)];
    const expected = [...a.filter((id) => next.has(id)), ...b.filter((id) => !old.has(id))];
    if (b.join() !== expected.join()) push(area, holder.kind, holder.id, holder.name, `${holder.field} (order)`, a, b);
  }
  function fields(area: DiffEntry["area"], left: Record<string, unknown>, right: Record<string, unknown>, holder: { kind: string; id: string; name: string }, path = "") {
    for (const key of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
      const a = left[key], b = right[key], field = path ? `${path}.${key}` : key;
      if (a === b || (a !== undefined && b !== undefined && canonicalJson(a) === canonicalJson(b))) continue;
      if (isParts(key, a ?? []) && isParts(key, b ?? []) && (a !== undefined || b !== undefined)) compareParts(area, key, (a ?? []) as Part[], (b ?? []) as Part[], { ...holder, field });
      else push(area, holder.kind, holder.id, holder.name, field, a, b);
    }
  }
  for (const entry of diffDocuments(before, after)) {
    const [section, collection = "", id = "", ...rest] = entry.path, kind = kinds[collection] ?? collection;
    const owner = (document: ArchitectureDocument) => (document[section as "semantic" | "presentation"] as Record<string, Record<string, unknown>>)[collection]?.[id];
    const artifact = (document: ArchitectureDocument) => document.semantic.artifacts?.[id];
    const value = collection === "engineeringLayouts" ? artifact(after) ?? artifact(before) : owner(after) ?? owner(before);
    const name = collection === "definitions" ? id : nameOf(value, id || collection), field = [...(collection === "engineeringLayouts" ? ["layout"] : []), ...rest].join(".");
    const list = rest.at(-1) ?? "";
    if (collection === "artifacts" && rest.length && isParts(list, entry.before ?? []) && isParts(list, entry.after ?? [])) {
      compareParts(entry.area, list, (entry.before ?? []) as Part[], (entry.after ?? []) as Part[], { kind, id, name, field });
    } else push(entry.area, kind, id || collection, name, field || undefined, entry.before, entry.after);
  }
  return changes;
}

export function summarize(changes: readonly ProposalChange[], risk: ProposalSummary["risk"], warnings: string[]): ProposalSummary {
  const whole = changes.filter(({ field }) => field === undefined);
  const count = (change: ProposalChange["change"]) => whole.filter((entry) => entry.change === change).length;
  return {
    added: count("added"), removed: count("removed"), changed: new Set(changes.filter(({ field }) => field !== undefined).map(({ kind, id }) => `${kind}:${id}`)).size,
    cleared: changes.filter(({ field, change }) => field !== undefined && change === "removed").length,
    semantic: changes.filter(({ area }) => area === "semantic").length, presentation: changes.filter(({ area }) => area === "presentation").length, total: changes.length,
    risk, warnings,
  };
}
