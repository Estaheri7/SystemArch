import type { ArchitectureDocument, BehaviorScenario, LoadScenario } from "@systemarch/domain";
import { hopTracker, stepComponent } from "@systemarch/simulation";
import type { Activity, BehaviorResult, Flow, TraceEvent } from "@systemarch/simulation";

/** What a dot or a badge says. Each has its own shape as well as its own color. */
export type Tone = "call" | "reply" | "retry" | "wait" | "fail" | "done";
export const toneColors: Record<Tone, string> = { call: "var(--sa-accent)", reply: "var(--sa-info)", retry: "var(--sa-orange)", wait: "var(--sa-orange)", fail: "var(--sa-danger)", done: "var(--sa-success)" };
export const toneSymbols: Record<Tone, string> = { call: "●", reply: "○", retry: "◆", wait: "■", fail: "✕", done: "✓" };

/** One move or one moment of a single request. */
export interface Beat { at: string; from?: string; tone: Tone; text: string; timeUs?: number }

/** One picture of a replay. IDs are components of the model; the canvas places them. */
export interface ReplayFrame {
  dots: { from: string; to: string; share: number; tone: Tone }[];
  /** Lines to draw as active, used when dots must not move. */
  lines: { from: string; to: string; tone: Tone }[];
  states: { id: string; tone: Tone; text: string }[];
  /** Components that are not on this level. The canvas shows a marker for each at its edge. */
  outside: { id: string; name: string }[];
}

const failed = new Set(["reject", "unavailable", "drop", "timeout", "no-target", "work-failed", "message-failed"]);
/** Events that are worth showing even when nothing moves. */
const shown = new Set(["call", "wait", "hit", "miss", ...failed]);
const words: Record<string, string> = {
  wait: "waits", hit: "found in the cache", miss: "not in the cache", reject: "refused: the queue is full", unavailable: "is down", drop: "message dropped",
  timeout: "timed out", "no-target": "has no healthy target", "work-failed": "failed while working", "message-failed": "could not process the message",
  fill: "keeps the answer", consumed: "message processed",
};

export type Names = { component: (id: string) => string; step: (id: string) => string };
export function namesOf(document: ArchitectureDocument, flow: Flow | undefined): Names {
  const steps = new Map(flow?.body.steps.map(({ id, name }) => [id, name]));
  return { component: (id) => document.semantic.components[id]?.name ?? "Removed component", step: (id) => steps.get(id) ?? "Removed step" };
}

/** The moves of one request from its recorded events. */
export function requestBeats(events: readonly TraceEvent[], callers: ReadonlyMap<string, string>, names: Names): Beat[] {
  const track = hopTracker(callers), beats: Beat[] = [];
  let last: string | undefined;
  for (const event of events) {
    const { type, componentId, stepId, attempt = 1, detail, timeUs } = event, from = track(event);
    if (!componentId) {
      if (last && (type === "request-succeeded" || type === "request-failed")) {
        beats.push(type === "request-failed" ? { at: last, tone: "fail", text: `The request failed: ${detail}`, timeUs } : { at: last, tone: "done", text: "The request succeeded", timeUs });
      }
      continue;
    }
    if (!from && !shown.has(type)) continue;
    const name = names.component(componentId), step = stepId ? names.step(stepId) : "";
    const tone: Tone = failed.has(type) ? "fail" : type === "wait" ? "wait" : type === "fill" || type === "consumed" ? "reply" : attempt > 1 ? "retry" : "call";
    const what = words[type] ? `${name} ${words[type]}` : from ? `${names.component(from)} → ${name}` : name;
    beats.push({ at: componentId, ...(from && { from }), tone, timeUs, text: `${what}${attempt > 1 && type === "call" ? `, try ${attempt}` : ""}${step ? ` · ${step}` : ""}` });
    last = componentId;
  }
  return beats;
}

/** The moves of a “one path” scenario. It has an order but no times. */
export function pathBeats(document: ArchitectureDocument, scenario: Pick<BehaviorScenario, "outcomes">, result: BehaviorResult, callers: ReadonlyMap<string, string>, names: Names): Beat[] {
  const beats: Beat[] = [];
  let last: string | undefined;
  for (const { stepId, target, note } of result.events) {
    const at = stepComponent(document, target), outcome = scenario.outcomes[stepId], text = `${names.step(stepId)} · ${note}`;
    const tone: Tone = outcome === "failure" || outcome === "timeout" ? "fail" : outcome === "recovery" ? "retry" : "call";
    if (!at) {
      // Decisions, loops and the end have no component. They are told where the request is.
      if (last) beats.push({ at: last, tone, text });
      continue;
    }
    const caller = callers.get(stepId), from = caller === at ? undefined : caller;
    beats.push({ at, ...(from && { from }), tone, text });
    last = at;
  }
  const end = beats.at(-1);
  if (end && result.outcome) beats.push({ at: end.at, tone: result.outcome === "success" ? "done" : "fail", text: `The flow ends with ${result.outcome}` });
  return beats;
}

