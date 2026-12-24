import { entityIdSchema } from "@systemarch/domain";
import { z } from "zod";

const hash = z.string().regex(/^[a-f0-9]{64}$/), count = z.int().nonnegative();
export const backupPreviewPath = "/api/v1/backups/preview";
export const backupRestorePath = "/api/v1/backups/restore";
export const backupPreviewSchema = z.strictObject({
  fingerprint: hash, projectId: entityIdSchema, name: z.string(), createdByVersion: z.string(), projectExists: z.boolean(),
  branches: z.array(z.string()), revisions: count, runs: count, images: count, packs: count,
});
export const backupRestoreQuerySchema = z.strictObject({
  fingerprint: hash, mode: z.enum(["original", "copy"]), preferences: z.enum(["true", "false"]).transform((value) => value === "true"),
});
export type BackupPreview = z.infer<typeof backupPreviewSchema>;
