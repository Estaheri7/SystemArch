import { entityIdSchema, scenarioSchema, verificationResultSchema } from "@systemarch/domain";
import { maxVariants, simulationResultSchema, traceEventSchema } from "@systemarch/simulation";
import { z } from "zod";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const runStatuses = ["queued", "running", "completed", "truncated", "incomplete", "failed", "canceled", "interrupted"] as const;
export type RunStatus = typeof runStatuses[number];

export const startRunSchema = z.strictObject({
  /** The model to run. A branch with unsaved changes is captured as a revision first. */
  source: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("branch"), branchId: entityIdSchema, expectedWorkingVersion: z.int().nonnegative() }),
    z.strictObject({ kind: z.literal("revision"), revisionId: entityIdSchema }),
  ]),
  scenarioId: entityIdSchema,
  /** Take the scenario from this revision, to run one workload on another model. */
  scenarioRevisionId: entityIdSchema.optional(),
  /** Run once per value, changing only this number. */
  sweep: z.strictObject({
    path: z.array(z.string().max(80)).min(1).max(6),
    label: z.string().trim().min(1).max(256),
    values: z.array(z.number().nonnegative()).min(1).max(maxVariants).refine((values) => new Set(values).size === values.length, "List each value once."),
  }).optional(),
});
export type StartRun = z.infer<typeof startRunSchema>;

export const runSummarySchema = z.strictObject({
  id: entityIdSchema,
  projectId: entityIdSchema,
  /** Runs started together share a group. */
  groupId: entityIdSchema,
  position: z.int().nonnegative(),
  revisionId: entityIdSchema,
  revisionLabel: z.string(),
  semanticHash: hash,
  scenarioId: entityIdSchema,
  scenarioName: z.string(),
  scenarioVersion: z.int().positive(),
  label: z.string(),
  status: z.enum(runStatuses),
  message: z.string(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  inputHash: hash,
  resultHash: hash.nullable(),
  checks: z.array(verificationResultSchema),
});
export const runListSchema = z.array(runSummarySchema);
export const runDetailSchema = runSummarySchema.extend({
  scenario: scenarioSchema,
  result: simulationResultSchema.nullable(),
});
export const runTraceSchema = z.array(traceEventSchema);
export const runParamsSchema = z.strictObject({ pid: entityIdSchema, run: entityIdSchema });
export type RunSummary = z.infer<typeof runSummarySchema>;
export type RunDetail = z.infer<typeof runDetailSchema>;
export const isFinished = (status: RunStatus) => status !== "queued" && status !== "running";
