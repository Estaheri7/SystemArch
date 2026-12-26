import type { Plan, PlanResource, PlanStep, TimeSample } from "./plan.js";
import type { Activity, FailureReason, Latency, NotableRequest, ResourceMetrics, SimulationResult, TraceEvent } from "./result-schema.js";
import { hopTracker } from "./hops.js";
import { randomSource, requestSeed, Schedule } from "./schedule.js";

type Outcome = "success" | FailureReason;
export interface Simulation { result: SimulationResult; trace: TraceEvent[] }

const timelineLimit = 2_000;
/** Parts of a run for its replay, and the most connections and events of one request that are kept for it. */
const slices = 200, hopLimit = 500, notableLimit = 500;
const failures = new Set(["reject", "unavailable", "drop", "timeout", "no-target", "work-failed", "message-failed"]);
interface Level { slice: number; running: number; waiting: number; values: Activity["resources"][number] }

function latency(values: number[]): Latency | null {
  if (!values.length) return null;
  const sorted = Float64Array.from(values).sort();
  // Nearest rank: the smallest value with at least this share of values at or below it.
  const rank = (percent: number) => sorted[Math.ceil(percent * sorted.length / 100) - 1]!;
  return { count: sorted.length, meanUs: sorted.reduce((sum, value) => sum + value, 0) / sorted.length, p50Us: rank(50), p95Us: rank(95), p99Us: rank(99) };
}

interface Request { id: number; arrivedUs: number; key: number; random: () => number; done: boolean; loops: Map<string, number> }
interface Frame { joinId: string; waiting: number; failed: FailureReason | undefined; parent: Frame | undefined }
interface Path { request: Request; failed: FailureReason | undefined; frame: Frame | undefined }
interface Call { request: Request; stepId: string }
type Done = (outcome: Outcome, cause: number) => void;
type Cancel = () => void;

interface Job { call: Call; cause: number; done: Done; enteredUs: number; over: boolean; delivered: boolean }
interface State { metrics: ResourceMetrics; disabled: boolean; latencies: number[] }
type Service = State & { spec: Extract<PlanResource, { kind: "service" }>; running: Set<Job>; waiting: Set<Job>; factor: number; busyUs: number; sinceUs: number; sources: Broker[] };
type Cache = State & { spec: Extract<PlanResource, { kind: "cache" }>; entries: Map<number, number> };
type Balancer = State & { spec: Extract<PlanResource, { kind: "balancer" }>; turn: number };
type Broker = State & { spec: Extract<PlanResource, { kind: "broker" }>; backlog: Set<{ call: Call; cause: number; publishedUs: number }>; counts: NonNullable<ResourceMetrics["broker"]> };
type Resource = Service | Cache | Balancer | Broker;
const isService = (entry: Resource | undefined): entry is Service => entry?.spec.kind === "service";
const isBroker = (entry: Resource): entry is Broker => entry.spec.kind === "broker";

/** Run a plan in virtual time. It reads no clock, uses no global randomness and performs no input or output. */
export function simulate(plan: Plan): Simulation {
  const first = run(plan), { activity } = first.result;
  // The trace keeps the start of a run. Equal plans run equally, so a second pass can keep the events of chosen requests.
  if (activity && first.result.trace.kept < first.result.trace.total && activity.notable.length) {
    const kept = run(plan, new Set(activity.notable.map(({ request }) => request))).watched;
    for (const entry of activity.notable) entry.events = kept.get(entry.request) ?? [];
  }
  return { result: first.result, trace: first.trace };
}

