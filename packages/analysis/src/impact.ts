import { architectureScope, planRemoval, reduceEdit, scopePath, validateDocument } from "@systemarch/domain";
import type { ArchitectureDocument, EditCommand, RemovalPlan, RemovalTarget, TraceRef } from "@systemarch/domain";
import { changeFields } from "./hypothetical.js";
import type { HypotheticalEdit } from "./hypothetical.js";
import { ArchitectureGraph, traverse } from "./graph.js";
import type { EdgeFamily, GraphEdge, PathStep, Traversal } from "./graph.js";
import { review } from "./review.js";
import type { Finding } from "./review.js";

export const changeKinds = {
  delete: "Delete it", configure: "Change its values", contract: "Change its contract", capacity: "Change its capacity",
  boundary: "Change its ports or boundary", deployment: "Change where it runs", rename: "Rename it",
} as const;
export type ChangeKind = keyof typeof changeKinds;
export interface ProposedChange { kind: ChangeKind; subject: TraceRef; edits?: HypotheticalEdit[] }

const everything: EdgeFamily[] = ["connections", "containment", "ports", "contracts", "trace", "engineering", "deployment"];
const relevant: Record<ChangeKind, EdgeFamily[]> = {
  delete: everything, configure: ["connections", "containment", "trace", "engineering", "deployment"], contract: ["connections", "containment", "ports", "contracts", "trace", "engineering"],
  capacity: ["connections", "containment", "trace", "engineering", "deployment"], boundary: ["connections", "containment", "ports", "contracts", "trace", "engineering"],
  deployment: ["connections", "containment", "trace", "deployment"], rename: ["trace", "engineering"],
};

/** Which end of an edge may notice a change at the other end. */
function follows(edge: GraphEdge, reversed: boolean) {
  if (edge.family === "connections") {
    if (edge.kind === "publishes") return !reversed;
    return edge.kind === "writes" || edge.kind === "custom" || reversed;
  }
  if (edge.family === "containment" || edge.kind === "maps to") return reversed;
  return true;
}

const architecture = new Set(["component", "scope"]);
/** Details and documents end a path, unless the change starts there. Otherwise every shared document would connect unrelated parts. */
function expands(ref: TraceRef, previous: TraceRef | undefined) {
  if (!previous || architecture.has(ref.kind)) return true;
  if (ref.kind === "relationship" || ref.kind === "interface") return !architecture.has(previous.kind);
  return !architecture.has(previous.kind) && previous.kind !== "relationship" && previous.kind !== "interface";
}

export function affectedBy(graph: ArchitectureGraph, change: ProposedChange, maxDepth: number, maxNodes = 10_000): Traversal {
  const families = new Set(relevant[change.kind]);
  return traverse(graph, change.subject, { maxDepth, maxNodes }, (ref, previous): PathStep[] => expands(ref, previous) ? [
    ...graph.out(ref).map((edge) => ({ edge, reversed: false })), ...graph.in(ref).map((edge) => ({ edge, reversed: true })),
  ].filter(({ edge, reversed }) => families.has(edge.family) && follows(edge, reversed)) : []);
}

export interface Impact {
  reached: Traversal;
  /** What a deletion removes and repairs. */
  removal?: RemovalPlan;
  edit: { state: "applied" } | { state: "rejected"; message: string } | { state: "unchanged" | "not-modeled" };
  findings?: { added: Finding[]; resolved: Finding[] };
}

const removable = new Set<string>(["scope", "component", "interface", "relationship", "group", "artifact"]);
const isRemovable = (ref: TraceRef): ref is TraceRef & RemovalTarget => removable.has(ref.kind);

/** Works on a copy. The given document is never changed. */
export function previewImpact(document: ArchitectureDocument, change: ProposedChange, maxDepth: number): Impact {
  const { subject, edits = [] } = change, reached = affectedBy(new ArchitectureGraph(document), change, maxDepth);
  let next: ArchitectureDocument | undefined, removal: RemovalPlan | undefined;
  if (change.kind === "delete") {
    if (!isRemovable(subject)) return { reached, edit: { state: "not-modeled" } };
    removal = planRemoval(document, [subject], { deleteOwned: false });
    next = removal.document;
    if (!next) return { reached, removal, edit: { state: "rejected", message: removal.blockers.join(" ") } };
  } else {
    if (!changeFields(document, change.kind, subject).length) return { reached, edit: { state: "not-modeled" } };
    if (!edits.length) return { reached, edit: { state: "unchanged" } };
    next = document;
    for (const edit of edits) {
      const result = reduceEdit(next, { ...edit, commandId: subject.id, expectedWorkingVersion: 0 } as EditCommand, () => undefined, () => crypto.randomUUID(), 0);
      if (!result.ok) return { reached, edit: { state: "rejected", message: result.message } };
      next = result.document;
    }
    const checked = validateDocument(next);
    if (!checked.ok) return { reached, edit: { state: "rejected", message: checked.issues.slice(0, 5).map(({ message }) => message).join(" ") } };
  }
  const before = review(document).findings, after = review(next).findings;
  const [old, current] = [before, after].map((list) => new Set(list.map(({ id }) => id)));
  return { reached, ...(removal && { removal }), edit: { state: "applied" }, findings: { added: after.filter(({ id }) => !old!.has(id)), resolved: before.filter(({ id }) => !current!.has(id)) } };
}

/** Keep only items that belong to a scope or to anything inside it. */
export function withinScope(document: ArchitectureDocument, reached: Traversal, scopeId: string): Traversal {
  return { ...reached, hits: reached.hits.filter(({ ref }) => {
    const owner = architectureScope(document, ref);
    return owner !== undefined && scopePath(document, owner).some(({ id }) => id === scopeId);
  }) };
}
