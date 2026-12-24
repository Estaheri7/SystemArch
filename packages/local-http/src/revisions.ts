import { documentSchema, entityIdSchema } from "@systemarch/domain";
import { z } from "zod";

const version = z.int().nonnegative();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const label = z.string().trim().min(1).max(256);
const note = z.string().max(16_384);

export const revisionKinds = ["named", "recovery", "snapshot", "merge", "import"] as const;
export const revisionSchema = z.strictObject({
  id: entityIdSchema,
  projectId: entityIdSchema,
  kind: z.enum(revisionKinds),
  parents: z.array(entityIdSchema).max(2),
  semanticHash: hash,
  presentationHash: hash,
  label,
  note,
  createdAt: z.iso.datetime(),
});
export const revisionListSchema = z.array(revisionSchema);
export const revisionStateSchema = z.strictObject({ revision: revisionSchema, state: documentSchema });
export const revisionParamsSchema = z.strictObject({ pid: entityIdSchema, rid: entityIdSchema });

export const saveRevisionSchema = z.strictObject({ expectedWorkingVersion: version, label, note: note.optional() });
export const restoreRevisionSchema = z.strictObject({ expectedWorkingVersion: version, revisionId: entityIdSchema });
export const createBranchSchema = z.strictObject({ name: label, revisionId: entityIdSchema });

export const mergeResolutionSchema = z.discriminatedUnion("choice", [
  z.strictObject({ choice: z.literal("ours") }),
  z.strictObject({ choice: z.literal("theirs") }),
  z.strictObject({ choice: z.literal("value"), value: z.json() }),
]);
export const mergeRequestSchema = z.strictObject({
  sourceBranchId: entityIdSchema,
  targetBranchId: entityIdSchema,
  baseRevisionId: entityIdSchema.optional(),
  resolutions: z.record(z.string().max(2_048), mergeResolutionSchema)
    .refine((value) => Object.keys(value).length <= 10_000, "Too many resolutions."),
});
export const applyMergeSchema = mergeRequestSchema.extend({ fingerprint: hash, label, note: note.optional() });
export const mergePreviewSchema = z.strictObject({
  baseCandidates: z.array(entityIdSchema),
  baseRevisionId: entityIdSchema.optional(),
  sourceHead: entityIdSchema,
  targetHead: entityIdSchema,
  conflicts: z.array(z.strictObject({
    pointer: z.string(), label: z.string(), reason: z.enum(["both-changed", "deleted-and-changed", "both-added"]),
    resolved: z.boolean(), base: z.json().optional(), ours: z.json().optional(), theirs: z.json().optional(),
  })),
  combined: z.array(z.strictObject({ pointer: z.string(), label: z.string(), side: z.enum(["ours", "theirs"]) })),
  issues: z.array(z.strictObject({ path: z.string(), message: z.string() })),
  ready: z.boolean(),
  fingerprint: hash,
});

export type Revision = z.infer<typeof revisionSchema>;
export type RevisionKind = Revision["kind"];
export type MergeRequest = z.infer<typeof mergeRequestSchema>;
export type MergePreview = z.infer<typeof mergePreviewSchema>;
