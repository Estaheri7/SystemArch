import type { ArchitectureDocument } from "./schema.js";

export const editFailure = (code: string, message: string) => ({ ok: false as const, code, message });
export const editSuccess = (document: ArchitectureDocument, summary: string) => ({ ok: true as const, document, summary });

export type EditResult = ReturnType<typeof editSuccess> | ReturnType<typeof editFailure>;