/** What stands for a component on one level: itself, or the component of this level that contains it. */
export function standIn({ semantic: { components, scopes } }: ArchitectureDocument, scopeId: string, id: string): { id: string; inside: boolean } | undefined {
  for (let current = components[id], inside = false; current; inside = true) {
    if (current.scopeId === scopeId) return { id: current.id, inside };
    const owner: string | undefined = scopes[current.scopeId]?.ownerComponentId ?? undefined;
    current = owner ? components[owner] : undefined;
  }
  return undefined;
}

/**
 * The level that shows most of the connections that are used. Each counts once, so that retries do not decide.
 * Higher levels win a tie.
 */
export function bestScope(document: ArchitectureDocument, moves: readonly { from?: string | undefined; at: string }[], candidates: readonly string[]): string | undefined {
  const depth = (id: string) => { let steps = 0; for (let scope = document.semantic.scopes[id]; scope?.ownerComponentId; steps++) scope = document.semantic.scopes[document.semantic.components[scope.ownerComponentId]?.scopeId ?? ""]; return steps; };
  const used = new Map(moves.flatMap(({ from, at }) => from ? [[`${from} ${at}`, { from, at }] as const] : []));
  const score = (scopeId: string) => [...used.values()].reduce((sum, { from, at }) => {
    const a = standIn(document, scopeId, from), b = standIn(document, scopeId, at);
    // A move to or from the outside counts less than one that is fully on this level.
    return sum + (a && b ? (a.id === b.id ? 0 : 2) : a && !a.inside || b && !b.inside ? 1 : 0);
  }, 0);
  return [...candidates].map((id) => ({ id, score: score(id), depth: depth(id) })).sort((a, b) => b.score - a.score || a.depth - b.depth || (a.id < b.id ? -1 : 1))[0]?.id;
}

const outsideId = (id: string) => `outside:${id}`;
/** Resolves components to what is drawn on the level that is open. */
function level(document: ArchitectureDocument, scopeId: string) {
  const outside = new Map<string, string>();
  return {
    outside: () => [...outside].map(([id, name]) => ({ id, name })),
    place(id: string): { id: string; inside: boolean; away: boolean } {
      const found = standIn(document, scopeId, id);
      if (found) return { ...found, away: false };
      outside.set(outsideId(id), document.semantic.components[id]?.name ?? "Removed component");
      return { id: outsideId(id), inside: false, away: true };
    },
  };
}

/** The picture of one request at a position counted in beats. */
export function followFrame(document: ArchitectureDocument, scopeId: string, beats: readonly Beat[], position: number, still: boolean): ReplayFrame {
  const view = level(document, scopeId), frame: ReplayFrame = { dots: [], lines: [], states: [], outside: [] };
  // Every outside marker of the request is there from the start, so that the picture does not jump.
  for (const { from, at } of beats) { if (from) view.place(from); view.place(at); }
  const index = Math.min(beats.length - 1, Math.max(0, Math.floor(position))), beat = beats[index];
  if (beat) {
    const share = Math.min(1, Math.max(0, position - index)), to = view.place(beat.at), from = beat.from === undefined ? undefined : view.place(beat.from);
    const moving = from && from.id !== to.id;
    // The dot travels for most of the beat and then rests at its goal.
    const travel = still ? 1 : Math.min(1, share / .75), eased = travel * travel * (3 - 2 * travel);
    if (moving) {
      if (still) frame.lines.push({ from: from.id, to: to.id, tone: beat.tone });
      frame.dots.push({ from: from.id, to: to.id, share: eased, tone: beat.tone });
    }
    if (!moving || eased >= 1) frame.states.push({ id: to.id, tone: beat.tone, text: to.inside ? `${toneSymbols[beat.tone]} inside` : toneSymbols[beat.tone] });
  }
  // Failures stay visible after the request has moved on.
  for (const earlier of beats.slice(0, index)) if (earlier.tone === "fail") {
    const { id } = view.place(earlier.at);
    if (!frame.states.some((state) => state.id === id)) frame.states.push({ id, tone: "fail", text: toneSymbols.fail });
  }
  frame.outside = view.outside();
  return frame;
}

