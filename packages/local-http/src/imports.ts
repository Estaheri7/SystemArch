import { z } from "zod";

/** Building a design from a public GitHub repository. Only the web app uses these routes. */
export const importsPath = "/api/v1/github-imports";

export const importStates = ["waiting", "running", "review", "kept", "discarded", "failed"] as const;
export type ImportState = typeof importStates[number];
/** A job in one of these states still has its connection access and its downloaded code. */
export const openImportStates: readonly ImportState[] = ["waiting", "running", "review"];

export const importStages = ["survey", "components", "engineering", "flows", "scenarios", "checking"] as const;
export type ImportStage = typeof importStages[number];

/** What the person types to their agent. */
export const importPrompt = "Run my SystemArch import";

export const createImportSchema = z.strictObject({ url: z.string().trim().min(1).max(512), grantId: z.string().regex(/^[0-9a-f-]{36}$/) });
export type CreateImport = z.infer<typeof createImportSchema>;

const id = z.string(), time = z.int().nonnegative();
export const importSourceSchema = z.strictObject({
  owner: z.string(), repo: z.string(), url: z.string(), branch: z.string(), commit: z.string(),
  /** The SPDX name GitHub reports. Null when there is no license or GitHub does not recognize it. */
  license: z.string().nullable(),
  files: time, skipped: time,
});
export type ImportSource = z.infer<typeof importSourceSchema>;

export const importJobSchema = z.strictObject({
  id, projectId: id, branchId: id, projectName: z.string(), grantId: id, grantLabel: z.string(), connectionActive: z.boolean(),
  state: z.enum(importStates), stage: z.enum(importStages).nullable(), note: z.string(), source: importSourceSchema,
  createdAt: time, startedAt: time.nullable(), finishedAt: time.nullable(),
});
export type ImportJob = z.infer<typeof importJobSchema>;
export const importListSchema = z.array(importJobSchema);
export const importParams = z.strictObject({ id: z.string().regex(/^[0-9a-f-]{36}$/) });
