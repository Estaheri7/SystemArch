import { canonicalJson } from "./canonical.js";
import { definitionKey } from "./definitions.js";
import type { DefinitionPin } from "./definitions.js";
import type { ArchitectureDocument } from "./schema.js";

type Json = Record<string, unknown>;
export const isPlainObject = (value: unknown): value is Json =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Documents compare as { semantic, presentation } trees. Definition pins are a
 * set keyed by exact version, so their array order never appears as a change.
 */
export function comparableDocument(document: ArchitectureDocument): Json {
  const { definitions, ...semantic } = document.semantic;
  return {
    semantic: { ...semantic, ...(definitions && { definitions: Object.fromEntries(definitions
      .map((pin) => [definitionKey(pin.definition.id, pin.definition.version), pin])) }) },
    presentation: { ...document.presentation },
  };
}

export function restoreComparable(schemaVersion: number, tree: Json): unknown {
  const semantic = isPlainObject(tree.semantic) ? tree.semantic : {};
  const { definitions, ...rest } = semantic;
  return {
    schemaVersion,
    semantic: { ...rest, ...(isPlainObject(definitions) && { definitions: Object.entries(definitions)
      .sort(([a], [b]) => a < b ? -1 : 1).map(([, pin]) => pin as DefinitionPin) }) },
    presentation: tree.presentation,
  };
}

/** Coupled fields are compared whole: mixing halves of two edits would be meaningless. */
export function isAtomicValue(value: unknown): boolean {
  if (!isPlainObject(value)) return true;
  const size = Object.keys(value).length;
  const has = (...keys: string[]) => keys.every((key) => Object.hasOwn(value, key));
  return has("value", "unit") || (size === 2 && has("kind", "id")) || (size <= 3 && has("x", "y")) ||
    (size <= 2 && has("componentId")) || has("style", "waypoints") || has("definitionId", "version") ||
    has("definition", "hash");
}

export const jsonPointer = (path: readonly string[]) =>
  path.map((part) => `/${part.replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");

export function pathLabel(path: readonly string[], ...trees: Json[]): string {
  const [area, collection, id, ...field] = path;
  if (!collection) return area ?? "document";
  if (!id) return collection;
  let name: string | undefined;
  for (const tree of trees) {
    const section = area === undefined ? undefined : tree[area];
    const entries = isPlainObject(section) ? section[collection] : undefined;
    const entity = isPlainObject(entries) ? entries[id] : undefined;
    if (!isPlainObject(entity)) continue;
    const candidate = entity.name || entity.title || entity.label || entity.kind;
    if (typeof candidate === "string") { name = candidate; break; }
  }
  return [collection, name ?? id, ...field].join(" › ");
}

export interface DiffEntry {
  area: "semantic" | "presentation";
  pointer: string;
  path: string[];
  label: string;
  change: "added" | "removed" | "changed";
  before?: unknown;
  after?: unknown;
}

export function diffTrees(before: Json, after: Json): DiffEntry[] {
  const entries: DiffEntry[] = [];
  function visit(path: string[], left: unknown, right: unknown) {
    if (left !== undefined && right !== undefined && canonicalJson(left) === canonicalJson(right)) return;
    const collections = path.length < 3;
    const canDescend = path.length === 0 || (collections
      ? (left === undefined || isPlainObject(left)) && (right === undefined || isPlainObject(right))
      : !isAtomicValue(left) && !isAtomicValue(right));
    if (canDescend) {
      const a = isPlainObject(left) ? left : {}, b = isPlainObject(right) ? right : {};
      for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) visit([...path, key], a[key], b[key]);
      return;
    }
    entries.push({
      area: path[0] === "presentation" ? "presentation" : "semantic", pointer: jsonPointer(path), path,
      label: pathLabel(path, after, before),
      change: left === undefined ? "added" : right === undefined ? "removed" : "changed",
      ...(left !== undefined && { before: left }), ...(right !== undefined && { after: right }),
    });
  }
  visit([], before, after);
  return entries;
}

/** Entity additions, deletions and field edits, ordered by canonical path. */
export function diffDocuments(before: ArchitectureDocument, after: ArchitectureDocument) {
  return diffTrees(comparableDocument(before), comparableDocument(after));
}
