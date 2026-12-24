import { artifactChildren, engineeringTraceMatrix, traceRefLabel } from "@systemarch/domain";
import type { ArchitectureDocument, Relationship, TraceRef } from "@systemarch/domain";

export const edgeFamilies = ["connections", "containment", "ports", "contracts", "trace", "engineering", "deployment"] as const;
export type EdgeFamily = typeof edgeFamilies[number];
export const familyLabels: Record<EdgeFamily, string> = {
  connections: "Component relationships", containment: "Scopes and interiors", ports: "Ports and link details", contracts: "Contract bindings",
  trace: "Trace links", engineering: "References inside engineering documents", deployment: "Deployment placement",
};

export interface GraphEdge {
  family: EdgeFamily;
  kind: string;
  from: TraceRef;
  to: TraceRef;
  /** The relationship that this edge stands for. */
  via?: TraceRef;
}
export const refKey = ({ kind, id }: TraceRef) => `${kind}:${id}`;
const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export class ArchitectureGraph {
  private readonly outgoing = new Map<string, GraphEdge[]>();
  private readonly incoming = new Map<string, GraphEdge[]>();
  private readonly childLabels = new Map<string, string>();

  constructor(readonly document: ArchitectureDocument) {
    const { scopes, components, interfaces = {}, relationships = {}, artifacts = {} } = document.semantic;
    const edges: GraphEdge[] = [];
    const ref = (kind: "scope" | "component" | "interface" | "relationship", id: string): TraceRef => ({ kind, id });
    for (const component of Object.values(components)) {
      edges.push({ family: "containment", kind: "contains", from: ref("scope", component.scopeId), to: ref("component", component.id) });
    }
    for (const scope of Object.values(scopes)) {
      if (scope.ownerComponentId) edges.push({ family: "containment", kind: "interior", from: ref("component", scope.ownerComponentId), to: ref("scope", scope.id) });
    }
    for (const port of Object.values(interfaces)) {
      edges.push({ family: "ports", kind: "has port", from: ref("component", port.ownerComponentId), to: ref("interface", port.id) });
      if (port.mapping) edges.push({ family: "ports", kind: "maps to", from: ref("interface", port.id), to: ref("interface", port.mapping.interfaceId) });
    }
    for (const { id, kind, source, target } of Object.values(relationships)) {
      const via = ref("relationship", id);
      edges.push({ family: "connections", kind, from: ref("component", source.componentId), to: ref("component", target.componentId), via });
      for (const [role, endpoint] of [["source", source], ["target", target]] as const) {
        edges.push({ family: "ports", kind: role, from: via, to: ref("component", endpoint.componentId) });
        if (endpoint.interfaceId) edges.push({ family: "ports", kind: `${role} port`, from: via, to: ref("interface", endpoint.interfaceId) });
      }
    }
    const deployed = (kind: string) => kind.startsWith("deployment") || kind === "environment";
    for (const row of engineeringTraceMatrix(document)) {
      edges.push({
        family: row.source === "trace" ? "trace" : row.kind === "contract binding" ? "contracts" : deployed(row.from.kind) || deployed(row.to.kind) ? "deployment" : "engineering",
        kind: row.kind, from: row.from, to: row.to,
      });
    }
    for (const artifact of Object.values(artifacts)) for (const { ref: child, name } of artifactChildren(artifact)) this.childLabels.set(refKey(child), `${artifact.title} › ${name}`);

    for (const edge of edges) {
      for (const [index, end] of [[this.outgoing, edge.from], [this.incoming, edge.to]] as const) {
        const list = index.get(refKey(end));
        if (list) list.push(edge);
        else index.set(refKey(end), [edge]);
      }
    }
    // Neighbor order depends on model identity only, never on insertion or layout.
    const identity = (edge: GraphEdge) => [refKey(edge.from), refKey(edge.to), edge.family, edge.kind, edge.via?.id ?? ""].join("|");
    for (const index of [this.outgoing, this.incoming]) for (const list of index.values()) list.sort((a, b) => order(identity(a), identity(b)));
  }

  label(ref: TraceRef) {
    return this.childLabels.get(refKey(ref)) ?? traceRefLabel(this.document, ref);
  }
  out(ref: TraceRef): readonly GraphEdge[] { return this.outgoing.get(refKey(ref)) ?? []; }
  in(ref: TraceRef): readonly GraphEdge[] { return this.incoming.get(refKey(ref)) ?? []; }
}

export interface PathStep { edge: GraphEdge; /** True when the edge was followed from its target to its source. */ reversed: boolean }
export interface GraphHit { ref: TraceRef; label: string; depth: number; path: PathStep[] }
export interface Traversal {
  hits: GraphHit[];
  /** The node budget stopped the search before every match was visited. */
  truncated: boolean;
  /** More items are connected beyond the chosen depth. */
  deeper: boolean;
}

export const traversalLimits = { depth: 20, nodes: 10_000 };

