import { importJobSchema, importListSchema, importsPath } from "@systemarch/local-http";
import type { CreateImport } from "@systemarch/local-http";
import { request } from "../projects/api.js";

export const listImports = (signal?: AbortSignal) => request(importsPath, importListSchema, signal);
export const startImport = (input: CreateImport) => request(importsPath, importJobSchema, undefined, { method: "POST", body: input });
export const closeImport = (id: string, decision: "keep" | "discard") => request(`${importsPath}/${id}/${decision}`, importJobSchema, undefined, { method: "POST" });
