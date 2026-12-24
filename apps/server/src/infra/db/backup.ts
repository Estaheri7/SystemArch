import { randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { canonicalJson } from "@systemarch/domain";
import type { DefinitionPin } from "@systemarch/domain";
import { backupFiles, backupLimits, readBackup, readPack, readZip, writeZip } from "@systemarch/interchange";
import type { BackupContent, BackupRun } from "@systemarch/interchange";
import { preferencesSchema, projectMetadataSchema, runDetailSchema, runTraceSchema } from "@systemarch/local-http";
import type Database from "better-sqlite3";
import type { catalogRepository } from "./catalog.js";
import type { packRepository } from "./packs.js";
import { ProjectProblem } from "./project-problem.js";
import type { ProjectRepository } from "./projects.js";
import { digest } from "./revisions.js";
import { runRepository } from "./runs.js";

interface BranchRow { id: string; name: string; head_revision_id: string | null; working_version: number }
const maxTraceBytes = 128 * 1024 * 1024;

export function backupRepository(db: Database.Database, repository: ProjectRepository, catalog: ReturnType<typeof catalogRepository>, packs: ReturnType<typeof packRepository>, version: string) {
  const runs = runRepository(db), encoder = new TextEncoder();

  function collect(projectId: string): BackupContent {
    const { metaVersion: _metaVersion, ...project } = repository.get(projectId);
    const blobs = new Map<string, Uint8Array>();
    const branches = db.prepare<[string], BranchRow>("SELECT id, name, head_revision_id, working_version FROM branches WHERE project_id = ? ORDER BY name").all(projectId).map((row) => {
      const { state } = repository.readState(projectId, row.id), semantic = canonicalJson(state.semantic), presentation = canonicalJson(state.presentation);
      const branch = { id: row.id, name: row.name, headRevisionId: row.head_revision_id, workingVersion: row.working_version, semanticHash: digest(semantic), presentationHash: digest(presentation) };
      blobs.set(branch.semanticHash, encoder.encode(semantic));
      blobs.set(branch.presentationHash, encoder.encode(presentation));
      return branch;
    });
    const revisions = repository.revisions.list(projectId).reverse().map(({ projectId: _project, ...revision }) => {
      for (const hash of [revision.semanticHash, revision.presentationHash]) if (!blobs.has(hash)) blobs.set(hash, encoder.encode(repository.revisions.content(hash)));
      return revision;
    });
    const traces = new Map<string, Uint8Array>();
    const savedRuns = runs.list(projectId).reverse().map(({ id }): BackupRun => {
      const run = runs.read(projectId, id), trace = db.prepare<[string], { trace: Buffer | null }>("SELECT trace FROM simulation_runs WHERE id = ?").get(id)?.trace;
      if (trace) traces.set(id, new Uint8Array(trace));
      const { groupId, position, revisionId, scenario, label, inputHash, status, message, createdAt, finishedAt, result, resultHash, checks } = run;
      const active = status === "queued" || status === "running";
      return {
        id, groupId, position, revisionId, scenario, label, inputHash, createdAt, finishedAt, result, resultHash, checks,
        status: active ? "interrupted" : status, message: active ? "The backup was made before this run finished." : message,
      };
    });
    const assets = new Map(repository.assets.list(projectId).map(({ hash }) => [hash, new Uint8Array(repository.assets.get(projectId, hash).bytes)]));
    // Definitions are part of every state. Visual packs are not, so the used ones are added.
    const states = [...branches.map(({ id }) => repository.readState(projectId, id).state), ...revisions.map(({ id }) => repository.revisions.read(projectId, id).state)];
    const visuals = new Set(states.flatMap((state) => (state.semantic.definitions ?? []).map(({ definition: { visualRef } }) => `${visualRef.id}@${visualRef.version}`)));
    const usedPacks = packs.archives().filter(({ archive }) => {
      const { content } = readPack(readZip(archive));
      return content.kind === "visual" && content.visuals.some((visual) => visuals.has(`${visual.id}@${visual.version}`));
    }).map(({ archive }) => new Uint8Array(archive));
    return { project, branches, revisions, runs: savedRuns, blobs, assets, traces, packs: usedPacks, preferences: repository.getPreferences() };
  }

  /** The runs and visual packs use formats that only the server reads, so they are checked here. */
  function open(bytes: Uint8Array) {
    const backup = readBackup(readZip(bytes, backupLimits));
    const invalid = (message: string): never => { throw new ProjectProblem(422, "invalid_backup", `This backup is not complete: ${message}`); };
    for (const run of backup.runs) {
      const revision = backup.revisions.find(({ id }) => id === run.revisionId)!;
      const detail = runDetailSchema.safeParse({ ...run, projectId: backup.project.id, revisionLabel: revision.label, semanticHash: revision.semanticHash, scenarioId: run.scenario.id, scenarioName: run.scenario.name, scenarioVersion: run.scenario.version });
      if (!detail.success) invalid(`run ${run.id} is not valid.`);
      const trace = backup.traces.get(run.id);
      if (!trace) continue;
      try { runTraceSchema.parse(JSON.parse(gunzipSync(trace, { maxOutputLength: maxTraceBytes }).toString("utf8"))); } catch { invalid(`the events of run ${run.id} are not readable.`); }
    }
    return { ...backup, preferences: preferencesSchema.parse(backup.preferences), packs: backup.packs.map((archive) => ({ archive, pack: readPack(readZip(archive)) })) };
  }

  return {
    open,
    create(projectId: string) {
      // One transaction, so edits made meanwhile are either all in the backup or not at all.
      const content = db.transaction(collect)(projectId), bytes = writeZip(backupFiles(content, version));
      // Read it back before handing it out: a backup that cannot be restored is worse than an error.
      open(bytes);
      return { bytes, name: content.project.name };
    },
    /** Always creates a project. Nothing that exists here is changed or replaced. */
    restore: (backup: ReturnType<typeof open>, copy: boolean, withPreferences: boolean) => db.transaction(() => {
      const ids = new Map<string, string>(), idOf = (id: string) => {
        if (!copy) return id;
        const known = ids.get(id) ?? randomUUID();
        ids.set(id, known);
        return known;
      };
      const { project } = backup, projectId = idOf(project.id);
      if (repository.exists(projectId)) throw new ProjectProblem(409, "project_exists", "This project already exists here. Restore it as a separate copy.");
      const exists = (table: "branches" | "revisions" | "simulation_runs", id: string) => db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) !== undefined;
      if (backup.branches.some(({ id }) => exists("branches", idOf(id))) || backup.revisions.some(({ id }) => exists("revisions", idOf(id))) || backup.runs.some(({ id }) => exists("simulation_runs", idOf(id)))) {
        throw new ProjectProblem(409, "backup_conflict", "Another project here already uses IDs from this backup. Restore it as a separate copy.");
      }
      const pins = new Map<string, DefinitionPin>();
      for (const { semantic } of backup.documents.values()) for (const pin of semantic.definitions ?? []) {
        const key = `${pin.definition.id}@${pin.definition.version}`;
        if (pins.has(key) && pins.get(key)!.hash !== pin.hash) throw new ProjectProblem(422, "invalid_backup", `${key} has two different contents in this backup.`);
        pins.set(key, pin);
      }
      catalog.install([...pins.values()]);
      for (const { pack, archive } of backup.packs) packs.install(pack, archive);

      const { id: _id, ...saved } = project;
      const metadata = projectMetadataSchema.parse({ ...saved, name: copy ? `${project.name.slice(0, 240)} (restored)` : project.name });
      db.prepare("INSERT INTO projects (id, metadata_json, meta_version) VALUES (?, ?, 0)").run(projectId, canonicalJson(metadata));
      repository.storeAssets(projectId, backup.assets);
      const text = (hash: string) => Buffer.from(backup.blobs.get(hash)!).toString("utf8");
      const addBlob = db.prepare("INSERT INTO revision_blobs (hash, content) VALUES (?, ?) ON CONFLICT (hash) DO NOTHING");
      const addRevision = db.prepare("INSERT INTO revisions (id, project_id, kind, parents_json, schema_version, semantic_hash, presentation_hash, label, note, created_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)");
      for (const revision of backup.revisions) {
        for (const hash of [revision.semanticHash, revision.presentationHash]) addBlob.run(hash, text(hash));
        addRevision.run(idOf(revision.id), projectId, revision.kind, canonicalJson(revision.parents.map(idOf)), revision.semanticHash, revision.presentationHash, revision.label, revision.note, revision.createdAt);
      }
      const addBranch = db.prepare("INSERT INTO branches (id, project_id, name, head_revision_id, working_version, schema_version, semantic_json, presentation_json) VALUES (?, ?, ?, ?, ?, 1, ?, ?)");
      for (const branch of backup.branches) addBranch.run(idOf(branch.id), projectId, branch.name, branch.headRevisionId && idOf(branch.headRevisionId), branch.workingVersion, text(branch.semanticHash), text(branch.presentationHash));
      const addRun = db.prepare(`INSERT INTO simulation_runs (id, project_id, group_id, position, revision_id, scenario_json, label, input_hash, status, message, created_at, finished_at, result_json, result_hash, checks_json, trace)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const run of backup.runs) {
        const id = idOf(run.id), trace = backup.traces.get(run.id);
        addRun.run(id, projectId, idOf(run.groupId), run.position, idOf(run.revisionId), canonicalJson(run.scenario), run.label, run.inputHash, run.status, run.message, run.createdAt, run.finishedAt,
          run.result && canonicalJson(run.result), run.resultHash, canonicalJson(run.checks.map((check) => ({ ...check, runId: id }))), trace ? Buffer.from(trace) : null);
      }
      if (withPreferences) repository.setPreferences(backup.preferences);
      // Read every branch through the normal checks. A problem here undoes the whole restore.
      for (const branch of backup.branches) repository.readState(projectId, idOf(branch.id));
      return { projectId };
    }).immediate(),
  };
}
