import { archiveMime, folderImportsPath, importJobSchema, importListSchema, importsPath } from "@systemarch/local-http";
import type { CreateImport, FolderImport } from "@systemarch/local-http";
import { request } from "../projects/api.js";

export const listImports = (signal?: AbortSignal) => request(importsPath, importListSchema, signal);
export const startImport = (input: CreateImport) => request(importsPath, importJobSchema, undefined, { method: "POST", body: input });
export const startFolderImport = (zip: Uint8Array<ArrayBuffer>, { grantId, commit, skipped = 0 }: FolderImport) => {
  const query = new URLSearchParams({ grantId, skipped: String(skipped), ...(commit && { commit }) });
  return request(`${folderImportsPath}?${query.toString()}`, importJobSchema, undefined, { method: "POST", body: new Blob([zip], { type: archiveMime }) });
};
export const closeImport = (id: string, decision: "keep" | "discard") => request(`${importsPath}/${id}/${decision}`, importJobSchema, undefined, { method: "POST" });
