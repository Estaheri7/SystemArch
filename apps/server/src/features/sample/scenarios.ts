import type { LoadScenario, TraceRef } from "@systemarch/domain";
import { id, ref } from "./builder.js";
import type { SampleBuilder } from "./builder.js";
import { codePackage } from "./library.js";

const ms = (value: number) => ({ value, unit: "ms" as const }), s = (value: number) => ({ value, unit: "s" as const });
const step = (flow: string, name: string) => id(`${flow}/${name}`), path = (flow: string, from: string, to: string) => id(`${flow}/${from}>${to}`);

/** The parts that an edit passes through. The times are assumptions, not measurements. */
const editProfiles: LoadScenario["profiles"] = {
  [id("boundary")]: { kind: "service", capacity: 4, queue: 200, serviceTime: { kind: "fixed", value: ms(1) }, onTimeout: "finish" },
  [id("projects")]: { kind: "service", capacity: 1, queue: 500, serviceTime: { kind: "uniform", min: ms(4), max: ms(12) }, onTimeout: "finish" },
  [id("database")]: { kind: "service", capacity: 1, queue: 500, serviceTime: { kind: "exponential", mean: ms(3) }, onTimeout: "finish" },
};
const limits = { events: 400_000, trace: 4_000 };

function paths(design: SampleBuilder) {
  const edit = { kind: "behavior" as const, flowId: id("edit-flow"), loops: {}, maxSteps: 100 }, current = step("edit-flow", "current");
  design.scenario("edit-first-time", { ...edit, name: "An edit is saved the first time", assumptions: "Nobody else changes the branch, and every part answers.", choices: { [current]: [path("edit-flow", "current", "save")] }, outcomes: {} });
  design.scenario("edit-conflict", { ...edit, name: "Another window was faster", assumptions: "The same project is open twice. The other window saved first.", choices: { [current]: [path("edit-flow", "current", "refresh")] }, outcomes: {} });
  design.scenario("edit-locked", { ...edit, name: "The database file stays locked", assumptions: "Another program holds the file for longer than five seconds.", choices: { [current]: [path("edit-flow", "current", "save")] }, outcomes: { [step("edit-flow", "save")]: "timeout" } });
  const follow = { kind: "behavior" as const, flowId: id("follow-flow"), maxSteps: 200 }, good = step("follow-flow", "good");
  design.scenario("follow-three", { ...follow, name: "The page asks three times", assumptions: "The calculation takes about three seconds.", loops: { [step("follow-flow", "ask")]: 3 }, choices: { [good]: [path("follow-flow", "good", "show")] }, outcomes: {} });
  design.scenario("follow-stop", { ...follow, name: "The worker stops", assumptions: "The calculation fails. The flow has no path for this yet, so it ends there. Add a failure path in Engineering and run it again.", loops: { [step("follow-flow", "ask")]: 1 }, choices: { [good]: [path("follow-flow", "good", "failed")] }, outcomes: { [step("follow-flow", "calculate")]: "failure" } });
}

