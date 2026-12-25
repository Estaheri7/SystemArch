import { artifactParts, definitionKey } from "@systemarch/domain";
import type { ArchitectureDocument, Artifact } from "@systemarch/domain";
import type Database from "better-sqlite3";

export type ChangeKind = "added" | "updated" | "removed";
/** One changed item. Texts and names are never stored here. */
export type JournalEntry = [kind: string, id: string, change: ChangeKind, area: "semantic" | "presentation"];

/** A larger edit is recorded as "read the branch again". */
const maxEntries = 500;
export const journalRetention = { versions: 1_000, days: 30 };

type Entries = Readonly<Record<string, unknown>>;
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const left = Object.entries(a).filter(([, value]) => value !== undefined), right = b as Record<string, unknown>;
  return left.length === Object.values(b).filter((value) => value !== undefined).length && left.every(([key, value]) => Object.hasOwn(right, key) && same(value, right[key]));
}

/** An artifact without the parts that have their own ID, so that an edit names the part that changed. */
function split(artifact: Artifact) {
  const parts = artifactParts(artifact), nested = new Set<unknown>(parts.map(({ value }) => value));
  const own = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map((entry: unknown) => nested.has(entry) ? (entry as { id: string }).id : own(entry));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, own(entry)]));
    return value;
  };
  const { updatedAt: _updated, ...rest } = artifact;
  return { own: own(rest), parts: new Map(parts.map(({ ref, value }) => [`${ref.kind}:${ref.id}`, own(value)])) };
}

/** What differs between two states of a branch, or nothing when the edit is too large to list. */
export function listChanges(before: ArchitectureDocument, after: ArchitectureDocument): JournalEntry[] | undefined {
  if (before.semantic.rootScopeId !== after.semantic.rootScopeId) return undefined;
  const entries: JournalEntry[] = [];
  function compare(kind: string, left: Entries | undefined, right: Entries | undefined, area: JournalEntry[3], fixed?: ChangeKind) {
    const a = left ?? {}, b = right ?? {};
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (entries.length > maxEntries) return;
      if (same(a[id], b[id])) continue;
      entries.push([kind, id, fixed ?? (a[id] === undefined ? "added" : b[id] === undefined ? "removed" : "updated"), area]);
    }
  }
  const [s, t] = [before.semantic, after.semantic], [p, q] = [before.presentation, after.presentation];
  compare("scope", s.scopes, t.scopes, "semantic");
  compare("component", s.components, t.components, "semantic");
  compare("interface", s.interfaces, t.interfaces, "semantic");
  compare("relationship", s.relationships, t.relationships, "semantic");
  compare("relationship-kind", s.relationshipKinds, t.relationshipKinds, "semantic");
  compare("group", s.groups, t.groups, "semantic");
  compare("trace", s.traceLinks, t.traceLinks, "semantic");
  compare("review-rule", s.reviewRules, t.reviewRules, "semantic");
  compare("review-setting", s.reviewSettings, t.reviewSettings, "semantic");
  compare("scenario", s.scenarios, t.scenarios, "semantic");
  const pins = (document: ArchitectureDocument) => Object.fromEntries((document.semantic.definitions ?? []).map(({ definition, hash }) => [definitionKey(definition.id, definition.version), hash]));
  compare("definition", pins(before), pins(after), "semantic");
  for (const id of new Set([...Object.keys(s.artifacts ?? {}), ...Object.keys(t.artifacts ?? {})])) {
    if (entries.length > maxEntries) break;
    const left = s.artifacts?.[id], right = t.artifacts?.[id];
    if (!left || !right) entries.push(["artifact", id, left ? "removed" : "added", "semantic"]);
    else if (!same(left, right)) {
      const a = split(left), b = split(right);
      entries.push(["artifact", id, "updated", "semantic"]);
      for (const part of new Set([...a.parts.keys(), ...b.parts.keys()])) {
        const [kind = "", partId = ""] = part.split(":");
        compare(kind, a.parts.has(part) ? { [partId]: a.parts.get(part) } : {}, b.parts.has(part) ? { [partId]: b.parts.get(part) } : {}, "semantic");
      }
    }
  }
  compare("view", p.views, q.views, "presentation");
  compare("diagram-layout", p.engineeringViews, q.engineeringViews, "presentation");
  compare("artifact", p.engineeringLayouts, q.engineeringLayouts, "presentation", "updated");
  return entries.length > maxEntries ? undefined : entries;
}

export type ChangeList = { complete: true; entries: JournalEntry[] } | { complete: false; reason: "history_gap" | "large_change" };

/** Written in the same transaction as the edit, so it never lists an edit that failed or misses one that was saved. */
export function changeJournal(db: Database.Database) {
  const add = db.prepare("INSERT INTO branch_changes (branch_id, version, changes_json, created_at) VALUES (?, ?, ?, ?)");
  const trim = db.prepare("DELETE FROM branch_changes WHERE branch_id = ? AND (version <= ? OR created_at < ?)");
  const read = db.prepare<[string, number, number], { changes_json: string | null }>(
    "SELECT changes_json FROM branch_changes WHERE branch_id = ? AND version > ? AND version <= ? ORDER BY version");

  return {
    record(branchId: string, version: number, before: ArchitectureDocument, after: ArchitectureDocument, now: number) {
      const entries = listChanges(before, after);
      add.run(branchId, version, entries ? JSON.stringify(entries) : null, now);
      trim.run(branchId, version - journalRetention.versions, now - journalRetention.days * 86_400_000);
    },
    /** The net result of every edit after `since`, up to and including `current`. */
    since(branchId: string, since: number, current: number): ChangeList {
      if (current - since > journalRetention.versions) return { complete: false, reason: "history_gap" };
      const rows = read.all(branchId, since, current);
      if (rows.length !== current - since) return { complete: false, reason: "history_gap" };
      const net = new Map<string, JournalEntry>();
      for (const { changes_json } of rows) {
        if (changes_json === null) return { complete: false, reason: "large_change" };
        for (const [kind, id, change, area] of JSON.parse(changes_json) as JournalEntry[]) {
          const key = `${area}:${kind}:${id}`, earlier = net.get(key)?.[2];
          if (earlier === "added" && change === "removed") net.delete(key);
          else net.set(key, [kind, id, earlier === "added" ? "added" : earlier === "removed" && change === "added" ? "updated" : change, area]);
        }
      }
      return { complete: true, entries: [...net.values()] };
    },
  };
}
