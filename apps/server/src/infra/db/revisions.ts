import { createHash, randomUUID } from "node:crypto";
import { canonicalJson, commonRevisions, mergeDocuments, validateDocument } from "@systemarch/domain";
import type { ArchitectureDocument } from "@systemarch/domain";
import { revisionSchema } from "@systemarch/local-http";
import type { BranchState, MergePreview, MergeRequest, Revision, RevisionKind } from "@systemarch/local-http";
import type Database from "better-sqlite3";
import { ProjectProblem } from "./project-problem.js";
import type { workingBranches } from "./working-branches.js";

const maxRevisions = 5_000;
export const digest = (bytes: string) => createHash("sha256").update(bytes, "utf8").digest("hex");

interface RevisionRow {
  id: string; project_id: string; kind: string; parents_json: string; schema_version: number;
  semantic_hash: string; presentation_hash: string; label: string; note: string; created_at: string;
}
interface BranchRow {
  id: string; name: string; head_revision_id: string | null; working_version: number; schema_version: number;
  semantic_json: string; presentation_json: string;
}

export function revisionRepository(db: Database.Database, working: ReturnType<typeof workingBranches>) {
  const find = db.prepare<[string, string], RevisionRow>("SELECT * FROM revisions WHERE project_id = ? AND id = ?");
  const all = db.prepare<[string], RevisionRow>("SELECT * FROM revisions WHERE project_id = ? ORDER BY created_at DESC, rowid DESC");
  const blob = db.prepare<[string], { content: string }>("SELECT content FROM revision_blobs WHERE hash = ?");
  const addBlob = db.prepare("INSERT INTO revision_blobs (hash, content) VALUES (?, ?) ON CONFLICT (hash) DO NOTHING");
  const add = db.prepare(`
    INSERT INTO revisions (id, project_id, kind, parents_json, schema_version, semantic_hash, presentation_hash, label, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const branch = db.prepare<[string, string], BranchRow>("SELECT * FROM branches WHERE project_id = ? AND id = ?");
  const setHead = db.prepare("UPDATE branches SET head_revision_id = ? WHERE project_id = ? AND id = ?");
  const addBranch = db.prepare(`
    INSERT INTO branches (id, project_id, name, head_revision_id, working_version, schema_version, semantic_json, presentation_json)
    VALUES (?, ?, ?, ?, 0, ?, ?, ?)
  `);

  function decode(row: RevisionRow): Revision {
    return revisionSchema.parse({
      id: row.id, projectId: row.project_id, kind: row.kind, parents: JSON.parse(row.parents_json),
      semanticHash: row.semantic_hash, presentationHash: row.presentation_hash, label: row.label, note: row.note, createdAt: row.created_at,
    });
  }

  function requireBranch(projectId: string, branchId: string) {
    const row = branch.get(projectId, branchId);
    if (!row) throw new ProjectProblem(404, "branch_not_found", "This branch could not be found in the project.");
    return row;
  }

  function requireRevision(projectId: string, revisionId: string) {
    const row = find.get(projectId, revisionId);
    if (!row) throw new ProjectProblem(404, "revision_not_found", "This revision could not be found in the project.");
    return row;
  }

  function content(hash: string) {
    const stored = blob.get(hash)?.content;
    if (stored === undefined || digest(stored) !== hash) {
      throw new ProjectProblem(500, "revision_corrupt", "Saved revision content failed its integrity check. It was left unchanged.");
    }
    return stored;
  }

  function document(row: RevisionRow): ArchitectureDocument {
    const result = validateDocument({
      schemaVersion: row.schema_version,
      semantic: JSON.parse(content(row.semantic_hash)) as unknown,
      presentation: JSON.parse(content(row.presentation_hash)) as unknown,
    });
    if (!result.ok) throw new ProjectProblem(500, "revision_corrupt", "Saved revision content could not be validated.");
    return result.document;
  }

  function store(projectId: string, kind: RevisionKind, parents: string[], state: ArchitectureDocument, label: string, note = "") {
    if (all.all(projectId).length >= maxRevisions) {
      throw new ProjectProblem(409, "revision_limit", `A project supports up to ${maxRevisions} revisions.`);
    }
    const semantic = canonicalJson(state.semantic), presentation = canonicalJson(state.presentation);
    const hashes = [digest(semantic), digest(presentation)] as const;
    addBlob.run(hashes[0], semantic);
    addBlob.run(hashes[1], presentation);
    const id = randomUUID();
    add.run(id, projectId, kind, canonicalJson(parents), state.schemaVersion, ...hashes, label, note, new Date().toISOString());
    return decode(requireRevision(projectId, id));
  }

  /** Save the working content and move the branch head. Call inside a transaction. */
  function capture(projectId: string, branchId: string, expectedVersion: number, kind: RevisionKind, label: string, note?: string) {
    const { state, workingVersion } = working.readState(projectId, branchId);
    if (workingVersion !== expectedVersion) {
      throw new ProjectProblem(409, "working_version_conflict", "The branch changed. Load the latest version before saving a revision.");
    }
    const head = requireBranch(projectId, branchId).head_revision_id;
    const revision = store(projectId, kind, head ? [head] : [], state, label, note);
    setHead.run(revision.id, projectId, branchId);
    return revision;
  }

  function isDirty(projectId: string, branchId: string) {
    const row = requireBranch(projectId, branchId);
    const head = row.head_revision_id ? find.get(projectId, row.head_revision_id) : undefined;
    if (!head) return true;
    const { state } = working.readState(projectId, branchId);
    return head.semantic_hash !== digest(canonicalJson(state.semantic)) ||
      head.presentation_hash !== digest(canonicalJson(state.presentation));
  }

  /** The saved revision matching the branch, capturing a snapshot first when it has unsaved changes. */
  function pin(projectId: string, branchId: string, label: string) {
    if (!isDirty(projectId, branchId)) return decode(requireRevision(projectId, requireBranch(projectId, branchId).head_revision_id!));
    return capture(projectId, branchId, working.readState(projectId, branchId).workingVersion, "snapshot", label);
  }

  function restore(projectId: string, branchId: string, expectedVersion: number, revisionId: string): BranchState {
    const row = requireRevision(projectId, revisionId);
    capture(projectId, branchId, expectedVersion, "recovery", `Before restoring “${row.label}”`.slice(0, 256));
    return working.replaceState(projectId, branchId, expectedVersion, document(row), "Restore revision");
  }

  function replaceWithRecovery(projectId: string, branchId: string, expectedVersion: number, next: unknown, label: string) {
    capture(projectId, branchId, expectedVersion, "recovery", `Before ${label}`.slice(0, 256));
    return working.replaceState(projectId, branchId, expectedVersion, next, label);
  }

  function fork(projectId: string, name: string, revisionId: string) {
    const row = requireRevision(projectId, revisionId);
    if (db.prepare("SELECT 1 FROM branches WHERE project_id = ? AND name = ?").get(projectId, name)) {
      throw new ProjectProblem(409, "branch_name_used", "Another branch already uses this name.");
    }
    const count = db.prepare<[string], { count: number }>("SELECT count(*) AS count FROM branches WHERE project_id = ?").get(projectId)!.count;
    if (count >= 100) throw new ProjectProblem(409, "branch_limit", "A project supports up to 100 branches.");
    const state = document(row), id = randomUUID();
    addBranch.run(id, projectId, name, revisionId, state.schemaVersion, canonicalJson(state.semantic), canonicalJson(state.presentation));
    return id;
  }

  function planMerge(projectId: string, request: MergeRequest) {
    const { sourceBranchId, targetBranchId, resolutions } = request;
    if (sourceBranchId === targetBranchId) throw new ProjectProblem(422, "same_branch", "Choose two different branches.");
    const branches = [sourceBranchId, targetBranchId].map((id) => {
      const row = requireBranch(projectId, id);
      if (!row.head_revision_id || isDirty(projectId, id)) {
        throw new ProjectProblem(409, "branch_dirty", `Save a named revision of “${row.name}” before merging.`);
      }
      return { row, head: row.head_revision_id, version: working.readState(projectId, id).workingVersion };
    });
    const [source, target] = [branches[0]!, branches[1]!];
    const parents = new Map(all.all(projectId).map((row) => [row.id, JSON.parse(row.parents_json) as string[]]));
    const baseCandidates = commonRevisions(parents, target.head, source.head);
    if (!baseCandidates.length) throw new ProjectProblem(409, "no_common_revision", "These branches share no common revision, so they cannot be merged.");
    if (request.baseRevisionId && !baseCandidates.includes(request.baseRevisionId)) {
      throw new ProjectProblem(422, "invalid_base", "Choose one of the listed common revisions.");
    }
    const baseRevisionId = request.baseRevisionId ?? (baseCandidates.length === 1 ? baseCandidates[0] : undefined);
    const outcome = baseRevisionId === undefined ? undefined : mergeDocuments(
      document(requireRevision(projectId, baseRevisionId)), document(requireRevision(projectId, target.head)),
      document(requireRevision(projectId, source.head)), resolutions);
    const upToDate = baseRevisionId === source.head;
    if (upToDate) throw new ProjectProblem(409, "already_merged", "The target branch already contains every change from the source branch.");
    const fingerprint = digest(canonicalJson({
      projectId, sourceBranchId, targetBranchId, baseRevisionId: baseRevisionId ?? null, resolutions,
      heads: [source.head, target.head], versions: [source.version, target.version],
    }));
    const preview = {
      baseCandidates, ...(baseRevisionId && { baseRevisionId }), sourceHead: source.head, targetHead: target.head,
      conflicts: outcome?.conflicts ?? [], combined: outcome?.combined ?? [],
      issues: (outcome?.issues ?? []).map(({ path, message }) => ({ path: path.map(String).join("/"), message })),
      ready: outcome?.document !== undefined, fingerprint,
    } as MergePreview;
    return { preview, document: outcome?.document, source, target };
  }

  function merge(projectId: string, request: MergeRequest, fingerprint: string, label: string, note?: string): BranchState {
    const plan = planMerge(projectId, request);
    if (plan.preview.fingerprint !== fingerprint) {
      throw new ProjectProblem(409, "merge_preview_changed", "The branches or resolutions changed. Preview the merge again.");
    }
    if (!plan.document) throw new ProjectProblem(422, "merge_unresolved", "Resolve every conflict and reference problem before merging.");
    // The target head already preserves the state before the merge.
    const result = working.replaceState(projectId, request.targetBranchId, plan.target.version, plan.document, "Merge branch");
    const revision = store(projectId, "merge", [plan.target.head, plan.source.head], result.state, label, note);
    setHead.run(revision.id, projectId, request.targetBranchId);
    return result;
  }

  return {
    pin, isDirty, requireRevision, capture, replaceWithRecovery, decode, content,
    rows: (projectId: string) => all.all(projectId),
    list: (projectId: string) => all.all(projectId).map(decode),
    head: (projectId: string, branchId: string) => requireBranch(projectId, branchId).head_revision_id,
    read: (projectId: string, revisionId: string) => {
      const row = requireRevision(projectId, revisionId);
      return { revision: decode(row), state: document(row) };
    },
    save: db.transaction((projectId: string, branchId: string, version: number, label: string, note?: string) =>
      capture(projectId, branchId, version, "named", label, note)).immediate,
    restore: db.transaction(restore).immediate,
    fork: db.transaction(fork).immediate,
    previewMerge: db.transaction((projectId: string, request: MergeRequest) => planMerge(projectId, request).preview),
    merge: db.transaction(merge).immediate,
  };
}
