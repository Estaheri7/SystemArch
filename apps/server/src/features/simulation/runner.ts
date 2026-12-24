import { randomUUID } from "node:crypto";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { canonicalJson, scenarioSchema, verificationResultSchema } from "@systemarch/domain";
import type { ArchitectureDocument, LoadScenario } from "@systemarch/domain";
import type { RunStatus, StartRun } from "@systemarch/local-http";
import { compileScenario, evaluate, simulationResultSchema, verifications, withParameter } from "@systemarch/simulation";
import type { Plan } from "@systemarch/simulation";
import type { ProjectRepository } from "../../infra/db/projects.js";
import { ProjectProblem } from "../../infra/db/project-problem.js";
import { digest } from "../../infra/db/revisions.js";
import { maxRuns } from "../../infra/db/runs.js";
import type { RunRepository } from "../../infra/db/runs.js";
import type { WorkerOutput } from "../../workers/simulation.js";

const maxQueuedGroups = 8;
const wallClockMs = 60_000;
// The worker is TypeScript in development and JavaScript after a build, like this file.
const workerFile = new URL(`../../workers/simulation${extname(fileURLToPath(import.meta.url))}`, import.meta.url);

interface Job { id: string; projectId: string; groupId: string; plan: Plan; scenario: LoadScenario; document: ArchitectureDocument; sourceHash: string }

/** Runs one simulation at a time, away from the thread that answers requests. */
export function simulationRunner(repository: ProjectRepository, runs: RunRepository) {
  const queue: Job[] = [];
  let active: { job: Job; stop: (status: RunStatus, message: string) => void } | undefined;
  let closed = false;
  runs.interrupt();

  function checks({ document, scenario, sourceHash, id }: Job, resultJson: string) {
    const result = simulationResultSchema.parse(JSON.parse(resultJson));
    return verifications(document).map((assertion) => {
      const check = evaluate(document, assertion, { scenario, result });
      return verificationResultSchema.parse({
        ...check, id: randomUUID(), runId: id, sourceHash, assertionHash: digest(canonicalJson(assertion)),
        complete: check.status === "pass" || check.status === "fail", evaluatedAt: Date.now(),
      });
    });
  }

  function next() {
    if (active || closed) return;
    const job = queue.shift();
    if (!job) return;
    if (!runs.begin(job.id)) { next(); return; }
    const worker = new Worker(workerFile, { workerData: job.plan, resourceLimits: { maxOldGenerationSizeMb: 1_024 } });
    let settled = false;
    const settle = (save: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      active = undefined;
      void worker.terminate();
      try { save(); } catch {
        try { runs.finish(job.id, "failed", "The result could not be saved."); } catch { console.error("A simulation result could not be saved. The run will be marked as interrupted at the next start."); }
      }
      next();
    };
    const stop = (status: RunStatus, message: string) => settle(() => runs.finish(job.id, status, message));
    const timer = setTimeout(() => stop("incomplete", `Stopped after ${wallClockMs / 1_000} seconds. Use fewer requests or a shorter duration.`), wallClockMs);
    active = { job, stop };
    worker.once("message", (output: WorkerOutput) => settle(() => {
      const { status, reason = "" } = simulationResultSchema.parse(JSON.parse(output.result));
      runs.finish(job.id, status, reason, { ...output, checks: checks(job, output.result) });
    }));
    worker.once("error", () => stop("failed", "The simulation stopped because of an internal error."));
    worker.once("exit", () => stop("failed", "The simulation ended without a result."));
  }

  function start(projectId: string, request: StartRun) {
    repository.get(projectId);
    const waiting = new Set(queue.map(({ groupId }) => groupId).filter((id) => id !== active?.job.groupId));
    if (waiting.size >= maxQueuedGroups) throw new ProjectProblem(429, "queue_full", `Up to ${maxQueuedGroups} simulations can wait. Try again when one finishes.`);
    const { source, sweep } = request, { revisions } = repository;
    const jobs = repository.transact(() => {
      const document = source.kind === "revision" ? revisions.read(projectId, source.revisionId).state : repository.readState(projectId, source.branchId).state;
      if (source.kind === "branch" && repository.readState(projectId, source.branchId).workingVersion !== source.expectedWorkingVersion) {
        throw new ProjectProblem(409, "working_version_conflict", "The branch changed. Load the latest version before running a simulation.");
      }
      const scenario = (request.scenarioRevisionId ? revisions.read(projectId, request.scenarioRevisionId).state : document).semantic.scenarios?.[request.scenarioId];
      if (scenario?.kind !== "load") throw new ProjectProblem(422, "scenario_missing", "Choose a load scenario from this model.");
      const variants = (sweep?.values ?? [undefined]).map((value) => {
        const parsed = scenarioSchema.safeParse(sweep && value !== undefined ? withParameter(scenario, sweep.path, value) : scenario);
        const label = sweep && value !== undefined ? `${sweep.label} = ${value}` : "";
        if (!parsed.success || parsed.data.kind !== "load") throw new ProjectProblem(422, "invalid_variant", `This value is not allowed: ${label}.`);
        const { plan, diagnostics } = compileScenario(document, parsed.data);
        if (!plan) {
          const errors = diagnostics.filter(({ severity }) => severity === "error").map(({ message }) => message);
          throw new ProjectProblem(422, "scenario_blocked", `${label ? `${label}: ` : ""}${errors.slice(0, 5).join(" ")}`);
        }
        return { scenario: parsed.data, plan, label };
      });
      if (runs.count(projectId) + variants.length > maxRuns) throw new ProjectProblem(409, "run_limit", `A project keeps up to ${maxRuns} runs. Delete some first.`);
      const revision = source.kind === "revision" ? revisions.read(projectId, source.revisionId).revision : revisions.pin(projectId, source.branchId, `Simulated “${scenario.name}”`.slice(0, 256));
      const groupId = randomUUID(), createdAt = new Date().toISOString();
      return variants.map(({ scenario: variant, plan, label }, position): Job => {
        const job: Job = { id: randomUUID(), projectId, groupId, plan, scenario: variant, document, sourceHash: revision.semanticHash };
        const inputHash = digest(canonicalJson({ plan, scenario: variant, semanticHash: revision.semanticHash }));
        runs.add({ id: job.id, projectId, groupId, position, revisionId: revision.id, scenario: variant, label, inputHash }, createdAt);
        return job;
      });
    });
    queue.push(...jobs);
    next();
    return jobs.map(({ id }) => runs.read(projectId, id)).map(({ scenario: _scenario, result: _result, ...summary }) => summary);
  }

  return {
    start,
    cancel(projectId: string, id: string) {
      runs.read(projectId, id);
      if (active?.job.id === id) active.stop("canceled", "Canceled while running.");
      const index = queue.findIndex((job) => job.id === id);
      if (index >= 0) {
        queue.splice(index, 1);
        runs.finish(id, "canceled", "Canceled before it started.");
      }
      return runs.read(projectId, id);
    },
    close() {
      closed = true;
      active?.stop("interrupted", "The server stopped before this run finished.");
      runs.interrupt();
    },
  };
}
