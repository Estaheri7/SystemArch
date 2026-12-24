import { changeKinds, previewImpact } from "@systemarch/analysis";
import type { ChangeKind, Impact, ProposedChange } from "@systemarch/analysis";
import { definitionKey } from "@systemarch/domain";
import type { TraceRef } from "@systemarch/domain";
import { useState } from "react";
import { errorMessage } from "../projects/api.js";
import { ReferencePicker } from "../projects/EngineeringWorkspace.js";
import styles from "../projects/projects.module.css";
import { formatValue, parseValue } from "../projects/property-values.js";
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
  const [error, setError] = useState("");

  const component = subject?.kind === "component" ? document.semantic.components[subject.id] : undefined;
  const properties = component && document.semantic.definitions?.find(({ definition }) =>
    definitionKey(definition.id, definition.version) === definitionKey(component.definitionRef.definitionId, component.definitionRef.version))?.definition.properties;

  function preview() {
    if (!subject) return;
    setError("");
    try {
      const values = { ...component?.values };
      if (kind === "configure") for (const property of properties ?? []) {
        const draft = drafts[property.key];
        if (draft === undefined) continue;
        const value = parseValue(property, draft);
        if (value === undefined) delete values[property.key];
        else values[property.key] = value;
      }
      const change: ProposedChange = { kind, subject, ...(kind === "configure" && component && { values }) };
      setResult({ change, hash: semanticHash, impact: previewImpact(document, change, maxDepth) });
    } catch (cause) { setError(errorMessage(cause)); }
  }

  const stale = result && result.hash !== semanticHash;
  const { impact, change } = result ?? {};
  return (
    <>
      <h2>Change impact</h2>
      <p>See what a change could touch before making it. The preview uses a copy, so the branch stays as it is.</p>
      <div className={styles.form}>
        <ReferencePicker document={document} value={subject} change={(ref) => { setSubject(ref); setDrafts({}); setResult(undefined); }} label="What would change" />
        <div className={styles.engineeringTwo}>
          <label>Change<select value={kind} onChange={(event) => { setKind(event.target.value as ChangeKind); setResult(undefined); }}>
            {(Object.keys(changeKinds) as ChangeKind[]).map((name) => <option key={name} value={name}>{changeKinds[name]}</option>)}
          </select></label>
          <label>Greatest distance<input type="number" min={1} max={20} value={maxDepth} onChange={({ target }) => {
            if (Number.isInteger(target.valueAsNumber)) setMaxDepth(Math.min(20, Math.max(1, target.valueAsNumber)));
          }} /></label>
        </div>
        {kind === "configure" && component && properties?.map((property) => (
          <label key={property.key}>{property.label}{property.type === "quantity" ? ` (${property.unit})` : ""}
            <input value={drafts[property.key] ?? (() => {
              const value = component.values?.[property.key];
              return typeof value === "object" && "unit" in value ? String(value.value) : formatValue(value);
            })()} onChange={(event) => setDrafts({ ...drafts, [property.key]: event.target.value })} />
          </label>
        ))}
        <button type="button" className={styles.primaryAction} disabled={!subject || !semanticHash} onClick={preview}>Preview impact</button>
        {error && <p role="alert">{error}</p>}
      </div>
      {impact && change && (
        <>
          {stale && <p role="alert">The model changed after this preview. Preview it again.</p>}
          {impact.edit.state === "rejected" && <p role="status">The model would refuse this change: {impact.edit.message}</p>}
          {impact.edit.state === "not-modeled" && <p role="status">This kind of change has no exact edit, so only connected items are shown.</p>}
          {impact.blockers.length > 0 && <><h3>Must be removed first</h3><ul>{impact.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul></>}
          <h3>Could be affected ({impact.reached.hits.filter(({ depth }) => depth === 1).length} directly, {impact.reached.hits.filter(({ depth }) => depth > 1).length} indirectly)</h3>
          <p>Each path shows why an item is listed. It does not predict a failure.</p>
          <button type="button" disabled={stale} onClick={() => showOverlay({
            label: `Could be affected by ${graph.label(change.subject)}`, workingVersion: working.workingVersion,
            marks: { ...Object.fromEntries(impact.reached.hits.flatMap(({ ref }) => markedComponents(document, ref)).map((id) => [id, "warning"])),
              ...Object.fromEntries(markedComponents(document, change.subject).map((id) => [id, "focus"])) },
          })}>Show on canvas</button>
          <TraversalTable graph={graph} start={change.subject} result={impact.reached} navigate={navigate} />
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
