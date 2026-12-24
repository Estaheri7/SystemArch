import { z } from "zod";
import { architectureRefKinds, artifactChildIds, artifactChildren, artifactDeleteRefs, engineeringLayoutIds, isArchitectureRef, traceRefLabel, verificationReadiness } from "./artifacts.js";
import type { Artifact, TraceRef } from "./artifact-schema.js";
import { propertyMatches, propertyReferences } from "./definitions.js";
import type { PropertyValue, PropertyValues } from "./definitions.js";
import { validateDocument } from "./document.js";
import { editFailure, editSuccess } from "./edit-result.js";
import { entityIdSchema } from "./identity.js";
import type { Scenario } from "./scenario-schema.js";
import type { ArchitectureDocument } from "./schema.js";

export const removalTargetSchema = z.strictObject({ kind: z.enum([...architectureRefKinds, "artifact"]), id: entityIdSchema });
export type RemovalTarget = z.infer<typeof removalTargetSchema>;
export const removalPayload = z.strictObject({
  target: removalTargetSchema,
  /** Also delete artifacts whose owner is removed. Otherwise they move to the nearest remaining owner. */
  deleteOwned: z.boolean(), previewVersion: z.int().nonnegative(), confirm: z.literal(true),
});

export interface RemovalItem { kind: string; id: string; label: string }
export interface RemovalPlan {
  removed: RemovalItem[];
  /** Items that stay, with what changes on each one. */
  repaired: (RemovalItem & { changes: string[] })[];
  /** Artifacts owned by removed items, whether or not they are deleted. */
  owned: RemovalItem[];
  blockers: string[];
  /** The result. Absent while something blocks the removal. */
  document?: ArchitectureDocument;
}

const keyOf = (ref: { kind: string; id: string }) => `${ref.kind}:${ref.id}`;
const pick = <T>(entries: Readonly<Record<string, T>> | undefined, keep: (id: string, entry: T) => boolean) =>
  Object.fromEntries(Object.entries(entries ?? {}).filter(([id, entry]) => keep(id, entry)));

/**
 * Work out one complete edit that removes the targets, everything inside them, and every
 * reference to them. Items that only mention a target are kept and repaired. The values of
 * `replaced` components are about to be overwritten, so losing a reference there is not reported.
 */
