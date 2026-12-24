import { traceRefLabel } from "@systemarch/domain";
import type { ArchitectureDocument, TraceRef } from "@systemarch/domain";
import type { RunSummary } from "@systemarch/local-http";
import { EmptyState } from "../../components/ToolShell.js";
import styles from "../projects/projects.module.css";
import { coverageLabels, coverageState, isStale, latestChecks, linkedVerifications } from "./coverage.js";
import type { ShownCheck } from "./coverage.js";
import type { SimulationProps } from "./SimulationPanel.js";

const labels = { pass: "Pass", fail: "Fail", unknown: "Unknown", incomplete: "Unknown: the run is incomplete", truncated: "Unknown: the run was truncated", stale: "Out of date" };

export function CheckTable({ document, checks, navigate, semanticHash }: { document: ArchitectureDocument; checks: readonly ShownCheck[]; navigate: (ref: TraceRef) => void; semanticHash: string }) {
  return (
    <table className={styles.engineeringTable}>
      <thead><tr><th>Check</th><th>Result</th><th>Observed</th><th>Evidence</th></tr></thead>
      <tbody>{checks.map((check) => {
        const ref: TraceRef = { kind: "artifact", id: check.assertionId }, exists = !!document.semantic.artifacts?.[check.assertionId];
        const stale = isStale(check, semanticHash);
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

export function ChecksPage({ commands: { working }, runs = [], semanticHash, navigate }: SimulationProps) {
  const document = working.state, checks = latestChecks(document, runs);
  const requirements = Object.values(document.semantic.artifacts ?? {}).filter((entry) => entry.kind === "requirement");
  const status = (id: string) => {
    const check = checks.find(({ assertionId }) => assertionId === id);
    return !check ? "unknown" : isStale(check, semanticHash) ? "stale" : check.status;
  };
  return (
    <>
      {checks.length ? <CheckTable document={document} checks={checks} navigate={navigate} semanticHash={semanticHash} /> : <EmptyState icon="check" title="No checks yet">Add a verification under Engineering › Verification, such as “95% of requests finish within 200 ms”.</EmptyState>}
      {requirements.length > 0 && (
        <>
          <h3>Requirements</h3>
          <table className={styles.engineeringTable}>
            <thead><tr><th>Requirement</th><th>Coverage</th><th>Checks</th></tr></thead>
            <tbody>{requirements.map((requirement) => {
              if (requirement.kind !== "requirement") return null;
              const linked = linkedVerifications(document, requirement);
              return (
                <tr key={requirement.id}>
                  <td><button type="button" onClick={() => navigate({ kind: "artifact", id: requirement.id })}>{requirement.title}</button></td>
                  <td>{coverageLabels[coverageState(document, requirement, checks, semanticHash)]}</td>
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