/** Breadth-first search. `next` returns the steps allowed from a node. */
export function traverse(graph: ArchitectureGraph, start: TraceRef, limits: { maxDepth: number; maxNodes: number },
  next: (ref: TraceRef, previous: TraceRef | undefined) => PathStep[]): Traversal {
  const maxDepth = Math.min(Math.max(1, limits.maxDepth), traversalLimits.depth), maxNodes = Math.min(Math.max(1, limits.maxNodes), traversalLimits.nodes);
  type Visit = { ref: TraceRef; depth: number; step?: PathStep; previous?: Visit };
  const seen = new Set([refKey(start)]), queue: Visit[] = [{ ref: start, depth: 0 }];
  let truncated = false, deeper = false;
  for (const visit of queue) {
    for (const step of next(visit.ref, visit.previous?.ref)) {
      const ref = step.reversed ? step.edge.from : step.edge.to, key = refKey(ref);
      if (seen.has(key)) continue;
      if (visit.depth >= maxDepth) { deeper = true; break; }
      if (queue.length > maxNodes) { truncated = true; break; }
      seen.add(key);
      queue.push({ ref, depth: visit.depth + 1, step, previous: visit });
    }
    if (truncated) break;
  }
  const hits = queue.slice(1).map(({ ref, depth, step, previous }): GraphHit => {
    const path = [step!];
    for (let visit = previous; visit?.step; visit = visit.previous) path.unshift(visit.step);
    return { ref, label: graph.label(ref), depth, path };
  });
  return { hits, truncated, deeper };
}

export interface GraphQuery {
  start: TraceRef;
  families: EdgeFamily[];
  /** Applies to component relationships only. Empty means every kind. */
  relationshipKinds: Relationship["kind"][];
  direction: "outbound" | "inbound" | "both";
  maxDepth: number;
  maxNodes: number;
  /** Keep the search inside this scope. */
  scopeId?: string;
}

export function queryGraph(graph: ArchitectureGraph, query: GraphQuery): Traversal {
  const families = new Set(query.families), kinds = new Set<string>(query.relationshipKinds);
  const { components } = graph.document.semantic;
  const allowed = (edge: GraphEdge, ref: TraceRef) => families.has(edge.family) &&
    (edge.family !== "connections" || !kinds.size || kinds.has(edge.kind)) &&
    (!query.scopeId || (ref.kind !== "component" || components[ref.id]?.scopeId === query.scopeId) && (ref.kind !== "scope" || ref.id === query.scopeId));
  return traverse(graph, query.start, query, (ref) => [
    ...(query.direction === "inbound" ? [] : graph.out(ref).filter((edge) => allowed(edge, edge.to)).map((edge) => ({ edge, reversed: false }))),
    ...(query.direction === "outbound" ? [] : graph.in(ref).filter((edge) => allowed(edge, edge.from)).map((edge) => ({ edge, reversed: true }))),
  ]);
}

export function describePath(graph: ArchitectureGraph, start: TraceRef, path: readonly PathStep[]) {
  return path.reduce((text, { edge, reversed }) =>
    `${text} ${reversed ? "←" : "→"} ${edge.kind} ${reversed ? "←" : "→"} ${graph.label(reversed ? edge.from : edge.to)}`, graph.label(start));
}

/** Groups of components that reach each other, plus components that point to themselves. */
export function cycles(graph: ArchitectureGraph, kinds: ReadonlySet<string>): { components: string[]; relationships: string[] }[] {
  const ids = Object.keys(graph.document.semantic.components).sort(order);
  const links = (id: string, reverse: boolean) => {
    const ref: TraceRef = { kind: "component", id };
    return (reverse ? graph.in(ref) : graph.out(ref)).filter(({ family, kind }) => family === "connections" && kinds.has(kind));
  };
  const finished: string[] = [], seen = new Set<string>();
  for (const root of ids) {
    if (seen.has(root)) continue;
    seen.add(root);
    const stack = [{ id: root, next: links(root, false).map(({ to }) => to.id) }];
    for (let frame = stack.at(-1); frame; frame = stack.at(-1)) {
      const id = frame.next.shift();
      if (id === undefined) { finished.push(frame.id); stack.pop(); }
      else if (!seen.has(id)) { seen.add(id); stack.push({ id, next: links(id, false).map(({ to }) => to.id) }); }
    }
  }
  const group = new Map<string, string>(), members = new Map<string, string[]>();
  for (const root of finished.reverse()) {
    if (group.has(root)) continue;
    group.set(root, root);
    const found = [root];
    for (const id of found) for (const { from } of links(id, true)) if (!group.has(from.id)) { group.set(from.id, root); found.push(from.id); }
    members.set(root, found.sort(order));
  }
  return [...members.values()].flatMap((components) => {
    const inside = new Set(components);
    const relationships = components.flatMap((id) => links(id, false)).filter(({ to }) => inside.has(to.id)).map(({ via }) => via!.id).sort(order);
    return relationships.length ? [{ components, relationships }] : [];
  }).sort((a, b) => order(a.components[0]!, b.components[0]!));
}
