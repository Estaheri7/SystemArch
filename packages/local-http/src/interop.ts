import { entityIdSchema } from "@systemarch/domain";
import { z } from "zod";

const text = z.string();
export const interopImportFormats = ["openapi", "asyncapi", "dbml", "calm"] as const;
export const interopExportFormats = ["openapi", "asyncapi", "dbml", "sql-postgres", "sql-sqlite", "sql-generic", "calm"] as const;
export const maxInteropBody = 6 * 1024 * 1024;

const nodeChoiceSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), definitionId: z.string().max(256).optional() }),
  z.strictObject({ action: z.literal("match"), componentId: entityIdSchema }),
  z.strictObject({ action: z.literal("omit") }),
]);
export const interopImportSchema = z.strictObject({
  format: z.enum(interopImportFormats),
  text: z.string().min(1).max(2 * 1024 * 1024),
  expectedWorkingVersion: z.int().nonnegative(),
  options: z.strictObject({
    owner: z.strictObject({ kind: z.enum(["scope", "component"]), id: entityIdSchema }),
    bindTo: z.strictObject({ kind: z.enum(["interface", "relationship"]), id: entityIdSchema }).optional(),
    nodes: z.record(z.string().max(1_024), nodeChoiceSchema).optional(),
  }),
});
export const interopApplySchema = interopImportSchema.extend({ fingerprint: z.string().regex(/^[a-f0-9]{64}$/) });
export const diagnosticSchema = z.strictObject({ severity: z.enum(["warning", "info"]), path: text, feature: text, reason: text, action: text });
export const interopPreviewSchema = z.strictObject({
  fingerprint: text, title: text, format: text, diagnostics: z.array(diagnosticSchema),
  mapping: z.array(z.strictObject({ path: text, kind: text, name: text, id: text })),
  nodes: z.array(z.strictObject({ id: text, name: text, type: text })),
});
export const interopExportQuerySchema = z.strictObject({ format: z.enum(interopExportFormats), id: entityIdSchema });
export const interopFileSchema = z.strictObject({ filename: text, mime: text, content: text, diagnostics: z.array(diagnosticSchema) });

export type InteropImport = z.infer<typeof interopImportSchema>;
export type InteropPreview = z.infer<typeof interopPreviewSchema>;
export type InteropFile = z.infer<typeof interopFileSchema>;
export type InteropDiagnostic = z.infer<typeof diagnosticSchema>;
export type InteropExportFormat = typeof interopExportFormats[number];
export type NodeChoice = z.infer<typeof nodeChoiceSchema>;
