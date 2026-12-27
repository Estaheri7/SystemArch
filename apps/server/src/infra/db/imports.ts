import type { ImportStage, ImportState } from "@systemarch/local-http";
import type Database from "better-sqlite3";

export interface ImportRow {
  id: string; grant_id: string; project_id: string; branch_id: string; state: ImportState; stage: ImportStage | null; note: string;
  source_json: string; created_at: number; started_at: number | null; finished_at: number | null;
}

const open = "state IN ('waiting', 'running', 'review')";

/** Import jobs. Like connections and proposals, they are not part of a project, a revision or an export. */
export function importRepository(db: Database.Database) {
  return {
    add(row: Pick<ImportRow, "id" | "grant_id" | "project_id" | "branch_id" | "source_json" | "created_at">) {
      db.prepare("INSERT INTO import_jobs (id, grant_id, project_id, branch_id, state, note, source_json, created_at) VALUES (@id, @grant_id, @project_id, @branch_id, 'waiting', '', @source_json, @created_at)").run(row);
    },
    get: (id: string) => db.prepare<[string], ImportRow>("SELECT * FROM import_jobs WHERE id = ?").get(id),
    openForGrant: (grantId: string) => db.prepare<[string], ImportRow>(`SELECT * FROM import_jobs WHERE grant_id = ? AND ${open}`).get(grantId),
    openForBranch: (branchId: string) => db.prepare<[string], ImportRow>(`SELECT * FROM import_jobs WHERE branch_id = ? AND ${open}`).get(branchId),
    /** Every open job, then the latest closed ones. */
    list: () => db.prepare<[], ImportRow>(`SELECT * FROM import_jobs ORDER BY ${open} DESC, created_at DESC, id LIMIT 20`).all(),
    update(id: string, values: Partial<Pick<ImportRow, "state" | "stage" | "note" | "started_at" | "finished_at">>) {
      const columns = Object.keys(values);
      db.prepare(`UPDATE import_jobs SET ${columns.map((name) => `${name} = @${name}`).join(", ")} WHERE id = @id`).run({ ...values, id });
    },
  };
}
export type ImportRepository = ReturnType<typeof importRepository>;
