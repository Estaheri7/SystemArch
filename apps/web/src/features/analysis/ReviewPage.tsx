import { ruleCategories, runReview } from "@systemarch/analysis";
import type { Finding, ReviewRun } from "@systemarch/analysis";
import { useCallback, useEffect, useState } from "react";
import { EmptyState } from "../../components/ToolShell.js";
import { UiIcon } from "../../components/UiIcon.js";
import { errorMessage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import { findingMarks, RefButton } from "./shared.js";
import type { PageProps } from "./shared.js";

const severities = { error: "Error", warning: "Warning", info: "Info" } satisfies Record<Finding["severity"], string>;
const certainties = { invalid: "Contradiction", risk: "Possible problem", unknown: "Not declared" } satisfies Record<Finding["certainty"], string>;

export function FindingList({ findings, graph, navigate }: { findings: readonly Finding[] } & Pick<PageProps, "graph" | "navigate">) {
  return (
    <>
      {findings.length > 300 && <p>Showing the first 300 of {findings.length}. Narrow the filters to see others.</p>}
      {findings.slice(0, 300).map((finding) => (
        <section key={finding.id} className={styles.finding} data-severity={finding.severity}>
          <h3><UiIcon name={finding.severity === "info" ? "info" : "alert"} size={17} /> {finding.message}</h3>
          {finding.suggestion && <p>{finding.suggestion}</p>}
          <small title={`Rule version ${finding.ruleVersion}`}>{severities[finding.severity]} · {certainties[finding.certainty]} · {finding.ruleName}</small>
          <div className={styles.editorActions}>{finding.subjectRefs.map((ref) => <RefButton key={`${ref.kind}:${ref.id}`} graph={graph} target={ref} navigate={navigate} />)}</div>
          {finding.evidenceRefs.length > 0 && (
            <details><summary>Evidence ({finding.evidenceRefs.length})</summary>
              <div className={styles.editorActions}>{finding.evidenceRefs.slice(0, 100).map((ref) => <RefButton key={`${ref.kind}:${ref.id}`} graph={graph} target={ref} navigate={navigate} />)}</div>
            </details>
          )}
        </section>
      ))}
    </>
  );
}

export function ReviewPage({ commands: { working }, graph, semanticHash, navigate, showOverlay }: PageProps) {
  const [run, setRun] = useState<ReviewRun>();
  const [error, setError] = useState("");
  const [filter, setFilter] = useState({ severity: "", category: "", certainty: "", rule: "" });
  const document = working.state;
  const start = useCallback(() => {
    setError("");
    void runReview(document).then(setRun).catch((cause: unknown) => setError(errorMessage(cause)));
  }, [document]);
  // Later model changes mark the result as outdated and wait for the user.
  useEffect(() => { if (!run) start(); }, [run, start]);

  if (!run) return error ? <p role="alert">{error}</p> : <p role="status">Reviewing…</p>;
  const current = run.revisionHash === semanticHash;
  const findings = run.findings.filter(({ severity, category, certainty, ruleId }) =>
    (!filter.category || category === filter.category) &&
    (!filter.severity || severity === filter.severity) && (!filter.certainty || certainty === filter.certainty) && (!filter.rule || ruleId === filter.rule));
  const rules = new Map(run.findings.map(({ ruleId, ruleName }) => [ruleId, ruleName]));
  const picker = (key: keyof typeof filter, label: string, options: readonly (readonly [string, string])[]) => (
    <label>{label}<select value={filter[key]} onChange={(event) => setFilter({ ...filter, [key]: event.target.value })}>
      <option value="">All</option>{options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select></label>
  );
  return (
    <>
      <div className={styles.severityTiles} role="group" aria-label="Show findings by severity">
        {(Object.keys(severities) as Finding["severity"][]).map((name) => <button key={name} type="button" data-severity={name} aria-pressed={filter.severity === name} onClick={() => setFilter({ ...filter, severity: filter.severity === name ? "" : name })}>
          <strong>{run.findings.filter(({ severity }) => severity === name).length}</strong> {{ error: "Errors", warning: "Warnings", info: "Notes" }[name]}
        </button>)}
      </div>
      {run.truncated && <p role="status">Only the first findings are kept.</p>}
      {semanticHash && !current && <p role="alert">The model changed after this review. Review it again to see current findings.</p>}
      <div className={styles.editorActions}>
        <button type="button" className={styles.primaryAction} onClick={start}>Review again</button>
        <button type="button" disabled={!current || !findings.length} onClick={() => showOverlay({
          label: `${findings.length} findings`, workingVersion: working.workingVersion, marks: findingMarks(document, findings),
        })}>Show on canvas</button>
      </div>
      <details className={styles.moreFilters}><summary>More filters</summary><div className={styles.engineeringTwo}>
        {picker("category", "Category", ruleCategories.map((name) => [name, name[0]!.toUpperCase() + name.slice(1)]))}
        {picker("certainty", "Certainty", Object.entries(certainties))}
        {picker("rule", "Rule", [...rules])}
      </div></details>
      {!findings.length && <EmptyState icon="check" title={run.findings.length ? "No findings match" : "Nothing to fix"}>{run.findings.length ? "Change the filters to see the other findings." : `All ${run.rulesRun} rules are satisfied.`}</EmptyState>}
      <FindingList findings={findings} graph={graph} navigate={navigate} />
    </>
  );
}
