import { z } from "zod";
import { artifactText } from "./artifact-schema.js";
import type { TraceRef } from "./artifact-schema.js";
import { resolveTraceRef } from "./artifacts.js";
import { editFailure, editSuccess } from "./edit-result.js";
import { entityIdSchema } from "./identity.js";
import type { ArchitectureDocument } from "./schema.js";

export const scenarioLimits = {
  scenarios: 200, requests: 100_000, events: 1_000_000, trace: 100_000, queue: 10_000, capacity: 10_000, faults: 100, behaviorSteps: 10_000, durationHours: 24,
};
/** Durations carry their unit. A run converts them to whole microseconds. */
export const durationSchema = z.strictObject({ value: z.number().nonnegative().max(86_400_000), unit: z.enum(["ms", "s"]) });

const map = <T extends z.ZodType>(value: T) => z.record(entityIdSchema, value).refine((entries) => Object.keys(entries).length <= 2_000, "Too many entries.");
const common = {
  id: entityIdSchema,
  version: z.int().positive(),
  name: z.string().trim().min(1).max(256),
  flowId: entityIdSchema,
  assumptions: artifactText,
  /** Times each loop step repeats. */
  loops: map(z.int().min(0).max(10_000)),
};

export const stepOutcomes = ["success", "failure", "timeout", "recovery"] as const;
const behavior = {
  ...common,
  kind: z.literal("behavior"),
  /** Edges taken by each visit to a decision. The last one repeats. */
  choices: map(z.array(entityIdSchema).min(1).max(100)),
  outcomes: map(z.enum(stepOutcomes)),
  maxSteps: z.int().min(1).max(scenarioLimits.behaviorSteps),
};

export const serviceTimeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("fixed"), value: durationSchema }),
  z.strictObject({ kind: z.literal("uniform"), min: durationSchema, max: durationSchema }),
  z.strictObject({ kind: z.literal("exponential"), mean: durationSchema }),
]);
const capacity = z.int().min(1).max(scenarioLimits.capacity);
const queue = z.int().min(0).max(scenarioLimits.queue);
export const profileSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("service"), capacity, serviceTime: serviceTimeSchema, queue, onTimeout: z.enum(["finish", "cancel"]) }),
  z.strictObject({ kind: z.literal("cache"), lookup: durationSchema, ttl: durationSchema, entries: queue.min(1), originId: entityIdSchema }),
  z.strictObject({ kind: z.literal("balancer"), delay: durationSchema, targetIds: z.array(entityIdSchema).min(1).max(100).refine((ids) => new Set(ids).size === ids.length, "List each target once.") }),
  z.strictObject({ kind: z.literal("broker"), capacity: queue.min(1), overflow: z.enum(["reject", "drop"]), consumerId: entityIdSchema }),
]);
export const profileKinds = ["service", "cache", "balancer", "broker"] as const;

export const callPolicySchema = z.strictObject({
  networkDelay: durationSchema.optional(),
  timeout: durationSchema.optional(),
  maxRetries: z.int().min(0).max(100),
  backoff: durationSchema.optional(),
  /** Each later retry waits this many times longer. */
  backoffFactor: z.number().min(1).max(10).optional(),
  /** Random part added to a wait, as a percentage of it. */
  jitterPercent: z.number().min(0).max(100).optional(),
});
export const faultSchema = z.strictObject({
  id: entityIdSchema,
  componentId: entityIdSchema,
  start: durationSchema,
  /** Without a duration the fault lasts until the run ends. */
  duration: durationSchema.optional(),
  effect: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("disable"), inflight: z.enum(["finish", "fail"]) }),
    z.strictObject({ kind: z.literal("degrade"), factor: z.number().gt(1).max(1_000) }),
  ]),
});
const count = z.int().min(1).max(scenarioLimits.requests);
export const arrivalsSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("interval"), start: durationSchema, interval: durationSchema, count }),
  z.strictObject({ kind: z.literal("poisson"), start: durationSchema, meanInterval: durationSchema, count }),
  z.strictObject({ kind: z.literal("times"), times: z.array(durationSchema).min(1).max(1_000) }),
]);
const load = {
  ...common,
  kind: z.literal("load"),
  seed: z.int().min(0).max(0xffff_ffff),
  duration: durationSchema,
  arrivals: arrivalsSchema,
  /** Each request asks for one of this many keys. Only caches use keys. */
  keys: z.int().min(1).max(1_000_000),
  /** Multiplies service capacity by the replicas deployed in this environment. */
  environmentId: entityIdSchema.optional(),
  profiles: map(profileSchema),
  calls: map(callPolicySchema),
  faults: z.array(faultSchema).max(scenarioLimits.faults),
  limits: z.strictObject({ events: z.int().min(1).max(scenarioLimits.events), trace: z.int().min(0).max(scenarioLimits.trace) }),
};

