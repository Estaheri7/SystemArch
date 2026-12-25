import { ArchitectureGraph, review } from "@systemarch/analysis";
import type { Review } from "@systemarch/analysis";
import { canonicalJson } from "@systemarch/domain";
import type { ArchitectureDocument } from "@systemarch/domain";
import type { ProjectRepository } from "../../infra/db/projects.js";
import { ModelIndex } from "./model-index.js";
import type { Context } from "./policy.js";

/** One consistent version of a branch, with lookups that are built when first needed. */
export class Snapshot {
  private indexed?: ModelIndex;
  private linked?: ArchitectureGraph;
  private reviewed?: Review;
  readonly bytes: number;
  constructor(readonly context: Context, readonly version: number, readonly document: ArchitectureDocument) {
    this.bytes = canonicalJson(document.semantic).length + canonicalJson(document.presentation).length;
  }
  get index() { return this.indexed ??= new ModelIndex(this.document); }
  get graph() { return this.linked ??= new ArchitectureGraph(this.document); }
  get review() { return this.reviewed ??= review(this.document); }
}

/** A map that forgets its oldest entries by count, size and age. */
export class BoundedCache<T> {
  private readonly entries = new Map<string, { value: T; size: number; at: number }>();
  private size = 0;
  constructor(private readonly limits: { entries: number; size: number; age: number }, private readonly clock: () => number) {}
  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.clock() - entry.at > this.limits.age) { this.drop(key); return undefined; }
    // Move to the end, so that the entry used longest ago leaves first.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }
  set(key: string, value: T, size: number) {
    this.drop(key);
    if (size > this.limits.size) return;
    this.entries.set(key, { value, size, at: this.clock() });
    this.size += size;
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.limits.entries && this.size <= this.limits.size) break;
      this.drop(oldest);
    }
  }
  private drop(key: string) {
    const entry = this.entries.get(key);
    if (entry && this.entries.delete(key)) this.size -= entry.size;
  }
  clear() { this.entries.clear(); this.size = 0; }
  get stats() { return { entries: this.entries.size, size: this.size }; }
}

export function snapshotReader(repository: ProjectRepository, clock: () => number) {
  const cache = new BoundedCache<Snapshot>({ entries: 4, size: 48 * 1024 * 1024, age: 5 * 60_000 }, clock);
  return {
    /** The saved version is read every time, so an edit made anywhere is seen at once. */
    read(context: Context): Snapshot {
      const version = repository.working.version(context.projectId, context.branchId), known = cache.get(context.branchId);
      if (known?.version === version) return known;
      const { state, workingVersion } = repository.readState(context.projectId, context.branchId);
      const snapshot = new Snapshot(context, workingVersion, state);
      cache.set(context.branchId, snapshot, snapshot.bytes);
      return snapshot;
    },
    clear: () => cache.clear(),
  };
}
export type SnapshotReader = ReturnType<typeof snapshotReader>;
