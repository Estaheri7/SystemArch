import { ruleCategories, runReview } from "@systemarch/analysis";
import type { Finding, ReviewRun } from "@systemarch/analysis";
import { useCallback, useEffect, useState } from "react";
import { EmptyState } from "../../components/ToolShell.js";
import { UiIcon } from "../../components/UiIcon.js";
import { errorMessage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import { findingMarks, RefButton } from "./shared.js";
import { FindingDetail } from "./FindingDetail.js";
import type { PageProps } from "./shared.js";

export const severities = { error: "Error", warning: "Warning", info: "Info" } satisfies Record<Finding["severity"], string>;
export const certainties = { invalid: "Contradiction", risk: "Possible problem", unknown: "Not declared" } satisfies Record<Finding["certainty"], string>;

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

const counted = { error: "Errors", warning: "Warnings", info: "Notes" } satisfies Record<Finding["severity"], string>;

export function ReviewPage({ commands: { working }, graph, semanticHash, navigate, showOverlay }: PageProps) {
  const [run, setRun] = useState<ReviewRun>();
  const [error, setError] = useState("");
  const [filter, setFilter] = useState({ severity: "", category: "", certainty: "", rule: "" });
  const [query, setQuery] = useState(""), [picked, setPicked] = useState("");
  const document = working.state;
  const start = useCallback(() => {
    setError("");
    void runReview(document).then(setRun).catch((cause: unknown) => setError(errorMessage(cause)));
  }, [document]);
  // Later model changes mark the result as outdated and wait for the user.
  useEffect(() => { if (!run) start(); }, [run, start]);

  if (!run) return error ? <p role="alert">{error}</p> : <p role="status">Reviewing…</p>;
  const current = run.revisionHash === semanticHash;
  const words = query.trim().toLowerCase();
  const findings = run.findings.filter(({ severity, category, certainty, ruleId, ruleName, message }) =>
    (!filter.category || category === filter.category) &&
    (!filter.severity || severity === filter.severity) && (!filter.certainty || certainty === filter.certainty) && (!filter.rule || ruleId === filter.rule) &&
    (!words || `${message} ${ruleName}`.toLowerCase().includes(words)));
  const shown = findings.slice(0, 300), selected = shown.find(({ id }) => id === picked) ?? shown[0];
  const rules = new Map(run.findings.map(({ ruleId, ruleName }) => [ruleId, ruleName]));
  const picker = (key: keyof typeof filter, label: string, options: readonly (readonly [string, string])[]) => (
    <label>{label}<select value={filter[key]} onChange={(event) => setFilter({ ...filter, [key]: event.target.value })}>
      <option value="">All</option>{options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select></label>
  );
  return (
    <>
      <div className={styles.countBar}>
        <div role="group" aria-label="Show findings by severity">
          <button type="button" aria-pressed={!filter.severity} onClick={() => setFilter({ ...filter, severity: "" })}><strong>{run.findings.length}</strong> All</button>
          {(Object.keys(severities) as Finding["severity"][]).map((name) => <button key={name} type="button" data-severity={name} aria-pressed={filter.severity === name} onClick={() => setFilter({ ...filter, severity: filter.severity === name ? "" : name })}>
            <strong>{run.findings.filter(({ severity }) => severity === name).length}</strong> {counted[name]}
          </button>)}
        </div>
        <button type="button" disabled={!current || !findings.length} onClick={() => showOverlay({
          label: `${findings.length} findings`, workingVersion: working.workingVersion, marks: findingMarks(document, findings),
        })}>Show on canvas</button>
        <button type="button" className={styles.primaryAction} onClick={start}>Review again</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {run.truncated && <p role="status">Only the first findings are kept.</p>}
      {semanticHash && !current && <p role="alert">The model changed after this review. Review it again to see current findings.</p>}
      {!run.findings.length ? <EmptyState icon="check" title="Nothing to fix">All {run.rulesRun} rules are satisfied.</EmptyState> : <div className={styles.reviewSplit}>
        <section className={styles.findingPane} aria-label="Findings">
          <input type="search" aria-label="Find a finding" placeholder="Find a finding" value={query} onChange={(event) => setQuery(event.target.value)} />
          <details className={styles.moreFilters}><summary>More filters</summary><div>
            {picker("category", "Category", ruleCategories.map((name) => [name, name[0]!.toUpperCase() + name.slice(1)]))}
            {picker("certainty", "Certainty", Object.entries(certainties))}
            {picker("rule", "Rule", [...rules])}
          </div></details>
          {findings.length > shown.length && <p>Showing the first {shown.length} of {findings.length}. Narrow the filters to see others.</p>}
          {!shown.length && <p role="status">No findings match. Change the filters to see the other findings.</p>}
          <ul className={styles.findingRows}>
            {shown.map((finding) => <li key={finding.id}><button type="button" data-severity={finding.severity} aria-pressed={finding === selected} onClick={() => setPicked(finding.id)}>
              <span>{finding.message}</span><small>{severities[finding.severity]} · {finding.ruleName}</small>
            </button></li>)}
          </ul>
        </section>
        {selected && <FindingDetail key={selected.id} finding={selected} document={document} graph={graph} navigate={navigate} />}
      </div>}
    </>
  );
}
