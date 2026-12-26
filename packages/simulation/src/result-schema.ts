import { z } from "zod";

const count = z.int().nonnegative();
const optionalCount = count.optional();
export const failureReasons = ["rejected", "timeout", "unavailable", "failed"] as const;
export type FailureReason = typeof failureReasons[number];

export const traceEventSchema = z.strictObject({
  seq: count,
  /** Virtual microseconds since the run started. */
  timeUs: count,
  type: z.string().max(40),
  /** The earlier event that led to this one. */
  cause: optionalCount,
  request: optionalCount,
  stepId: z.string().optional(),
  componentId: z.string().optional(),
  attempt: optionalCount,
  detail: z.string().max(1_000).optional(),
});
const latencySchema = z.strictObject({ count, meanUs: z.number(), p50Us: count, p95Us: count, p99Us: count });
const resourceMetricsSchema = z.strictObject({
  componentId: z.string(),
  name: z.string(),
  kind: z.enum(["service", "cache", "balancer", "broker"]),
  capacity: optionalCount,
  /** Requests or messages that reached this component. */
  received: count,
  completed: count,
  rejected: count,
  unavailable: count,
  failed: count,
  canceled: count,
  /** Most requests or messages waiting at one time. */
  maxWaiting: count,
  /** Busy slot time divided by all slot time, including time spent disabled. */
  utilization: z.number().optional(),
  latency: latencySchema.nullable().optional(),
  cache: z.strictObject({ hits: count, misses: count, evictions: count }).optional(),
  broker: z.strictObject({ published: count, dropped: count, delivered: count, consumed: count, open: count }).optional(),
  /** [virtual microseconds, running, waiting] after each change. */
  timeline: z.array(z.tuple([count, count, count])),
  timelineComplete: z.boolean(),
});
const stepMetricsSchema = z.strictObject({ stepId: z.string(), name: z.string(), calls: count, succeeded: count, failed: count, retries: count, timeouts: count, latency: latencySchema.nullable() });
/** The whole run in equal slices of virtual time, so that it can be replayed however long the trace is. */
export const activitySchema = z.strictObject({
  sliceUs: z.int().positive(),
  /** Per slice: most busy slots, most waiting and failures. */
  resources: z.array(z.strictObject({ componentId: z.string(), running: z.array(count), waiting: z.array(count), failed: z.array(count) })),
  /** Per slice: calls that went from one component to another. */
  hops: z.array(z.strictObject({ from: z.string(), to: z.string(), calls: z.array(count) })),
  /** Requests worth following. Their events are kept here when the trace does not hold the whole run. */
  notable: z.array(z.strictObject({ kind: z.enum(["first", "slowest", "failed", "retried"]), request: count, events: z.array(traceEventSchema).optional() })),
});
export const simulationResultSchema = z.strictObject({
  engineVersion: count,
  status: z.enum(["completed", "truncated", "incomplete"]),
  reason: z.string().optional(),
  endUs: count,
  horizonUs: count,
  events: count,
  requests: z.strictObject({ planned: count, arrived: count, succeeded: count, failed: count, open: count, reasons: z.record(z.enum(failureReasons), count) }),
  /** Successful requests divided by the whole run duration. */
  throughputPerSecond: z.number(),
  latency: latencySchema.nullable(),
  resources: z.array(resourceMetricsSchema),
  steps: z.array(stepMetricsSchema),
  trace: z.strictObject({ total: count, kept: count }),
  /** Runs made before engine version 2 have none. */
  activity: activitySchema.optional(),
});
export type Activity = z.infer<typeof activitySchema>;
export type NotableRequest = Activity["notable"][number];
export type TraceEvent = z.infer<typeof traceEventSchema>;
export type Latency = z.infer<typeof latencySchema>;
export type ResourceMetrics = z.infer<typeof resourceMetricsSchema>;
export type StepMetrics = z.infer<typeof stepMetricsSchema>;
export type SimulationResult = z.infer<typeof simulationResultSchema>;
