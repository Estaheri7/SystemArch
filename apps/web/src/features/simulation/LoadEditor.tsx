import { traceRefLabel } from "@systemarch/domain";
import type { CallPolicy, Fault, ScenarioInput } from "@systemarch/domain";
import { compileScenario, maxVariants, reachedComponents, sweepParameters } from "@systemarch/simulation";
import type { Flow } from "@systemarch/simulation";
import { useMemo, useState } from "react";
import { errorMessage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import { startRun } from "./api.js";
import { LoopFields } from "./BehaviorEditor.js";
import { DurationField, NumberField, OptionalDuration, withOptional } from "./fields.js";
import { ProfileFields } from "./ProfileFields.js";
import type { SimulationProps } from "./SimulationPanel.js";

type Load = Extract<ScenarioInput, { kind: "load" }>;
const ms = (value: number) => ({ value, unit: "ms" as const });

export function LoadEditor({ draft, change, flow, ready, project, branch, commands: { working }, navigate, reload, openRun }: SimulationProps & { draft: Load; change: (next: Load) => void; flow: Flow; ready: boolean }) {
  const document = working.state;
  const { plan, diagnostics } = useMemo(() => compileScenario(document, { ...draft, version: 1 }), [document, draft]);
  const reached = reachedComponents(document, flow, draft.profiles);
  const unused = Object.keys(draft.profiles).filter((id) => !reached.includes(id));
  const environments = Object.values(document.semantic.artifacts ?? {}).flatMap((entry) => entry.kind === "deployment" ? entry.body.environments : []);
  const name = (id: string) => traceRefLabel(document, { kind: "component", id });
  const { arrivals } = draft;
  return (
    <>
      <h3>Requests</h3>
      <div className={styles.engineeringTwo}>
        <label>Arrivals<select value={arrivals.kind} onChange={(event) => change({ ...draft, arrivals: event.target.value === "times" ? { kind: "times", times: [ms(0)] }
          : event.target.value === "poisson" ? { kind: "poisson", start: ms(0), meanInterval: ms(1), count: 100 } : { kind: "interval", start: ms(0), interval: ms(1), count: 3 } })}>
          <option value="interval">At a fixed interval</option><option value="poisson">At random (Poisson)</option><option value="times">At listed times</option>
        </select></label>
        {arrivals.kind !== "times" && <DurationField label="First arrival" value={arrivals.start} change={(start) => change({ ...draft, arrivals: { ...arrivals, start } })} />}
        {arrivals.kind === "interval" && <DurationField label="Time between arrivals" value={arrivals.interval} change={(interval) => change({ ...draft, arrivals: { ...arrivals, interval } })} />}
        {arrivals.kind === "poisson" && <DurationField label="Mean time between arrivals" value={arrivals.meanInterval} change={(meanInterval) => change({ ...draft, arrivals: { ...arrivals, meanInterval } })} />}
        {arrivals.kind !== "times" && <NumberField label="How many" value={arrivals.count} min={1} max={100_000} change={(count) => change({ ...draft, arrivals: { ...arrivals, count } })} />}
        {arrivals.kind === "times" && <TimesField key="times" times={arrivals.times} change={(times) => change({ ...draft, arrivals: { kind: "times", times } })} />}
        <DurationField label="Run duration" value={draft.duration} change={(duration) => change({ ...draft, duration })} />
      </div>
      <details className={styles.moreFilters}><summary>More options</summary><div className={styles.engineeringTwo}>
        <NumberField label="Seed (same seed, same result)" value={draft.seed} max={0xffff_ffff} change={(seed) => change({ ...draft, seed })} />
        <NumberField label="Different keys (for caches)" value={draft.keys} min={1} max={1_000_000} change={(keys) => change({ ...draft, keys })} />
        <label>Environment<select value={draft.environmentId ?? ""} onChange={(event) => change(withOptional(draft, "environmentId", event.target.value || undefined))}>
          <option value="">None: one replica each</option>{environments.map(({ id, name: label }) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <LoopFields flow={flow} loops={draft.loops} change={(loops) => change({ ...draft, loops })} />
        <NumberField label="Most events" value={draft.limits.events} min={1} max={1_000_000} change={(events) => change({ ...draft, limits: { ...draft.limits, events } })} />
        <NumberField label="Trace events kept" value={draft.limits.trace} max={100_000} change={(trace) => change({ ...draft, limits: { ...draft.limits, trace } })} />
      </div></details>
      <h3>Components</h3>
      {!reached.length && <p>No step in this flow calls a component yet.</p>}
      {[...reached, ...unused].map((id) => (
        <div key={id}>
          {unused.includes(id) && <small>Not used by this flow</small>}
          <ProfileFields document={document} id={id} profile={draft.profiles[id]} change={(profile) => {
            const profiles = { ...draft.profiles };
            if (profile) profiles[id] = profile;
            else delete profiles[id];
            change({ ...draft, profiles });
          }} />
        </div>
      ))}
      <details className={styles.moreFilters} open={Object.keys(draft.calls).length > 0}><summary>Delays, timeouts and retries</summary>
      {flow.body.steps.filter(({ kind }) => kind === "action" || kind === "send").map((step) => (
        <CallFields key={step.id} name={step.name} policy={draft.calls[step.id]} change={(policy) => {
          const calls = { ...draft.calls };
          if (policy) calls[step.id] = policy;
          else delete calls[step.id];
          change({ ...draft, calls });
        }} />
      ))}
      </details>
      <details className={styles.moreFilters} open={draft.faults.length > 0}><summary>Faults: what if a component breaks?</summary>
      {draft.faults.map((fault) => (
        <FaultFields key={fault.id} fault={fault} name={name} components={reached} change={(next) => change({ ...draft, faults: next ? draft.faults.map((entry) => entry.id === fault.id ? next : entry) : draft.faults.filter(({ id }) => id !== fault.id) })} />
      ))}
      <button type="button" disabled={!reached.length || draft.faults.length >= 100} onClick={() => change({ ...draft, faults: [...draft.faults, { id: crypto.randomUUID(), componentId: reached[0]!, start: ms(0), effect: { kind: "disable", inflight: "finish" } }] })}>Add fault</button></details>
      <h3>Before running</h3>
      <p role="status">{plan ? "Ready to run." : "A few things are missing."}</p>
      {diagnostics.length > 0 && <ul>{diagnostics.map(({ severity, message, ref }, index) => (
        <li key={index}><strong>{severity === "error" ? "Problem" : "Note"}</strong>: {message} {ref && <button type="button" onClick={() => navigate(ref)}>Open</button>}</li>
      ))}</ul>}
      {plan && <details><summary>Exact inputs (microseconds)</summary><pre>{JSON.stringify(plan, null, 2)}</pre></details>}
      <RunControls {...{ draft, project, branch, working, reload, openRun }} document={document} enabled={ready && !!plan} />
    </>
  );
}

function RunControls({ draft, document, project, branch, working, reload, openRun, enabled }: Pick<SimulationProps, "project" | "branch" | "reload" | "openRun"> & { draft: Load; document: SimulationProps["commands"]["working"]["state"]; working: SimulationProps["commands"]["working"]; enabled: boolean }) {
  const parameters = useMemo(() => sweepParameters(document, { ...draft, version: 1 }), [document, draft]);
  const [chosen, setChosen] = useState(""), [text, setText] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const parameter = parameters.find(({ path }) => path.join("/") === chosen);
  const values = text.split(/[\s,;]+/).filter(Boolean).map(Number), valid = values.length > 0 && values.length <= maxVariants && values.every((value) => Number.isFinite(value) && value >= 0);
  async function run(sweep: boolean) {
    setBusy(true);
    setError("");
    try {
      const started = await startRun(project.id, {
        source: { kind: "branch", branchId: branch.id, expectedWorkingVersion: working.workingVersion }, scenarioId: draft.id,
        ...(sweep && parameter && { sweep: { path: parameter.path, label: parameter.label.slice(0, 256), values: [...new Set(values)] } }),
      });
      reload();
      openRun(started[0]!.id);
    } catch (cause) { setError(errorMessage(cause)); setBusy(false); }
  }
  return (
    <>
      <div className={styles.editorActions}>
        <button type="button" className={styles.primaryAction} disabled={!enabled || busy} onClick={() => void run(false)}>Run simulation</button>
        {!enabled && <small>Save the scenario and fix every problem first.</small>}
      </div>
      <details>
        <summary>Try several values</summary>
        <div className={styles.engineeringTwo}>
          <label>Change<select value={chosen} onChange={(event) => setChosen(event.target.value)}>
            <option value="">Choose one number</option>{parameters.map(({ path, label, current }) => <option key={path.join("/")} value={path.join("/")}>{label} (now {current})</option>)}
          </select></label>
          <label>Values, up to {maxVariants}<input value={text} placeholder="1, 2, 4" onChange={(event) => setText(event.target.value)} /></label>
        </div>
        <button type="button" disabled={!enabled || busy || !parameter || !valid} onClick={() => void run(true)}>Run each value</button>
      </details>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function TimesField({ times, change }: { times: { value: number; unit: "ms" | "s" }[]; change: (next: { value: number; unit: "ms" }[]) => void }) {
  const [text, setText] = useState(times.map(({ value, unit }) => unit === "s" ? value * 1_000 : value).join(", "));
  const values = text.split(/[\s,;]+/).filter(Boolean).map(Number), valid = values.length > 0 && values.length <= 1_000 && values.every((value) => Number.isFinite(value) && value >= 0);
  return <label>Arrival times in ms<input value={text} aria-invalid={!valid} onChange={(event) => setText(event.target.value)} onBlur={() => { if (valid) change(values.map(ms)); }} />{!valid && <small>Enter up to 1,000 times, separated by commas.</small>}</label>;
}

function CallFields({ name, policy, change }: { name: string; policy: CallPolicy | undefined; change: (next: CallPolicy | undefined) => void }) {
  if (!policy) return <p>{name}: no delay, timeout or retry. <button type="button" onClick={() => change({ maxRetries: 0 })}>Set them</button></p>;
  return (
    <fieldset>
      <legend>{name}</legend>
      <div className={styles.engineeringTwo}>
        <OptionalDuration label="Network delay" value={policy.networkDelay} change={(next) => change(withOptional(policy, "networkDelay", next))} />
        <OptionalDuration label="Timeout for each attempt" value={policy.timeout} change={(next) => change(withOptional(policy, "timeout", next))} />
        <NumberField label="Retries" value={policy.maxRetries} max={100} change={(maxRetries) => change({ ...policy, maxRetries })} />
        {policy.maxRetries > 0 && (
          <>
            <OptionalDuration label="Wait before a retry" value={policy.backoff} change={(next) => change(withOptional(policy, "backoff", next))} />
            <NumberField label="Each wait grows by" value={policy.backoffFactor ?? 1} min={1} max={10} whole={false} change={(backoffFactor) => change({ ...policy, backoffFactor })} />
            <NumberField label="Random extra wait (%)" value={policy.jitterPercent ?? 0} max={100} whole={false} change={(jitterPercent) => change({ ...policy, jitterPercent })} />
          </>
        )}
      </div>
      <button type="button" onClick={() => change(undefined)}>Clear</button>
    </fieldset>
  );
}

function FaultFields({ fault, components, name, change }: { fault: Fault; components: string[]; name: (id: string) => string; change: (next: Fault | undefined) => void }) {
  const { effect } = fault;
  return (
    <fieldset>
      <legend>{name(fault.componentId)}</legend>
      <div className={styles.engineeringTwo}>
        <label>Component<select value={fault.componentId} onChange={(event) => change({ ...fault, componentId: event.target.value })}>{[...new Set([...components, fault.componentId])].map((id) => <option key={id} value={id}>{name(id)}</option>)}</select></label>
        <label>Effect<select value={effect.kind} onChange={(event) => change({ ...fault, effect: event.target.value === "degrade" ? { kind: "degrade", factor: 2 } : { kind: "disable", inflight: "finish" } })}><option value="disable">Refuses new requests</option><option value="degrade">Works more slowly</option></select></label>
        <DurationField label="Starts at" value={fault.start} change={(start) => change({ ...fault, start })} />
        <OptionalDuration label="Fault duration" value={fault.duration} change={(next) => change(withOptional(fault, "duration", next))} />
        {effect.kind === "degrade" && <NumberField label="Times slower" value={effect.factor} min={1.001} max={1_000} whole={false} change={(factor) => change({ ...fault, effect: { ...effect, factor } })} />}
        {effect.kind === "disable" && <label>Work already accepted<select value={effect.inflight} onChange={(event) => change({ ...fault, effect: { ...effect, inflight: event.target.value as "finish" | "fail" } })}><option value="finish">Running work finishes, waiting work stays</option><option value="fail">All of it fails</option></select></label>}
      </div>
      <button type="button" onClick={() => change(undefined)}>Remove fault</button>
    </fieldset>
  );
}