const behaviorSchema = z.strictObject(behavior), loadSchema = z.strictObject(load);
export const scenarioSchema = z.discriminatedUnion("kind", [behaviorSchema, loadSchema]);
const scenarioInputSchema = z.discriminatedUnion("kind", [behaviorSchema.omit({ version: true }), loadSchema.omit({ version: true })]);

export type Scenario = z.infer<typeof scenarioSchema>;
export type ScenarioInput = z.infer<typeof scenarioInputSchema>;
export type BehaviorScenario = Extract<Scenario, { kind: "behavior" }>;
export type LoadScenario = Extract<Scenario, { kind: "load" }>;
export type Duration = z.infer<typeof durationSchema>;
export type ServiceTime = z.infer<typeof serviceTimeSchema>;
export type Profile = z.infer<typeof profileSchema>;
export type CallPolicy = z.infer<typeof callPolicySchema>;
export type Fault = z.infer<typeof faultSchema>;

export function scenarioReferences(scenario: Scenario): TraceRef[] {
  const refs = (kind: "component" | "flow-step" | "flow-edge", ids: string[]) => ids.map((id): TraceRef => ({ kind, id }));
  const own: TraceRef[] = [{ kind: "artifact", id: scenario.flowId }, ...refs("flow-step", Object.keys(scenario.loops))];
  if (scenario.kind === "behavior") {
    return [...own, ...refs("flow-step", [...Object.keys(scenario.choices), ...Object.keys(scenario.outcomes)]), ...refs("flow-edge", Object.values(scenario.choices).flat())];
  }
  const linked = Object.values(scenario.profiles).flatMap((profile) =>
    profile.kind === "cache" ? [profile.originId] : profile.kind === "balancer" ? profile.targetIds : profile.kind === "broker" ? [profile.consumerId] : []);
  return [...own, ...refs("flow-step", Object.keys(scenario.calls)), ...refs("component", [...Object.keys(scenario.profiles), ...linked, ...scenario.faults.map(({ componentId }) => componentId)]),
    ...(scenario.environmentId ? [{ kind: "environment" as const, id: scenario.environmentId }] : [])];
}

export function scenarioIssue(document: ArchitectureDocument, scenario: Scenario): string | undefined {
  const flow = document.semantic.artifacts?.[scenario.flowId];
  if (flow?.kind !== "flow") return "The scenario must use an existing flow.";
  const members = new Set([...flow.body.steps, ...flow.body.edges].map(({ id }) => id));
  for (const ref of scenarioReferences(scenario)) {
    if (ref.kind === "flow-step" || ref.kind === "flow-edge") {
      if (!members.has(ref.id)) return "The scenario refers to a step or path that its flow does not contain.";
    } else if (!resolveTraceRef(document, ref)) return `The scenario refers to a missing ${ref.kind}.`;
  }
  return undefined;
}

export const scenarioPayloads = { "scenario.save": scenarioInputSchema, "scenario.delete": z.strictObject({ id: entityIdSchema }) };
type ScenarioCommand = { [K in keyof typeof scenarioPayloads]: { kind: K; payload: z.infer<typeof scenarioPayloads[K]> } }[keyof typeof scenarioPayloads];

export function reduceScenario(document: ArchitectureDocument, command: ScenarioCommand) {
  const scenarios = { ...document.semantic.scenarios }, current = scenarios[command.payload.id];
  if (command.kind === "scenario.delete") {
    if (!current) return editFailure("scenario_missing", "This scenario no longer exists.");
    const used = Object.values(document.semantic.artifacts ?? {}).filter((entry) => entry.kind === "verification" && entry.body.scenarioId === current.id);
    if (used.length) return editFailure("scenario_in_use", `These checks use this scenario: ${used.slice(0, 5).map(({ title }) => `“${title}”`).join(", ")}. Choose another scenario for them first.`);
    delete scenarios[current.id];
  } else {
    const scenario: Scenario = { ...command.payload, version: (current?.version ?? 0) + 1 };
    const issue = scenarioIssue(document, scenario);
    if (issue) return editFailure("invalid_scenario", issue);
    scenarios[scenario.id] = scenario;
  }
  return editSuccess({ ...document, semantic: { ...document.semantic, scenarios } }, command.kind === "scenario.delete" ? "Delete scenario" : current ? "Update scenario" : "Create scenario");
}
