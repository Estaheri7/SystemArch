import { requirementCoverage } from "@systemarch/domain";
import type { ArchitectureDocument, Artifact } from "@systemarch/domain";
import type { RunSummary } from "@systemarch/local-http";
import { evaluate, verifications } from "@systemarch/simulation";
import type { Check } from "@systemarch/simulation";
import { useEffect, useMemo, useState } from "react";
import { useSemanticHash } from "../analysis/shared.js";
import { errorMessage } from "../projects/api.js";
import { readRuns } from "./api.js";

export type ShownCheck = Omit<Check, "status"> & { status: Check["status"] | "stale"; sourceHash?: string };
type Requirement = Extract<Artifact, { kind: "requirement" }>;

/** Newest result per check. Model checks use the open model; run checks use saved runs only. */
export function latestChecks(document: ArchitectureDocument, runs: readonly RunSummary[]): ShownCheck[] {
  return verifications(document).map((assertion) => assertion.body.mode === "dynamic"
    ? runs.flatMap(({ checks }) => checks).find((check) => check.assertionId === assertion.id && check.status !== "unknown") ?? evaluate(document, assertion)
    : evaluate(document, assertion));
}

export const isStale = (check: ShownCheck, semanticHash: string) => check.status === "stale" || check.sourceHash !== undefined && check.sourceHash !== semanticHash;

/** The verifications of a requirement or of any of its criteria. */
export function linkedVerifications(document: ArchitectureDocument, requirement: Requirement) {
  const covered = new Set([requirement.id, ...requirement.body.criteria.map(({ id }) => id)]);
  return verifications(document).filter(({ body }) => body.requirements.some(({ id }) => covered.has(id)));
}

export const coverageLabels = { missing: "Missing", covered: "Covered", failed: "Check fails", stale: "Out of date", verified: "Verified" };
export type CoverageState = keyof typeof coverageLabels;

/** A link in the design only covers a requirement. It is verified once passing checks for the current model reach every criterion. */
export function coverageState(document: ArchitectureDocument, requirement: Requirement, checks: readonly ShownCheck[], semanticHash: string): CoverageState {
  const linked = linkedVerifications(document, requirement);
  if (!linked.length) return requirementCoverage(document, requirement).status;
  const results = linked.map(({ id }) => {
    const check = checks.find(({ assertionId }) => assertionId === id);
    return !check ? "unknown" : isStale(check, semanticHash) ? "stale" : check.status;
  });
  if (results.includes("fail")) return "failed";
  const reached = new Set(linked.flatMap(({ body }) => body.requirements.map(({ id }) => id)));
  const complete = reached.has(requirement.id) || requirement.body.criteria.length > 0 && requirement.body.criteria.every(({ id }) => reached.has(id));
  if (!complete || !results.every((result) => result === "pass" || result === "stale")) return "covered";
  return results.includes("stale") ? "stale" : "verified";
}

/** Coverage of every requirement, from the open model and the saved runs of the project. */
export function useCoverage(projectId: string, document: ArchitectureDocument) {
  const [runs, setRuns] = useState<RunSummary[]>(), [problem, setProblem] = useState(""), semanticHash = useSemanticHash(document);
  useEffect(() => {
    const controller = new AbortController();
    void readRuns(projectId, controller.signal).then(setRuns).catch((error: unknown) => { if (!controller.signal.aborted) setProblem(errorMessage(error)); });
    return () => controller.abort();
  }, [projectId]);
  const states = useMemo(() => {
    const checks = latestChecks(document, runs ?? []);
    return new Map(Object.values(document.semantic.artifacts ?? {}).flatMap((artifact) => artifact.kind === "requirement" ? [[artifact.id, coverageState(document, artifact, checks, semanticHash)] as const] : []));
  }, [document, runs, semanticHash]);
  // Until the runs and the hash are known, an old result could look current or be missing.
  return { states: runs && semanticHash || problem ? states : undefined, problem };
}
