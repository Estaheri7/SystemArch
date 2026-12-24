import { blueprintSchema, blueprintSelectionSchema, definitionRefSchema, entityIdSchema, instantiateOptionsSchema } from "@systemarch/domain";
import { z } from "zod";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const version = z.int().nonnegative();
const text = z.string().trim().min(1).max(256);
const { definitionId: packId, version: semver } = definitionRefSchema.unwrap().shape;

export const importPreviewPath = "/api/v1/imports/preview";
export const importPath = "/api/v1/imports";
export const packsPath = "/api/v1/packs";
export const visualsPath = "/api/v1/visuals";
export const archiveMime = "application/zip";

export const exportQuerySchema = z.strictObject({ layout: z.enum(["archive", "directory"]), revision: entityIdSchema.optional() });
export const importPreviewSchema = z.strictObject({
  fingerprint: hash, format: z.string(), projectId: entityIdSchema, name: z.string(), createdByVersion: z.string(),
  projectExists: z.boolean(), definitionCount: version, assetCount: version, assetBytes: version,
  collections: z.record(z.string(), version), notices: z.array(z.string()),
});
export const importQuerySchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("retain"), fingerprint: hash }),
  z.strictObject({ mode: z.literal("duplicate"), fingerprint: hash }),
  z.strictObject({ mode: z.literal("replace"), fingerprint: hash, projectId: entityIdSchema, branchId: entityIdSchema, expectedWorkingVersion: z.coerce.number().int().nonnegative() }),
]);
export const importResultSchema = z.strictObject({ projectId: entityIdSchema, branchId: entityIdSchema.optional() });

export const packSchema = z.strictObject({
  packId, version: semver, kind: z.enum(["definition", "blueprint", "visual"]), hash, name: z.string(), description: z.string(),
  license: z.string(), author: z.string(), provenance: z.string(),
  dependencies: z.array(z.strictObject({ kind: z.string(), id: z.string(), version: z.string(), hash })),
  contents: z.array(z.string()),
});
export const packListSchema = z.array(packSchema);
export const packPreviewSchema = z.strictObject({ fingerprint: hash, installed: z.boolean(), pack: packSchema,
  /** Set when IDs collide. `pack` is then the renamed copy, and each entry says what was renamed. */
  fork: z.array(z.strictObject({ from: z.string(), to: z.string() })).optional(),
});
export const packImportQuerySchema = z.strictObject({ fingerprint: hash, fork: hash.optional() });
export const packParamsSchema = z.strictObject({ namespace: z.string().max(256), name: z.string().max(256), version: semver });
const info = { packId, version: semver, name: text, description: z.string().max(4_096), license: text, author: text, provenance: z.string().max(4_096) };
const color = z.string().regex(/^#[0-9a-f]{6}$/);
export const buildPackSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...info, kind: z.literal("definition"), definitions: z.array(definitionRefSchema).min(1).max(1_000) }),
  z.strictObject({ ...info, kind: z.literal("visual"), silhouette: z.string().max(64),
    colors: z.strictObject({ top: color, left: color, right: color, accent: color }), iconBase64: z.base64().max(360_000).optional() }),
  z.strictObject({ ...info, kind: z.literal("blueprint"), projectId: entityIdSchema, branchId: entityIdSchema,
    expectedWorkingVersion: version, selection: blueprintSelectionSchema }),
]);
export const blueprintDetailsSchema = z.strictObject({ pack: packSchema, blueprint: blueprintSchema });
export const instantiateSchema = instantiateOptionsSchema.extend({
  packId, version: semver, scopeId: entityIdSchema, expectedWorkingVersion: version,
});
export const instantiateProjectSchema = instantiateOptionsSchema.extend({ packId, version: semver, name: text });
export const omittedSchema = z.array(z.string());
export const visualListSchema = z.array(z.strictObject({
  id: packId, version: semver, name: z.string(), silhouette: z.string(),
  colors: z.strictObject({ top: color, left: color, right: color, accent: color }), iconHash: hash.optional(),
}));

export type PackPreview = z.infer<typeof packPreviewSchema>;
export type PackSummary = z.infer<typeof packSchema>;
export type ImportPreview = z.infer<typeof importPreviewSchema>;
export type VisualEntry = z.infer<typeof visualListSchema>[number];
export type BuildPack = z.infer<typeof buildPackSchema>;

/** The URL a pack is read or downloaded from. IDs always hold one slash. */
export const packPath = (id: string, packVersion: string) => `${packsPath}/${id}/${encodeURIComponent(packVersion)}`;