function run(plan: Plan, watch?: ReadonlySet<number>): Simulation & { watched: Map<number, TraceEvent[]> } {
  const { horizonUs, limits } = plan, schedule = new Schedule(), trace: TraceEvent[] = [];
  let now = 0, processed = 0, traced = 0, stopped: string | undefined;

  // What the replay needs from the whole run
  const sliceUs = Math.max(1, Math.ceil(horizonUs / slices)), sliceAt = (timeUs: number) => Math.min(slices - 1, Math.floor(timeUs / sliceUs));
  const empty = () => new Array<number>(slices).fill(0);
  const levels = new Map<string, Level>(plan.resources.map(({ componentId }) => [componentId, { slice: 0, running: 0, waiting: 0, values: { componentId, running: empty(), waiting: empty(), failed: empty() } }]));
  const hops = new Map<string, Activity["hops"][number]>();
  const track = hopTracker(new Map(plan.steps.flatMap((step) => step.kind === "call" && step.from ? [[step.id, step.from]] : [])));
  const watched = new Map<number, TraceEvent[]>(), arrived = new Map<number, number>();
  let slowest: { request: number; us: number } | undefined, firstFailed: number | undefined, firstRetried: number | undefined;

  /** Carry the last level over the slices in which nothing changed. */
  function carry(level: Level, slice: number) {
    for (let index = level.slice + 1; index <= slice; index++) {
      level.values.running[index] = level.running;
      level.values.waiting[index] = level.waiting;
    }
    level.slice = Math.max(level.slice, slice);
  }
  function note(event: TraceEvent) {
    const { type, componentId, request } = event, slice = sliceAt(now), from = track(event);
    if (componentId && failures.has(type)) { const level = levels.get(componentId); if (level) level.values.failed[slice]! += 1; }
    // A filled cache and a consumed message are answers, not new calls.
    if (from && componentId && type !== "fill" && type !== "consumed") {
      const key = `${from} ${componentId}`;
      let hop = hops.get(key);
      if (!hop && hops.size < hopLimit) hops.set(key, hop = { from, to: componentId, calls: empty() });
      if (hop) hop.calls[slice]! += 1;
    }
    if (request === undefined) return;
    if (type === "arrive") arrived.set(request, now);
    else if (type === "retry") firstRetried ??= request;
    else if (type === "request-failed" || type === "request-succeeded") {
      const us = now - arrived.get(request)!;
      arrived.delete(request);
      if (type === "request-failed") firstFailed ??= request;
      if (!slowest || us > slowest.us) slowest = { request, us };
    }
  }

  const at = (timeUs: number, run: () => void) => schedule.add(timeUs, run);
  function record(type: string, fields: Omit<TraceEvent, "seq" | "timeUs" | "type">) {
    const seq = traced++, event = { seq, timeUs: now, type, ...fields };
    if (trace.length < limits.trace) trace.push(event);
    if (watch && fields.request !== undefined && watch.has(fields.request)) {
      const events = watched.get(fields.request) ?? [];
      if (!events.length) watched.set(fields.request, events);
      if (events.length < notableLimit) events.push(event);
    }
    note(event);
    return seq;
  }
  const about = (state: State, { request, stepId }: Call, cause: number) => ({ cause, request: request.id, stepId, componentId: state.metrics.componentId });

  // Resources
  const resources = new Map(plan.resources.map((spec): [string, Resource] => {
    const metrics: ResourceMetrics = { componentId: spec.componentId, name: spec.name, kind: spec.kind, received: 0, completed: 0, rejected: 0, unavailable: 0, failed: 0, canceled: 0, maxWaiting: 0, timeline: [], timelineComplete: true };
    const state: State = { metrics, disabled: false, latencies: [] };
    switch (spec.kind) {
      case "service": return [spec.componentId, { ...state, spec, running: new Set(), waiting: new Set(), factor: 1, busyUs: 0, sinceUs: 0, sources: [] }];
      case "cache": return [spec.componentId, { ...state, spec, entries: new Map() }];
      case "balancer": return [spec.componentId, { ...state, spec, turn: 0 }];
      case "broker": return [spec.componentId, { ...state, spec, backlog: new Set(), counts: { published: 0, dropped: 0, delivered: 0, consumed: 0, open: 0 } }];
    }
  }));
  for (const entry of resources.values()) if (isBroker(entry)) {
    const consumer = resources.get(entry.spec.consumerId);
    if (isService(consumer)) consumer.sources.push(entry);
  }

  function sample(state: Service | Broker) {
    const { metrics } = state, running = isBroker(state) ? 0 : state.running.size, waiting = isBroker(state) ? state.backlog.size : state.waiting.size;
    const level = levels.get(metrics.componentId)!, slice = sliceAt(now);
    carry(level, slice);
    level.running = running;
    level.waiting = waiting;
    level.values.running[slice] = Math.max(level.values.running[slice]!, running);
    level.values.waiting[slice] = Math.max(level.values.waiting[slice]!, waiting);
    metrics.maxWaiting = Math.max(metrics.maxWaiting, waiting);
    const last = metrics.timeline.at(-1);
    if (last?.[0] === now) metrics.timeline[metrics.timeline.length - 1] = [now, running, waiting];
    else if (metrics.timeline.length < timelineLimit) metrics.timeline.push([now, running, waiting]);
    else metrics.timelineComplete = false;
  }
  /** Add the busy time since the last change. Call before the number of running jobs changes. */
  function account(service: Service, untilUs = now) {
    service.busyUs += service.running.size * (untilUs - service.sinceUs);
    service.sinceUs = untilUs;
  }
  function duration(time: TimeSample, factor: number, random: () => number) {
    const us = time.kind === "fixed" ? time.us : time.kind === "uniform" ? time.minUs + random() * (time.maxUs - time.minUs) : -Math.log(1 - random()) * time.meanUs;
    return Math.max(1, Math.round(us * factor));
  }

  function start(service: Service, job: Job) {
    account(service);
    service.running.add(job);
    sample(service);
    const cause = record("start", about(service, job.call, job.cause));
    at(now + duration(service.spec.time, service.factor, job.call.request.random), () => {
      if (job.over) return;
      release(service, job);
      service.metrics.completed += 1;
      service.latencies.push(now - job.enteredUs);
      const finished = record("finish", about(service, job.call, cause));
      pump(service);
      job.done("success", finished);
    });
  }
  function release(service: Service, job: Job) {
    account(service);
    job.over = true;
    service.running.delete(job);
    service.waiting.delete(job);
    sample(service);
  }
  /** Fill free slots: direct requests first, then messages from brokers in ID order. */
  function pump(service: Service) {
    while (!service.disabled && service.running.size < service.spec.capacity) {
      const [job] = service.waiting;
      if (job) { service.waiting.delete(job); start(service, job); continue; }
      const broker = service.sources.find((entry) => !entry.disabled && entry.backlog.size > 0);
      if (!broker) return;
      const [message] = broker.backlog;
      broker.backlog.delete(message!);
      broker.counts.delivered += 1;
      service.metrics.received += 1;
      sample(broker);
      const cause = record("deliver", about(broker, message!.call, message!.cause));
      start(service, { call: message!.call, cause, enteredUs: now, over: false, delivered: true, done: (outcome, end) => {
        broker.counts.open -= 1;
        if (outcome === "success") {
          broker.counts.consumed += 1;
          broker.metrics.completed += 1;
          broker.latencies.push(now - message!.publishedUs);
          record("consumed", about(broker, message!.call, end));
        } else { broker.metrics.failed += 1; record("message-failed", about(broker, message!.call, end)); }
      } });
    }
  }

  function invoke(componentId: string, call: Call, cause: number, done: Done): Cancel {
    const state = resources.get(componentId)!, none = () => undefined;
    state.metrics.received += 1;
    if (state.disabled) {
      state.metrics.unavailable += 1;
      done("unavailable", record("unavailable", about(state, call, cause)));
      return none;
    }
    const count: Done = (outcome, end) => {
      if (outcome === "success") state.metrics.completed += 1;
      else state.metrics.failed += 1;
      done(outcome, end);
    };
    if (isService(state)) return serve(state, call, cause, done);
    if (isBroker(state)) { publish(state, call, cause, done); return none; }
    if (state.spec.kind === "cache") return lookUp(state as Cache, call, cause, count);
    return balance(state as Balancer, call, cause, count);
  }

  function serve(service: Service, call: Call, cause: number, done: Done): Cancel {
    const job: Job = { call, cause, done, enteredUs: now, over: false, delivered: false };
    if (service.running.size < service.spec.capacity && !service.waiting.size) start(service, job);
    else if (service.waiting.size < service.spec.queue) {
      service.waiting.add(job);
      sample(service);
      job.cause = record("wait", { ...about(service, call, cause), detail: `${service.waiting.size} waiting` });
    } else {
      service.metrics.rejected += 1;
      done("rejected", record("reject", about(service, call, cause)));
      return () => undefined;
    }
    return () => {
      if (service.spec.onTimeout !== "cancel" || job.over) return;
      release(service, job);
      service.metrics.canceled += 1;
      record("canceled", about(service, call, job.cause));
      pump(service);
    };
  }

  function publish(broker: Broker, call: Call, cause: number, done: Done) {
    if (broker.backlog.size >= broker.spec.capacity) {
      const dropped = broker.spec.overflow === "drop";
      if (dropped) broker.counts.dropped += 1;
      else broker.metrics.rejected += 1;
      const end = record(dropped ? "drop" : "reject", about(broker, call, cause));
      done(dropped ? "success" : "rejected", end);
      return;
    }
    broker.counts.published += 1;
    broker.counts.open += 1;
    const accepted = record("publish", about(broker, call, cause));
    broker.backlog.add({ call, cause: accepted, publishedUs: now });
    const consumer = resources.get(broker.spec.consumerId);
    if (isService(consumer)) pump(consumer);
    sample(broker);
    done("success", accepted);
  }

  function lookUp(cache: Cache, call: Call, cause: number, done: Done): Cancel {
    const { spec: { lookupUs, ttlUs, entries: capacity, originId }, entries, metrics } = cache, { key } = call.request;
    const counts = metrics.cache ??= { hits: 0, misses: 0, evictions: 0 }, enteredUs = now;
    let canceled = false, inner: Cancel = () => undefined;
    const finish: Done = (outcome, end) => { if (outcome === "success") cache.latencies.push(now - enteredUs); done(outcome, end); };
    at(now + lookupUs, () => {
      if (canceled) return;
      const expires = entries.get(key), detail = `key ${key}`;
      if (expires !== undefined && now < expires) {
        // Map order is the order of last use, which decides what to evict.
        entries.delete(key);
        entries.set(key, expires);
        counts.hits += 1;
        finish("success", record("hit", { ...about(cache, call, cause), detail }));
        return;
      }
      entries.delete(key);
      counts.misses += 1;
      const missed = record("miss", { ...about(cache, call, cause), detail });
      inner = invoke(originId, call, missed, (outcome, end) => {
        if (outcome === "success" && !cache.disabled) {
          entries.delete(key);
          if (entries.size >= capacity) {
            const [oldest] = entries.keys();
            entries.delete(oldest!);
            counts.evictions += 1;
          }
          entries.set(key, now + ttlUs);
          record("fill", { ...about(cache, call, end), detail });
        }
        finish(outcome, end);
      });
    });
    return () => { canceled = true; inner(); };
  }

  function balance(balancer: Balancer, call: Call, cause: number, done: Done): Cancel {
    const healthy = balancer.spec.targetIds.filter((id) => !resources.get(id)!.disabled), enteredUs = now;
    if (!healthy.length) { done("unavailable", record("no-target", about(balancer, call, cause))); return () => undefined; }
    const target = healthy[balancer.turn++ % healthy.length]!;
    const routed = record("route", { ...about(balancer, call, cause), detail: resources.get(target)!.metrics.name });
    let canceled = false, inner: Cancel = () => undefined;
    at(now + balancer.spec.delayUs, () => {
      if (!canceled) inner = invoke(target, call, routed, (outcome, end) => { if (outcome === "success") balancer.latencies.push(now - enteredUs); done(outcome, end); });
    });
    return () => { canceled = true; inner(); };
  }

  // Requests moving through the flow
  const steps = new Map(plan.steps.map((step) => [step.id, step]));
  const stepMetrics = new Map(plan.steps.filter(({ kind }) => kind === "call").map(({ id, name }) => [id, { stepId: id, name, calls: 0, succeeded: 0, failed: 0, retries: 0, timeouts: 0, values: [] as number[] }]));
  const requests = { planned: 0, arrived: 0, succeeded: 0, failed: 0, open: 0, reasons: { rejected: 0, timeout: 0, unavailable: 0, failed: 0 } as Record<FailureReason, number> };
  const latencies: number[] = [];

  function finish(request: Request, failed: FailureReason | undefined, cause: number, stepId: string) {
    if (request.done) return;
    request.done = true;
    requests.open -= 1;
    if (failed) { requests.failed += 1; requests.reasons[failed] += 1; }
    else { requests.succeeded += 1; latencies.push(now - request.arrivedUs); }
    record(failed ? "request-failed" : "request-succeeded", { cause, request: request.id, stepId, ...(failed && { detail: failed }) });
  }
  // Each step is its own event, so long loops count toward the event limit.
  const go = (path: Path, stepId: string, cause: number) => at(now, () => { if (!path.request.done) enter(path, stepId, cause); });

  function enter(path: Path, stepId: string, cause: number) {
    const step = steps.get(stepId)!, { request } = path;
    const here = step.kind === "call" ? cause : record("step", { cause, request: request.id, stepId });
    switch (step.kind) {
      case "pass": go(path, step.next, here); return;
      case "end": finish(request, path.failed, here, stepId); return;
      case "wait": at(now + step.delayUs, () => { if (!request.done) go(path, step.next, here); }); return;
      case "mark": go({ ...path, failed: step.failed ? path.failed ?? "failed" : undefined }, step.next, here); return;
      case "decision": {
        let rest = request.random();
        const option = step.options.find(({ probability }) => (rest -= probability) < 0) ?? step.options.filter(({ probability }) => probability > 0).at(-1)!;
        go(path, option.to, here);
        return;
      }
      case "loop": {
        const done = request.loops.get(stepId) ?? 0, again = done < step.count;
        request.loops.set(stepId, again ? done + 1 : 0);
        go(path, again ? step.repeat : step.exit, here);
        return;
      }
      case "fork": {
        const frame: Frame = { joinId: step.joinId, waiting: step.to.length, failed: path.failed, parent: path.frame };
        for (const to of step.to) go({ request, failed: path.failed, frame }, to, here);
        return;
      }
      case "join": {
        const { frame } = path;
        if (frame?.joinId !== stepId) { stopped = `Request ${request.id} reached the join “${step.name}” without its fork.`; return; }
        frame.waiting -= 1;
        frame.failed ??= path.failed;
        if (!frame.waiting) go({ request, failed: frame.failed, frame: frame.parent }, step.next, here);
        return;
      }
      case "call": attempt(path, step, 1, cause, now);
    }
  }

  function attempt(path: Path, step: Extract<PlanStep, { kind: "call" }>, number: number, cause: number, firstUs: number) {
    const { request } = path, metrics = stepMetrics.get(step.id)!, call: Call = { request, stepId: step.id };
    if (number === 1) metrics.calls += 1;
    const here = record("call", { cause, request: request.id, stepId: step.id, componentId: step.componentId, attempt: number });
    // One token per attempt: only its first outcome counts.
    let settled = false, cancel: Cancel = () => undefined;
    const settle: Done = (outcome, end) => {
      if (settled) { if (outcome === "success") record("late", { cause: end, request: request.id, stepId: step.id, attempt: number }); return; }
      settled = true;
      if (outcome === "success") {
        metrics.succeeded += 1;
        metrics.values.push(now - firstUs);
        go(path, step.next, end);
      } else if (!request.done && number <= step.retries) {
        metrics.retries += 1;
        const wait = Math.min(horizonUs + 1, Math.round(step.backoffUs * step.backoffFactor ** (number - 1) * (1 + step.jitter * request.random())));
        const retry = record("retry", { cause: end, request: request.id, stepId: step.id, attempt: number + 1, detail: outcome });
        at(now + wait, () => { if (!request.done) attempt(path, step, number + 1, retry, firstUs); });
      } else {
        metrics.failed += 1;
        const to = outcome === "timeout" ? step.onTimeout ?? step.onFailure : step.onFailure;
        if (to) go({ ...path, failed: outcome }, to, end);
        else finish(request, outcome, end, step.id);
      }
    };
    const arrive = () => { if (!settled) cancel = invoke(step.componentId, call, here, settle); };
    if (step.networkUs) at(now + step.networkUs, arrive);
    else arrive();
    if (step.timeoutUs !== undefined && !settled) at(now + step.timeoutUs, () => {
      if (settled) return;
      metrics.timeouts += 1;
      const end = record("timeout", { cause: here, request: request.id, stepId: step.id, componentId: step.componentId, attempt: number });
      settle("timeout", end);
      cancel();
    });
  }

  // Faults are scheduled first, so a fault applies to a request arriving at the same time.
  for (const fault of plan.faults) {
    const state = resources.get(fault.componentId)!, { componentId } = fault;
    at(fault.startUs, () => {
      const cause = record("fault", { componentId, detail: fault.kind === "disable" ? "disabled" : `${fault.factor} times slower` });
      if (fault.kind === "degrade") { if (isService(state)) state.factor = fault.factor; return; }
      state.disabled = true;
      if (fault.inflight !== "fail" || !isService(state)) return;
      for (const job of [...state.running, ...state.waiting]) {
        release(state, job);
        state.metrics.failed += 1;
        job.done("failed", record("work-failed", about(state, job.call, cause)));
      }
    });
    if (fault.endUs !== undefined) at(fault.endUs, () => {
      record("recover", { componentId });
      state.disabled = false;
      const consumer = isBroker(state) ? resources.get(state.spec.consumerId) : state;
      if (!isService(consumer)) return;
      if (consumer === state) consumer.factor = 1;
      pump(consumer);
    });
  }

  const { arrivals } = plan, random = randomSource(plan.seed);
  let arrivalUs = arrivals.kind === "times" ? 0 : arrivals.startUs;
  requests.planned = arrivals.kind === "times" ? arrivals.timesUs.length : arrivals.count;
  for (let index = 0; index < requests.planned; index += 1) {
    const id = index + 1, timeUs = arrivals.kind === "times" ? arrivals.timesUs[index]! : arrivalUs;
    if (arrivals.kind === "interval") arrivalUs += arrivals.intervalUs;
    else if (arrivals.kind === "poisson") arrivalUs += Math.max(1, Math.round(-Math.log(1 - random()) * arrivals.meanUs));
    if (timeUs > horizonUs) break;
    at(timeUs, () => {
      const source = randomSource(requestSeed(plan.seed, id));
      const request: Request = { id, arrivedUs: now, key: Math.floor(source() * plan.keys), random: source, done: false, loops: new Map() };
      requests.arrived += 1;
      requests.open += 1;
      go({ request, failed: undefined, frame: undefined }, plan.startId, record("arrive", { request: id }));
    });
  }

  let limited = false;
  for (let next = schedule.peek(); next && next.timeUs <= horizonUs && !stopped; next = schedule.peek()) {
    if (processed >= limits.events) { limited = true; break; }
    schedule.take();
    now = next.timeUs;
    processed += 1;
    next.run();
  }

  const endUs = limited || stopped ? now : horizonUs;
  const metrics = [...resources.values()].map((state): ResourceMetrics => {
    const extra: Partial<ResourceMetrics> = { latency: latency(state.latencies) };
    if (isService(state)) {
      account(state, endUs);
      extra.capacity = state.spec.capacity;
      extra.utilization = endUs ? state.busyUs / (state.spec.capacity * endUs) : 0;
    } else if (isBroker(state)) { extra.capacity = state.spec.capacity; extra.broker = state.counts; }
    else if (state.spec.kind === "cache") extra.cache = state.metrics.cache ?? { hits: 0, misses: 0, evictions: 0 };
    return { ...state.metrics, ...extra };
  });
  const messages = metrics.reduce((sum, { broker }) => sum + (broker?.open ?? 0), 0);
  const unfinished = requests.open + (requests.planned - requests.arrived) + messages;
  for (const level of levels.values()) carry(level, sliceAt(endUs));
  const notable = ([["first", requests.arrived ? 1 : undefined], ["slowest", slowest?.request], ["failed", firstFailed], ["retried", firstRetried]] as const)
    .flatMap(([kind, request]): NotableRequest[] => request === undefined ? [] : [{ kind, request }]);
  const activity: Activity = { sliceUs, resources: [...levels.values()].map(({ values }) => values), hops: [...hops.values()], notable };
  const reason = stopped ?? (limited ? `The run reached its limit of ${limits.events} events.` : unfinished ? `The run ended with ${unfinished} unfinished requests or messages.` : undefined);
  return {
    trace,
    watched,
    result: {
      activity,
      engineVersion: plan.engineVersion, status: stopped ? "incomplete" : reason ? "truncated" : "completed", ...(reason && { reason }),
      endUs, horizonUs, events: processed, requests, throughputPerSecond: requests.succeeded / (horizonUs / 1_000_000), latency: latency(latencies),
      resources: metrics, steps: [...stepMetrics.values()].map(({ values, ...entry }) => ({ ...entry, latency: latency(values) })), trace: { total: traced, kept: trace.length },
    },
  };
}