export function planRemoval(document: ArchitectureDocument, targets: readonly RemovalTarget[], options: { deleteOwned: boolean; now?: number; replaced?: ReadonlySet<string> }): RemovalPlan {
  const { semantic, presentation } = document, now = options.now ?? 0;
  const { scopes, components, interfaces = {}, relationships = {}, groups = {}, artifacts = {}, traceLinks = {}, scenarios = {} } = semantic;
  const gone = new Set<string>(targets.map(keyOf)), has = (ref: { kind: string; id: string }) => gone.has(keyOf(ref));
  const lost = (kind: TraceRef["kind"], id: string | undefined) => id !== undefined && gone.has(`${kind}:${id}`);
  if (lost("scope", semantic.rootScopeId)) return { removed: [], repaired: [], owned: [], blockers: ["The root scope cannot be deleted."] };

  function expand() {
    for (let size = -1; size !== gone.size;) {
      size = gone.size;
      for (const entry of Object.values(components)) if (lost("scope", entry.scopeId)) gone.add(`component:${entry.id}`);
      for (const entry of Object.values(scopes)) if (entry.ownerComponentId && lost("component", entry.ownerComponentId)) gone.add(`scope:${entry.id}`);
      for (const entry of Object.values(groups)) if (lost("scope", entry.scopeId)) gone.add(`group:${entry.id}`);
      for (const entry of Object.values(interfaces)) if (lost("component", entry.ownerComponentId)) gone.add(`interface:${entry.id}`);
      for (const entry of Object.values(relationships)) if ([entry.source, entry.target].some((end) => lost("component", end.componentId) || lost("interface", end.interfaceId))) gone.add(`relationship:${entry.id}`);
      for (const entry of Object.values(artifacts)) {
        if (options.deleteOwned && entry.ownerRef && isArchitectureRef(entry.ownerRef) && has(entry.ownerRef)) gone.add(`artifact:${entry.id}`);
        if (lost("artifact", entry.id)) for (const ref of artifactDeleteRefs(entry)) gone.add(keyOf(ref));
      }
    }
  }
  /** The closest remaining item that contained a removed one. */
  function heir(ref: TraceRef): TraceRef {
    if (!has(ref)) return ref;
    const inScope = (id: string | undefined): TraceRef => heir({ kind: "scope", id: id ?? semantic.rootScopeId });
    if (ref.kind === "scope") return heir({ kind: "component", id: scopes[ref.id]?.ownerComponentId ?? "" });
    if (ref.kind === "component") return inScope(components[ref.id]?.scopeId);
    if (ref.kind === "interface") return heir({ kind: "component", id: interfaces[ref.id]?.ownerComponentId ?? "" });
    if (ref.kind === "group") return inScope(groups[ref.id]?.scopeId);
    return inScope(components[relationships[ref.id]?.source.componentId ?? ""]?.scopeId);
  }

  function repairArtifact(artifact: Artifact): { next: Artifact; changes: string[] } {
    const changes: string[] = [];
    const rehome = <T extends { ownerRef?: TraceRef | undefined }>(entry: T, name: string): T => {
      if (!entry.ownerRef || !has(entry.ownerRef)) return entry;
      const ownerRef = heir(entry.ownerRef);
      changes.push(`${name} moves to ${traceRefLabel(document, ownerRef)}`);
      return { ...entry, ownerRef };
    };
    const without = <T extends TraceRef>(refs: T[], name: string) => {
      const kept = refs.filter((ref) => !has(ref));
      if (kept.length !== refs.length) changes.push(`${refs.length - kept.length} removed from ${name}`);
      return kept;
    };
    const base = rehome(artifact, "Owner");
    switch (base.kind) {
      case "contract": case "event-contract": {
        const fields = <T extends { dataRef?: TraceRef | undefined; name: string }>(list: T[]) => list.map((field) => {
          if (!field.dataRef || !has(field.dataRef)) return field;
          const { dataRef: _dataRef, ...rest } = field;
          changes.push(`Data link of field “${field.name}” is cleared`);
          return rest as T;
        });
        if (base.kind === "contract") return { next: { ...base, body: { ...base.body, operations: base.body.operations.map((entry) => ({ ...entry, request: fields(entry.request), response: fields(entry.response), errors: fields(entry.errors) })) } }, changes };
        return { next: { ...base, body: { ...base.body, messages: base.body.messages.map((entry) => ({ ...entry, payload: fields(entry.payload), headers: fields(entry.headers) })),
          channels: base.body.channels.map((entry) => ({ ...entry, publishers: without(entry.publishers, `publishers of “${entry.name}”`), subscribers: without(entry.subscribers, `subscribers of “${entry.name}”`) })) } }, changes };
      }
      case "data-model": return { next: { ...base, body: { ...base.body, entities: base.body.entities.map((entry) => rehome(entry, `Owner of “${entry.name}”`)), mappings: base.body.mappings.map((entry) => rehome(entry, `Storage owner of “${entry.name}”`)) } }, changes };
      case "flow": return { next: { ...base, body: { ...base.body, steps: base.body.steps.map((step) => {
        if (!step.target || !has(step.target)) return step;
        const { target: _target, ...rest } = step;
        changes.push(`Target of step “${step.name}” is cleared`);
        return rest;
      }) } }, changes };
      case "deployment": return { next: { ...base, body: { environments: base.body.environments.map((environment) => {
        const instances = environment.instances.filter((entry) => !lost("component", entry.componentId)), nodes = new Set([...environment.resources, ...instances].map(({ id }) => id));
        const routes = environment.routes.filter((entry) => nodes.has(entry.fromId) && nodes.has(entry.toId));
        const count = environment.instances.length - instances.length;
        if (count) changes.push(`${count} deployed instances and ${environment.routes.length - routes.length} routes are removed from ${environment.name}`);
        return { ...environment, instances, routes };
      }) } }, changes };
      case "decision": {
        const { supersedes, ...body } = base.body, cleared = supersedes && has(supersedes);
        if (cleared) changes.push("The superseded decision is cleared");
        return { next: { ...base, body: { ...body, affected: without(body.affected, "affected items"), ...(supersedes && !cleared && { supersedes }) } }, changes };
      }
      case "verification": {
        const { target, scenarioId, ...body } = base.body, noTarget = target && has(target), noScenario = scenarioId !== undefined && goneScenarios.has(scenarioId);
        if (noTarget) changes.push("The checked item is cleared");
        if (noScenario) changes.push("The load scenario is cleared");
        const requirements = without(body.requirements, "requirements");
        return { next: { ...base, body: { ...body, requirements, ...(changes.length && noScenario && { readiness: "draft" as const }), ...(target && !noTarget && { target }), ...(scenarioId !== undefined && !noScenario && { scenarioId }) } }, changes };
      }
      default: return { next: base, changes };
    }
  }
  function repairScenario(scenario: Scenario): { next: Scenario; changes: string[] } {
    const changes: string[] = [];
    if (scenario.kind !== "load") return { next: scenario, changes };
    const profiles: typeof scenario.profiles = {}, missing = (id: string) => lost("component", id);
    for (const [id, profile] of Object.entries(scenario.profiles)) {
      const targetIds = profile.kind === "balancer" ? profile.targetIds.filter((target) => !missing(target)) : [];
      if (missing(id) || profile.kind === "cache" && missing(profile.originId) || profile.kind === "broker" && missing(profile.consumerId) || profile.kind === "balancer" && !targetIds.length) {
        changes.push(`Load settings of ${components[id]?.name ?? id} are removed`);
      } else if (profile.kind === "balancer" && targetIds.length !== profile.targetIds.length) {
        changes.push(`Targets of ${components[id]?.name ?? id} are reduced`);
        profiles[id] = { ...profile, targetIds };
      } else profiles[id] = profile;
    }
    const faults = scenario.faults.filter(({ componentId }) => !missing(componentId));
    if (faults.length !== scenario.faults.length) changes.push(`${scenario.faults.length - faults.length} faults are removed`);
    const { environmentId, ...rest } = scenario, noEnvironment = lost("environment", environmentId);
    if (noEnvironment) changes.push("The environment is cleared");
    return { next: { ...rest, profiles, faults, ...(environmentId !== undefined && !noEnvironment && { environmentId }), ...(changes.length && { version: scenario.version + 1 }) }, changes };
  }

  const goneScenarios = new Set<string>();
  const nextArtifacts: Record<string, Artifact> = {}, artifactChanges = new Map<string, string[]>();
  // Repairing an artifact can drop some of its parts, and other items may refer to those.
  for (let size = -1; size !== gone.size + goneScenarios.size;) {
    expand();
    size = gone.size + goneScenarios.size;
    for (const scenario of Object.values(scenarios)) if (lost("artifact", scenario.flowId)) goneScenarios.add(scenario.id);
    for (const artifact of Object.values(artifacts)) {
      delete nextArtifacts[artifact.id];
      if (lost("artifact", artifact.id)) continue;
      const { next, changes } = repairArtifact(artifact), kept = new Set(artifactChildIds(next));
      for (const { ref } of artifactChildren(artifact)) if (!kept.has(ref.id)) gone.add(keyOf(ref));
      nextArtifacts[artifact.id] = changes.length ? { ...next, updatedAt: Math.max(now, artifact.updatedAt) } : artifact;
      artifactChanges.set(artifact.id, changes);
    }
  }

  const blockers: string[] = [], repaired: RemovalPlan["repaired"] = [];
  const note = (kind: string, id: string, label: string, changes: string[]) => { if (changes.length) repaired.push({ kind, id, label, changes }); };
  const nextComponents = Object.fromEntries(Object.values(components).filter(({ id }) => !lost("component", id)).map((component) => {
    if (options.replaced?.has(component.id)) { const { values: _values, ...rest } = component; return [component.id, rest]; }
    const definition = semantic.definitions?.find((pin) => pin.definition.id === component.definitionRef.definitionId && pin.definition.version === component.definitionRef.version)?.definition;
    const values: PropertyValues = {}, changes: string[] = [];
    for (const [key, value] of Object.entries(component.values ?? {})) {
      if (!propertyReferences(value).some(has)) { values[key] = value; continue; }
      const property = definition?.properties.find((entry) => entry.key === key), name = property?.label ?? key;
      const reduced: PropertyValue | undefined = Array.isArray(value) ? value.filter((item) => !propertyReferences(item).some(has)) : undefined;
      if (reduced !== undefined && property && propertyMatches(property, reduced)) { values[key] = reduced; changes.push(`${name} is shortened`); }
      else if (property?.required) blockers.push(`“${component.name}” requires ${name}. Choose another value there first.`);
      else changes.push(`${name} is cleared`);
    }
    note("component", component.id, component.name, changes);
    return [component.id, changes.length ? { ...component, values } : component];
  }));
  const nextInterfaces = Object.fromEntries(Object.values(interfaces).filter(({ id }) => !lost("interface", id)).map((port) => {
    const { mapping, contractId, ...rest } = port, unmapped = lost("interface", mapping?.interfaceId), unbound = lost("artifact", contractId);
    note("interface", port.id, `${components[port.ownerComponentId]?.name} · ${port.name}`, [...(unmapped ? ["The interior mapping is cleared"] : []), ...(unbound ? ["The contract is cleared"] : [])]);
    return [port.id, unmapped || unbound ? { ...rest, ...(mapping && !unmapped && { mapping }), ...(contractId && !unbound && { contractId }) } : port];
  }));
  const nextRelationships = Object.fromEntries(Object.values(relationships).filter(({ id }) => !lost("relationship", id)).map((edge) => {
    const { contractId, ...rest } = edge;
    if (!lost("artifact", contractId)) return [edge.id, edge];
    note("relationship", edge.id, edge.label || edge.kind, ["The contract is cleared"]);
    return [edge.id, rest];
  }));
  const nextGroups = Object.fromEntries(Object.values(groups).filter(({ id }) => !lost("group", id)).map((group) => {
    const memberIds = group.memberIds.filter((id) => !lost("component", id));
    note("group", group.id, group.name, memberIds.length === group.memberIds.length ? [] : ["Members are removed"]);
    return [group.id, { ...group, memberIds }];
  }));
  const nextScenarios = Object.fromEntries(Object.values(scenarios).filter(({ id }) => !goneScenarios.has(id)).map((scenario) => {
    const { next, changes } = repairScenario(scenario);
    note("scenario", scenario.id, scenario.name, changes);
    return [scenario.id, next];
  }));
  const goneTraces = Object.values(traceLinks).filter((link) => has(link.from) || has(link.to)), goneViews = Object.values(presentation.views ?? {}).filter((view) => lost("scope", view.scopeId));

  let next: ArchitectureDocument = { ...document,
    semantic: { ...semantic, scopes: pick(scopes, (id) => !lost("scope", id)), components: nextComponents,
      ...(semantic.interfaces && { interfaces: nextInterfaces }), ...(semantic.relationships && { relationships: nextRelationships }), ...(semantic.groups && { groups: nextGroups }),
      ...(semantic.artifacts && { artifacts: nextArtifacts }), ...(semantic.scenarios && { scenarios: nextScenarios }),
      ...(semantic.traceLinks && { traceLinks: pick(traceLinks, (_id, link) => !goneTraces.includes(link)) }) },
    presentation: { ...presentation,
      ...(presentation.views && { views: Object.fromEntries(Object.values(presentation.views).filter((view) => !goneViews.includes(view)).map((view) => [view.id, { ...view,
        layoutByEntityId: pick(view.layoutByEntityId, (id) => !lost("component", id)),
        ...(view.routeByRelationshipId && { routeByRelationshipId: pick(view.routeByRelationshipId, (id) => !lost("relationship", id)) }),
        ...(view.groupStateById && { groupStateById: pick(view.groupStateById, (id) => !lost("group", id)) }) }])) }),
      ...(presentation.engineeringLayouts && { engineeringLayouts: Object.fromEntries(Object.entries(presentation.engineeringLayouts).flatMap(([id, layout]) => {
        const artifact = nextArtifacts[id], nodes = new Set(artifact ? engineeringLayoutIds(artifact) : []);
        return artifact ? [[id, pick(layout, (node) => nodes.has(node))]] : [];
      })) }),
      ...(presentation.engineeringViews && { engineeringViews: Object.fromEntries(Object.values(presentation.engineeringViews).flatMap((view) => {
        const artifact = nextArtifacts[view.artifactId], nodes = new Set(artifact ? engineeringLayoutIds(artifact) : []);
        return artifact ? [[view.id, { ...view, layoutByNodeId: pick(view.layoutByNodeId, (node) => nodes.has(node)) }]] : [];
      })) }) },
  };
  // A check marked ready must still be complete after its target or requirements change.
  for (const artifact of Object.values(nextArtifacts)) {
    const changes = artifactChanges.get(artifact.id) ?? [];
    if (artifact.kind === "verification" && changes.length && artifact.body.readiness === "ready" && verificationReadiness(artifact, next).length) {
      nextArtifacts[artifact.id] = { ...artifact, body: { ...artifact.body, readiness: "draft" } };
    }
    const result = nextArtifacts[artifact.id]!, before = artifacts[artifact.id]!;
    if (before.kind === "verification" && result.kind === "verification" && before.body.readiness !== result.body.readiness) changes.push("The check returns to draft");
    note("artifact", artifact.id, artifact.title, changes);
  }
  if (semantic.artifacts) next = { ...next, semantic: { ...next.semantic, artifacts: nextArtifacts } };

  const named = (kind: TraceRef["kind"], entries: object) => Object.keys(entries).filter((id) => lost(kind, id)).map((id) => ({ kind, id, label: traceRefLabel(document, { kind, id } as TraceRef) }));
  const removed: RemovalItem[] = [
    ...named("component", components), ...named("scope", scopes), ...named("interface", interfaces), ...named("relationship", relationships), ...named("group", groups), ...named("artifact", artifacts),
    ...[...goneScenarios].map((id) => ({ kind: "scenario", id, label: scenarios[id]!.name })),
    ...goneTraces.map((link) => ({ kind: "trace", id: link.id, label: `${traceRefLabel(document, link.from)} → ${traceRefLabel(document, link.to)}` })),
    ...goneViews.map(({ id, name }) => ({ kind: "view", id, label: name })),
    ...Object.values(presentation.engineeringViews ?? {}).filter(({ artifactId }) => lost("artifact", artifactId)).map(({ id, name }) => ({ kind: "diagram-layout", id, label: name })),
  ];
  const owned = Object.values(artifacts).filter(({ ownerRef }) => ownerRef && isArchitectureRef(ownerRef) && has(ownerRef)).map(({ id, title }) => ({ kind: "artifact", id, label: title }));
  const plan: RemovalPlan = { removed, repaired, owned, blockers };
  if (blockers.length) return plan;
  const checked = validateDocument(next);
  if (!checked.ok) return { ...plan, blockers: checked.issues.slice(0, 20).map(({ message }) => message) };
  return { ...plan, document: checked.document };
}

export function reduceRemoval(document: ArchitectureDocument, payload: z.infer<typeof removalPayload>, now: number) {
  const { target, deleteOwned } = payload;
  const entries = { scope: "scopes", component: "components", interface: "interfaces", relationship: "relationships", group: "groups", artifact: "artifacts" } as const;
  if (!document.semantic[entries[target.kind]]?.[target.id]) return editFailure("entity_not_found", "This item no longer exists.");
  const plan = planRemoval(document, [target], { deleteOwned, now });
  if (!plan.document) return editFailure("removal_blocked", plan.blockers.join(" "));
  return editSuccess(plan.document, `Delete ${target.kind} and repair its references`);
}

