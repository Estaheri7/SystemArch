import type { ArchitectureDocument } from "@systemarch/domain";
import { InterchangeError } from "../errors.js";
import { exportAsyncApi } from "./asyncapi.js";
import { exportCalm } from "./calm.js";
import type { ExportResult } from "./core.js";
import { exportDbml } from "./dbml.js";
import { exportOpenApi } from "./openapi.js";
import { exportSql } from "./sql.js";

export { importExternal } from "./apply.js";
export type { ImportContext, ImportOutcome } from "./apply.js";
export { calmNodeTypes } from "./calm.js";
export { importFormats } from "./core.js";
export type { Diagnostic, ExportResult, ImportFormat, ImportOptions, Mapping, NodeChoice } from "./core.js";

export const exportFormats = ["openapi", "asyncapi", "dbml", "sql-postgres", "sql-sqlite", "sql-generic", "calm"] as const;
export type ExportFormat = typeof exportFormats[number];

const files: Record<ExportFormat, { extension: string; mime: string }> = {
  openapi: { extension: ".openapi.yaml", mime: "application/yaml" }, asyncapi: { extension: ".asyncapi.yaml", mime: "application/yaml" },
  dbml: { extension: ".dbml", mime: "text/plain" }, calm: { extension: ".calm.json", mime: "application/json" },
  "sql-postgres": { extension: ".postgres.sql", mime: "text/plain" }, "sql-sqlite": { extension: ".sqlite.sql", mime: "text/plain" }, "sql-generic": { extension: ".sql", mime: "text/plain" },
};
export const safeFilename = (name: string) => name.replace(/[^A-Za-z0-9 _.-]+/g, "").replace(/^[ .]+|[ .]+$/g, "").slice(0, 80) || "export";

/** Write one contract, data model or scope. The ID names an artifact, or a scope for CALM. */
export function exportExternal(document: ArchitectureDocument, format: ExportFormat, id: string): ExportResult & { filename: string; mime: string } {
  const artifact = document.semantic.artifacts?.[id];
  const wrong = () => new InterchangeError("This item cannot be exported in this format.", "unsupported_item");
  let name: string, result: ExportResult;
  if (format === "calm") {
    name = document.semantic.scopes[id]?.name ?? "";
    result = exportCalm(document, id);
  } else {
    if (!artifact) throw new InterchangeError("This item no longer exists.", "item_not_found");
    name = artifact.title;
    if (format === "openapi") { if (artifact.kind !== "contract") throw wrong(); result = exportOpenApi(artifact); }
    else if (format === "asyncapi") { if (artifact.kind !== "event-contract") throw wrong(); result = exportAsyncApi(artifact); }
    else {
      if (artifact.kind !== "data-model") throw wrong();
      result = format === "dbml" ? exportDbml(artifact) : exportSql(artifact, format === "sql-postgres" ? "postgres" : format === "sql-sqlite" ? "sqlite" : "generic");
    }
  }
  return { ...result, filename: safeFilename(name) + files[format].extension, mime: files[format].mime };
}