function loads(design: SampleBuilder) {
  const edit = { kind: "load" as const, flowId: id("edit-flow"), loops: {}, keys: 1, environmentId: id("env-normal"), profiles: editProfiles, limits, faults: [] };
  design.scenario("load-person", { ...edit, name: "One person editing", assumptions: "Four edits per second is already fast for a person. All times are guesses for an ordinary laptop, not measurements.", seed: 7, duration: s(60), arrivals: { kind: "interval", start: ms(0), interval: ms(250), count: 200 }, calls: {} });
  design.scenario("load-script", { ...edit, name: "A script sends many edits", assumptions: "A script imports a large system and sends an edit every 15 ms on average, at irregular moments.", seed: 2_026, duration: s(110), arrivals: { kind: "poisson", start: ms(0), meanInterval: ms(15), count: 5_000 }, calls: {} });
  design.scenario("load-lock", {
    ...edit, name: "The database is locked for two seconds", seed: 11, duration: s(60), arrivals: { kind: "interval", start: ms(0), interval: ms(100), count: 300 },
    assumptions: "A backup tool holds the file from second 5 to second 7. The edit is tried again three times, and each wait is twice as long as the one before. A little later the computer is busy, and applying edits takes three times as long.",
    calls: { [step("edit-flow", "save")]: { networkDelay: ms(0), timeout: ms(500), maxRetries: 3, backoff: ms(200), backoffFactor: 2, jitterPercent: 10 } },
    faults: [
      { id: id("fault lock"), componentId: id("database"), start: s(5), duration: s(2), effect: { kind: "disable", inflight: "finish" } },
      { id: id("fault busy"), componentId: id("projects"), start: s(15), duration: s(4), effect: { kind: "degrade", factor: 3 } },
    ],
  });
  design.scenario("load-queue", {
    kind: "load", flowId: id("run-flow"), name: "Twelve simulations at once", assumptions: "Someone presses Run twelve times within a second. One simulation is calculated at a time, and eight can wait. The others are refused.",
    loops: {}, keys: 1, seed: 5, duration: s(40), environmentId: id("env-normal"), arrivals: { kind: "times", times: Array.from({ length: 12 }, (_, index) => ms(index * 80)) },
    profiles: {
      [id("runner")]: { kind: "service", capacity: 1, queue: 50, serviceTime: { kind: "uniform", min: ms(5), max: ms(20) }, onTimeout: "finish" },
      [id("database")]: editProfiles[id("database")]!,
      [id("run-queue")]: { kind: "broker", capacity: 8, overflow: "reject", consumerId: id("run-worker") },
      [id("run-worker")]: { kind: "service", capacity: 1, queue: 0, serviceTime: { kind: "uniform", min: ms(800), max: ms(1_600) }, onTimeout: "finish" },
    }, calls: {}, limits, faults: [],
  });
}

function checks(design: SampleBuilder) {
  type Body = Parameters<typeof design.artifact<"verification">>[1]["body"];
  const add = (key: string, title: string, requirement: TraceRef, body: Omit<Body, "requirements" | "readiness"> & { readiness?: Body["readiness"] }, description = "") => {
    design.artifact(key, { kind: "verification", title, owner: ref("scope", "root"), status: body.readiness === "draft" ? "draft" : "accepted", description, body: { readiness: "ready", ...body, requirements: [requirement] } });
    design.trace(ref("artifact", key), requirement, "verifies");
  };
  add("check-single", "One server program", ref("artifact", "req-single"), { mode: "static", metric: "replica-count", target: ref("deployment-instance", "env-normal/server instance"), comparison: "eq", threshold: { value: 1, unit: "count" }, expectedEvidence: "The deployment lists one server." });
  add("check-database", "Only the server opens the database", ref("artifact", "req-saved"), { mode: "static", metric: "relationship-count", target: ref("component", "database"), comparison: "eq", threshold: { value: 1, unit: "count" }, expectedEvidence: "The database has one connection." }, "Try it: connect the command line tool to the database, and this check fails.");
  add("check-packages", "The packages stay few", ref("artifact", "req-single"), { mode: "static", metric: "component-count", target: ref("scope", "packages-interior"), comparison: "lte", threshold: { value: 8, unit: "count" }, expectedEvidence: "Number of components inside Shared packages." });
  add("check-fast", "Edits stay fast while a script is running", ref("criterion", "req-fast/criterion 0"), { mode: "dynamic", metric: "latency-p95", target: ref("artifact", "edit-flow"), comparison: "lte", threshold: ms(100), scenarioId: id("load-script"), expectedEvidence: "95th percentile of all saved edits." });
  add("check-lock", "A short lock stays unnoticed", ref("criterion", "req-lock/criterion 0"), { mode: "dynamic", metric: "error-rate", target: ref("artifact", "edit-flow"), comparison: "lte", threshold: { value: 1, unit: "percent" }, scenarioId: id("load-lock"), expectedEvidence: "Share of edits that failed." }, "This check fails on purpose. The saved runs show how many tries would be enough.");
  add("check-queue", "At most eight simulations wait", ref("criterion", "req-background/criterion 0"), { mode: "dynamic", metric: "queue-max", target: ref("component", "run-queue"), comparison: "lte", threshold: { value: 8, unit: "count" }, scenarioId: id("load-queue"), expectedEvidence: "Longest queue during the run." });
  add("check-room", "The project service has room to spare", ref("artifact", "req-fast"), { readiness: "draft", mode: "dynamic", metric: "utilization", target: ref("component", "projects"), comparison: "lte", threshold: { value: 80, unit: "percent" }, scenarioId: id("load-script"), expectedEvidence: "Busy share of the project service." }, "A draft. Change its state to ready when the limit is agreed.");
}

