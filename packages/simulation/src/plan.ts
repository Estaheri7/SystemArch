import { flowReadiness, traceRefLabel } from "@systemarch/domain";
import type { ArchitectureDocument, Duration, LoadScenario, Profile, ServiceTime, TraceRef } from "@systemarch/domain";
import { scenarioIssue, scenarioLimits } from "@systemarch/domain";
import { special } from "./behavior.js";
import type { Flow } from "./behavior.js";

export const engineVersion = 1;
const maxTimeUs = scenarioLimits.durationHours * 3_600_000_000;

export type TimeSample = { kind: "fixed"; us: number } | { kind: "uniform"; minUs: number; maxUs: number } | { kind: "exponential"; meanUs: number };
interface ResourceBase { componentId: string; name: string }
export type PlanResource = ResourceBase & (
  | { kind: "service"; capacity: number; queue: number; time: TimeSample; onTimeout: "finish" | "cancel" }
  | { kind: "cache"; lookupUs: number; ttlUs: number; entries: number; originId: string }
  | { kind: "balancer"; delayUs: number; targetIds: string[] }
  | { kind: "broker"; capacity: number; overflow: "reject" | "drop"; consumerId: string });
export type PlanStep = { id: string; name: string } & (
  | { kind: "pass"; next: string }
  | { kind: "end" }
  | { kind: "call"; componentId: string; next: string; onFailure?: string; onTimeout?: string; networkUs: number; timeoutUs?: number; retries: number; backoffUs: number; backoffFactor: number; jitter: number }
  | { kind: "decision"; options: { to: string; probability: number; label: string }[] }
  | { kind: "fork"; to: string[]; joinId: string }
  | { kind: "join"; next: string }
  | { kind: "loop"; repeat: string; exit: string; count: number }
  | { kind: "wait"; delayUs: number; next: string }
  | { kind: "mark"; failed: boolean; next: string });
export type PlanFault = { id: string; componentId: string; startUs: number; endUs?: number } & ({ kind: "disable"; inflight: "finish" | "fail" } | { kind: "degrade"; factor: number });

/** Everything the engine needs, with ordered lists and whole microseconds. */
export interface Plan {
  engineVersion: number;
  seed: number;
  horizonUs: number;
  keys: number;
  limits: { events: number; trace: number };
  arrivals: { kind: "interval"; startUs: number; intervalUs: number; count: number } | { kind: "poisson"; startUs: number; meanUs: number; count: number } | { kind: "times"; timesUs: number[] };
  startId: string;
  steps: PlanStep[];
  resources: PlanResource[];
  faults: PlanFault[];
}
export interface Diagnostic { severity: "error" | "note"; message: string; ref?: TraceRef }
export interface Preflight { diagnostics: Diagnostic[]; plan?: Plan }

export function toMicroseconds({ value, unit }: Duration) { return Math.round(value * (unit === "s" ? 1_000_000 : 1_000)); }
const order = (a: { id: string }, b: { id: string }) => a.id < b.id ? -1 : 1;

/** The component that a flow step calls. */
export function stepComponent({ semantic: { relationships = {}, interfaces = {} } }: ArchitectureDocument, target: TraceRef | undefined) {
  if (target?.kind === "component") return target.id;
  if (target?.kind === "relationship") return relationships[target.id]?.target.componentId;
  return target?.kind === "interface" ? interfaces[target.id]?.ownerComponentId : undefined;
}
const links = (profile: Profile | undefined) => profile?.kind === "cache" ? [profile.originId] : profile?.kind === "balancer" ? profile.targetIds : profile?.kind === "broker" ? [profile.consumerId] : [];
/** Every component a flow reaches, directly or through other profiles. Each one needs a profile. */
export function reachedComponents(document: ArchitectureDocument, flow: Flow, profiles: LoadScenario["profiles"]): string[] {
  const used = new Set(flow.body.steps.flatMap(({ kind, target }) => kind === "action" || kind === "send" ? stepComponent(document, target) ?? [] : []));
  for (const id of used) for (const linked of links(profiles[id])) used.add(linked);
  return [...used].sort();
}

