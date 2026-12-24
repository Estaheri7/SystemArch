import { canonicalJson } from "./canonical.js";
import { comparableDocument, isAtomicValue, isPlainObject, jsonPointer, pathLabel, restoreComparable } from "./diff.js";
import { validateDocument } from "./document.js";
import type { IntegrityIssue } from "./document.js";
import type { ArchitectureDocument } from "./schema.js";

export type MergeResolution = { choice: "ours" | "theirs" } | { choice: "value"; value: unknown };

export interface MergeConflict {
  pointer: string;
  label: string;
  reason: "both-changed" | "deleted-and-changed" | "both-added";
  resolved: boolean;
  base?: unknown;
  ours?: unknown;
  theirs?: unknown;
}

export interface MergeOutcome {
  conflicts: MergeConflict[];
  /** Changes combined without a conflict, with the side that supplied each one. */
  combined: { pointer: string; label: string; side: "ours" | "theirs" }[];
  /** Cross-reference problems that remain after combining both sides. */
  issues: readonly IntegrityIssue[];
  document?: ArchitectureDocument;
}

const same = (a: unknown, b: unknown) =>
  a === b || (a !== undefined && b !== undefined && canonicalJson(a) === canonicalJson(b));

/** Three-way merge by stable ID and field. Ordered lists and coupled values are atomic. */
export function mergeDocuments(
  base: ArchitectureDocument, ours: ArchitectureDocument, theirs: ArchitectureDocument,
  resolutions: Readonly<Record<string, MergeResolution>> = {},
): MergeOutcome {
  const trees = [comparableDocument(ours), comparableDocument(theirs), comparableDocument(base)] as const;
  const conflicts: MergeConflict[] = [];
  const combined: MergeOutcome["combined"] = [];
  const wanted = Object.keys(resolutions);

  function visit(path: string[], b: unknown, o: unknown, t: unknown): unknown {
    const pointer = jsonPointer(path);
    const resolution = Object.hasOwn(resolutions, pointer) ? resolutions[pointer] : undefined;
    const describe = () => ({ pointer, label: pathLabel(path, ...trees) });
    const chosen = resolution && (resolution.choice === "value" ? resolution.value : resolution.choice === "ours" ? o : t);

    const collection = path.length < 3 && [b, o, t].every((side) => side === undefined || isPlainObject(side));
    const requestedInside = wanted.some((key) => key.startsWith(`${pointer}/`));
    const objects = [o, t].every((side) => isPlainObject(side) && !isAtomicValue(side)) &&
      (b === undefined || isPlainObject(b));
    const differs = !same(o, t) && !same(o, b) && !same(t, b);
    if (!resolution && (collection || (objects && (differs || requestedInside)))) {
      const [left, right, origin] = [o, t, b].map((side) => isPlainObject(side) ? side : {});
      const merged: Record<string, unknown> = {};
      for (const key of [...new Set([...Object.keys(left!), ...Object.keys(right!), ...Object.keys(origin!)])].sort()) {
        const value = visit([...path, key], origin![key], left![key], right![key]);
        if (value !== undefined) merged[key] = value;
      }
      return merged;
    }

    if (same(o, t)) return resolution ? chosen : o;
    if (same(o, b) || same(t, b)) {
      const side = resolution?.choice === "ours" || resolution?.choice === "theirs"
        ? resolution.choice : same(o, b) ? "theirs" : "ours";
      combined.push({ ...describe(), side });
      return resolution ? chosen : side === "theirs" ? t : o;
    }
    // Edit times are bookkeeping, not an authored choice.
    if (path[1] === "artifacts" && path.length === 4 && path[3] === "updatedAt" && typeof o === "number" && typeof t === "number") {
      return Math.max(o, t);
    }
    conflicts.push({
      ...describe(), resolved: resolution !== undefined,
      reason: o === undefined || t === undefined ? "deleted-and-changed" : b === undefined ? "both-added" : "both-changed",
      ...(b !== undefined && { base: b }), ...(o !== undefined && { ours: o }), ...(t !== undefined && { theirs: t }),
    });
    return resolution ? chosen : o;
  }

  const tree = visit([], trees[2], trees[0], trees[1]) as Record<string, unknown>;
  const validated = validateDocument(restoreComparable(ours.schemaVersion, tree));
  return {
    conflicts, combined, issues: validated.ok ? [] : validated.issues,
    ...(validated.ok && conflicts.every((conflict) => conflict.resolved) && { document: validated.document }),
  };
}

/** Best common ancestors of two revisions. More than one means the caller must choose. */
export function commonRevisions(parents: ReadonlyMap<string, readonly string[]>, first: string, second: string): string[] {
  const ancestry = (start: string) => {
    const seen = new Set<string>(), pending = [start];
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      pending.push(...parents.get(id) ?? []);
    }
    return seen;
  };
  const other = ancestry(second);
  const shared = [...ancestry(first)].filter((id) => other.has(id));
  const superseded = new Set(shared.flatMap((id) => [...ancestry(id)].filter((ancestor) => ancestor !== id)));
  return shared.filter((id) => !superseded.has(id)).sort();
}
