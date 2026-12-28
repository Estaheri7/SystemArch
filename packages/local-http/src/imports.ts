import { z } from "zod";

/** Building a design from code: a public GitHub repository or a folder. Only the web app uses these routes. */
export const importsPath = "/api/v1/code-imports";
/** Takes the chosen files as a ZIP archive, everything inside the folder that was chosen. */
export const folderImportsPath = `${importsPath}/folder`;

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

const grantId = createImportSchema.shape.grantId;
export const folderImportSchema = z.strictObject({
  grantId,
  /** The commit that the folder's Git data points to. SystemArch never runs Git. */
  commit: z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/).optional(),
  /** How many files the browser left out. */
  skipped: z.coerce.number().int().nonnegative().max(10_000_000).optional(),
});
export type FolderImport = z.infer<typeof folderImportSchema>;

const id = z.string(), time = z.int().nonnegative();
const githubSourceSchema = z.strictObject({
  /** Jobs that were stored before folders could be imported have no kind. */
  kind: z.literal("github").default("github"),
  owner: z.string(), repo: z.string(), url: z.string(), branch: z.string(), commit: z.string(),
  /** The SPDX name GitHub reports. Null when there is no license or GitHub does not recognize it. */
  license: z.string().nullable(),
  files: time, skipped: time,
});
/** Only the folder's name is kept. Its place on the computer is never known or stored. */
const folderSourceSchema = z.strictObject({ kind: z.literal("folder"), name: z.string(), commit: z.string().nullable(), files: time, skipped: time });
export const importSourceSchema = z.union([folderSourceSchema, githubSourceSchema]);
export type ImportSource = z.infer<typeof importSourceSchema>;

export const importJobSchema = z.strictObject({
  id, projectId: id, branchId: id, projectName: z.string(), grantId: id, grantLabel: z.string(), connectionActive: z.boolean(),
  state: z.enum(importStates), stage: z.enum(importStages).nullable(), note: z.string(), source: importSourceSchema,
  createdAt: time, startedAt: time.nullable(), finishedAt: time.nullable(),
});
export type ImportJob = z.infer<typeof importJobSchema>;
export const importListSchema = z.array(importJobSchema);
export const importParams = z.strictObject({ id: z.string().regex(/^[0-9a-f-]{36}$/) });
