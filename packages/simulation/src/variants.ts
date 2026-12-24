import { canonicalJson, traceRefLabel } from "@systemarch/domain";
import type { ArchitectureDocument, Duration, LoadScenario } from "@systemarch/domain";
import type { SimulationResult } from "./result-schema.js";

export const maxVariants = 20;
export interface SweepParameter { path: string[]; label: string; kind: "count" | "duration"; current: string }

const isDuration = (value: unknown): value is Duration => typeof value === "object" && value !== null && "unit" in value && "value" in value;
const words = (key: string) => key.replace(/([A-Z])/g, " $1").toLowerCase();

/** Every number in a scenario that a sweep can change. */
export function sweepParameters(document: ArchitectureDocument, { arrivals, profiles, calls, duration, seed, keys, faults }: LoadScenario): SweepParameter[] {
  const found: SweepParameter[] = [];
  function visit(value: unknown, path: string[], label: string) {
    if (isDuration(value)) found.push({ path, label, kind: "duration", current: `${value.value} ${value.unit}` });
    else if (typeof value === "number") found.push({ path, label, kind: "count", current: String(value) });
    else if (value && typeof value === "object" && !Array.isArray(value)) for (const [key, entry] of Object.entries(value)) visit(entry, [...path, key], `${label}: ${words(key)}`);
  }
  visit({ duration, seed, keys }, [], "Run");
  visit(arrivals, ["arrivals"], "Arrivals");
  for (const [id, profile] of Object.entries(profiles)) visit(profile, ["profiles", id], traceRefLabel(document, { kind: "component", id }));
  for (const [id, call] of Object.entries(calls)) visit(call, ["calls", id], traceRefLabel(document, { kind: "flow-step", id }));
  faults.forEach((fault, index) => visit(fault, ["faults", String(index)], `Fault on ${traceRefLabel(document, { kind: "component", id: fault.componentId })}`));
  return found;
}

/** A copy with one number changed. Durations keep their unit. */
export function withParameter(scenario: LoadScenario, path: readonly string[], amount: number): unknown {
  const copy = structuredClone(scenario) as unknown as Record<string, unknown>;
  const key = path.at(-1);
  let owner: unknown = copy;
  for (const part of path.slice(0, -1)) owner = owner && typeof owner === "object" && Object.hasOwn(owner, part) ? (owner as Record<string, unknown>)[part] : undefined;
  if (key === undefined || !owner || typeof owner !== "object" || !Object.hasOwn(owner, key)) return undefined;
  const record = owner as Record<string, unknown>, current = record[key];
  if (isDuration(current)) record[key] = { value: amount, unit: current.unit };
  else if (typeof current === "number") record[key] = amount;
  else return undefined;
  return copy;
}

export interface MetricRow { label: string; unit: string; values: (number | null)[] }
/** The same metrics for several runs, side by side. A missing value stays empty. */
export function compareResults(results: readonly SimulationResult[]): MetricRow[] {
  const row = (label: string, unit: string, read: (result: SimulationResult) => number | null | undefined): MetricRow => ({ label, unit, values: results.map((result) => read(result) ?? null) });
  const ids = new Map(results.flatMap(({ resources }) => resources.map(({ componentId, name }) => [componentId, name])));
  return [
    row("Succeeded", "requests", ({ requests }) => requests.succeeded), row("Failed", "requests", ({ requests }) => requests.failed), row("Unfinished", "requests", ({ requests }) => requests.open),
    row("Throughput", "requests/s", ({ throughputPerSecond }) => throughputPerSecond),
    row("Mean latency", "ms", ({ latency }) => latency && latency.meanUs / 1_000), row("p95 latency", "ms", ({ latency }) => latency && latency.p95Us / 1_000), row("p99 latency", "ms", ({ latency }) => latency && latency.p99Us / 1_000),
    ...[...ids].flatMap(([id, name]) => {
      const find = (result: SimulationResult) => result.resources.find(({ componentId }) => componentId === id);
      return [row(`${name}: utilization`, "%", (result) => { const value = find(result)?.utilization; return value === undefined ? null : value * 100; }), row(`${name}: most waiting`, "", (result) => find(result)?.maxWaiting)];
    }).filter(({ values }) => values.some((value) => value !== null)),
  ];
}

/** Whether two runs had the same workload, seed, duration and engine. */
export function comparable(a: LoadScenario, b: LoadScenario) {
  const workload = ({ arrivals, seed, duration, keys }: LoadScenario) => canonicalJson({ arrivals, seed, duration, keys });
  return workload(a) === workload(b);
}
