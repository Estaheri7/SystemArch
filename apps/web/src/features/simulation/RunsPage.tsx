import { diffTrees } from "@systemarch/domain";
import { isFinished } from "@systemarch/local-http";
import type { Branch, RunDetail, RunStatus, RunSummary } from "@systemarch/local-http";
import { comparable, compareResults } from "@systemarch/simulation";
import type { ResourceMetrics, SimulationResult } from "@systemarch/simulation";
import { useEffect, useState } from "react";
import { readHistory } from "../history/api.js";
import { errorMessage, projectPage } from "../projects/api.js";
import { EmptyState } from "../../components/ToolShell.js";
import styles from "../projects/projects.module.css";
import { cancelRun, deleteRun, readRun, startRun } from "./api.js";
import { CheckTable } from "./ChecksPage.js";
import { Replay } from "./Replay.js";
import type { SimulationProps } from "./SimulationPanel.js";

export const statusLabels = {
  queued: "Waiting", running: "Running", completed: "Completed", truncated: "Truncated: not a full result", incomplete: "Incomplete", failed: "Failed", canceled: "Canceled", interrupted: "Interrupted",
} satisfies Record<RunStatus, string>;
export const milliseconds = (us: number | undefined) => us === undefined ? "None" : `${(us / 1_000).toLocaleString(undefined, { maximumFractionDigits: 3 })} ms`;
const number = (value: number | null) => value === null ? "None" : value.toLocaleString(undefined, { maximumFractionDigits: 3 });

