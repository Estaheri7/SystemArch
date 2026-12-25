import type { AgentOverview } from "@systemarch/local-http/agent";

interface Counter { requests: number; errors: number; requestBytes: number; responseBytes: number; cacheHits: number; times: number[] }
const maxTimes = 200;
const percentile = (sorted: readonly number[], share: number) => sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)]! * 10) / 10 : 0;

/** Counts and sizes since the server started. No arguments, names or results are kept. */
export function agentMetrics(clock: () => number) {
  const counters = new Map<string, Counter>(), since = clock();
  return {
    since,
    record(tool: string, entry: { ok: boolean; requestBytes: number; responseBytes: number; cached: boolean; milliseconds: number }) {
      const counter = counters.get(tool) ?? { requests: 0, errors: 0, requestBytes: 0, responseBytes: 0, cacheHits: 0, times: [] };
      counters.set(tool, counter);
      counter.requests += 1;
      counter.errors += entry.ok ? 0 : 1;
      counter.requestBytes += entry.requestBytes;
      counter.responseBytes += entry.responseBytes;
      counter.cacheHits += entry.cached ? 1 : 0;
      counter.times.push(entry.milliseconds);
      if (counter.times.length > maxTimes) counter.times.shift();
    },
    list: (): AgentOverview["usage"] => [...counters].sort(([a], [b]) => a < b ? -1 : 1).map(([tool, { times, ...counter }]) => {
      const sorted = [...times].sort((a, b) => a - b);
      return { tool, ...counter, p50Ms: percentile(sorted, 0.5), p95Ms: percentile(sorted, 0.95) };
    }),
  };
}
