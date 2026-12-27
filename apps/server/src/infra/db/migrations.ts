import { randomUUID } from "node:crypto";
import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import Database from "better-sqlite3";

const applicationId = 0x53594152; // SYAR
const migrations = [
  `
    CREATE TABLE schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE projects (
      id TEXT PRIMARY KEY NOT NULL,
      metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json)),
      meta_version INTEGER NOT NULL CHECK (meta_version >= 0)
    ) STRICT;
    CREATE TABLE branches (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id),
      name TEXT NOT NULL,
      head_revision_id TEXT,
      working_version INTEGER NOT NULL CHECK (working_version >= 0),
      schema_version INTEGER NOT NULL CHECK (schema_version > 0),
      semantic_json TEXT NOT NULL CHECK (json_valid(semantic_json)),
      presentation_json TEXT NOT NULL CHECK (json_valid(presentation_json)),
      UNIQUE (project_id, name)
    ) STRICT;
    CREATE TABLE local_preferences (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      preferences_json TEXT NOT NULL CHECK (json_valid(preferences_json))
    ) STRICT;
    INSERT INTO local_preferences VALUES (1, '{"showArchived":false}');
  `,
  `
    CREATE TABLE command_receipts (
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      command_id TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      outcome TEXT NOT NULL CHECK (json_valid(outcome)),
      working_version INTEGER NOT NULL CHECK (working_version > 0),
      created_at INTEGER NOT NULL,
      PRIMARY KEY (branch_id, command_id),
      UNIQUE (branch_id, working_version)
    ) STRICT;
    CREATE INDEX command_receipts_expiry ON command_receipts(created_at);
    CREATE TABLE undo_entries (
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK (position > 0),
      before_json TEXT NOT NULL CHECK (json_valid(before_json)),
      after_json TEXT NOT NULL CHECK (json_valid(after_json)),
      summary TEXT NOT NULL,
      undone INTEGER NOT NULL CHECK (undone IN (0, 1)),
      PRIMARY KEY (branch_id, position)
    ) STRICT;
  `,
  `
    CREATE TABLE catalog_definitions (
      id TEXT NOT NULL,
      version TEXT NOT NULL,
      hash TEXT NOT NULL CHECK (length(hash) = 64),
      definition_json TEXT NOT NULL CHECK (json_valid(definition_json)),
      PRIMARY KEY (id, version)
    ) STRICT;
  `,
  `
    CREATE TABLE assets (
      hash TEXT PRIMARY KEY NOT NULL CHECK(length(hash)=64),
      mime TEXT NOT NULL CHECK(mime IN ('image/png','image/jpeg','image/webp')),
      size INTEGER NOT NULL CHECK(size BETWEEN 1 AND 10485760),
      bytes BLOB NOT NULL CHECK(length(bytes)=size)
    ) STRICT;
    CREATE TABLE project_assets (
      project_id TEXT NOT NULL REFERENCES projects(id),
      hash TEXT NOT NULL REFERENCES assets(hash),
      PRIMARY KEY(project_id,hash)
    ) STRICT;
  `,
  `
    CREATE TABLE revision_blobs (
      hash TEXT PRIMARY KEY NOT NULL CHECK (length(hash) = 64),
      content TEXT NOT NULL CHECK (json_valid(content))
    ) STRICT;
    CREATE TABLE revisions (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id),
      kind TEXT NOT NULL CHECK (kind IN ('named', 'recovery', 'snapshot', 'merge', 'import')),
      parents_json TEXT NOT NULL CHECK (json_valid(parents_json)),
      schema_version INTEGER NOT NULL CHECK (schema_version > 0),
      semantic_hash TEXT NOT NULL REFERENCES revision_blobs(hash),
      presentation_hash TEXT NOT NULL REFERENCES revision_blobs(hash),
      label TEXT NOT NULL,
      note TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX revisions_by_project ON revisions(project_id, created_at);
  `,
  `
    CREATE TABLE packs (
      pack_id TEXT NOT NULL,
      version TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('definition', 'blueprint', 'visual')),
      hash TEXT NOT NULL CHECK (length(hash) = 64),
      manifest_json TEXT NOT NULL CHECK (json_valid(manifest_json)),
      archive BLOB NOT NULL,
      PRIMARY KEY (pack_id, version)
    ) STRICT;
    CREATE TABLE visuals (
      id TEXT NOT NULL,
      version TEXT NOT NULL,
      hash TEXT NOT NULL CHECK (length(hash) = 64),
      visual_json TEXT NOT NULL CHECK (json_valid(visual_json)),
      PRIMARY KEY (id, version)
    ) STRICT;
    CREATE TABLE visual_icons (
      hash TEXT PRIMARY KEY NOT NULL CHECK (length(hash) = 64),
      mime TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
      bytes BLOB NOT NULL
    ) STRICT;
  `,
  `
    CREATE TABLE simulation_runs (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id),
      group_id TEXT NOT NULL,
      position INTEGER NOT NULL CHECK (position >= 0),
      revision_id TEXT NOT NULL REFERENCES revisions(id),
      scenario_json TEXT NOT NULL CHECK (json_valid(scenario_json)),
      label TEXT NOT NULL,
      input_hash TEXT NOT NULL CHECK (length(input_hash) = 64),
      status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'truncated', 'incomplete', 'failed', 'canceled', 'interrupted')),
      message TEXT NOT NULL,
      created_at TEXT NOT NULL,
      finished_at TEXT,
      result_json TEXT CHECK (result_json IS NULL OR json_valid(result_json)),
      result_hash TEXT CHECK (result_hash IS NULL OR length(result_hash) = 64),
      checks_json TEXT NOT NULL CHECK (json_valid(checks_json)),
      trace BLOB
    ) STRICT;
    CREATE INDEX simulation_runs_by_project ON simulation_runs(project_id, created_at);
  `,
  `
    CREATE TABLE branch_changes (
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      version INTEGER NOT NULL CHECK (version > 0),
      changes_json TEXT CHECK (changes_json IS NULL OR json_valid(changes_json)),
      created_at INTEGER NOT NULL,
      PRIMARY KEY (branch_id, version)
    ) STRICT;
    CREATE TABLE agent_settings (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
    ) STRICT;
    INSERT INTO agent_settings VALUES (1, 0);
    CREATE TABLE agent_grants (
      id TEXT PRIMARY KEY NOT NULL,
      label TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
      mode TEXT NOT NULL CHECK (mode IN ('read', 'review', 'auto')),
      generation INTEGER NOT NULL CHECK (generation > 0),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER,
      last_used_at INTEGER
    ) STRICT;
    CREATE TABLE agent_grant_contexts (
      grant_id TEXT NOT NULL REFERENCES agent_grants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      PRIMARY KEY (grant_id, branch_id)
    ) STRICT;
    CREATE TABLE agent_proposals (
      id TEXT PRIMARY KEY NOT NULL,
      grant_id TEXT NOT NULL REFERENCES agent_grants(id) ON DELETE CASCADE,
      generation INTEGER NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      base_version INTEGER NOT NULL CHECK (base_version >= 0),
      client_request_id TEXT NOT NULL,
      request_hash TEXT NOT NULL CHECK (length(request_hash) = 64),
      state TEXT NOT NULL CHECK (state IN ('pending_review', 'eligible_auto', 'approved', 'denied', 'applied')),
      bytes INTEGER NOT NULL CHECK (bytes >= 0),
      operations_json TEXT NOT NULL CHECK (json_valid(operations_json)),
      summary_json TEXT NOT NULL CHECK (json_valid(summary_json)),
      digest TEXT NOT NULL CHECK (length(digest) = 64),
      policy TEXT NOT NULL,
      reason TEXT,
      decision_note TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      decided_at INTEGER,
      idempotency_key TEXT,
      receipt_json TEXT CHECK (receipt_json IS NULL OR json_valid(receipt_json)),
      -- The large values come last, so that lists never read them.
      aliases_json TEXT NOT NULL CHECK (json_valid(aliases_json)),
      commands_json TEXT NOT NULL CHECK (json_valid(commands_json)),
      diff_json TEXT NOT NULL CHECK (json_valid(diff_json)),
      UNIQUE (grant_id, client_request_id),
      UNIQUE (grant_id, idempotency_key)
    ) STRICT;
    CREATE INDEX agent_proposals_by_branch ON agent_proposals(branch_id, created_at);
    CREATE INDEX agent_proposals_by_age ON agent_proposals(created_at, id, bytes, state, expires_at);
    CREATE INDEX agent_proposals_by_expiry ON agent_proposals(expires_at, state, grant_id, branch_id, base_version);
    CREATE TABLE agent_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      event TEXT NOT NULL,
      outcome TEXT NOT NULL,
      grant_id TEXT,
      grant_label TEXT,
      project_id TEXT,
      branch_id TEXT,
      proposal_id TEXT,
      detail TEXT NOT NULL
    ) STRICT;
  `,
  `
    CREATE TABLE import_jobs (
      id TEXT PRIMARY KEY NOT NULL,
      grant_id TEXT NOT NULL REFERENCES agent_grants(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      state TEXT NOT NULL CHECK (state IN ('waiting', 'running', 'review', 'kept', 'discarded', 'failed')),
      stage TEXT,
      note TEXT NOT NULL,
      source_json TEXT NOT NULL CHECK (json_valid(source_json)),
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      finished_at INTEGER
    ) STRICT;
    CREATE INDEX import_jobs_by_grant ON import_jobs(grant_id, state);
    CREATE INDEX import_jobs_by_branch ON import_jobs(branch_id, state);
  `,
];