/** Check a load scenario and turn it into a plan. Missing facts block the run; nothing is filled in. */
export function compileScenario(document: ArchitectureDocument, scenario: LoadScenario): Preflight {
  const diagnostics: Diagnostic[] = [];
  const error = (message: string, ref?: TraceRef) => { diagnostics.push({ severity: "error", message, ...(ref && { ref }) }); };
  const note = (message: string, ref?: TraceRef) => { diagnostics.push({ severity: "note", message, ...(ref && { ref }) }); };
  const component = (id: string): TraceRef => ({ kind: "component", id });
  const name = (id: string) => traceRefLabel(document, component(id));
  const issue = scenarioIssue(document, scenario), flow = document.semantic.artifacts?.[scenario.flowId];
  if (issue || flow?.kind !== "flow") return { diagnostics: [{ severity: "error", message: issue ?? "The flow is missing." }] };

  function time(value: Duration, label: string, minimum: 0 | 1, ref?: TraceRef) {
    const us = toMicroseconds(value), exact = value.value * (value.unit === "s" ? 1_000_000 : 1_000);
    if (us < minimum) error(`${label} must be at least 1 microsecond.`, ref);
    else if (us > maxTimeUs) error(`${label} must be at most ${scenarioLimits.durationHours} hours.`, ref);
    else if (Math.abs(us - exact) > 1e-6) note(`${label} is rounded to ${us} microseconds.`, ref);
    return us;
  }
  function service(value: ServiceTime, label: string, ref: TraceRef): TimeSample {
    if (value.kind === "fixed") return { kind: "fixed", us: time(value.value, label, 1, ref) };
    if (value.kind === "exponential") return { kind: "exponential", meanUs: time(value.mean, label, 1, ref) };
    const minUs = time(value.min, label, 1, ref), maxUs = time(value.max, label, 1, ref);
    if (minUs > maxUs) error(`${label} has a minimum above its maximum.`, ref);
    return { kind: "uniform", minUs, maxUs };
  }

  // The flow
  const flowRef: TraceRef = { kind: "artifact", id: flow.id };
  for (const message of flowReadiness(flow)) error(message, flowRef);
  const steps: PlanStep[] = [];
  for (const step of [...flow.body.steps].sort(order)) {
    const ref: TraceRef = { kind: "flow-step", id: step.id }, base = { id: step.id, name: step.name };
    const edges = flow.body.edges.filter(({ fromId }) => fromId === step.id).sort(order), normal = edges.filter((edge) => !special(edge));
    const next = normal[0]?.toId ?? "";
    const policy = scenario.calls[step.id];
    if (edges.some(({ kind }) => kind === "recovery")) note(`The recovery path of “${step.name}” is not taken in a load run. Use a recovery step.`, ref);
    if (policy && !["action", "send"].includes(step.kind)) error(`“${step.name}” makes no call, so its timeout and retry settings do not apply.`, ref);
    if (scenario.loops[step.id] !== undefined && step.kind !== "loop") error(`“${step.name}” is not a loop, so its repeat count does not apply.`, ref);
    switch (step.kind) {
      case "start": steps.push({ ...base, kind: "pass", next }); break;
      case "end": steps.push({ ...base, kind: "end" }); break;
      case "decision": steps.push({ ...base, kind: "decision", options: normal.map(({ toId, probability = 0, choice }) => ({ to: toId, probability, label: choice })) }); break;
      case "fork": steps.push({ ...base, kind: "fork", to: normal.map(({ toId }) => toId), joinId: step.joinId ?? "" }); break;
      case "join": steps.push({ ...base, kind: "join", next }); break;
      case "wait":
      case "timeout": steps.push({ ...base, kind: "wait", next, delayUs: step.duration?.unit === "ms" || step.duration?.unit === "s" ? time({ value: step.duration.value, unit: step.duration.unit }, `The delay of “${step.name}”`, 0, ref) : (error(`“${step.name}” needs a delay in ms or s.`, ref), 0) }); break;
      case "failure":
      case "recovery": steps.push({ ...base, kind: "mark", failed: step.kind === "failure", next }); break;
      case "loop": {
        const repeats = normal.filter(({ kind }) => kind === "loop"), exits = normal.filter(({ kind }) => kind !== "loop"), count = scenario.loops[step.id];
        if (repeats.length !== 1 || exits.length !== 1) error(`“${step.name}” needs one repeat path and one exit.`, ref);
        if (count === undefined) error(`Set how often “${step.name}” repeats.`, ref);
        else if (count > (repeats[0]?.loopMax ?? 0)) error(`“${step.name}” allows at most ${repeats[0]?.loopMax ?? 0} repeats.`, ref);
        steps.push({ ...base, kind: "loop", repeat: repeats[0]?.toId ?? "", exit: exits[0]?.toId ?? "", count: count ?? 0 });
        break;
      }
      case "receive": error(`“${step.name}” waits for a message. A load run models this with a broker profile and its consumer.`, ref); break;
      case "action":
      case "send": {
        const componentId = stepComponent(document, step.target);
        if (!componentId) { error(`“${step.name}” must target a component, port or relationship.`, ref); break; }
        if (step.duration) note(`The duration of “${step.name}” is not used. Its component profile sets the time.`, ref);
        const failure = edges.find(({ kind }) => kind === "failure")?.toId, timeout = edges.find(({ kind }) => kind === "timeout")?.toId;
        if (policy?.maxRetries && !policy.backoff) error(`Set the wait before “${step.name}” retries. It may be 0.`, ref);
        if (timeout && !policy?.timeout) note(`“${step.name}” has a timeout path, but the scenario sets no timeout.`, ref);
        steps.push({
          ...base, kind: "call", componentId, next, ...(failure && { onFailure: failure }), ...(timeout && { onTimeout: timeout }),
          networkUs: policy?.networkDelay ? time(policy.networkDelay, `The network delay of “${step.name}”`, 0, ref) : 0,
          ...(policy?.timeout && { timeoutUs: time(policy.timeout, `The timeout of “${step.name}”`, 1, ref) }),
          retries: policy?.maxRetries ?? 0, backoffUs: policy?.backoff ? time(policy.backoff, `The retry wait of “${step.name}”`, 0, ref) : 0,
          backoffFactor: policy?.backoffFactor ?? 1, jitter: (policy?.jitterPercent ?? 0) / 100,
        });
      }
    }
  }

  // Components the flow reaches, directly or through other profiles
  const used = new Set(reachedComponents(document, flow, scenario.profiles));
  const environment = scenario.environmentId && Object.values(document.semantic.artifacts ?? {}).flatMap((entry) => entry.kind === "deployment" ? entry.body.environments : []).find(({ id }) => id === scenario.environmentId);
  const resources = [...used].flatMap((id): PlanResource[] => {
    const profile = scenario.profiles[id], ref = component(id), base = { componentId: id, name: name(id) };
    if (!profile) { error(`“${name(id)}” has no simulation profile. Set its capacity and timing.`, ref); return []; }
    switch (profile.kind) {
      case "service": {
        const replicas = environment ? environment.instances.filter(({ componentId }) => componentId === id).reduce((sum, entry) => sum + entry.replicas, 0) : 1;
        if (!replicas) error(`“${name(id)}” has no instance in ${environment ? `“${environment.name}”` : "the environment"}.`, ref);
        const capacity = profile.capacity * replicas;
        if (capacity > scenarioLimits.capacity) error(`“${name(id)}” exceeds the capacity limit of ${scenarioLimits.capacity}.`, ref);
        return [{ ...base, kind: "service", capacity, queue: profile.queue, time: service(profile.serviceTime, `The service time of “${name(id)}”`, ref), onTimeout: profile.onTimeout }];
      }
      case "cache":
        if (scenario.profiles[profile.originId]?.kind === "broker") error(`The cache “${name(id)}” cannot read from a broker.`, ref);
        return [{ ...base, kind: "cache", lookupUs: time(profile.lookup, `The lookup time of “${name(id)}”`, 0, ref), ttlUs: time(profile.ttl, `The lifetime of entries in “${name(id)}”`, 1, ref), entries: profile.entries, originId: profile.originId }];
      case "balancer":
        for (const target of profile.targetIds) if (scenario.profiles[target]?.kind === "broker") error(`“${name(id)}” cannot balance over a broker.`, ref);
        return [{ ...base, kind: "balancer", delayUs: time(profile.delay, `The delay of “${name(id)}”`, 0, ref), targetIds: [...profile.targetIds].sort() }];
      case "broker":
        if (scenario.profiles[profile.consumerId] && scenario.profiles[profile.consumerId]!.kind !== "service") error(`The consumer of “${name(id)}” needs a service profile.`, ref);
        return [{ ...base, kind: "broker", capacity: profile.capacity, overflow: profile.overflow, consumerId: profile.consumerId }];
    }
  });
  // Declared delivery guarantees are not part of the engine, so say so instead of implying them.
  const { artifacts = {}, relationships = {}, interfaces = {} } = document.semantic;
  for (const { kind, componentId } of resources) if (kind === "broker") {
    const contracts = new Set([
      ...Object.values(relationships).filter(({ source, target }) => source.componentId === componentId || target.componentId === componentId)
        .flatMap(({ contractId, source, target }) => [contractId, interfaces[source.interfaceId ?? ""]?.contractId, interfaces[target.interfaceId ?? ""]?.contractId]),
      ...Object.values(interfaces).filter(({ ownerComponentId }) => ownerComponentId === componentId).map(({ contractId }) => contractId),
    ]);
    for (const id of [...contracts].sort()) {
      const contract = artifacts[id ?? ""];
      if (contract?.kind !== "event-contract") continue;
      for (const channel of contract.body.channels) if (channel.delivery && channel.delivery !== "at-most-once") {
        note(`“${channel.name}” declares ${channel.delivery} delivery. A run delivers each message of “${name(componentId)}” once and never repeats a failed one.`, { kind: "channel", id: channel.id });
      }
    }
  }
  const finished = new Set<string>(), open = new Set<string>();
  const loops = (id: string): boolean => {
    if (finished.has(id)) return false;
    if (open.has(id)) return true;
    open.add(id);
    const profile = scenario.profiles[id], found = profile?.kind !== "broker" && links(profile).some(loops);
    open.delete(id);
    finished.add(id);
    return found;
  };
  for (const id of used) if (loops(id)) error(`“${name(id)}” sends requests back to itself through its profile.`, component(id));
  for (const id of Object.keys(scenario.profiles).sort()) if (!used.has(id)) note(`The profile of “${name(id)}” is not used by this flow.`, component(id));

  // Workload
  const horizonUs = time(scenario.duration, "The run duration", 1);
  let arrivals: Plan["arrivals"];
  if (scenario.arrivals.kind === "times") arrivals = { kind: "times", timesUs: scenario.arrivals.times.map((at) => time(at, "An arrival time", 0)).sort((a, b) => a - b) };
  else {
    const startUs = time(scenario.arrivals.start, "The first arrival", 0), { count } = scenario.arrivals;
    arrivals = scenario.arrivals.kind === "interval" ? { kind: "interval", startUs, intervalUs: time(scenario.arrivals.interval, "The arrival interval", 1), count }
      : { kind: "poisson", startUs, meanUs: time(scenario.arrivals.meanInterval, "The mean arrival interval", 1), count };
  }
  const last = arrivals.kind === "times" ? arrivals.timesUs.at(-1)! : arrivals.kind === "interval" ? arrivals.startUs + arrivals.intervalUs * (arrivals.count - 1) : arrivals.startUs;
  if (last > horizonUs) note("Some requests arrive after the run ends, so the result will be truncated.");

  // Faults
  const faults = scenario.faults.map((fault): PlanFault => {
    const ref = component(fault.componentId), label = `The fault on “${name(fault.componentId)}”`, profile = scenario.profiles[fault.componentId];
    if (!used.has(fault.componentId)) error(`${label} has no effect because this flow does not use the component.`, ref);
    if (fault.effect.kind === "degrade" && profile && profile.kind !== "service") error(`${label} can only slow down a service profile.`, ref);
    if (fault.effect.kind === "disable" && fault.effect.inflight === "fail" && profile && profile.kind !== "service") error(`${label} can only fail running work in a service profile.`, ref);
    const startUs = time(fault.start, `${label}: its start`, 0, ref);
    if (startUs > horizonUs) error(`${label} starts after the run ends.`, ref);
    return { id: fault.id, componentId: fault.componentId, startUs, ...(fault.duration && { endUs: startUs + time(fault.duration, `${label}: its duration`, 1, ref) }), ...fault.effect };
  }).sort((a, b) => a.startUs - b.startUs || (a.componentId < b.componentId ? -1 : a.componentId > b.componentId ? 1 : order(a, b)));
  const until = new Map<string, number>();
  for (const { componentId, startUs, endUs = Infinity } of faults) {
    if (startUs < (until.get(componentId) ?? 0)) error(`Faults on “${name(componentId)}” overlap. Combining them is not supported.`, component(componentId));
    until.set(componentId, Math.max(until.get(componentId) ?? 0, endUs));
  }

  if (diagnostics.some(({ severity }) => severity === "error")) return { diagnostics };
  return { diagnostics, plan: {
    engineVersion, seed: scenario.seed, horizonUs, keys: scenario.keys, limits: { ...scenario.limits }, arrivals,
    startId: steps.find(({ kind }) => kind === "pass")!.id, steps, resources, faults,
  } };
}
