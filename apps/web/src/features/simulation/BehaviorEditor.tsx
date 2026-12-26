import { stepOutcomes } from "@systemarch/domain";
import type { ScenarioInput } from "@systemarch/domain";
import { interpretFlow, stepCallers } from "@systemarch/simulation";
import type { Flow } from "@systemarch/simulation";
import { useMemo, useState } from "react";
import { markedComponents } from "../analysis/shared.js";
import styles from "../projects/projects.module.css";
import { NumberField } from "./fields.js";
import { namesOf, pathBeats } from "./playback/model.js";
import type { SimulationProps } from "./SimulationPanel.js";

type Behavior = Extract<ScenarioInput, { kind: "behavior" }>;

export function LoopFields({ flow, loops, change }: { flow: Flow; loops: Record<string, number>; change: (next: Record<string, number>) => void }) {
  return flow.body.steps.filter(({ kind }) => kind === "loop").map((step) => loops[step.id] === undefined
    ? <button key={step.id} type="button" onClick={() => change({ ...loops, [step.id]: 1 })}>Set repeats of {step.name}</button>
    : <NumberField key={step.id} label={`Repeats of ${step.name}`} value={loops[step.id]!} max={10_000} change={(count) => change({ ...loops, [step.id]: count })} />);
}

export function BehaviorEditor({ draft, change, flow, commands: { working }, semanticHash, navigate, showOverlay, showReplay }: SimulationProps & { draft: Behavior; change: (next: Behavior) => void; flow: Flow }) {
  const document = working.state, { steps, edges } = flow.body;
  const result = useMemo(() => interpretFlow(document, { ...draft, version: 1 }), [document, draft]);
  const [position, setPosition] = useState<number>();
  const shown = Math.min(position ?? result.events.length, result.events.length);
  const events = result.events.slice(0, shown), current = events.at(-1);
  const name = (id: string) => steps.find((step) => step.id === id)?.name ?? "Removed step";
  const beats = useMemo(() => pathBeats(document, draft, result, stepCallers(document, flow), namesOf(document, flow)), [document, draft, result, flow]);
  return (
    <>
      <h3>Answers</h3>
      <div className={styles.engineeringTwo}>
        {steps.filter(({ kind }) => kind === "decision").map((step) => {
          const options = edges.filter((edge) => edge.fromId === step.id && ["choice", "condition"].includes(edge.kind)), chosen = draft.choices[step.id] ?? [];
          const set = (next: string[]) => {
            const choices = { ...draft.choices };
            if (next.length) choices[step.id] = next;
            else delete choices[step.id];
            change({ ...draft, choices });
          };
          return (
            <fieldset key={step.id}>
              <legend>{step.name}</legend>
              {[...chosen, ""].map((id, visit) => (
                <label key={visit}>{visit === 0 ? "First visit" : `Visit ${visit + 1}`}
                  <select value={id} onChange={(event) => set(event.target.value ? [...chosen.slice(0, visit), event.target.value, ...chosen.slice(visit + 1)] : chosen.slice(0, visit))}>
                    <option value="">{visit === 0 ? "No answer" : "Same as before"}</option>
                    {options.map((edge) => <option key={edge.id} value={edge.id}>{edge.choice || edge.label || name(edge.toId)}</option>)}
                  </select>
                </label>
              ))}
            </fieldset>
          );
        })}
        <LoopFields flow={flow} loops={draft.loops} change={(loops) => change({ ...draft, loops })} />
        {steps.filter(({ kind }) => ["action", "send", "receive", "wait", "timeout", "failure"].includes(kind)).map((step) => (
          <label key={step.id}>Result of {step.name}<select value={draft.outcomes[step.id] ?? ""} onChange={(event) => {
            const outcomes = { ...draft.outcomes }, next = stepOutcomes.find((entry) => entry === event.target.value);
            if (next) outcomes[step.id] = next;
            else delete outcomes[step.id];
            change({ ...draft, outcomes });
          }}><option value="">{step.kind === "receive" ? "Wait for a message" : "Not stated"}</option>{stepOutcomes.map((entry) => <option key={entry}>{entry}</option>)}</select></label>
        ))}
        <NumberField label="Stop after this many steps" value={draft.maxSteps} min={1} max={10_000} change={(maxSteps) => change({ ...draft, maxSteps })} />
      </div>
      <h3>What happens</h3>
      <p role="status">
        {result.status === "completed" ? `The flow ends with ${result.outcome}.` : result.status === "truncated" ? "Stopped at the step limit. The flow did not end." : "Incomplete: the scenario or flow leaves something open."}
      </p>
      {result.gaps.length > 0 && <ul>{result.gaps.map(({ stepId, message }) => <li key={stepId + message}>{message}</li>)}</ul>}
      <div className={styles.editorActions}>
        <button type="button" className={styles.primaryAction} disabled={!beats.length || !semanticHash} onClick={() => showReplay({ label: draft.name, semanticHash, requests: [{ label: "One path", beats }] })}>Play on canvas</button>
        <button type="button" onClick={() => setPosition(0)}>First</button>
        <button type="button" disabled={!shown} onClick={() => setPosition(shown - 1)}>Back</button>
        <button type="button" disabled={shown >= result.events.length} onClick={() => setPosition(shown + 1)}>Next step</button>
        <button type="button" onClick={() => setPosition(undefined)}>All steps</button>
        <span>{shown} of {result.events.length}</span>
        <button type="button" disabled={!events.length} onClick={() => showOverlay({
          label: `${draft.name}, step ${shown}`, workingVersion: working.workingVersion,
          marks: { ...Object.fromEntries(events.flatMap(({ target }) => target ? markedComponents(document, target) : []).map((id) => [id, "info"])),
            ...(current?.target && Object.fromEntries(markedComponents(document, current.target).map((id) => [id, "focus"]))) },
        })}>Show on canvas</button>
      </div>
      <table className={styles.engineeringTable}>
        <thead><tr><th>#</th><th>Step</th><th>What happened</th><th>Because of</th></tr></thead>
        <tbody>{events.slice(-500).map((event) => (
          <tr key={event.seq}>
            <td>{event.seq + 1}</td>
            <td><button type="button" onClick={() => navigate({ kind: "flow-step", id: event.stepId })}>{name(event.stepId)}</button></td>
            <td>{event.note}</td>
            <td>{event.cause === undefined ? "" : event.cause + 1}</td>
          </tr>
        ))}</tbody>
      </table>
    </>
  );
}
