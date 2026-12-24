import { ArchitectureGraph, describePath } from "@systemarch/analysis";
import type { Finding, Traversal } from "@systemarch/analysis";
import { contentHash } from "@systemarch/domain";
import type { ArchitectureDocument, TraceRef } from "@systemarch/domain";
import { useEffect, useState } from "react";
import type { CanvasMark, CanvasOverlay } from "../projects/canvas-overlay.js";
import styles from "../projects/projects.module.css";
import type { useBranchCommands } from "../projects/useBranchCommands.js";

export interface PageProps {
  commands: ReturnType<typeof useBranchCommands>;
  graph: ArchitectureGraph;
  semanticHash: string;
  navigate: (ref: TraceRef) => void;
  showOverlay: (overlay: CanvasOverlay) => void;
}

/** Changes with the model, never with layout. */
export function useSemanticHash({ semantic }: ArchitectureDocument) {
  const [hash, setHash] = useState("");
  useEffect(() => {
    let active = true;
    void contentHash(semantic).then((next) => { if (active) setHash(next); });
    return () => { active = false; };
  }, [semantic]);
  return hash;
}

/** Components to mark for a reference. Documents and scopes have no place on the canvas. */
export function markedComponents({ semantic }: ArchitectureDocument, { kind, id }: TraceRef): string[] {
  if (kind === "component") return [id];
  if (kind === "interface") return semantic.interfaces?.[id] ? [semantic.interfaces[id].ownerComponentId] : [];
  const edge = kind === "relationship" ? semantic.relationships?.[id] : undefined;
  return edge ? [edge.source.componentId, edge.target.componentId] : [];
}

export function findingMarks(document: ArchitectureDocument, findings: readonly Finding[]) {
  const marks: Record<string, CanvasMark> = {};
  // Findings arrive most severe first, so the first mark wins.
  for (const { severity, subjectRefs } of findings) for (const ref of subjectRefs) for (const id of markedComponents(document, ref)) marks[id] ??= severity;
  return marks;
}

export function RefButton({ graph, target, navigate }: { graph: ArchitectureGraph; target: TraceRef; navigate: (ref: TraceRef) => void }) {
  return <button type="button" onClick={() => navigate(target)}>{graph.label(target)} <small>{target.kind}</small></button>;
}

export function TraversalTable({ graph, start, result, navigate }: { graph: ArchitectureGraph; start: TraceRef; result: Traversal; navigate: (ref: TraceRef) => void }) {
  const shown = result.hits.slice(0, 500);
  return (
    <>
      {result.truncated && <p role="status">The search stopped at its item limit. This list is incomplete.</p>}
      {!result.truncated && result.deeper && <p role="status">More items are connected beyond the chosen distance.</p>}
      {result.hits.length > shown.length && <p>Showing the first {shown.length} of {result.hits.length}.</p>}
      {!result.hits.length ? <p>Nothing matches.</p> : (
        <table className={styles.engineeringTable}>
          <thead><tr><th>Item</th><th>Distance</th><th>Path</th></tr></thead>
          <tbody>{shown.map((hit) => (
            <tr key={`${hit.ref.kind}:${hit.ref.id}`}>
              <td><RefButton graph={graph} target={hit.ref} navigate={navigate} /></td>
              <td>{hit.depth === 1 ? "1 (direct)" : hit.depth}</td>
              <td>{describePath(graph, start, hit.path)}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </>
  );
}
