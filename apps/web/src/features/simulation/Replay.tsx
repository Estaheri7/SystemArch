import { resolveTraceRef } from "@systemarch/domain";
import type { TraceRef } from "@systemarch/domain";
import type { RunDetail } from "@systemarch/local-http";
import type { ResourceMetrics, SimulationResult, TraceEvent } from "@systemarch/simulation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CanvasMark } from "../projects/canvas-overlay.js";
import { errorMessage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import { readTrace } from "./api.js";
import { milliseconds } from "./RunsPage.js";
import { runSpec } from "./playback/spec.js";
import type { SimulationProps } from "./SimulationPanel.js";

const wholeRunMs = 20_000;

/** Index of the first entry after `time`. Entries are ordered by time. */
function after<T>(entries: readonly T[], time: number, read: (entry: T) => number) {
  let low = 0, high = entries.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (read(entries[middle]!) <= time) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function Replay({ project, run, result, commands: { working }, semanticHash, navigate, showOverlay, showReplay }: SimulationProps & { run: RunDetail; result: SimulationResult }) {
  const [trace, setTrace] = useState<TraceEvent[]>(), [error, setError] = useState("");
  const [time, setTime] = useState(0), [playing, setPlaying] = useState(false), [speed, setSpeed] = useState(1);
  const position = useRef(0);
  const move = (next: number) => { position.current = next; setTime(next); };
  const { endUs } = result;

  // Only the displayed time advances. The recorded results never change.
  useEffect(() => {
    if (!playing) return;
    let last = performance.now(), frame = requestAnimationFrame(function step(now) {
      const next = Math.min(endUs, position.current + (now - last) * speed * endUs / wholeRunMs);
      last = now;
      move(next);
      if (next >= endUs) setPlaying(false);
      else frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, endUs]);

  const faults = useMemo(() => trace?.filter(({ type }) => type === "fault" || type === "recover") ?? [], [trace]);
  const steps = useMemo(() => new Map(result.steps.map(({ stepId, name }) => [stepId, name])), [result]);
  const names = useMemo(() => new Map(result.resources.map(({ componentId, name }) => [componentId, name])), [result]);
  function load() {
    void readTrace(project.id, run.id).then(setTrace).catch((cause: unknown) => setError(errorMessage(cause)));
  }
  const current = run.semanticHash === semanticHash;
  async function play() {
    try {
      const events = trace ?? await readTrace(project.id, run.id);
      showReplay(runSpec(working.state, semanticHash, run, result, events));
    } catch (cause) { setError(errorMessage(cause)); }
  }
  const onCanvas = <button type="button" className={styles.primaryAction} disabled={!current} title={current ? undefined : "The model changed after this run"} onClick={() => void play()}>Play on canvas</button>;
  if (!trace) return <p className={styles.editorActions}>{onCanvas}<button type="button" onClick={load}>Load event list</button> {error && <span role="alert">{error}</span>}</p>;

  const state = (entry: ResourceMetrics) => {
    const [, running = 0, waiting = 0] = entry.timeline[after(entry.timeline, time, ([at]) => at) - 1] ?? [];
    const fault = faults.findLast(({ componentId, timeUs }) => componentId === entry.componentId && timeUs <= time);
    return { running, waiting, condition: fault?.type !== "fault" ? "up" : fault.detail === "disabled" ? "down" : "slow" };
  };
  // An item can be gone when the model changed after the run.
  const where = ({ componentId, stepId }: TraceEvent) => {
    const ref: TraceRef | undefined = componentId ? { kind: "component", id: componentId } : stepId ? { kind: "flow-step", id: stepId } : undefined;
    if (!ref) return null;
    const name = (ref.kind === "component" ? names : steps).get(ref.id);
    return resolveTraceRef(working.state, ref) ? <button type="button" onClick={() => navigate(ref)}>{name}</button> : name;
  };
  const shown = after(trace, time, ({ timeUs }) => timeUs), last = trace.at(-1)?.timeUs ?? 0;
  const recorded = result.trace.kept < result.trace.total;
  return (
    <>
      <h4>Replay</h4>
      {error && <p role="alert">{error}</p>}
      <div className={styles.editorActions}>
        {onCanvas}
        <button type="button" onClick={() => { if (!playing && time >= endUs) move(0); setPlaying(!playing); }}>{playing ? "Pause" : "Play"}</button>
        <label>Speed<select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}><option value={0.25}>Slow</option><option value={1}>Normal: whole run in 20 seconds</option><option value={4}>Fast</option></select></label>
        <label style={{ flex: 1 }}>Virtual time: {milliseconds(Math.round(time))}<input type="range" min={0} max={endUs} step={Math.max(1, Math.round(endUs / 2_000))} value={time} onChange={(event) => { setPlaying(false); move(event.target.valueAsNumber); }} /></label>
        <button type="button" disabled={run.semanticHash !== semanticHash} title={run.semanticHash === semanticHash ? undefined : "The model changed after this run"} onClick={() => showOverlay({
          label: `${run.scenarioName} at ${milliseconds(Math.round(time))}`, workingVersion: working.workingVersion,
          marks: Object.fromEntries(result.resources.flatMap((entry): [string, CanvasMark][] => {
            const { running, waiting, condition } = state(entry);
            return condition === "down" ? [[entry.componentId, "error"]] : waiting ? [[entry.componentId, "warning"]] : running ? [[entry.componentId, "focus"]] : [];
          })),
        })}>Show on canvas</button>
      </div>
      {recorded && time > last && <p role="alert">The recorded trace ends at {milliseconds(last)}. Later events are not shown.</p>}
      <div className={styles.replayGrid}>{result.resources.filter(({ kind }) => kind === "service" || kind === "broker").map((entry) => {
        const { running, waiting, condition } = state(entry);
        return (
          <div key={entry.componentId} className={styles.replayCard} data-state={condition}>
            <strong>{entry.name}</strong>
            <p>{condition === "down" ? "Disabled. " : condition === "slow" ? "Slowed down. " : ""}{entry.kind === "service" ? `${running} of ${entry.capacity ?? 0} busy, ` : ""}{waiting} waiting</p>
            {entry.kind === "service" && <meter min={0} max={entry.capacity ?? 1} value={running} aria-label={`${entry.name}: busy`} />}
            {!entry.timelineComplete && time > (entry.timeline.at(-1)?.[0] ?? 0) && <small>Not recorded this late in the run</small>}
          </div>
        );
      })}</div>
      <div className={styles.replayLog}>
        <table className={styles.engineeringTable}>
          <thead><tr><th>Time</th><th>Request</th><th>Event</th><th>Where</th><th>Because of</th></tr></thead>
          <tbody>{trace.slice(Math.max(0, shown - 40), shown).reverse().map((event) => (
            <tr key={event.seq}>
              <td>{milliseconds(event.timeUs)}</td><td>{event.request ?? ""}</td><td>#{event.seq} {event.type.replaceAll("-", " ")}{event.attempt ? `, attempt ${event.attempt}` : ""}{event.detail ? ` (${event.detail})` : ""}</td>
              <td>{where(event)}</td><td>{event.cause === undefined ? "" : `#${event.cause}`}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}
