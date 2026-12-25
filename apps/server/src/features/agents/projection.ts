import { completeViewLayout, contractNotices, flowReadiness, isPlainObject, partKindOf, relationshipNotices, requirementCoverage, scenarioIssue, scopePath, verificationReadiness } from "@systemarch/domain";
import type { TraceRef } from "@systemarch/domain";
import type { AgentRef } from "@systemarch/local-http/agent";
import type { Item } from "./model-index.js";
import type { Snapshot } from "./snapshots.js";

const maxName = 160, maxInlineText = 1_000, maxInlineItems = 50;

function clip(value: string, bytes: number) {
  const buffer = Buffer.from(value, "utf8");
  let end = Math.min(bytes, buffer.length);
  while (end < buffer.length && end > 0 && (buffer[end]! & 0xc0) === 0x80) end -= 1;
  return { text: buffer.toString("utf8", 0, end), end, total: buffer.length };
}

/** The short form used in every list. */
export function summary(item: Item) {
  const name = clip(item.name, maxName), nested = item.list !== undefined, inScope = item.parent?.kind === "scope" || item.kind === "scope";
  return {
    kind: item.kind, id: item.id, name: name.text, ...(name.end < name.total && { nameClipped: true }),
    ...(item.type !== undefined && { type: item.type }), ...(item.status !== undefined && { status: item.status }),
    ...(item.list !== undefined && { list: item.list }), ...(item.parent && { parent: { kind: item.parent.kind, id: item.parent.id } }),
    ...(item.scopeId !== undefined && !nested && !inScope && { scopeId: item.scopeId }),
  };
}

/** Large template graphs are described, not copied. */
const hidden = new Set(["graph"]);

/**
 * The item's own fields. Parts with their own ID become counts, long texts and lists become markers
 * that say how much there is and how to read it, so nothing disappears without a trace.
 */
export function detail(item: Item): unknown {
  const visit = (value: unknown, name: string): unknown => {
    if (typeof value === "string") {
      const cut = clip(value, maxInlineText);
      return cut.end < cut.total ? { $text: cut.text, bytes: cut.total, next: cut.end } : value;
    }
    if (Array.isArray(value)) {
      if (partKindOf(name) && value.every((entry) => isPlainObject(entry) && typeof entry.id === "string")) return { $parts: value.length };
      return value.length > maxInlineItems ? { $items: value.length } : value.map((entry) => visit(entry, ""));
    }
    if (isPlainObject(value)) {
      if (hidden.has(name)) return { $omitted: "template graph" };
      const entries = Object.entries(value);
      return entries.length > maxInlineItems ? { $items: entries.length } : Object.fromEntries(entries.map(([key, entry]) => [key, visit(entry, key)]));
    }
    return value;
  };
  if (item.kind === "definition") {
    const { properties, ...rest } = item.value as { properties: Record<string, unknown>[] };
    return { ...visit(rest, "") as object, properties: properties.map(({ label: _label, description: _description, ...property }) => property) };
  }
  return Object.fromEntries(Object.entries(item.value).filter(([key]) => key !== "id").map(([key, value]) => [key, visit(value, key)]));
}

/** Follows a path such as `body.rationale` or `result.resources.0`. */
export function fieldValue(item: Item, path: string): { found: boolean; value: unknown } {
  let value: unknown = item.value;
  for (const part of path.split(".")) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, part)) return { found: false, value: undefined };
    value = (value as Record<string, unknown>)[part];
  }
  return { found: true, value };
}

const ownLinks = new Set(["artifact member", "contains", "has port"]);
/** Relationships, traces, bindings and references in both directions. Containment is listed as parent and children instead. */
export function links(snapshot: Snapshot, ref: AgentRef) {
  const { graph, index } = snapshot, start = ref as TraceRef;
  const describe = (direction: "out" | "in") => (direction === "out" ? graph.out(start) : graph.in(start)).filter(({ kind }) => !ownLinks.has(kind)).map((edge) => {
    const other = direction === "out" ? edge.to : edge.from;
    return { direction, kind: edge.kind, family: edge.family, ref: { kind: other.kind, id: other.id }, name: clip(index.label(other), maxName).text, ...(edge.via && { via: edge.via.id }) };
  });
  return [...describe("out"), ...describe("in")];
}

