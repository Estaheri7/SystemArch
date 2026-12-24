import { ruleCategories, runReview } from "@systemarch/analysis";
import type { Finding, ReviewRun } from "@systemarch/analysis";
import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import { findingMarks, RefButton } from "./shared.js";
import type { PageProps } from "./shared.js";

const certainties = { invalid: "Contradiction", risk: "Possible problem", unknown: "Not declared" } satisfies Record<Finding["certainty"], string>;

export function FindingList({ findings, graph, navigate }: { findings: readonly Finding[] } & Pick<PageProps, "graph" | "navigate">) {
  return (
    <>
      {findings.length > 300 && <p>Showing the first 300 of {findings.length}. Narrow the filters to see others.</p>}
      {findings.slice(0, 300).map((finding) => (
        <section key={finding.id} className={styles.engineeringSection}>
          <h3>{finding.message}</h3>
          <p><strong>{finding.severity}</strong> · {finding.category} · {certainties[finding.certainty]} · {finding.ruleName} (version {finding.ruleVersion})</p>
          {finding.suggestion && <p>{finding.suggestion}</p>}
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
      <h2>Review</h2>
      <p role="status">{run.findings.length} findings from {run.rulesRun} rules on model {run.revisionHash.slice(0, 12)}.{run.truncated ? " Only the first findings are kept." : ""}</p>
      {semanticHash && !current && <p role="alert">The model changed after this review. Run it again to see current findings.</p>}
      <div className={styles.editorActions}>
        <button type="button" className={styles.primaryAction} onClick={start}>Run review</button>
        <button type="button" disabled={!current || !findings.length} onClick={() => showOverlay({
          label: `${findings.length} findings`, workingVersion: working.workingVersion, marks: findingMarks(document, findings),
        })}>Mark on canvas</button>
      </div>
      <div className={styles.engineeringTwo}>
        {picker("severity", "Severity", [["error", "Error"], ["warning", "Warning"], ["info", "Info"]])}
        {picker("category", "Category", ruleCategories.map((name) => [name, name[0]!.toUpperCase() + name.slice(1)]))}
        {picker("certainty", "Certainty", Object.entries(certainties))}
        {picker("rule", "Rule", [...rules])}
      </div>
      <FindingList findings={findings} graph={graph} navigate={navigate} />
    </>
  );
}