function checkDatabase(db: Database.Database) {
  const violations = db.pragma("foreign_key_check");
  if (db.pragma("quick_check", { simple: true }) !== "ok" || !Array.isArray(violations) || violations.length > 0) {
    throw new Error("SQLite integrity check failed.");
  }
}

async function backupBeforeUpgrade(file: string, directory: string, version: number) {
  const backups = join(directory, "backups");
  await mkdir(backups, { recursive: true, mode: 0o700 });
  const base = `before-v${version + 1}-${randomUUID()}`;
  const temporary = join(backups, `${base}.partial.sqlite`);
  const source = new Database(file, { readonly: true, fileMustExist: true });
  try {
    source.pragma("foreign_keys = ON");
    await source.backup(temporary);
  } finally {
    source.close();
  }
  await rename(temporary, join(backups, `${base}.sqlite`));
}

export async function migrateDatabase(db: Database.Database, file: string, directory: string) {
  // Hold the writer reservation across the backup so it includes the final
  // committed data before migration. The separate backup connection only reads.
  db.exec("BEGIN IMMEDIATE");
  try {
    const version = db.pragma("user_version", { simple: true });
    const identity = db.pragma("application_id", { simple: true });
    if (typeof version !== "number" || version < 0 || version > migrations.length) {
      throw new Error("Unsupported SQLite schema version.");
    }
    if (version === 0) {
      if (identity !== 0 || db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get()) {
        throw new Error("Refusing to initialize an unrecognized SQLite database.");
      }
    } else {
      if (identity !== applicationId) throw new Error("Unrecognized SQLite application ID.");
      const applied = db.prepare<[], { version: number }>(
        "SELECT version FROM schema_migrations ORDER BY version",
      ).all();
      if (applied.length !== version || applied.some((entry, index) => entry.version !== index + 1)) {
        throw new Error("SQLite migration ledger does not match the schema version.");
      }
    }

    checkDatabase(db);
    if (version > 0 && version < migrations.length) await backupBeforeUpgrade(file, directory, version);

    const record = (nextVersion: number) => db.prepare(
      "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)",
    ).run(nextVersion, new Date().toISOString());
    for (const [index, migration] of migrations.entries()) {
      if (index < version) continue;
      db.exec(migration);
      record(index + 1);
      db.pragma(`user_version = ${index + 1}`);
    }
    if (version === 0) db.pragma(`application_id = ${applicationId}`);
    if (version < migrations.length) checkDatabase(db);
    db.exec("COMMIT");
  } catch (error) {
    if (db.inTransaction) db.exec("ROLLBACK");
    throw error;
  }
}
