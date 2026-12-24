import { canonicalJson } from "@systemarch/domain";
import type { Artifact, ScenarioInput } from "@systemarch/domain";
import { useState } from "react";
import styles from "../projects/projects.module.css";
import { mayDiscardDraft, useUnsavedDraft } from "../projects/unsaved-draft.js";
import { BehaviorEditor } from "./BehaviorEditor.js";
import { LoadEditor } from "./LoadEditor.js";
import type { SimulationProps } from "./SimulationPanel.js";

const ms = (value: number) => ({ value, unit: "ms" as const });
function newScenario(kind: ScenarioInput["kind"], flowId: string): ScenarioInput {
  const common = { id: crypto.randomUUID(), name: kind === "load" ? "Load scenario" : "Path through the flow", flowId, assumptions: "", loops: {} };
  if (kind === "behavior") return { ...common, kind, choices: {}, outcomes: {}, maxSteps: 1_000 };
  return {
    ...common, kind, seed: 1, duration: ms(20), arrivals: { kind: "interval", start: ms(0), interval: ms(1), count: 3 }, keys: 1,
    profiles: {}, calls: {}, faults: [], limits: { events: 1_000_000, trace: 100_000 },
  };
}

export function ScenariosPage(props: SimulationProps) {
  const { working, status, dispatch } = props.commands, document = props.commands.working.state;
  const flows = Object.values(document.semantic.artifacts ?? {}).filter((entry): entry is Extract<Artifact, { kind: "flow" }> => entry.kind === "flow");
  const scenarios = Object.values(document.semantic.scenarios ?? {}).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  const [draft, setDraft] = useState<ScenarioInput>();
  const busy = status.kind === "saving" || status.kind === "loading" || status.kind === "conflict";
  const stored = draft && document.semantic.scenarios?.[draft.id];
  const { version, ...saved } = stored ?? { version: 0 };
  const unsaved = !!draft && (!stored || canonicalJson(saved) !== canonicalJson(draft));
  useUnsavedDraft(unsaved);
  const flow = draft && flows.find(({ id }) => id === draft.flowId);
  const open = (next: ScenarioInput | undefined) => { if (mayDiscardDraft()) setDraft(next); };

  if (!flows.length) return <><h2>Scenarios</h2><p>A scenario follows a flow. Create one under Engineering › Flows first.</p></>;
  return (
    <>
      <h2>Scenarios</h2>
      {(status.kind === "error" || status.kind === "conflict") && <p role="alert">{status.message}</p>}
      <div className={styles.editorActions}>
        {scenarios.map((scenario) => (
          <button key={scenario.id} type="button" aria-pressed={draft?.id === scenario.id} onClick={() => { const { version: _version, ...input } = scenario; open(input); }}>
            {scenario.name} <small>{scenario.kind === "load" ? "load" : "path"} · version {scenario.version}</small>
          </button>
        ))}
        <button type="button" disabled={busy} onClick={() => open(newScenario("behavior", flows[0]!.id))}>New path</button>
        <button type="button" disabled={busy} onClick={() => open(newScenario("load", flows[0]!.id))}>New load scenario</button>
      </div>
      {draft && (
        <section className={styles.engineeringSection}>
          <div className={styles.form}>
            <label>Name<input required maxLength={256} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
            <label>Flow<select value={draft.flowId} onChange={(event) => {
              // Settings belong to steps of the old flow.
              const reset = { ...draft, flowId: event.target.value, loops: {} };
              setDraft(reset.kind === "load" ? { ...reset, calls: {} } : { ...reset, choices: {}, outcomes: {} });
            }}>{flows.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select></label>
            <label>Assumptions<textarea value={draft.assumptions} placeholder="Where these numbers come from" onChange={(event) => setDraft({ ...draft, assumptions: event.target.value })} /></label>
          </div>
          <div className={styles.editorActions}>
            <button type="button" className={styles.primaryAction} disabled={busy || !unsaved || !draft.name.trim()} onClick={() => void dispatch({ kind: "scenario.save", payload: draft })}>Save scenario</button>
            {stored && <button type="button" disabled={busy} onClick={() => {
              if (window.confirm(`Delete “${stored.name}”? Its past runs stay available.`)) void dispatch({ kind: "scenario.delete", payload: { id: stored.id } })?.then((result) => { if (result) setDraft(undefined); });
            }}>Delete</button>}
            <span role="status">{unsaved ? "Unsaved changes" : `Saved as version ${version}`}</span>
          </div>
          {flow && draft.kind === "behavior" && <BehaviorEditor key={draft.id} draft={draft} change={setDraft} flow={flow} {...props} />}
          {flow && draft.kind === "load" && <LoadEditor key={draft.id} draft={draft} change={setDraft} flow={flow} ready={!unsaved && !busy} {...props} />}
        </section>
      )}
      {!draft && <p>Follow one path through a flow, or run many requests with explicit capacity and timing. Working version {working.workingVersion}.</p>}
    </>
  );
}
