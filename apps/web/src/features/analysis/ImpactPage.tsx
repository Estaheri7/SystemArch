import { changeEdits, changeFields, changeKinds, previewImpact, withinScope } from "@systemarch/analysis";
import type { ChangeKind, Impact, ProposedChange } from "@systemarch/analysis";
import { scopePath } from "@systemarch/domain";
import type { TraceRef } from "@systemarch/domain";
import { useState } from "react";
import { errorMessage } from "../projects/api.js";
import { ReferencePicker } from "../projects/EngineeringWorkspace.js";
import styles from "../projects/projects.module.css";
import { RemovalSummary } from "../projects/RemovalDialog.js";
import { FindingList } from "./ReviewPage.js";
import { markedComponents, TraversalTable } from "./shared.js";
import type { PageProps } from "./shared.js";

export function ImpactPage({ commands: { working }, graph, semanticHash, navigate, showOverlay }: PageProps) {
  const document = working.state;
  const [subject, setSubject] = useState<TraceRef>();
  const [kind, setKind] = useState<ChangeKind>("delete");
  const [maxDepth, setMaxDepth] = useState(5);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ impact: Impact; change: ProposedChange; hash: string }>();
  const [scopeId, setScopeId] = useState("");
  const [error, setError] = useState("");

  const fields = subject ? changeFields(document, kind, subject) : [];

  function preview() {
    if (!subject) return;
    setError("");
    try {
      const change: ProposedChange = { kind, subject, edits: changeEdits(document, kind, subject, drafts) };
      setResult({ change, hash: semanticHash, impact: previewImpact(document, change, maxDepth) });
    } catch (cause) { setError(errorMessage(cause)); }
  }

  const stale = result && result.hash !== semanticHash;
  const { impact, change } = result ?? {};
  // A scope can disappear while it is chosen here.
  const reached = impact && (document.semantic.scopes[scopeId] ? withinScope(document, impact.reached, scopeId) : impact.reached);
  return (
    <>
      <h2>Change impact</h2>
      <p>See what a change could touch before making it. The preview uses a copy, so the branch stays as it is.</p>
      <div className={styles.form}>
        <ReferencePicker document={document} value={subject} change={(ref) => { setSubject(ref); setDrafts({}); setResult(undefined); }} label="What would change" />
        <div className={styles.engineeringTwo}>
          <label>Change<select value={kind} onChange={(event) => { setKind(event.target.value as ChangeKind); setDrafts({}); setResult(undefined); }}>
            {(Object.keys(changeKinds) as ChangeKind[]).map((name) => <option key={name} value={name}>{changeKinds[name]}</option>)}
          </select></label>
          <label>Greatest distance<input type="number" min={1} max={20} value={maxDepth} onChange={({ target }) => {
            if (Number.isInteger(target.valueAsNumber)) setMaxDepth(Math.min(20, Math.max(1, target.valueAsNumber)));
          }} /></label>
        </div>
        {fields.map((field) => {
          const props = { value: drafts[field.key] ?? field.value, onChange: ({ target }: { target: { value: string } }) => { setDrafts({ ...drafts, [field.key]: target.value }); setResult(undefined); } };
          return <label key={field.key}>{field.label}{field.options
            ? <select {...props}>{field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select> : <input {...props} />}</label>;
        })}
        {subject && kind !== "delete" && !fields.length && <p>This item has nothing of that kind to change. The preview shows connected items only.</p>}
        <label>Show items in<select value={scopeId} onChange={({ target }) => setScopeId(target.value)}><option value="">Every scope</option>
          {Object.values(document.semantic.scopes).map((scope) => <option key={scope.id} value={scope.id}>{scopePath(document, scope.id).map(({ name }) => name).join(" / ")}</option>)}</select></label>
        <button type="button" className={styles.primaryAction} disabled={!subject || !semanticHash} onClick={preview}>Preview impact</button>
        {error && <p role="alert">{error}</p>}
      </div>
      {impact && change && reached && (
        <>
          {stale && <p role="alert">The model changed after this preview. Preview it again.</p>}
          {impact.edit.state === "rejected" && <p role="status">The model would refuse this change: {impact.edit.message}</p>}
          {impact.edit.state === "not-modeled" && <p role="status">This kind of change has no exact edit for this item, so only connected items are shown.</p>}
          {impact.edit.state === "unchanged" && <p role="status">No value was changed, so only connected items are shown. Edit a value above to compare findings.</p>}
          {impact.removal && <RemovalSummary plan={impact.removal} />}
          <h3>Could be affected ({reached.hits.filter(({ depth }) => depth === 1).length} directly, {reached.hits.filter(({ depth }) => depth > 1).length} indirectly)</h3>
          <p>Each path shows why an item is listed. It does not predict a failure.{reached.hits.length !== impact.reached.hits.length && ` ${impact.reached.hits.length - reached.hits.length} items outside the chosen scope are hidden.`}</p>
          <button type="button" disabled={stale} onClick={() => showOverlay({
            label: `Could be affected by ${graph.label(change.subject)}`, workingVersion: working.workingVersion,
            marks: { ...Object.fromEntries(reached.hits.flatMap(({ ref }) => markedComponents(document, ref)).map((id) => [id, "warning"])),
              ...Object.fromEntries(markedComponents(document, change.subject).map((id) => [id, "focus"])) },
          })}>Show on canvas</button>
          <TraversalTable graph={graph} start={change.subject} result={reached} navigate={navigate} />
          {impact.findings && (
            <>
              <h3>Review findings that would appear ({impact.findings.added.length})</h3>
              <FindingList findings={impact.findings.added} graph={graph} navigate={navigate} />
              <h3>Review findings that would go away ({impact.findings.resolved.length})</h3>
              <FindingList findings={impact.findings.resolved} graph={graph} navigate={navigate} />
            </>
          )}
        </>
      )}
    </>
  );
}
