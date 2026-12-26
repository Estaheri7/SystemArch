import assert from "node:assert/strict";
import { test } from "node:test";
import { compileScenario, simulate, simulationResultSchema, stepCallers } from "@systemarch/simulation";
import type { Plan } from "@systemarch/simulation";
import { sampleProjectId } from "@systemarch/local-http";
import { openSample } from "../src/features/sample/sample.js";
import { openLocal } from "./support/local.js";
import { temporaryDirectory } from "./support/server.js";

const service = (componentId: string, capacity: number, us: number) => ({ componentId, name: componentId, kind: "service" as const, capacity, queue: 1_000, time: { kind: "fixed" as const, us }, onTimeout: "finish" as const });
const call = (id: string, componentId: string, next: string, from?: string) => ({ id, name: id, kind: "call" as const, componentId, ...(from && { from }), next, networkUs: 0, retries: 0, backoffUs: 0, backoffFactor: 1, jitter: 0 });
/** A server that calls a slower database, which is down for the second half. */
const plan = (trace: number): Plan => ({
  engineVersion: 2, seed: 1, horizonUs: 1_000_000, keys: 1, limits: { events: 100_000, trace },
  arrivals: { kind: "interval", startUs: 0, intervalUs: 10_000, count: 80 },
  startId: "start",
  steps: [{ id: "start", name: "start", kind: "pass", next: "serve" }, call("serve", "server", "save"), call("save", "database", "end", "server"), { id: "end", name: "end", kind: "end" }],
  resources: [service("server", 4, 1_000), service("database", 1, 15_000)],
  faults: [{ id: "down", componentId: "database", startUs: 500_000, kind: "disable", inflight: "finish" }],
});

test("the whole run is recorded, however short the trace is", () => {
  const { result, trace } = simulate(plan(20)), activity = result.activity!;
  assert.equal(trace.length, 20);
  assert.ok(simulationResultSchema.parse(JSON.parse(JSON.stringify(result))));
  const [hop] = activity.hops, database = activity.resources.find(({ componentId }) => componentId === "database")!;
  assert.deepEqual([hop!.from, hop!.to, activity.hops.length], ["server", "database", 1]);
  assert.equal(hop!.calls.reduce((sum, calls) => sum + calls, 0), 80);
  assert.ok(Math.max(...database.waiting) > 0);
  const failures = database.failed.reduce((sum, count) => sum + count, 0);
  assert.equal(failures, result.resources.find(({ componentId }) => componentId === "database")!.unavailable);
  assert.equal(database.failed.length, 200);
  assert.ok(database.failed.slice(0, 100).every((count) => !count));
});

test("notable requests keep all their events when the trace does not", () => {
  const short = simulate(plan(20)).result.activity!, full = simulate(plan(100_000));
  assert.deepEqual(short.notable.map(({ kind }) => kind), ["first", "slowest", "failed"]);
  for (const { request, events } of short.notable) assert.deepEqual(events, full.trace.filter((event) => event.request === request));
  // With a complete trace the events are there already.
  assert.ok(full.result.activity!.notable.every(({ events }) => events === undefined));
  assert.deepEqual(full.result.activity!.notable.map(({ request }) => request), short.notable.map(({ request }) => request));
});

test("equal plans record the same", () => {
  assert.deepEqual(simulate(plan(20)), simulate(plan(20)));
});

test("in the sample, the caller of a call is found through the ports of a reusable part", async () => {
  const folder = await temporaryDirectory(), { storage } = await openLocal(folder.path);
  const wanted: { source: { revisionId: string }; scenarioId: string }[] = [];
  openSample(storage, { start: (_: string, request: { source: { revisionId: string }; scenarioId: string }) => { wanted.push(request); return []; } } as never);
  const seen = new Set<string>();
  for (const { source, scenarioId } of wanted) {
    const document = storage.repository.revisions.read(sampleProjectId, source.revisionId).state, scenario = document.semantic.scenarios![scenarioId]!;
    const flow = document.semantic.artifacts![scenario.flowId]!;
    assert.ok(flow.kind === "flow" && scenario.kind === "load" && compileScenario(document, scenario).plan);
    for (const [stepId, caller] of stepCallers(document, flow)) {
      const step = flow.body.steps.find(({ id }) => id === stepId)!;
      if (step.kind === "send" && step.target?.kind === "component" && document.semantic.components[step.target.id]!.name === "Waiting jobs") seen.add(document.semantic.components[caller]!.name);
    }
  }
  assert.deepEqual([...seen], ["Simulation service"]);
  storage.close();
  await folder.remove();
});
