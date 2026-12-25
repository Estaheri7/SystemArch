import { edgeFamilies, familyLabels, queryGraph } from "@systemarch/analysis";
import type { EdgeFamily, GraphQuery } from "@systemarch/analysis";
import { relationshipKinds } from "@systemarch/domain";
import type { TraceRef } from "@systemarch/domain";
import { useMemo, useState } from "react";
import { ReferencePicker } from "../projects/EngineeringWorkspace.js";
import styles from "../projects/projects.module.css";
import { markedComponents, TraversalTable } from "./shared.js";
import type { PageProps } from "./shared.js";

type Options = Omit<GraphQuery, "start">;
const toggle = <T,>(items: T[], item: T) => items.includes(item) ? items.filter((entry) => entry !== item) : [...items, item];

export function QueryPage({ commands: { working }, graph, navigate, showOverlay }: PageProps) {
  const document = working.state;
  const [start, setStart] = useState<TraceRef>();
  const [options, setOptions] = useState<Options>({ families: ["connections"], relationshipKinds: [], direction: "both", maxDepth: 3, maxNodes: 1_000 });
  const change = (next: Partial<Options>) => setOptions({ ...options, ...next });
  const result = useMemo(() => start && queryGraph(graph, { ...options, start }), [graph, options, start]);
  const count = (label: string, key: "maxDepth" | "maxNodes", max: number) => (
    <label>{label}<input type="number" min={1} max={max} value={options[key]} onChange={({ target }) => {
      if (Number.isInteger(target.valueAsNumber)) change({ [key]: Math.min(max, Math.max(1, target.valueAsNumber)) });
    }} /></label>
  );
  return (
    <>
      <div className={`${styles.form} ${styles.toolCard}`}>
        <ReferencePicker document={document} value={start} change={setStart} label="Start from" />
        <div className={styles.engineeringTwo}>
          <label>Direction<select value={options.direction} onChange={(event) => change({ direction: event.target.value as Options["direction"] })}>
            <option value="outbound">Outgoing links</option><option value="inbound">Incoming links</option><option value="both">Both</option>
          </select></label>
        </div>
        <details className={styles.moreFilters}><summary>More options</summary><div className={styles.engineeringTwo}>
          <label>Inside<select value={options.scopeId ?? ""} onChange={(event) => change({ scopeId: event.target.value || undefined })}>
            <option value="">Any level</option>{Object.values(document.semantic.scopes).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          {count("Greatest distance", "maxDepth", 20)}
          {count("Most items", "maxNodes", 10_000)}
        </div>
        <fieldset><legend>Follow</legend>{edgeFamilies.map((family: EdgeFamily) => (
          <label key={family} className={styles.checkbox}><input type="checkbox" checked={options.families.includes(family)} onChange={() => change({ families: toggle(options.families, family) })} />{familyLabels[family]}</label>
        ))}</fieldset>
        {options.families.includes("connections") && (
          <fieldset><legend>Kinds of connection (none means all)</legend>{relationshipKinds.map((kind) => (
            <label key={kind} className={styles.checkbox}><input type="checkbox" checked={options.relationshipKinds.includes(kind)} onChange={() => change({ relationshipKinds: toggle(options.relationshipKinds, kind) })} />{kind}</label>
          ))}</fieldset>
        )}
        </details>
      </div>
      {start && result && (
        <>
          <div className={styles.editorActions}>
            <strong>{result.hits.length} found</strong>
            <button type="button" onClick={() => showOverlay({
              label: `Connected to ${graph.label(start)}`, workingVersion: working.workingVersion,
              marks: Object.fromEntries([start, ...result.hits.map(({ ref }) => ref)].flatMap((ref) => markedComponents(document, ref)).map((id) => [id, "focus"])),
            })}>Show on canvas</button>
          </div>
          <TraversalTable graph={graph} start={start} result={result} navigate={navigate} />
        </>
      )}
    </>
  );
}