/** Positions only. They have no architectural meaning. */
export function layout(snapshot: Snapshot, item: Item): unknown[] {
  const { semantic, presentation } = snapshot.document, views = Object.values(presentation.views ?? {});
  const placements = (map: Readonly<Record<string, { x: number; y: number }>>, key: string) => Object.entries(map).sort(([a], [b]) => a < b ? -1 : 1).map(([id, position]) => ({ [key]: id, ...position }));
  switch (item.kind) {
    case "component": return views.filter(({ scopeId }) => scopeId === item.scopeId).map((view) => ({ viewId: view.id, view: view.kind, ...completeViewLayout(snapshot.document, view).layoutByEntityId[item.id] }));
    case "relationship": return views.flatMap((view) => view.routeByRelationshipId?.[item.id] ? [{ viewId: view.id, view: view.kind, ...view.routeByRelationshipId[item.id] }] : []);
    case "group": return views.flatMap((view) => view.groupStateById?.[item.id] ? [{ viewId: view.id, ...view.groupStateById[item.id] }] : []);
    case "view": {
      const view = presentation.views?.[item.id];
      return view && semantic.scopes[view.scopeId] ? placements(completeViewLayout(snapshot.document, view).layoutByEntityId, "componentId") : [];
    }
    case "artifact": return placements(presentation.engineeringLayouts?.[item.id] ?? {}, "nodeId");
    case "diagram-layout": return placements(presentation.engineeringViews?.[item.id]?.layoutByNodeId ?? {}, "nodeId");
    default: return [];
  }
}

/** Facts the app derives with its own rules. Nothing here is a measurement. */
export function computed(snapshot: Snapshot, item: Item): Record<string, unknown> {
  const { document, index } = snapshot, { semantic } = document;
  const path = (scopeId: string | undefined) => scopeId ? scopePath(document, scopeId).map(({ name }) => name).join(" / ") : undefined;
  switch (item.kind) {
    case "scope": return { path: path(item.id), components: index.children(item).filter(({ kind }) => kind === "component").length };
    case "component": {
      const edges = Object.values(semantic.relationships ?? {});
      const interior = Object.values(semantic.scopes).find(({ ownerComponentId }) => ownerComponentId === item.id);
      return {
        path: path(item.scopeId), ports: index.children(item).filter(({ kind }) => kind === "interface").length,
        outgoing: edges.filter(({ source }) => source.componentId === item.id).length, incoming: edges.filter(({ target }) => target.componentId === item.id).length,
        ...(interior && { interiorScopeId: interior.id }),
      };
    }
    case "interface": {
      const port = semantic.interfaces![item.id]!;
      return { notices: port.contractId ? contractNotices(document, { kind: "interface", id: port.id }, port.contractId) : [] };
    }
    case "relationship": {
      const edge = semantic.relationships![item.id]!;
      return { notices: [...relationshipNotices(document, edge), ...(edge.contractId ? contractNotices(document, { kind: "relationship", id: edge.id }, edge.contractId) : [])] };
    }
    case "scenario": return { problem: scenarioIssue(document, semantic.scenarios![item.id]!) ?? null, note: "A definition. Results are separate items of kind run." };
    case "artifact": {
      const artifact = semantic.artifacts![item.id]!;
      if (artifact.kind === "requirement") {
        const { status, links: traces, incomplete, total } = requirementCoverage(document, artifact);
        return { coverage: status, traces: traces.length, criteria: total, incompleteCriteria: incomplete };
      }
      if (artifact.kind === "flow") return { missing: flowReadiness(artifact).slice(0, 20) };
      if (artifact.kind === "verification") return { missing: verificationReadiness(artifact, document), note: "A definition. It has not been evaluated here." };
      return {};
    }
    default: return {};
  }
}
