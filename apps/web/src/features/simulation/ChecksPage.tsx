import { traceRefLabel } from "@systemarch/domain";
import type { ArchitectureDocument, TraceRef } from "@systemarch/domain";
import type { RunSummary } from "@systemarch/local-http";
import { evaluate, verifications } from "@systemarch/simulation";
import type { Check } from "@systemarch/simulation";
import styles from "../projects/projects.module.css";
import type { SimulationProps } from "./SimulationPanel.js";

const labels = { pass: "Pass", fail: "Fail", unknown: "Unknown", incomplete: "Unknown: the run is incomplete", truncated: "Unknown: the run was truncated", stale: "Out of date" };
type Shown = Omit<Check, "status"> & { status: keyof typeof labels; sourceHash?: string };

export function CheckTable({ document, checks, navigate, semanticHash }: { document: ArchitectureDocument; checks: readonly Shown[]; navigate: (ref: TraceRef) => void; semanticHash: string }) {
  return (
    <table className={styles.engineeringTable}>
      <thead><tr><th>Check</th><th>Result</th><th>Observed</th><th>Evidence</th></tr></thead>
      <tbody>{checks.map((check) => {
        const ref: TraceRef = { kind: "artifact", id: check.assertionId }, exists = !!document.semantic.artifacts?.[check.assertionId];
        const stale = check.sourceHash !== undefined && check.sourceHash !== semanticHash;
        return (
          <tr key={check.assertionId}>
            <td>{exists ? <button type="button" onClick={() => navigate(ref)}>{traceRefLabel(document, ref)}</button> : "Removed check"}</td>
            <td>{stale ? `Out of date (was: ${labels[check.status].toLowerCase()})` : labels[check.status]}</td>
            <td>{check.observed ? `${check.observed.value.toLocaleString(undefined, { maximumFractionDigits: 3 })} ${check.observed.unit}` : "None"}</td>
            <td>{check.evidence.map(({ description }) => description).join(" ")}</td>
          </tr>
        );
      })}</tbody>
    </table>
  );
}

/** Newest result per check. Model checks use the open model; run checks use saved runs only. */
function latest(document: ArchitectureDocument, runs: readonly RunSummary[]): Shown[] {
  return verifications(document).map((assertion) => assertion.body.mode === "dynamic"
    ? runs.flatMap(({ checks }) => checks).find((check) => check.assertionId === assertion.id && check.status !== "unknown") ?? evaluate(document, assertion)
    : evaluate(document, assertion));
}

export function ChecksPage({ commands: { working }, runs = [], semanticHash, navigate }: SimulationProps) {
  const document = working.state, checks = latest(document, runs);
  const requirements = Object.values(document.semantic.artifacts ?? {}).filter((entry) => entry.kind === "requirement");
  const status = (id: string) => {
    const check = checks.find(({ assertionId }) => assertionId === id);
    return !check ? "unknown" : check.sourceHash !== undefined && check.sourceHash !== semanticHash ? "stale" : check.status;
  };
  return (
    <>
      <h2>Checks</h2>
      <p>Checks come from verifications under Engineering. A check passes only with complete evidence for the current model.</p>
      {checks.length ? <CheckTable document={document} checks={checks} navigate={navigate} semanticHash={semanticHash} /> : <p>No verifications yet.</p>}
      {requirements.length > 0 && (
        <>
          <h3>Requirements</h3>
          <table className={styles.engineeringTable}>
            <thead><tr><th>Requirement</th><th>Result</th><th>Checks</th></tr></thead>
            <tbody>{requirements.map((requirement) => {
              if (requirement.kind !== "requirement") return null;
              const covered = new Set([requirement.id, ...requirement.body.criteria.map(({ id }) => id)]);
              const linked = verifications(document).filter(({ body }) => body.requirements.some(({ id }) => covered.has(id)));
              const results = linked.map(({ id }) => status(id));
              return (
                <tr key={requirement.id}>
                  <td><button type="button" onClick={() => navigate({ kind: "artifact", id: requirement.id })}>{requirement.title}</button></td>
                  <td>{!results.length ? "Not verified" : results.includes("fail") ? "Fail" : results.every((entry) => entry === "pass") ? "Every linked check passes" : "Not fully verified"}</td>
                  <td>{linked.map(({ title, id }) => `${title}: ${labels[status(id)].toLowerCase()}`).join("; ")}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </>
      )}
    </>
  );
}