export function RunsPage(props: SimulationProps & { selected: string | undefined; select: (id: string | undefined) => void }) {
  const { project, runs, setRuns, semanticHash, selected, select } = props;
  const [picked, setPicked] = useState<string[]>([]);
  const [comparing, setComparing] = useState<string[]>();
  const [error, setError] = useState("");
  const act = (action: () => Promise<unknown>) => { setError(""); void action().catch((cause: unknown) => setError(errorMessage(cause))); };
  if (!runs) return <p role="status">Loading runs…</p>;
  const run = runs.find(({ id }) => id === selected);
  const title = (entry: RunSummary) => `${entry.scenarioName}${entry.label ? ` · ${entry.label}` : ""}`;
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {!runs.length && <EmptyState icon="play" title="No runs yet">Open a scenario that sends many requests, then press Run.</EmptyState>}
      {runs.length > 0 && (
        <table className={`${styles.engineeringTable} ${styles.runTable}`}>
          <thead><tr><th>Compare</th><th>Run</th><th>Status</th><th>Revision</th><th>Started</th><th></th></tr></thead>
          <tbody>{runs.map((entry) => (
            <tr key={entry.id}>
              <td><input type="checkbox" aria-label={`Compare ${title(entry)}`} disabled={!entry.resultHash} checked={picked.includes(entry.id)} onChange={(event) => setPicked(event.target.checked ? [...picked, entry.id].slice(-20) : picked.filter((id) => id !== entry.id))} /></td>
              <td><button type="button" aria-pressed={selected === entry.id} onClick={() => { setComparing(undefined); select(entry.id); }}>{title(entry)}</button></td>
              <td>{statusLabels[entry.status]}</td>
              <td>{entry.revisionLabel}{semanticHash && entry.semanticHash !== semanticHash ? " · model changed since" : ""}</td>
              <td>{new Date(entry.createdAt).toLocaleString()}</td>
              <td>{isFinished(entry.status)
                ? <button type="button" onClick={() => { if (window.confirm("Delete this run and its results?")) act(async () => { setRuns(await deleteRun(project.id, entry.id)); setPicked(picked.filter((id) => id !== entry.id)); }); }}>Delete</button>
                : <button type="button" onClick={() => act(async () => { await cancelRun(project.id, entry.id); props.reload(); })}>Cancel</button>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <div className={styles.editorActions} hidden={!runs.length}>
        <button type="button" disabled={picked.length < 2} onClick={() => setComparing([...picked])}>{picked.length < 2 ? "Compare runs" : `Compare ${picked.length} runs`}</button>
        {run && runs.filter(({ groupId, resultHash }) => groupId === run.groupId && resultHash).length > 1 && (
          <button type="button" onClick={() => setComparing(runs.filter(({ groupId, resultHash }) => groupId === run.groupId && resultHash).map(({ id }) => id))}>Compare the whole set</button>
        )}
      </div>
      {comparing ? <Comparison key={comparing.join()} projectId={project.id} ids={comparing} />
        : run && <RunView key={`${run.id}:${run.status}`} {...props} summary={run} />}
    </>
  );
}

function RunView({ summary, ...props }: SimulationProps & { summary: RunSummary }) {
  const { project, branch, semanticHash } = props;
  const [run, setRun] = useState<RunDetail>(), [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void readRun(project.id, summary.id, controller.signal).then(setRun).catch((cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [project.id, summary.id]);
  if (error) return <p role="alert">{error}</p>;
  if (!run) return <p role="status">Loading the run…</p>;
  const { result } = run;
  return (
    <section className={styles.toolCard}>
      <h3>{run.scenarioName}{run.label && ` · ${run.label}`}</h3>
      <p role="status"><strong>{statusLabels[run.status]}</strong>{run.message && `. ${run.message}`}</p>
      {semanticHash && run.semanticHash !== semanticHash && <p role="alert">The branch changed after this run. These results describe “{run.revisionLabel}”, not the current model.</p>}
      <p>
        <a href={projectPage(project.id, branch.id, run.revisionId)} title={`Scenario version ${run.scenarioVersion}, input ${run.inputHash.slice(0, 12)}${run.resultHash ? `, result ${run.resultHash.slice(0, 12)}` : ""}`}>Open the design as it was simulated</a>
      </p>
      {run.scenario.assumptions && <p>Assumptions: {run.scenario.assumptions}</p>}
      {result && (
        <>
          <Metrics result={result} />
          {run.checks.length > 0 && <><h4>Checks</h4><CheckTable document={props.commands.working.state} checks={run.checks} navigate={props.navigate} semanticHash={semanticHash} /></>}
          <Replay {...props} run={run} result={result} />
        </>
      )}
      {isFinished(run.status) && <RunElsewhere {...props} run={run} />}
    </section>
  );
}

function Metrics({ result }: { result: SimulationResult }) {
  const { requests, latency } = result;
  const reasons = Object.entries(requests.reasons).filter(([, count]) => count > 0).map(([reason, count]) => `${count} ${reason}`).join(", ");
  const detail = ({ kind, cache, broker, capacity, utilization }: ResourceMetrics) => kind === "cache" ? `${cache?.hits ?? 0} hits, ${cache?.misses ?? 0} misses, ${cache?.evictions ?? 0} evicted`
    : kind === "broker" ? `${broker?.published ?? 0} accepted, ${broker?.consumed ?? 0} consumed, ${broker?.dropped ?? 0} dropped, ${broker?.open ?? 0} open` : kind === "service" ? `${number((utilization ?? 0) * 100)}% of ${capacity} busy` : "";
  return (
    <>
      {result.status !== "completed" && <p role="alert">Only part of the workload finished, so these numbers cannot support a conclusion.</p>}
      <dl className={styles.statTiles}>
        <div><dt>Succeeded</dt><dd>{requests.planned ? `${(requests.succeeded / requests.planned * 100).toLocaleString(undefined, { maximumFractionDigits: 1 })}%` : "None"}</dd></div>
        <div><dt>Successes per second</dt><dd>{number(result.throughputPerSecond)}</dd></div>
        <div><dt>Typical time (p50)</dt><dd>{milliseconds(latency?.p50Us)}</dd></div>
        <div><dt>Slow requests (p95)</dt><dd>{milliseconds(latency?.p95Us)}</dd></div>
      </dl>
      <table className={styles.engineeringTable}>
        <tbody>
          <tr><th>Requests</th><td>{requests.succeeded} of {requests.planned} succeeded, {requests.failed} failed{reasons && ` (${reasons})`}, {requests.open} unfinished</td></tr>
          <tr><th>Throughput</th><td>{number(result.throughputPerSecond)} successes per second over {milliseconds(result.horizonUs)}</td></tr>
          <tr><th>Latency</th><td>{latency ? `mean ${milliseconds(latency.meanUs)}, p50 ${milliseconds(latency.p50Us)}, p95 ${milliseconds(latency.p95Us)}, p99 ${milliseconds(latency.p99Us)} (${latency.count} successes)` : "None: no request succeeded"}</td></tr>
          <tr><th>Events</th><td>{result.events.toLocaleString()} processed. The trace keeps {result.trace.kept.toLocaleString()} of {result.trace.total.toLocaleString()} entries; the numbers above use all of them.</td></tr>
        </tbody>
      </table>
      <table className={styles.engineeringTable}>
        <thead><tr><th>Component</th><th>Received</th><th>Completed</th><th>Refused</th><th>Failed</th><th>Most waiting</th><th>p95</th><th>Detail</th></tr></thead>
        <tbody>{result.resources.map((entry) => (
          <tr key={entry.componentId}><td>{entry.name}</td><td>{entry.received}</td><td>{entry.completed}</td><td>{entry.rejected + entry.unavailable}</td><td>{entry.failed}</td><td>{entry.maxWaiting}</td><td>{milliseconds(entry.latency?.p95Us)}</td><td>{detail(entry)}</td></tr>
        ))}</tbody>
      </table>
      <table className={styles.engineeringTable}>
        <thead><tr><th>Call</th><th>Started</th><th>Succeeded</th><th>Failed</th><th>Retries</th><th>Timeouts</th><th>p95</th></tr></thead>
        <tbody>{result.steps.map((entry) => <tr key={entry.stepId}><td>{entry.name}</td><td>{entry.calls}</td><td>{entry.succeeded}</td><td>{entry.failed}</td><td>{entry.retries}</td><td>{entry.timeouts}</td><td>{milliseconds(entry.latency?.p95Us)}</td></tr>)}</tbody>
      </table>
    </>
  );
}

function RunElsewhere({ project, run, reload, openRun }: SimulationProps & { run: RunDetail }) {
  const [branches, setBranches] = useState<Branch[]>(), [branchId, setBranchId] = useState(""), [error, setError] = useState("");
  const load = () => void readHistory(project.id).then(([, next]) => setBranches(next)).catch((cause: unknown) => setError(errorMessage(cause)));
  const target = branches?.find(({ id }) => id === branchId);
  return (
    <details onToggle={(event) => { if (event.currentTarget.open && !branches) load(); }}>
      <summary>Run the same scenario on another branch</summary>
      <label>Branch<select value={branchId} onChange={(event) => setBranchId(event.target.value)}><option value="">Choose a branch</option>{branches?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
      <button type="button" disabled={!target} onClick={() => void startRun(project.id, {
        source: { kind: "branch", branchId: target!.id, expectedWorkingVersion: target!.workingVersion }, scenarioId: run.scenarioId, scenarioRevisionId: run.revisionId,
      }).then((started) => { reload(); openRun(started[0]!.id); }).catch((cause: unknown) => setError(errorMessage(cause)))}>Run</button>
      <small>The workload, seed and profiles stay the same as in the saved revision.</small>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}

function Comparison({ projectId, ids }: { projectId: string; ids: string[] }) {
  const [runs, setRuns] = useState<RunDetail[]>(), [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all(ids.map((id) => readRun(projectId, id, controller.signal))).then(setRuns).catch((cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [projectId, ids]);
  if (error) return <p role="alert">{error}</p>;
  const complete = runs?.flatMap(({ scenario, result, ...run }) => result && scenario.kind === "load" ? [{ ...run, scenario, result }] : []);
  const first = complete?.[0];
  if (!complete || !first) return <p role="status">Loading the runs…</p>;
  const rows = compareResults(complete.map(({ result }) => result));
  const { version: _version, name: _name, assumptions: _assumptions, ...base } = first.scenario;
  return (
    <section className={styles.toolCard}>
      <h3>Comparison</h3>
      {complete.some(({ status }) => status !== "completed") && <p role="alert">At least one run did not complete. Its numbers cover only part of the workload.</p>}
      {complete.some(({ scenario }) => !comparable(first.scenario, scenario)) && <p role="alert">These runs differ in workload, seed or duration, so a difference may come from that.</p>}
      {complete.some(({ result }) => result.engineVersion !== first.result.engineVersion) && <p role="alert">These runs used different engine versions.</p>}
      <table className={styles.engineeringTable}>
        <thead><tr><th>Metric</th>{complete.map((run, index) => <th key={run.id}>{run.scenarioName}{run.label && ` · ${run.label}`}<br /><small>{index ? "" : "Base · "}{run.revisionLabel}</small></th>)}</tr></thead>
        <tbody>{rows.map(({ label, unit, values }) => (
          <tr key={label}><th>{label}{unit && ` (${unit})`}</th>{values.map((value, index) => {
            const start = values[0], delta = index && value !== null && start !== null && start !== undefined ? value - start : undefined;
            return <td key={index}>{number(value)}{delta !== undefined && delta !== 0 && <small> {delta > 0 ? "+" : ""}{number(delta)}</small>}</td>;
          })}</tr>
        ))}</tbody>
      </table>
      <h4>Changed inputs</h4>
      {complete.slice(1).map((run) => {
        const { version: _v, name: _n, assumptions: _a, ...input } = run.scenario;
        const changes = diffTrees({ scenario: base }, { scenario: input });
        return (
          <div key={run.id}><strong>{run.scenarioName}{run.label && ` · ${run.label}`}</strong>
            <ul>
              {run.semanticHash !== first.semanticHash && <li>The model differs: “{run.revisionLabel}” instead of “{first.revisionLabel}”.</li>}
              {changes.map(({ pointer, path, before, after }) => <li key={pointer}>{path.slice(1).join(" › ")}: {JSON.stringify(before) ?? "not set"} → {JSON.stringify(after) ?? "not set"}</li>)}
              {!changes.length && run.semanticHash === first.semanticHash && <li>None. {run.resultHash === first.resultHash ? "The results are identical." : run.result.engineVersion !== first.result.engineVersion ? "Only the engine version differs, so the results are recorded differently." : "The results differ, which should not happen."}</li>}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
