import { engineeringBlockers, portRelationships, previewComponentDelete, previewScopeDelete, reduceEdit } from "@systemarch/domain";
import type { ArchitectureDocument, EditCommand, PropertyValues, TraceRef } from "@systemarch/domain";
import { ArchitectureGraph, traverse } from "./graph.js";
import type { EdgeFamily, GraphEdge, PathStep, Traversal } from "./graph.js";
import { review } from "./review.js";
import type { Finding } from "./review.js";

export const changeKinds = {
  delete: "Delete it", configure: "Change its values", contract: "Change its contract", capacity: "Change its capacity",
  boundary: "Change its ports or boundary", deployment: "Change where it runs", rename: "Rename it",
} as const;
export type ChangeKind = keyof typeof changeKinds;
export interface ProposedChange { kind: ChangeKind; subject: TraceRef; values?: PropertyValues }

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

/** The edit this change stands for, when the model can express it. */
function commandFor(document: ArchitectureDocument, { kind, subject, values }: ProposedChange): EditCommand | undefined {
  const envelope = { commandId: subject.id, expectedWorkingVersion: 0 }, { id } = subject;
  if (kind === "configure" && subject.kind === "component" && values) {
    const component = document.semantic.components[id];
    return component && { ...envelope, kind: "component.update", payload: { id, name: component.name, values } };
  }
  if (kind !== "delete") return undefined;
  switch (subject.kind) {
    case "component": return { ...envelope, kind: "component.delete", payload: { id } };
    case "relationship": return { ...envelope, kind: "relationship.delete", payload: { id } };
    case "interface": return { ...envelope, kind: "interface.delete", payload: { id, removeRelationshipIds: portRelationships(document, id).map((edge) => edge.id) } };
    case "artifact": return { ...envelope, kind: "artifact.delete", payload: { id } };
    case "group": return { ...envelope, kind: "group.delete", payload: { id } };
    default: return undefined;
  }
}

function blockersFor(document: ArchitectureDocument, { id, kind }: TraceRef) {
  if (kind === "component") return previewComponentDelete(document, id).blockers;
  if (kind !== "scope") return engineeringBlockers(document, [{ kind, id }]);
  const plan = previewScopeDelete(document, id);
  return plan ? [...(plan.isRoot ? ["The root scope cannot be deleted."] : []), ...plan.components.map(({ name }) => `Contains “${name}”`),
    ...plan.references.map(({ name }) => `Referenced by “${name}”`), ...plan.engineeringReferences] : [];
}

export interface Impact {
  reached: Traversal;
  /** References that the model requires you to remove before a deletion. */
  blockers: string[];
  edit: { state: "applied" } | { state: "rejected"; message: string } | { state: "not-modeled" };
  findings?: { added: Finding[]; resolved: Finding[] };
}

/** Works on a copy. The given document is never changed. */
export function previewImpact(document: ArchitectureDocument, change: ProposedChange, maxDepth: number): Impact {
  const reached = affectedBy(new ArchitectureGraph(document), change, maxDepth);
  const blockers = change.kind === "delete" ? blockersFor(document, change.subject) : [];
  const command = commandFor(document, change);
  if (!command) return { reached, blockers, edit: { state: "not-modeled" } };
  const result = reduceEdit(document, command, () => undefined, () => crypto.randomUUID(), 0);
  if (!result.ok) return { reached, blockers, edit: { state: "rejected", message: result.message } };
  const before = review(document).findings, after = review(result.document).findings;
  const [old, next] = [before, after].map((list) => new Set(list.map(({ id }) => id)));
  return { reached, blockers, edit: { state: "applied" }, findings: { added: after.filter(({ id }) => !old!.has(id)), resolved: before.filter(({ id }) => !next!.has(id)) } };
}
