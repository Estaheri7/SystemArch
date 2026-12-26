import { contentHash } from "@systemarch/domain";
import type { ArchitectureDocument, Scenario } from "@systemarch/domain";
import { isFinished } from "@systemarch/local-http";
import type { RunDetail } from "@systemarch/local-http";
import { interpretFlow, stepCallers } from "@systemarch/simulation";
import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { UiIcon } from "../../../components/UiIcon.js";
import { errorMessage } from "../../projects/api.js";
import styles from "../../projects/projects.module.css";
import { readRun, readRuns, readTrace, startRun } from "../api.js";
import { namesOf, pathBeats } from "./model.js";
import type { ReplaySpec } from "./playback.js";
import { runSpec } from "./spec.js";

const pollMs = 500;

/** Choose a saved scenario and play it on the canvas, without leaving it. */
export function PlayPicker({ projectId, branchId, working, showReplay, openScenarios, close }: {
  projectId: string;
  branchId: string;
  working: { state: ArchitectureDocument; workingVersion: number };
  showReplay: (spec: ReplaySpec) => void;
  openScenarios: () => void;
  close: () => void;
}) {
  const document = working.state;
  const scenarios = Object.values(document.semantic.scenarios ?? {}).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  const [chosen, setChosen] = useState(scenarios[0]?.id ?? ""), [busy, setBusy] = useState(""), [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null), playing = useRef<AbortController>(undefined), titleId = useId();
  const scenario = scenarios.find(({ id }) => id === chosen);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    // The arrow keys then move between simulations at once, and Enter plays.
    element?.querySelector<HTMLInputElement>("input:checked")?.focus();
    // A run that is still going finishes on the server and stays under Runs.
    return () => { playing.current?.abort(); element?.close(); };
  }, []);

  function pathSpec(entry: Extract<Scenario, { kind: "behavior" }>, semanticHash: string): ReplaySpec {
    const flow = document.semantic.artifacts?.[entry.flowId];
    if (flow?.kind !== "flow") throw new Error("The flow of this scenario no longer exists.");
    const beats = pathBeats(document, entry, interpretFlow(document, entry), stepCallers(document, flow), namesOf(document, flow));
    if (!beats.length) throw new Error("This path does not reach a component, so there is nothing to play.");
    return { label: entry.name, semanticHash, requests: [{ label: "One path", beats }] };
  }

  /** The saved result for exactly this design and scenario, or else a new run. */
  async function loadSpec(entry: Scenario, semanticHash: string, signal: AbortSignal): Promise<ReplaySpec | undefined> {
    const finished = async (id: string) => {
      for (;;) {
        const run: RunDetail = await readRun(projectId, id, signal);
        if (isFinished(run.status)) return run;
        await new Promise((resolve) => setTimeout(resolve, pollMs));
        signal.throwIfAborted();
      }
    };
    const same = (await readRuns(projectId, signal)).filter((run) => run.scenarioId === entry.id && run.scenarioVersion === entry.version && run.semanticHash === semanticHash && !run.label);
    const saved = same.find((run) => run.resultHash) ?? same.find((run) => !isFinished(run.status));
    let run = saved && await finished(saved.id);
    // A result from before whole runs were recorded has no traffic to show.
    if (!run?.result?.activity) {
      signal.throwIfAborted();
      const started = await startRun(projectId, { source: { kind: "branch", branchId, expectedWorkingVersion: working.workingVersion }, scenarioId: entry.id });
      run = await finished(started[0]!.id);
    }
    if (!run.result) throw new Error(run.message || "The simulation did not produce a result. See Runs under Simulate.");
    return runSpec(document, semanticHash, run, run.result, await readTrace(projectId, run.id, signal));
  }

  async function play(event: FormEvent) {
    event.preventDefault();
    if (!scenario || busy) return;
    const controller = new AbortController();
    playing.current = controller;
    setError("");
    setBusy(scenario.kind === "load" ? "Running the simulation…" : "Opening…");
    try {
      const semanticHash = await contentHash(document.semantic);
      const spec = scenario.kind === "behavior" ? pathSpec(scenario, semanticHash) : await loadSpec(scenario, semanticHash, controller.signal);
      if (controller.signal.aborted || !spec) return;
      close();
      showReplay(spec);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(errorMessage(cause));
      setBusy("");
    }
  }

  return (
    <dialog ref={dialog} className={styles.playPicker} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <form onSubmit={(event) => void play(event)}>
        <h2 id={titleId}>Play a simulation</h2>
        {scenarios.length ? <ul aria-label="Simulations">{scenarios.map((entry) => (
          <li key={entry.id}><label>
            <input type="radio" name="simulation" value={entry.id} checked={chosen === entry.id} disabled={!!busy} onChange={() => { setChosen(entry.id); setError(""); }} />
            <UiIcon name={entry.kind === "load" ? "chart" : "flow"} size={18} />
            <span><strong>{entry.name}</strong><small>{entry.kind === "load" ? "Many requests" : "One path"}</small></span>
          </label></li>
        ))}</ul> : <p>This project has no simulations yet. Create a scenario first.</p>}
        {scenario?.kind === "load" && <p>If this design has no saved result for it, it runs first and is added to Runs.</p>}
        {busy && <p role="status">{busy}</p>}
        {error && <p role="alert">{error}</p>}
        <div className={styles.editorActions}>
          <button type="button" onClick={close}>Cancel</button>
          {scenarios.length
            ? <button type="submit" className={styles.primaryAction} disabled={!scenario || !!busy}><UiIcon name="play" size={14} /> Play</button>
            : <button type="button" className={styles.primaryAction} onClick={() => { close(); openScenarios(); }}>Open scenarios</button>}
        </div>
      </form>
    </dialog>
  );
}
