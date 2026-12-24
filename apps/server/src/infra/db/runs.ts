import { gunzipSync } from "node:zlib";
import { canonicalJson, scenarioSchema, verificationResultSchema } from "@systemarch/domain";
import type { LoadScenario } from "@systemarch/domain";
import { runSummarySchema, runTraceSchema } from "@systemarch/local-http";
import type { RunDetail, RunStatus, RunSummary } from "@systemarch/local-http";
import { simulationResultSchema } from "@systemarch/simulation";
import type Database from "better-sqlite3";
import { z } from "zod";
import { ProjectProblem } from "./project-problem.js";

export const maxRuns = 500;
interface RunRow {
  id: string; project_id: string; group_id: string; position: number; revision_id: string; revision_label: string; semantic_hash: string;
  scenario_json: string; label: string; input_hash: string; status: string; message: string; created_at: string; finished_at: string | null;
  result_json: string | null; result_hash: string | null; checks_json: string;
}
const checksSchema = z.array(verificationResultSchema);

export function runRepository(db: Database.Database) {
  const select = `SELECT simulation_runs.id, simulation_runs.project_id, group_id, position, revision_id, revisions.label AS revision_label, revisions.semantic_hash,
    scenario_json, simulation_runs.label, input_hash, status, message, simulation_runs.created_at, finished_at, result_json, result_hash, checks_json
    FROM simulation_runs JOIN revisions ON revisions.id = revision_id`;
  const all = db.prepare<[string], RunRow>(`${select} WHERE simulation_runs.project_id = ? ORDER BY simulation_runs.created_at DESC, position`);
  const one = db.prepare<[string, string], RunRow>(`${select} WHERE simulation_runs.project_id = ? AND simulation_runs.id = ?`);
  const insert = db.prepare(`
    INSERT INTO simulation_runs (id, project_id, group_id, position, revision_id, scenario_json, label, input_hash, status, message, created_at, checks_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', '', ?, '[]')
  `);
  // A finished run never changes again.
  const finish = db.prepare(`
    UPDATE simulation_runs SET status = ?, message = ?, finished_at = ?, result_json = ?, result_hash = ?, checks_json = ?, trace = ?
    WHERE id = ? AND status IN ('queued', 'running')
  `);

  function summary(row: RunRow): RunSummary {
    const scenario = scenarioSchema.parse(JSON.parse(row.scenario_json));
    return runSummarySchema.parse({
      id: row.id, projectId: row.project_id, groupId: row.group_id, position: row.position, revisionId: row.revision_id, revisionLabel: row.revision_label,
      semanticHash: row.semantic_hash, scenarioId: scenario.id, scenarioName: scenario.name, scenarioVersion: scenario.version, label: row.label,
      status: row.status, message: row.message, createdAt: row.created_at, finishedAt: row.finished_at, inputHash: row.input_hash, resultHash: row.result_hash,
      checks: checksSchema.parse(JSON.parse(row.checks_json)),
    });
  }
  function require(projectId: string, id: string) {
    const row = one.get(projectId, id);
    if (!row) throw new ProjectProblem(404, "run_not_found", "This run could not be found.");
    return row;
  }

  return {
    list: (projectId: string) => all.all(projectId).map(summary),
    read(projectId: string, id: string): RunDetail {
      const row = require(projectId, id);
      return {
        ...summary(row), scenario: scenarioSchema.parse(JSON.parse(row.scenario_json)),
        result: row.result_json === null ? null : simulationResultSchema.parse(JSON.parse(row.result_json)),
      };
    },
    trace(projectId: string, id: string) {
      require(projectId, id);
      const stored = db.prepare<[string], { trace: Buffer | null }>("SELECT trace FROM simulation_runs WHERE id = ?").get(id)?.trace;
      return stored ? runTraceSchema.parse(JSON.parse(gunzipSync(stored).toString("utf8"))) : [];
    },
    count: (projectId: string) => db.prepare<[string], { count: number }>("SELECT count(*) AS count FROM simulation_runs WHERE project_id = ?").get(projectId)!.count,
    add: (run: { id: string; projectId: string; groupId: string; position: number; revisionId: string; scenario: LoadScenario; label: string; inputHash: string }, createdAt: string) =>
      insert.run(run.id, run.projectId, run.groupId, run.position, run.revisionId, canonicalJson(run.scenario), run.label, run.inputHash, createdAt),
    begin: (id: string) => db.prepare("UPDATE simulation_runs SET status = 'running' WHERE id = ? AND status = 'queued'").run(id).changes > 0,
    finish: (id: string, status: RunStatus, message: string, output?: { result: string; resultHash: string; trace: Uint8Array; checks: z.infer<typeof checksSchema> }) =>
      finish.run(status, message, new Date().toISOString(), output?.result ?? null, output?.resultHash ?? null, canonicalJson(output?.checks ?? []), output ? Buffer.from(output.trace) : null, id),
    /** Runs do not survive a stopped server. */
    interrupt: () => db.prepare("UPDATE simulation_runs SET status = 'interrupted', message = 'The server stopped before this run finished.', finished_at = ? WHERE status IN ('queued', 'running')").run(new Date().toISOString()),
    remove(projectId: string, id: string) {
      if (["queued", "running"].includes(require(projectId, id).status)) throw new ProjectProblem(409, "run_active", "Cancel this run before deleting it.");
      db.prepare("DELETE FROM simulation_runs WHERE id = ?").run(id);
    },
  };
}
export type RunRepository = ReturnType<typeof runRepository>;