function review(design: SampleBuilder) {
  design.reviewSetting("connection-count", { enabled: true, parameters: { limit: 6 } });
  design.reviewSetting("missing-timeout", { enabled: true, severity: "info" });
  design.reviewSetting("missing-capacity", { enabled: false });
  design.reviewRule("rule-offers", {
    name: "A package says what it offers", enabled: true, severity: "info", selector: { definitionId: codePackage.definitionId }, condition: { op: "property", key: "offers", test: "missing" },
    message: "This package does not list what other code can use.", suggestion: "Upgrade the component to version 1.1.0 of “Code package” and fill in “Offers”.",
  });
  design.reviewRule("rule-store", {
    name: "One owner per data store", enabled: true, severity: "warning", selector: { category: "Data" },
    condition: { op: "any", conditions: [{ op: "links", direction: "in", relationship: "writes", comparison: "gt", count: 1 }, { op: "links", direction: "in", relationship: "reads", comparison: "gt", count: 1 }] },
    message: "More than one component uses this data store directly.", suggestion: "Let one component own the data, or write down why it is shared.",
  });
}

/** Scenarios, the checks they are measured by, and the review rules of this project. */
export function scenarios(design: SampleBuilder) {
  paths(design);
  loads(design);
  checks(design);
  review(design);
}

/** The flow and the workload of the team idea. They show a load balancer and a cache. */
export function teamScenario(design: SampleBuilder) {
  design.flow("team-flow", { title: "Open a shared project", owner: ref("component", "balancer"), status: "draft", description: "Half of the requests go to each server. Most projects are already in the cache." }, {
    start: { kind: "start", name: "A project is opened", at: [0, 0] },
    serve: { kind: "action", name: "Pass to a free server", at: [0, 1], target: ref("component", "balancer") },
    load: { kind: "action", name: "Look up the project", at: [0, 2], target: ref("component", "session-cache") },
    done: { kind: "end", name: "Project is shown", at: [0, 3] },
    failed: { kind: "failure", name: "Show a message", at: [1, 2] },
    closed: { kind: "end", name: "Not opened", at: [1, 3] },
  }, [["start", "serve", "next"], ["serve", "load", "next"], ["serve", "failed", "failure"], ["load", "done", "next"], ["load", "failed", "failure"], ["failed", "closed", "next"]]);
  const server = { kind: "service" as const, capacity: 8, queue: 100, serviceTime: { kind: "uniform" as const, min: ms(5), max: ms(15) }, onTimeout: "finish" as const };
  design.scenario("load-team", {
    kind: "load", flowId: id("team-flow"), name: "Monday morning", assumptions: "Twenty people open fifty projects within a minute, and one server restarts for an update. Nothing here was measured.",
    loops: {}, keys: 50, seed: 42, duration: s(70), arrivals: { kind: "poisson", start: ms(0), meanInterval: ms(20), count: 2_500 },
    profiles: {
      [id("balancer")]: { kind: "balancer", delay: ms(1), targetIds: [id("server"), id("server-b")] }, [id("server")]: server, [id("server-b")]: server,
      [id("session-cache")]: { kind: "cache", lookup: ms(1), ttl: s(30), entries: 40, originId: id("team-database") },
      [id("team-database")]: { kind: "service", capacity: 4, queue: 200, serviceTime: { kind: "exponential", mean: ms(25) }, onTimeout: "finish" },
    },
    calls: { [step("team-flow", "serve")]: { networkDelay: ms(5), timeout: ms(400), maxRetries: 1, backoff: ms(20) }, [step("team-flow", "load")]: { networkDelay: ms(1), maxRetries: 0 } },
    faults: [{ id: id("fault update"), componentId: id("server-b"), start: s(20), duration: s(10), effect: { kind: "disable", inflight: "finish" } }], limits,
  });
}
