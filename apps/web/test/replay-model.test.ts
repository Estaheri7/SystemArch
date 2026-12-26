import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArchitectureDocument } from "@systemarch/domain";
import { stepCallers } from "@systemarch/simulation";
import type { Activity, Flow, TraceEvent } from "@systemarch/simulation";
import { bestScope, followFrame, requestBeats, standIn, trafficFrame } from "../src/features/simulation/playback/model.js";
import type { Names } from "../src/features/simulation/playback/model.js";

/** A server with two parts inside, and a database beside it. */
const component = (id: string, scopeId: string) => ({ id, name: id, scopeId });
const link = (source: string, target: string) => ({ source: { componentId: source }, target: { componentId: target } });
const document = {
  semantic: {
    scopes: { root: { id: "root" }, inner: { id: "inner", ownerComponentId: "server" } },
    components: { server: component("server", "root"), database: component("database", "root"), queue: component("queue", "inner"), door: component("door", "inner"), service: component("service", "inner") },
    relationships: { one: link("door", "service"), two: link("service", "database"), three: link("service", "queue") },
  },
} as unknown as ArchitectureDocument;

const action = (id: string, componentId: string) => ({ id, kind: "action", name: id, target: { kind: "component", id: componentId } });
const flow = {
  id: "flow", kind: "flow",
  body: {
    steps: [{ id: "start", kind: "start", name: "start" }, action("check", "door"), action("apply", "service"), action("again", "service"), action("save", "database"), action("announce", "queue")],
    edges: [["start", "check"], ["check", "apply"], ["apply", "again"], ["again", "save"], ["save", "announce"]].map(([fromId, toId]) => ({ id: `${fromId}>${toId}`, fromId, toId, kind: "next" })),
  },
} as unknown as Flow;

test("the caller of a step is the closest earlier part that is connected to it", () => {
  const callers = stepCallers(document, flow);
  assert.equal(callers.get("check"), undefined);
  assert.equal(callers.get("apply"), "door");
  // The same component twice in a row is work, not a call.
  assert.equal(callers.get("again"), undefined);
  assert.equal(callers.get("save"), "service");
  // The queue is connected to the service, not to the database that was called just before.
  assert.equal(callers.get("announce"), "service");
});

test("a component stands in for everything inside it, and the level with most movement is chosen", () => {
  assert.deepEqual(standIn(document, "root", "door"), { id: "server", inside: true });
  assert.deepEqual(standIn(document, "inner", "door"), { id: "door", inside: false });
  assert.equal(standIn(document, "inner", "database"), undefined);
  const moves = [{ from: "door", at: "service" }, { from: "service", at: "database" }];
  assert.equal(bestScope(document, moves, ["root", "inner"]), "inner");
  assert.equal(bestScope(document, [{ from: "server", at: "database" }], ["inner", "root"]), "root");
  // Ten tries of the same call count once.
  assert.equal(bestScope(document, [{ from: "door", at: "service" }, ...Array.from({ length: 10 }, () => ({ from: "service", at: "database" }))], ["root", "inner"]), "inner");
});

const names: Names = { component: (id) => id, step: (id) => id };
const event = (seq: number, type: string, more: Partial<TraceEvent> = {}): TraceEvent => ({ seq, timeUs: seq * 10, type, request: 1, ...(seq && { cause: seq - 1 }), ...more });

test("recorded events become moves, with balancers, caches and retries followed", () => {
  const callers = new Map([["load", "balancer"], ["serve", "client"]]);
  const at = (stepId: string, componentId: string) => ({ stepId, componentId });
  const beats = requestBeats([
    event(0, "arrive"), event(1, "call", at("serve", "balancer")), event(2, "route", at("serve", "balancer")),
    event(3, "start", at("serve", "server-b")), event(4, "finish", at("serve", "server-b")),
    event(5, "call", at("load", "cache")), event(6, "miss", at("load", "cache")), event(7, "start", at("load", "database")),
    event(8, "finish", at("load", "database")), event(9, "fill", at("load", "cache")),
    event(10, "timeout", { ...at("load", "cache"), cause: 5 }), event(11, "retry", { stepId: "load", attempt: 2 }),
    event(12, "call", { ...at("load", "cache"), attempt: 2 }), event(13, "request-succeeded"),
  ], callers, names);
  assert.deepEqual(beats.map(({ from, at: to, tone }) => [from, to, tone]), [
    ["client", "balancer", "call"], ["balancer", "server-b", "call"],
    // The next call leaves from the server that the balancer chose.
    ["server-b", "cache", "call"], [undefined, "cache", "call"], ["cache", "database", "call"], ["database", "cache", "reply"],
    [undefined, "cache", "fail"], ["server-b", "cache", "retry"], [undefined, "cache", "done"],
  ]);
});

test("a move shows a dot, or a highlighted line when nothing may move", () => {
  const beats = [{ at: "service", from: "door", tone: "call" as const, text: "" }, { at: "database", from: "service", tone: "fail" as const, text: "" }];
  const moving = followFrame(document, "inner", beats, 1.3, false);
  assert.equal(moving.dots.length, 1);
  assert.deepEqual([moving.dots[0]!.from, moving.dots[0]!.to], ["service", "outside:database"]);
  assert.ok(moving.dots[0]!.share > 0 && moving.dots[0]!.share < 1);
  assert.deepEqual(moving.outside, [{ id: "outside:database", name: "database" }]);
  const still = followFrame(document, "inner", beats, 1.3, true);
  assert.equal(still.dots[0]!.share, 1);
  assert.deepEqual(still.lines.map(({ to }) => to), ["outside:database"]);
  // From outside the parts, the server stands for both ends and nothing travels.
  assert.equal(followFrame(document, "root", beats, .5, false).dots.length, 0);
});

test("a whole run shows calls, queues, failures and faults of one time", () => {
  const activity: Activity = {
    sliceUs: 1_000_000,
    resources: [
      { componentId: "service", running: [1, 1], waiting: [0, 7], failed: [0, 0] },
      { componentId: "database", running: [1, 0], waiting: [0, 0], failed: [0, 3] },
    ],
    hops: [{ from: "service", to: "database", calls: [5, 50] }],
    notable: [],
  };
  const faults = [{ id: "f", componentId: "database", start: { value: 1, unit: "s" as const }, duration: { value: 1, unit: "s" as const }, effect: { kind: "disable" as const, inflight: "finish" as const } }];
  const early = trafficFrame(document, "inner", activity, faults, 500_000, 0, false);
  assert.ok(early.dots.every(({ tone }) => tone === "call"));
  const later = trafficFrame(document, "inner", activity, faults, 1_500_000, 0, false);
  assert.ok(later.dots.length > early.dots.length);
  assert.ok(later.dots.some(({ tone }) => tone === "fail"));
  assert.deepEqual(later.states.map(({ id, text }) => [id, text]), [["service", "■ 7 waiting"], ["outside:database", "✕ Down, 3 failed"]]);
  const still = trafficFrame(document, "inner", activity, faults, 1_500_000, 0, true);
  assert.deepEqual([still.dots.length, still.lines.length], [0, 1]);
});
