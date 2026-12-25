import type { Branch, MergePreview, MergeRequest, Revision } from "@systemarch/local-http";
import { useState } from "react";
import { EmptyState } from "../../components/ToolShell.js";
import { errorMessage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import { applyMerge, previewMerge } from "./api.js";
import { preview as show } from "./ChangeList.js";

type Resolutions = MergeRequest["resolutions"];
const reasons = {
  "both-changed": "Both branches changed this value.",
  "deleted-and-changed": "One branch removed this and the other changed it.",
  "both-added": "Both branches added different values.",
};

export function MergeForm({ projectId, target, branches, revisions, merged }: {
  projectId: string; target: Branch; branches: Branch[]; revisions: Revision[]; merged: () => Promise<void>;
}) {
  const [sourceId, setSourceId] = useState("");
  const [baseRevisionId, setBase] = useState<string>();
  const [resolutions, setResolutions] = useState<Resolutions>({});
  const [plan, setPlan] = useState<MergePreview>();
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string }>();
  const source = branches.find(({ id }) => id === sourceId);
  const revisionName = (id: string) => revisions.find((revision) => revision.id === id)?.label ?? id.slice(0, 8);

  async function review(next: Resolutions, base = baseRevisionId) {
    if (!sourceId || busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await previewMerge(projectId, {
        sourceBranchId: sourceId, targetBranchId: target.id, resolutions: next, ...(base && { baseRevisionId: base }),
      });
      setPlan(result);
      setResolutions(next);
    } catch (error) {
      setPlan(undefined);
      setMessage({ error: true, text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!plan?.ready || busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      await applyMerge(projectId, {
        sourceBranchId: sourceId, targetBranchId: target.id, resolutions, ...(baseRevisionId && { baseRevisionId }),
      }, plan.fingerprint, label.trim() || `Merge ${source?.name ?? "branch"}`);
      await merged();
      setPlan(undefined);
      setResolutions({});
      setMessage({ error: false, text: `Merged into ${target.name}. The other branch is unchanged.` });
    } catch (error) {
      setMessage({ error: true, text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  if (branches.length < 2) return <EmptyState icon="branch" title="Nothing to merge yet">There is only one branch. Open Revisions, select one, and start a new branch from it to try an idea. Bring it back here when you like it.</EmptyState>;

  return (
    <div className={`${styles.toolCard} ${styles.mergeCard}`}>
      <p>The changes go into <strong>{target.name}</strong>. Save a revision on both branches first.</p>
      <label>Bring in the changes from
        <select value={sourceId} disabled={busy} onChange={(event) => {
          setSourceId(event.target.value);
          setPlan(undefined);
          setResolutions({});
          setBase(undefined);
        }}>
          <option value="">Select</option>
          {branches.filter(({ id }) => id !== target.id).map(({ id, name, dirty }) =>
            <option key={id} value={id}>{name}{dirty ? " · needs a revision" : ""}</option>)}
        </select>
      </label>
      <button type="button" disabled={!sourceId || busy} onClick={() => void review(resolutions)}>See what would change</button>
      {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
      {plan && !plan.baseRevisionId && (
        <label>These branches share several revisions. Choose the one to compare from
          <select value="" disabled={busy} onChange={(event) => {
            setBase(event.target.value);
            void review({}, event.target.value);
          }}>
            <option value="">Select</option>
            {plan.baseCandidates.map((id) => <option key={id} value={id}>{revisionName(id)}</option>)}
          </select>
        </label>
      )}
      {plan?.baseRevisionId && (
        <>
          <p>Compared from “{revisionName(plan.baseRevisionId)}”. {plan.combined.length} {plan.combined.length === 1 ? "change fits" : "changes fit"} together.{" "}
            {plan.conflicts.length ? `${plan.conflicts.filter(({ resolved }) => !resolved).length} of ${plan.conflicts.length} conflicts need your choice.` : "There are no conflicts."}</p>
          {plan.conflicts.map((conflict) => (
            <ConflictEditor key={conflict.pointer} conflict={conflict} target={target.name} source={source?.name ?? "source"} busy={busy}
              choice={resolutions[conflict.pointer]?.choice}
              resolve={(resolution) => void review({ ...resolutions, [conflict.pointer]: resolution })} />
          ))}
          {!!plan.issues.length && (
            <section className={styles.engineeringSection}>
              <h3>Something does not fit</h3>
              <p>The combined model is not valid yet. Change a choice above, or edit a branch and save a new revision.</p>
              <ul>{plan.issues.slice(0, 100).map((issue, index) => <li key={index}><code>{issue.path}</code> {issue.message}</li>)}</ul>
            </section>
          )}
          <details>
            <summary>Show the changes that fit together</summary>
            <ul>{plan.combined.slice(0, 500).map(({ pointer, label: name, side }) =>
              <li key={pointer}>{name} · from {side === "ours" ? target.name : source?.name}</li>)}</ul>
            {plan.combined.length > 500 && <p>Showing 500 of {plan.combined.length}.</p>}
          </details>
          <label>Name (optional)<input value={label} maxLength={256} placeholder={`Merge ${source?.name ?? ""}`} onChange={(event) => setLabel(event.target.value)} /></label>
          <button type="button" className={styles.primaryAction} disabled={!plan.ready || busy} onClick={() => void apply()}>Merge into {target.name}</button>
        </>
      )}
    </div>
  );
}

function ConflictEditor({ conflict, target, source, choice, busy, resolve }: {
  conflict: MergePreview["conflicts"][number]; target: string; source: string; choice?: Resolutions[string]["choice"]; busy: boolean;
  resolve: (resolution: Resolutions[string]) => void;
}) {
  const [draft, setDraft] = useState(() => JSON.stringify(conflict.ours ?? conflict.theirs ?? null, null, 2));
  const [invalid, setInvalid] = useState("");
  return (
    <section className={styles.engineeringSection}>
      <h3>{conflict.label}</h3>
      <p>{reasons[conflict.reason]} {conflict.resolved ? "Resolved." : "Choose a value."}</p>
      <div className={styles.engineeringTwo}>
        <div><small>{target}</small><pre>{show(conflict.ours)}</pre></div>
        <div><small>{source}</small><pre>{show(conflict.theirs)}</pre></div>
      </div>
      <div className={styles.editorActions}>
        <button type="button" disabled={busy} aria-pressed={choice === "ours"} onClick={() => resolve({ choice: "ours" })}>Keep {target}</button>
        <button type="button" disabled={busy} aria-pressed={choice === "theirs"} onClick={() => resolve({ choice: "theirs" })}>Use {source}</button>
      </div>
      <details>
        <summary>See the original value, or write your own</summary>
        <pre>{show(conflict.base)}</pre>
        <label>Manual value (JSON)<textarea rows={6} value={draft} onChange={(event) => setDraft(event.target.value)} /></label>
        <button type="button" disabled={busy} aria-pressed={choice === "value"} onClick={() => {
          try {
            const value = JSON.parse(draft) as never;
            setInvalid("");
            resolve({ choice: "value", value });
          } catch {
            setInvalid("Enter valid JSON.");
          }
        }}>Use this value</button>
        {invalid && <p role="alert">{invalid}</p>}
      </details>
    </section>
  );
}