export type Faults = LoadScenario["faults"];
const microseconds = ({ value, unit }: { value: number; unit: "ms" | "s" }) => value * (unit === "s" ? 1_000_000 : 1_000);
/** The fault that is active on a component at a time. */
export const faultAt = (faults: Faults, componentId: string, timeUs: number) => faults.find((fault) => {
  const start = microseconds(fault.start);
  return fault.componentId === componentId && timeUs >= start && (!fault.duration || timeUs < start + microseconds(fault.duration));
});

/** The picture of a whole run at a time. `phase` moves the dots and does not change what they mean. */
export function trafficFrame(document: ArchitectureDocument, scopeId: string, activity: Activity, faults: Faults, timeUs: number, phase: number, still: boolean): ReplayFrame {
  const view = level(document, scopeId), frame: ReplayFrame = { dots: [], lines: [], states: [], outside: [] };
  const slices = activity.resources[0]?.running.length ?? activity.hops[0]?.calls.length ?? 1;
  const slice = Math.min(slices - 1, Math.max(0, Math.floor(timeUs / activity.sliceUs)));

  const here = new Map<string, { waiting: number; running: number; failed: number; inside: boolean; fault?: string; down?: boolean }>();
  for (const resource of activity.resources) {
    const { id, inside, away } = view.place(resource.componentId);
    const total = here.get(id) ?? { waiting: 0, running: 0, failed: 0, inside: inside || away };
    total.waiting += resource.waiting[slice] ?? 0;
    total.running += resource.running[slice] ?? 0;
    total.failed += resource.failed[slice] ?? 0;
    const fault = faultAt(faults, resource.componentId, timeUs);
    if (fault) {
      total.down ||= fault.effect.kind === "disable";
      total.fault = fault.effect.kind === "disable" ? "Down" : `Slowed ${fault.effect.factor}×`;
    }
    here.set(id, total);
  }
  for (const [id, { waiting, running, failed: failures, inside, fault, down }] of here) {
    const inner = inside && !id.startsWith("outside:") ? " inside" : "";
    const tone: Tone | undefined = down || failures ? "fail" : fault || waiting ? "wait" : running ? "call" : undefined;
    if (!tone) continue;
    const parts = [fault, failures && `${failures} failed`, waiting && `${waiting} waiting`].filter(Boolean);
    frame.states.push({ id, tone, text: `${toneSymbols[tone]} ${parts.length ? parts.join(", ") : `${running} busy`}${inner}` });
  }

  // Several hops can end up on the same line when their ends are inside one component.
  const lines = new Map<string, { from: string; to: string; calls: number; received: number; failed: number }>();
  const busiest = Math.max(1, ...activity.hops.flatMap(({ calls }) => calls));
  for (const hop of activity.hops) {
    const from = view.place(hop.from), to = view.place(hop.to), calls = hop.calls[slice] ?? 0;
    if (from.id === to.id || from.away && to.away || !calls) continue;
    const key = `${from.id} ${to.id}`, line = lines.get(key) ?? { from: from.id, to: to.id, calls: 0, received: 0, failed: 0 };
    line.calls += calls;
    line.failed += activity.resources.find(({ componentId }) => componentId === hop.to)?.failed[slice] ?? 0;
    lines.set(key, line);
  }
  for (const { from, to, calls, failed: failures } of lines.values()) {
    // Busier lines carry more dots. The count grows slowly, so a quiet line stays visible beside a busy one.
    const count = 1 + Math.round(4 * Math.min(1, Math.log1p(calls) / Math.log1p(busiest)));
    const bad = failures ? Math.max(1, Math.round(count * Math.min(1, failures / calls))) : 0;
    if (still) frame.lines.push({ from, to, tone: bad ? "fail" : "call" });
    else for (let index = 0; index < count; index++) frame.dots.push({ from, to, share: (phase + index / count) % 1, tone: index < bad ? "fail" : "call" });
  }
  frame.outside = view.outside();
  return frame;
}

/** Places for the outside markers: a column beside the content, in the units of the canvas. */
export function outsideSpots(points: readonly { x: number; y: number }[], count: number, beside: number, apart: number): { x: number; y: number }[] {
  const xs = points.map(({ x }) => x), ys = points.map(({ y }) => y);
  const right = points.length ? Math.max(...xs) : 0, middle = points.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : 0;
  return Array.from({ length: count }, (_, index) => ({ x: right + beside, y: middle + (index - (count - 1) / 2) * apart }));
}
