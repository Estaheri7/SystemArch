import { randomUUID } from "node:crypto";
import { canonicalJson, createEmptyDocument, duplicateDocument } from "@systemarch/domain";
import type { ArchitectureDocument } from "@systemarch/domain";
import { sniffImage } from "@systemarch/interchange";
import { branchListSchema, preferencesSchema, projectMetadataSchema, projectSchema } from "@systemarch/local-http";
import type { Branch, Preferences, Project, ProjectMetadata } from "@systemarch/local-http";
import type Database from "better-sqlite3";

import { assetRepository } from "./assets.js";
import { revisionRepository } from "./revisions.js";
import { ProjectProblem } from "./project-problem.js";
import { maxStateBytes, workingBranches } from "./working-branches.js";

interface ProjectRow {
  id: string;
  metadata_json: string;
  meta_version: number;
}
export function projectRepository(db: Database.Database, resolve: Parameters<typeof workingBranches>[1], limits: Parameters<typeof workingBranches>[2]) {
  const projects = db.prepare<[], ProjectRow>(
    "SELECT id, metadata_json, meta_version FROM projects ORDER BY id",
  );
  const project = db.prepare<[string], ProjectRow>(
    "SELECT id, metadata_json, meta_version FROM projects WHERE id = ?",
  );
  const branches = db.prepare<[string], Omit<Branch, "dirty">>(
    "SELECT id, project_id AS projectId, name, working_version AS workingVersion, head_revision_id AS headRevisionId FROM branches WHERE project_id = ? ORDER BY name",
  );
  const assets=assetRepository(db);
  const working = workingBranches(db, resolve, limits);
  const revisions = revisionRepository(db, working);
  const addProject = db.prepare("INSERT INTO projects (id, metadata_json, meta_version) VALUES (?, ?, 0)");
  const addMain = db.prepare(`
    INSERT INTO branches (id, project_id, name, working_version, schema_version, semantic_json, presentation_json)
    VALUES (?, ?, 'main', 0, ?, ?, ?)
  `);
  const updateProject = db.prepare(
    "UPDATE projects SET metadata_json = ?, meta_version = meta_version + 1 WHERE id = ? AND meta_version = ?",
  );
  const getPreferences = db.prepare<[], { preferences_json: string }>(
    "SELECT preferences_json FROM local_preferences WHERE singleton = 1",
  );
  const setPreferences = db.prepare("UPDATE local_preferences SET preferences_json = ? WHERE singleton = 1");

  function decode(row: ProjectRow): Project {
    const metadata = projectMetadataSchema.parse(JSON.parse(row.metadata_json));
    return projectSchema.parse({ ...metadata, id: row.id, metaVersion: row.meta_version });
  }

  function get(id: string): Project {
    const row = project.get(id);
    if (!row) throw new ProjectProblem(404, "project_not_found", "This project could not be found.");
    return decode(row);
  }

  function expectVersion(id: string, version: number): Project {
    const current = get(id);
    if (current.metaVersion !== version) {
      throw new ProjectProblem(409, "metadata_conflict", "This project changed. Reload it before trying again.");
    }
    return current;
  }

  function insert(name: string, description: string, document: ArchitectureDocument, id: string = randomUUID()): Project {
    const now = new Date().toISOString();
    const metadata = projectMetadataSchema.parse({ name, description, createdAt: now, updatedAt: now, archived: false });
    const semantic = canonicalJson(document.semantic);
    const presentation = canonicalJson(document.presentation);
    if (Buffer.byteLength(semantic) + Buffer.byteLength(presentation) > maxStateBytes) {
      throw new ProjectProblem(413, "state_too_large", "The new branch would exceed the working state limit.");
    }
    addProject.run(id, canonicalJson(metadata));
    addMain.run(randomUUID(), id, document.schemaVersion, semantic, presentation);
    return { ...metadata, id, metaVersion: 0 };
  }

  function storeAssets(projectId: string, files: ReadonlyMap<string, Uint8Array>) {
    for (const bytes of files.values()) {
      const mime = sniffImage(bytes);
      if (!mime) throw new ProjectProblem(415, "invalid_image", "An image in this file is not supported.");
      assets.put(projectId, mime, Buffer.from(bytes));
    }
  }

  /** Create a project from imported content. Call inside a transaction. */
  function insertImported(input: { id?: string; name: string; description: string; document: ArchitectureDocument; assets: ReadonlyMap<string, Uint8Array> }) {
    const created = insert(input.name, input.description, input.document, input.id);
    storeAssets(created.id, input.assets);
    working.renderCandidate(created.id, input.document, false);
    return created;
  }

  const create = db.transaction((name: string, description: string) =>
    insert(name, description, createEmptyDocument(randomUUID())));
  const change = db.transaction((id: string, version: number, changes: Partial<Pick<ProjectMetadata, "name" | "description" | "archived">>) => {
    const { id: projectId, metaVersion, ...metadata } = expectVersion(id, version);
    const updated = projectMetadataSchema.parse({ ...metadata, ...changes, updatedAt: new Date().toISOString() });
    updateProject.run(canonicalJson(updated), projectId, metaVersion);
    return { ...updated, id: projectId, metaVersion: metaVersion + 1 };
  });
  const duplicate = db.transaction((id: string, version: number, name: string) => {
    const source = expectVersion(id, version);
    const main = branches.all(id).find((branch) => branch.name === "main");
    if (!main) throw new ProjectProblem(500, "missing_main_branch", "The project's main branch is unavailable.");
    const copy=insert(name, source.description, duplicateDocument(working.readState(id, main.id).state, randomUUID));
    db.prepare("INSERT INTO project_assets(project_id,hash) SELECT ?,hash FROM project_assets WHERE project_id=?").run(copy.id,id);
    return copy;
  });
  const writePreferences = db.transaction((preferences: Preferences) => {
    if (!setPreferences.run(canonicalJson(preferences)).changes) {
      throw new ProjectProblem(500, "preferences_unavailable", "Local preferences could not be saved.");
    }
    return preferences;
  });

  return {
    assets,
    revisions,
    working,
    storeAssets,
    insertImported,
    exists: (id: string) => project.get(id) !== undefined,
    transact: <T>(action: () => T): T => db.transaction(action).immediate(),
    list: () => projects.all().map(decode).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)),
    get,
    create: create.immediate,
    change: change.immediate,
    duplicate: duplicate.immediate,
    branches: (id: string) => {
      get(id);
      return branchListSchema.parse(branches.all(id).map((branch) => ({ ...branch, dirty: revisions.isDirty(id, branch.id) })));
    },
    readState: working.readState,
    scopeDeletionPreview: working.scopeDeletionPreview,
    executeCommand: working.execute,
    getPreferences: () => {
      const row = getPreferences.get();
      if (!row) throw new ProjectProblem(500, "preferences_unavailable", "Local preferences could not be read.");
      return preferencesSchema.parse(JSON.parse(row.preferences_json));
    },
    setPreferences: writePreferences.immediate,
  };
}

export type ProjectRepository = ReturnType<typeof projectRepository>;
