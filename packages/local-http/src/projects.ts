import { documentSchema, entityIdSchema, relationshipSchema } from "@systemarch/domain";
import { z } from "zod";

export const projectsPath = "/api/v1/projects";
export const preferencesPath = "/api/v1/preferences";
export const samplePath = "/api/v1/sample";
/** The built-in sample has the same ID on every computer. */
export const sampleProjectId = "977a20b6-4204-4fe1-ab0b-fdccd6693d50";

const projectName = z.string().trim().min(1).max(256);
const description = z.string().max(65_536).refine(
  (value) => new TextEncoder().encode(value).length <= 65_536,
  "Description must use at most 64 KiB of UTF-8.",
);
const version = z.int().nonnegative();

export const projectMetadataSchema = z.strictObject({
  name: projectName,
  description,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  archived: z.boolean(),
});
export const projectSchema = projectMetadataSchema.extend({
  id: entityIdSchema,
  metaVersion: version,
});
export const projectListSchema = z.array(projectSchema);
export const createProjectSchema = z.strictObject({
  name: projectName,
  description: description.optional(),
});
export const metadataVersionSchema = z.strictObject({ expectedMetaVersion: version });
export const updateProjectSchema = metadataVersionSchema.extend({ name: projectName, description: description.optional() });
export const duplicateProjectSchema = metadataVersionSchema.extend({ name: projectName });

export const projectParamsSchema = z.strictObject({ pid: entityIdSchema });
export const branchParamsSchema = projectParamsSchema.extend({ bid: entityIdSchema });
export const branchListSchema = z.array(z.strictObject({
  id: entityIdSchema,
  projectId: entityIdSchema,
  name: z.string().min(1).max(256),
  workingVersion: version,
  headRevisionId: entityIdSchema.nullable(),
  // True when the working state differs from the head revision, or none exists.
  dirty: z.boolean(),
}));
export const branchStateSchema = z.strictObject({
  workingVersion: version,
  state: documentSchema,
  history: z.strictObject({ canUndo: z.boolean(), canRedo: z.boolean() }),
});
export const commandResponseSchema = branchStateSchema.extend({
  commandId: entityIdSchema,
  notices: z.array(z.literal("read_current")),
});
export const preferencesSchema = z.strictObject({ showArchived: z.boolean() });

export type Project = z.infer<typeof projectSchema>;
export type ProjectMetadata = z.infer<typeof projectMetadataSchema>;
export type Branch = z.infer<typeof branchListSchema>[number];
export type BranchState = z.infer<typeof branchStateSchema>;
export type CommandResponse = z.infer<typeof commandResponseSchema>;
export type Preferences = z.infer<typeof preferencesSchema>;


export const portDeletePreviewInput = z.strictObject({ id: entityIdSchema });
export const portDeletePreviewSchema = z.strictObject({
  workingVersion: version,
  relationships: z.array(relationshipSchema).max(10_000),
  engineeringReferences:z.array(z.string().max(1024)).max(15000),
  mappingParents: z.array(z.strictObject({id:entityIdSchema,name:z.string().max(256),ownerComponentId:entityIdSchema})).max(128_000),
});


export const scopeDeletePreviewInput = z.strictObject({ id: entityIdSchema });
const previewEntry = z.strictObject({ id: entityIdSchema, name: z.string().max(256) });
export const scopeDeletePreviewSchema = z.strictObject({
  id: entityIdSchema,
  name: z.string().max(256),
  isRoot: z.boolean(),
  components: z.array(previewEntry).max(2_000),
  references: z.array(previewEntry).max(2_000),
  engineeringReferences:z.array(z.string().max(1024)).max(15000),
  views: z.array(previewEntry).max(100),
  groups: z.array(previewEntry).max(2000),
  workingVersion: version,
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
});
