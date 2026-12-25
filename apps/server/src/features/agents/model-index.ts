import { artifactParts, definitionKey, isArchitectureRef } from "@systemarch/domain";
import type { ArchitectureDocument, Artifact, Definition, TraceRef } from "@systemarch/domain";
import { agentKinds } from "@systemarch/local-http/agent";
import type { AgentKind, AgentRef } from "@systemarch/local-http/agent";

/** One addressable thing in a branch. `value` is the authored object itself, never a copy with other rules. */
export interface Item {
  kind: AgentKind;
  id: string;
  name: string;
  type?: string | undefined;
  status?: string | undefined;
  tags?: readonly string[] | undefined;
  scopeId?: string | undefined;
  /** The nearest container or owner. */
  parent?: AgentRef | undefined;
  /** The list inside the parent, such as `request`. */
  list?: string | undefined;
  value: Readonly<Record<string, unknown>>;
}

export const itemKey = (kind: string, id: string) => `${kind}:${id}`;
const kindOrder = new Map<string, number>(agentKinds.map((kind, index) => [kind, index]));
const text = (value: unknown) => typeof value === "string" ? value : undefined;
export const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export const compareItems = (a: Item, b: Item) =>
  kindOrder.get(a.kind)! - kindOrder.get(b.kind)! || compare(a.name, b.name) || compare(a.id, b.id);

const partType = (value: Readonly<Record<string, unknown>>) => text(value.kind) ?? text(value.type) ?? text(value.method) ?? text(value.shape) ?? text(value.classification) ?? text(value.protocol);

export function definitionItem(definition: Definition, source: "branch" | "built-in"): Item {
  return { kind: "definition", id: definitionKey(definition.id, definition.version), name: definition.name, type: definition.category, status: source, value: definition };
}

/** Everything that can be read from one version of a branch, built once from the validated document. */
export class ModelIndex {
  readonly items = new Map<string, Item>();
  readonly sorted: Item[];
  private readonly childrenByParent = new Map<string, Item[]>();

  constructor(readonly document: ArchitectureDocument) {
    const { semantic: s, presentation: p } = document;
    const add = (item: Item) => { this.items.set(itemKey(item.kind, item.id), item); };
    const scopeOfComponent = (id: string | undefined) => id === undefined ? undefined : s.components[id]?.scopeId;
    const scopeOf = (ref: TraceRef | undefined): string | undefined => {
      switch (ref?.kind) {
        case "scope": return ref.id;
        case "component": return scopeOfComponent(ref.id);
        case "interface": return scopeOfComponent(s.interfaces?.[ref.id]?.ownerComponentId);
        case "relationship": return scopeOfComponent(s.relationships?.[ref.id]?.source.componentId);
        case "group": return s.groups?.[ref.id]?.scopeId;
        default: return undefined;
      }
    };
    for (const scope of Object.values(s.scopes)) add({ kind: "scope", id: scope.id, name: scope.name, scopeId: scope.id, ...(scope.ownerComponentId && { parent: { kind: "component", id: scope.ownerComponentId } }), value: scope });
    for (const component of Object.values(s.components)) add({ kind: "component", id: component.id, name: component.name, type: definitionKey(component.definitionRef.definitionId, component.definitionRef.version), tags: component.tags, scopeId: component.scopeId, parent: { kind: "scope", id: component.scopeId }, value: component });
    for (const port of Object.values(s.interfaces ?? {})) add({ kind: "interface", id: port.id, name: port.name, type: port.interaction, status: port.direction, scopeId: scopeOfComponent(port.ownerComponentId), parent: { kind: "component", id: port.ownerComponentId }, value: port });
    const nameOf = (id: string) => s.components[id]?.name ?? id;
    for (const edge of Object.values(s.relationships ?? {})) add({ kind: "relationship", id: edge.id, name: edge.label || `${nameOf(edge.source.componentId)} → ${nameOf(edge.target.componentId)}`, type: edge.kind, scopeId: scopeOfComponent(edge.source.componentId), value: edge });
    for (const entry of Object.values(s.relationshipKinds ?? {})) add({ kind: "relationship-kind", id: entry.id, name: entry.name, value: entry });
    for (const group of Object.values(s.groups ?? {})) add({ kind: "group", id: group.id, name: group.name, scopeId: group.scopeId, parent: { kind: "scope", id: group.scopeId }, value: group });
    for (const { definition } of s.definitions ?? []) add(definitionItem(definition, "branch"));
    for (const artifact of Object.values(s.artifacts ?? {})) {
      const scopeId = scopeOf(artifact.ownerRef && isArchitectureRef(artifact.ownerRef) ? artifact.ownerRef : undefined);
      add({ kind: "artifact", id: artifact.id, name: artifact.title, type: artifact.kind, status: statusOf(artifact), tags: artifact.tags, scopeId, parent: artifact.ownerRef, value: artifact });
      for (const { ref, list, parent, value } of artifactParts(artifact)) {
        const name = text(value.name) || text(value.statement) || text(value.label) || text(value.metric) || text(value.kind) || ref.kind;
        add({ kind: ref.kind, id: ref.id, name, type: partType(value), scopeId, parent, list, value });
      }
    }
    for (const link of Object.values(s.traceLinks ?? {})) add({ kind: "trace", id: link.id, name: link.customKind ?? link.kind, type: link.kind, value: link });
    for (const scenario of Object.values(s.scenarios ?? {})) add({ kind: "scenario", id: scenario.id, name: scenario.name, type: scenario.kind, parent: { kind: "artifact", id: scenario.flowId }, value: scenario });
    for (const rule of Object.values(s.reviewRules ?? {})) add({ kind: "review-rule", id: rule.id, name: rule.name, type: rule.severity, status: rule.enabled ? "enabled" : "disabled", value: rule });
    for (const [id, setting] of Object.entries(s.reviewSettings ?? {})) add({ kind: "review-setting", id, name: id, type: setting.severity, status: setting.enabled ? "enabled" : "disabled", value: setting });
    for (const view of Object.values(p.views ?? {})) add({ kind: "view", id: view.id, name: view.name, type: view.kind, scopeId: view.scopeId, parent: { kind: "scope", id: view.scopeId }, value: view });
    for (const view of Object.values(p.engineeringViews ?? {})) add({ kind: "diagram-layout", id: view.id, name: view.name, parent: { kind: "artifact", id: view.artifactId }, value: view });

    this.sorted = [...this.items.values()].sort(compareItems);
    for (const item of this.sorted) {
      if (!item.parent) continue;
      const key = itemKey(item.parent.kind, item.parent.id), list = this.childrenByParent.get(key);
      if (list) list.push(item); else this.childrenByParent.set(key, [item]);
    }
  }

  get(ref: AgentRef) { return this.items.get(itemKey(ref.kind, ref.id)); }
  children(ref: AgentRef): readonly Item[] { return this.childrenByParent.get(itemKey(ref.kind, ref.id)) ?? []; }
  /** Every item with this ID. IDs are unique, except that a property name may equal a rule ID. */
  label(ref: AgentRef) { return this.get(ref)?.name ?? ref.id; }
}

function statusOf(artifact: Artifact) { return artifact.kind === "decision" ? artifact.body.decisionStatus : artifact.status; }
