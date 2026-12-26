import { createHash } from "node:crypto";
import { captureComposite, instantiateComposite, remapIds, validateDocument } from "@systemarch/domain";
import type {
  ArchitectureDocument, Artifact, DefinitionPin, DefinitionRef, Port, PropertyValue, Relationship, ReviewRule, Scenario, SchemaField, TraceLink, TraceRef,
} from "@systemarch/domain";

/** Stable IDs keep the sample identical on every computer, so its revisions and packs can be compared. */
export function id(key: string) {
  const hex = createHash("sha256").update(`systemarch-sample:${key}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
export const ref = <Kind extends TraceRef["kind"]>(kind: Kind, key: string) => ({ kind, id: id(key) }) as Extract<TraceRef, { kind: Kind }>;

export type Resolve = (ref: DefinitionRef) => DefinitionPin | undefined;
type Places = Record<string, readonly [x: number, y: number, rotation?: 0 | 90 | 180 | 270]>;
type Status = Artifact["status"];
type Body<Kind extends Artifact["kind"]> = Extract<Artifact, { kind: Kind }>["body"];
type FlowBody = Body<"flow">;
type DataBody = Body<"data-model">;
type Classification = DataBody["entities"][number]["classification"];
interface PortOptions { protocol: string; mapping?: string; contract?: string }
interface ArtifactInput<Kind extends Artifact["kind"]> { kind: Kind; title: string; owner?: TraceRef; description?: string; status?: Status; tags?: string[]; body: Body<Kind> }

/** Schema fields from short lines such as `payload.kind: string?`. Parents come first, and `?` marks an optional field. */
export function fields(prefix: string, lines: readonly string[], describe: Record<string, string> = {}, data: Record<string, TraceRef> = {}): SchemaField[] {
  return lines.map((line) => {
    const [path = "", type = ""] = line.split(": "), parts = path.split("."), name = parts.at(-1)!;
    return {
      id: id(`${prefix}/${path}`), name, type: type.replace("?", "") as SchemaField["type"], required: !type.endsWith("?"), description: describe[path] ?? "",
      ...(parts.length > 1 && { parentId: id(`${prefix}/${parts.slice(0, -1).join(".")}`) }), ...(data[path] && { dataRef: data[path] }),
    };
  });
}

type Entries = Record<string, object>;
interface State {
  semantic: Record<"scopes" | "components" | "groups" | "interfaces" | "relationships" | "relationshipKinds" | "artifacts" | "traceLinks" | "reviewSettings" | "reviewRules" | "scenarios", Entries>;
  presentation: Record<"views" | "engineeringLayouts" | "engineeringViews", Entries>;
  pins: Record<string, DefinitionPin>;
}

/** Collects the parts of a design under readable keys. `document()` checks the result like every other edit. */
export class SampleBuilder {
  private constructor(private readonly resolve: Resolve, private readonly rootKey: string, private state: State) {}

  static create(resolve: Resolve, rootKey: string, name: string, description?: string) {
    const builder = new SampleBuilder(resolve, rootKey, {
      semantic: { scopes: {}, components: {}, groups: {}, interfaces: {}, relationships: {}, relationshipKinds: {}, artifacts: {}, traceLinks: {}, reviewSettings: {}, reviewRules: {}, scenarios: {} },
      presentation: { views: {}, engineeringLayouts: {}, engineeringViews: {} }, pins: {},
    });
    builder.state.semantic.scopes[id(rootKey)] = { id: id(rootKey), ownerComponentId: null, name, ...(description && { description }) };
    return builder;
  }

  /** Continue a design that was saved before. */
  static from(resolve: Resolve, rootKey: string, { semantic: { rootScopeId: _root, definitions = [], ...semantic }, presentation }: ArchitectureDocument) {
    const { state } = SampleBuilder.create(resolve, rootKey, "");
    return new SampleBuilder(resolve, rootKey, structuredClone({
      semantic: { ...state.semantic, ...semantic as Partial<State["semantic"]> }, presentation: { ...state.presentation, ...presentation as Partial<State["presentation"]> },
      pins: Object.fromEntries(definitions.map((pin) => [`${pin.definition.id}@${pin.definition.version}`, pin])),
    }));
  }

  /** An independent copy, used to start a branch from an earlier stage. */
  copy() { return new SampleBuilder(this.resolve, this.rootKey, structuredClone(this.state)); }

  document(): ArchitectureDocument {
    const { semantic, presentation, pins } = this.state;
    const checked = validateDocument({ schemaVersion: 1, semantic: { ...semantic, rootScopeId: id(this.rootKey), definitions: Object.values(pins) }, presentation });
    if (!checked.ok) {
      const issue = checked.issues[0];
      throw new Error(`The sample project is not valid at ${issue?.path.map(String).join("/")}: ${issue?.message}`);
    }
    return checked.document;
  }

  private pin(definitionRef: DefinitionRef) {
    const pin = this.resolve(definitionRef);
    if (!pin) throw new Error(`The sample project needs ${definitionRef.definitionId}@${definitionRef.version}.`);
    this.state.pins[`${definitionRef.definitionId}@${definitionRef.version}`] = pin;
    return pin;
  }

  scope(key: string, ownerKey: string, name: string, description: string) {
    this.state.semantic.scopes[id(key)] = { id: id(key), ownerComponentId: id(ownerKey), name, description };
  }

  /** `definition` is the short name of a built-in component, or an exact reference. */
  component(key: string, scopeKey: string, name: string, definition: string | DefinitionRef, more: { description?: string; values?: Record<string, PropertyValue>; tags?: string[] } = {}) {
    const definitionRef = typeof definition === "string" ? { definitionId: `systemarch.core/${definition}`, version: "1.0.0" } : definition;
    this.pin(definitionRef);
    this.state.semantic.components[id(key)] = { id: id(key), scopeId: id(scopeKey), name, definitionRef, ...more };
  }

  /** Change facts of a component that already exists. */
  revise(key: string, changes: { name?: string; description?: string; values?: Record<string, PropertyValue>; tags?: string[] }) {
    const { components } = this.state.semantic;
    components[id(key)] = { ...components[id(key)], ...changes };
  }

  /** Port keys read `component:port`. */
  port(key: string, name: string, direction: Port["direction"], interaction: NonNullable<Port["interaction"]>, { protocol, mapping, contract }: PortOptions) {
    this.state.semantic.interfaces[id(key)] = {
      id: id(key), ownerComponentId: id(key.split(":")[0]!), name, direction, interaction, protocol,
      ...(mapping && { mapping: { interfaceId: id(mapping) } }), ...(contract && { contractId: id(contract) }),
    };
  }

  /** Ends are component keys, or port keys when the connection uses a port. */
  link(from: string, to: string, kind: Relationship["kind"] | { custom: string }, label: string, more: { contract?: string; properties?: Record<string, string | number | boolean> } = {}) {
    const key = `${from} > ${to}`, end = (value: string) => ({ componentId: id(value.split(":")[0]!), ...(value.includes(":") && { interfaceId: id(value) }) });
    this.state.semantic.relationships[id(key)] = {
      id: id(key), source: end(from), target: end(to), label, ...(typeof kind === "string" ? { kind } : { kind: "custom", vocabularyId: id(kind.custom) }),
      ...(more.contract && { contractId: id(more.contract) }), ...(more.properties && { properties: more.properties }),
    };
  }

  /** Attach a contract that was written after the connection. */
  bind(contract: string, ...links: string[]) {
    const { relationships } = this.state.semantic;
    for (const key of links) relationships[id(key)] = { ...relationships[id(key)], contractId: id(contract) };
  }

  relationshipKind(key: string, name: string, directionMeaning: string) { this.state.semantic.relationshipKinds[id(key)] = { id: id(key), name, directionMeaning }; }
  group(key: string, scopeKey: string, name: string, members: string[]) { this.state.semantic.groups[id(key)] = { id: id(key), scopeId: id(scopeKey), name, memberIds: members.map(id) }; }

  view(key: string, scopeKey: string, name: string, kind: "world" | "structural", places: Places, more: { routes?: Record<string, object>; collapsed?: string[] } = {}) {
    this.state.presentation.views[id(key)] = {
      id: id(key), scopeId: id(scopeKey), name, kind,
      layoutByEntityId: Object.fromEntries(Object.entries(places).map(([entry, [x, y, rotation]]) => [id(entry), { x, y, ...(rotation && { rotation }) }])),
      ...(more.routes && { routeByRelationshipId: Object.fromEntries(Object.entries(more.routes).map(([entry, route]) => [id(entry), route])) }),
      ...(more.collapsed && { groupStateById: Object.fromEntries(more.collapsed.map((entry) => [id(entry), { collapsed: true }])) }),
    };
  }

  /** Add placements to a view, so that a new component does not land in the corner. */
  place(viewKey: string, places: Places, routes: Record<string, object> = {}) {
    const { views } = this.state.presentation, view = views[id(viewKey)] as { layoutByEntityId: Entries; routeByRelationshipId?: Entries };
    const routed = { ...view.routeByRelationshipId, ...Object.fromEntries(Object.entries(routes).map(([entry, route]) => [id(entry), route])) };
    views[id(viewKey)] = { ...view, ...(Object.keys(routed).length && { routeByRelationshipId: routed }), layoutByEntityId: { ...view.layoutByEntityId, ...Object.fromEntries(Object.entries(places).map(([entry, [x, y, rotation]]) => [id(entry), { x, y, ...(rotation && { rotation }) }])) } };
  }

  artifact<Kind extends Artifact["kind"]>(key: string, { kind, title, owner, description = "", status = "accepted", tags = [], body }: ArtifactInput<Kind>) {
    this.state.semantic.artifacts[id(key)] = {
      id: id(key), kind, title, ...(owner && { ownerRef: owner }), description, status, tags,
      provenance: { source: "authored", note: "Part of the built-in sample project." }, createdAt: 0, updatedAt: 0, body,
    };
  }

  /** Change part of an artifact body that already exists. A function gets the current body, to add to its lists. */
  reviseBody(key: string, change: object | ((body: never) => object)) {
    const { artifacts } = this.state.semantic, current = artifacts[id(key)] as Artifact;
    const changes = typeof change === "function" ? (change as (body: object) => object)(current.body) : change;
    artifacts[id(key)] = { ...current, body: { ...current.body, ...changes } };
  }

  /** Steps and paths under keys that repeat only inside one flow. Positions count steps on a grid. */
  flow(key: string, input: Omit<ArtifactInput<"flow">, "kind" | "body">,
    steps: Record<string, { kind: FlowBody["steps"][number]["kind"]; name: string; at: readonly [number, number]; description?: string; target?: TraceRef; duration?: FlowBody["steps"][number]["duration"]; join?: string }>,
    edges: readonly (readonly [from: string, to: string, kind: FlowBody["edges"][number]["kind"], more?: { choice?: string; probability?: number; loopMax?: number }])[]) {
    const step = (name: string) => id(`${key}/${name}`);
    this.artifact(key, { ...input, kind: "flow", body: {
      steps: Object.entries(steps).map(([name, { at: _at, join, description = "", ...entry }]) => ({ id: step(name), description, ...entry, ...(join && { joinId: step(join) }) })),
      edges: edges.map(([from, to, kind, more = {}]) => ({ id: id(`${key}/${from}>${to}`), fromId: step(from), toId: step(to), kind, label: more.choice ?? (kind === "next" ? "" : kind), choice: "", ...more })),
    } });
    this.arrange(key, Object.fromEntries(Object.entries(steps).map(([name, { at }]) => [`${key}/${name}`, at])), [270, 150]);
  }

  /** The main arrangement of a diagram, or an extra named one. A later call adds places to it. */
  arrange(artifactKey: string, places: Record<string, readonly [number, number]>, [width, height]: readonly [number, number] = [300, 200], named?: string) {
    const layout = Object.fromEntries(Object.entries(places).map(([entry, [x, y]]) => [id(entry), { x: x * width, y: y * height }]));
    const { engineeringLayouts, engineeringViews } = this.state.presentation;
    if (!named) { engineeringLayouts[id(artifactKey)] = { ...engineeringLayouts[id(artifactKey)], ...layout }; return; }
    const viewId = id(`${artifactKey} layout ${named}`), current = engineeringViews[viewId] as { layoutByNodeId: Entries } | undefined;
    engineeringViews[viewId] = { id: viewId, artifactId: id(artifactKey), name: named, layoutByNodeId: { ...current?.layoutByNodeId, ...layout } };
  }

  trace(from: TraceRef, to: TraceRef, kind: TraceLink["kind"], note = "", customKind?: string) {
    const traceId = id(`trace ${from.id} ${kind} ${to.id}`);
    this.state.semantic.traceLinks[traceId] = { id: traceId, from, to, kind, note, ...(customKind && { customKind }) };
  }

  reviewRule(key: string, rule: Omit<ReviewRule, "id" | "version">) { this.state.semantic.reviewRules[id(key)] = { id: id(key), version: 1, ...rule }; }
  reviewSetting(ruleId: string, setting: object) { this.state.semantic.reviewSettings[ruleId] = setting; }
  scenario(key: string, scenario: Omit<Extract<Scenario, { kind: "load" }>, "id" | "version"> | Omit<Extract<Scenario, { kind: "behavior" }>, "id" | "version">) {
    this.state.semantic.scenarios[id(key)] = { id: id(key), version: 1, ...scenario };
  }

  /** Save a component and everything inside it as a reusable definition. */
  reusable(ownerKey: string, definitionId: string, name: string, parameters: { key: string; component: string; property: string }[]) {
    return captureComposite(this.document(), id(ownerKey), definitionId, name, id(`${ownerKey} wrapper`),
      parameters.map(({ key, component, property }) => ({ key, componentId: id(component), propertyKey: property })));
  }

  /** Place a reusable definition. `keys` gives the copied parts their keys in this project. */
  instance(key: string, scopeKey: string, name: string, definitionRef: DefinitionRef, keys: Readonly<Record<string, string>>, more: { description?: string; values?: Record<string, PropertyValue>; tags?: string[] }) {
    this.component(key, scopeKey, name, definitionRef, more);
    const wanted = new Map(Object.entries(keys).map(([template, own]) => [id(template), id(own)])), replaced = new Map<string, string>();
    let count = 0;
    const copied = instantiateComposite(this.document(), id(key), this.pin(definitionRef).definition, more.values ?? {}, this.resolve,
      () => id(`${key} part ${count++}`), (template, copy) => { const own = wanted.get(template); if (own) replaced.set(copy, own); });
    const { semantic: { rootScopeId: _root, definitions = [], ...semantic }, presentation } = structuredClone(remapIds(copied, replaced));
    this.state = {
      semantic: { ...this.state.semantic, ...semantic as Partial<State["semantic"]> },
      presentation: { ...this.state.presentation, ...presentation as Partial<State["presentation"]> },
      pins: { ...this.state.pins, ...Object.fromEntries(definitions.map((pin) => [`${pin.definition.id}@${pin.definition.version}`, pin])) },
    };
  }
}

interface Column { name: string; type: string; about: string; level?: Classification; nullable?: boolean; key?: boolean }
export interface Table {
  key: string; entity: string; table: string; level: Classification; owner: TraceRef; columns: Column[];
  /** Column, target table key and target column. */
  references?: { column: string; table: string; target: string; onDelete?: "no action" | "cascade" }[];
  unique?: string[][]; indexes?: string[][]; checks?: { name: string; column: string; expression: string }[];
  defaults?: Record<string, { kind: "text" | "number"; value: string }>;
}

/** A logical entity and its SQLite table from one description. */
export function tables(prefix: string, input: readonly Table[]): Pick<DataBody, "entities" | "mappings"> {
  const attribute = (table: string, name: string) => id(`${prefix}/${table}.${name}`), column = (table: string, name: string) => id(`${prefix}/${table}#${name}`);
  return {
    entities: input.map(({ key, entity, level, owner, columns }) => ({
      id: id(`${prefix}/${key}`), name: entity, classification: level, ownerRef: owner, primaryKeyIds: columns.filter((entry) => entry.key).map(({ name }) => attribute(key, name)),
      attributes: columns.map(({ name, type, about, level: own = level, nullable = false }) => ({ id: attribute(key, name), name, type, nullable, classification: own, description: about })),
    })),
    mappings: input.map(({ key, table, owner, columns, references = [], unique = [], indexes = [], checks = [], defaults = {} }) => ({
      id: id(`${prefix}/${key} table`), name: table, shape: "relational" as const, dialect: "sqlite", entityId: id(`${prefix}/${key}`), ownerRef: owner, partition: "", consistency: "Serializable transactions",
      columns: columns.map(({ name, type, nullable = false }) => ({ id: column(key, name), name, type, attributeId: attribute(key, name), nullable, ...(defaults[name] && { default: defaults[name] }) })),
      indexes: [
        { id: id(`${prefix}/${key} primary`), name: `${table}_primary`, columnIds: columns.filter((entry) => entry.key).map(({ name }) => column(key, name)), unique: true },
        ...[...unique.map((names) => ({ names, unique: true })), ...indexes.map((names) => ({ names, unique: false }))].map((entry) => ({
          id: id(`${prefix}/${key} index ${entry.names.join()}`), name: `${table}_by_${entry.names.join("_")}`, columnIds: entry.names.map((name) => column(key, name)), unique: entry.unique })),
      ],
      foreignKeys: references.map(({ column: name, table: target, target: targetColumn, onDelete }) => ({
        id: id(`${prefix}/${key} ${name} reference`), name: `${table}_${name}`, columnIds: [column(key, name)], targetMappingId: id(`${prefix}/${target} table`), targetColumnIds: [column(target, targetColumn)], ...(onDelete && { onDelete }) })),
      constraints: checks.map(({ name, column: checked, expression }) => ({ id: id(`${prefix}/${key} check ${name}`), name, kind: "check" as const, expression, columnIds: [column(key, checked)] })),
    })),
  };
}
