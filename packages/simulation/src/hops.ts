import { resolveRelationshipPaths } from "@systemarch/domain";
import type { ArchitectureDocument, Artifact, TraceRef } from "@systemarch/domain";

type Flow = Extract<Artifact, { kind: "flow" }>;

/** The component that a flow step calls. */
export function stepComponent({ semantic: { relationships = {}, interfaces = {} } }: ArchitectureDocument, target: TraceRef | undefined) {
  if (target?.kind === "component") return target.id;
  if (target?.kind === "relationship") return relationships[target.id]?.target.componentId;
  return target?.kind === "interface" ? interfaces[target.id]?.ownerComponentId : undefined;
}

/**
 * Who makes the call of each step. A flow names what is called, not who calls, so this is the source of a targeted
 * relationship, or else the closest earlier part of the flow that is connected to the called component, also through
 * the public ports of a composite. A step that stays on the same component, or has nothing before it, has no caller.
 */
export function stepCallers(document: ArchitectureDocument, flow: Flow): Map<string, string> {
  const connected = new Set(Object.values(document.semantic.relationships ?? {}).flatMap((relationship) => {
    const { source, target } = resolveRelationshipPaths(document, relationship);
    return source.path.flatMap(({ componentId: a }) => target.path.flatMap(({ componentId: b }) => [`${a} ${b}`, `${b} ${a}`]));
  }));
  const steps = new Map(flow.body.steps.map((step) => [step.id, step]));
  const before = new Map<string, string[]>();
  // Sorted, so that equal flows give equal callers.
  for (const { fromId, toId } of [...flow.body.edges].sort((a, b) => a.id < b.id ? -1 : 1)) before.set(toId, [...before.get(toId) ?? [], fromId]);

  const callers = new Map<string, string>();
  for (const step of flow.body.steps) {
    if (step.kind !== "action" && step.kind !== "send") continue;
    if (step.target?.kind === "relationship") {
      const source = document.semantic.relationships?.[step.target.id]?.source.componentId;
      if (source) callers.set(step.id, source);
      continue;
    }
    const callee = stepComponent(document, step.target);
    if (!callee) continue;
    // Walk backwards, nearest steps first.
    const queue = [...before.get(step.id) ?? []], seen = new Set([step.id, ...queue]), earlier: string[] = [];
    for (let index = 0; index < queue.length; index++) {
      const previous = steps.get(queue[index]!), component = previous && stepComponent(document, previous.target);
      if (component) earlier.push(component);
      for (const id of before.get(queue[index]!) ?? []) if (!seen.has(id)) { seen.add(id); queue.push(id); }
    }
    if (earlier[0] === callee) continue;
    const caller = earlier.find((id) => connected.has(`${id} ${callee}`)) ?? earlier[0];
    if (caller && caller !== callee) callers.set(step.id, caller);
  }
  return callers;
}

interface Traced { seq: number; type: string; cause?: number | undefined; request?: number | undefined; stepId?: string | undefined; componentId?: string | undefined }

/**
 * Says where each recorded event came from, when it moved between two components. Give it the events in order.
 * The engine and the replay both use it, so that they show the same movements.
 */
export function hopTracker(callers: ReadonlyMap<string, string>) {
  const places: (string | undefined)[] = [], steps: (string | undefined)[] = [];
  /** The component that each balancer chose for a request, and the routing events that are waiting for their arrival. */
  const chosen = new Map<string, string>(), routes = new Map<number, string>();
  return ({ seq, type, cause, request, stepId, componentId }: Traced): string | undefined => {
    places[seq] = componentId;
    steps[seq] = stepId;
    if (!componentId) return undefined;
    if (type === "route") routes.set(seq, componentId);
    const balancer = cause === undefined ? undefined : routes.get(cause);
    if (balancer) chosen.set(`${request} ${balancer}`, componentId);
    if (type === "call") {
      const caller = stepId === undefined ? undefined : callers.get(stepId);
      // After a balancer, the next call comes from the component that it chose.
      const from = caller && (chosen.get(`${request} ${caller}`) ?? caller);
      return from === componentId ? undefined : from;
    }
    // Within one step, the cause says where the work was: a routed call, a cache miss or a delivery.
    const from = cause === undefined ? undefined : places[cause];
    return from && steps[cause!] === stepId && from !== componentId ? from : undefined;
  };
}
