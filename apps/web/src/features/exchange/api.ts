import { blueprintSchema } from "@systemarch/domain";
import type { Blueprint, BlueprintSelection, InstantiateOptions } from "@systemarch/domain";
import { writeZip } from "@systemarch/interchange/zip";
import {
  archiveMime, backupPreviewPath, backupPreviewSchema, backupRestorePath, blueprintDetailsSchema, branchStateSchema, importPath, importPreviewPath, importPreviewSchema, importResultSchema, interopFileSchema, interopPreviewSchema, omittedSchema,
  packListSchema, packPath, packPreviewSchema, packSchema, packsPath, projectSchema, visualListSchema, visualsPath,
} from "@systemarch/local-http";
import type { BuildPack, InteropExportFormat, InteropImport } from "@systemarch/local-http";
import { branchPath, projectPath, request } from "../projects/api.js";

const post = (body: object | Blob) => ({ method: "POST" as const, body });
const archive = (file: Blob) => post(new Blob([file], { type: archiveMime }));

export const readPacks = (signal?: AbortSignal) => request(packsPath, packListSchema, signal);
export const readVisuals = (signal?: AbortSignal) => request(visualsPath, visualListSchema, signal);
export const installExample = () => request(`${packsPath}/example`, packSchema, undefined, { method: "POST" });
export const createPack = (pack: BuildPack) => request(packsPath, packSchema, undefined, post(pack));
export const previewPack = (file: Blob) => request(`${packsPath}/preview`, packPreviewSchema, undefined, archive(file));
export const importPack = (file: Blob, fingerprint: string, fork?: string) =>
  request(`${packsPath}/import?${new URLSearchParams({ fingerprint, ...(fork && { fork }) }).toString()}`, packSchema, undefined, archive(file));
export const readBlueprint = (packId: string, version: string) => request(`${packPath(packId, version)}/blueprint`, blueprintDetailsSchema);

export const previewImport = (file: Blob, signal?: AbortSignal) => request(importPreviewPath, importPreviewSchema, signal, archive(file));
export type ImportTarget = { mode: "retain" | "duplicate" }
  | { mode: "replace"; projectId: string; branchId: string; expectedWorkingVersion: number };
export function importProject(file: Blob, fingerprint: string, target: ImportTarget, signal?: AbortSignal) {
  const query = new URLSearchParams({ fingerprint, ...Object.fromEntries(Object.entries(target).map(([key, value]) => [key, String(value)])) });
  return request(`${importPath}?${query.toString()}`, importResultSchema, signal, archive(file));
}
export const exportUrl = (projectId: string, branchId: string, layout: "archive" | "directory") =>
  `${branchPath(projectId, branchId)}/export?layout=${layout}`;

export async function previewBlueprint(projectId: string, branchId: string, expectedWorkingVersion: number, selection: BlueprintSelection): Promise<Blueprint> {
  return request(`${branchPath(projectId, branchId)}/blueprint-preview`, blueprintSchema, undefined, post({ expectedWorkingVersion, selection }));
}

type Instance = InstantiateOptions & { packId: string; version: string; scopeId: string; expectedWorkingVersion: number };
export const previewInstance = (projectId: string, branchId: string, input: Instance) =>
  request(`${branchPath(projectId, branchId)}/instantiate-preview`, omittedSchema, undefined, post(input));
export const instantiate = (projectId: string, branchId: string, input: Instance) =>
  request(`${branchPath(projectId, branchId)}/instantiate`, branchStateSchema, undefined, post(input));
export const instantiateProject = (input: InstantiateOptions & { packId: string; version: string; name: string }) =>
  request(`${packsPath}/instantiate-project`, projectSchema, undefined, post(input));

/** Pack a chosen folder in the browser. Git metadata never leaves the folder. */
export async function folderArchive(files: FileList, signal?: AbortSignal, progress?: (read: number, total: number) => void): Promise<Blob> {
  const entries = new Map<string, Uint8Array>();
  let read = 0;
  for (const file of files) {
    signal?.throwIfAborted();
    if (read++ % 25 === 0) progress?.(read, files.length);
    const path = file.webkitRelativePath.split("/").slice(1).join("/");
    if (path && path !== ".git" && !path.startsWith(".git/")) entries.set(path, new Uint8Array(await file.arrayBuffer()));
  }
  return new Blob([writeZip(entries)], { type: archiveMime });
}

export const previewInterop = (projectId: string, branchId: string, input: InteropImport) =>
  request(`${branchPath(projectId, branchId)}/interop/preview`, interopPreviewSchema, undefined, post(input));
export const applyInterop = (projectId: string, branchId: string, input: InteropImport, fingerprint: string) =>
  request(`${branchPath(projectId, branchId)}/interop/import`, branchStateSchema, undefined, post({ ...input, fingerprint }));
export const exportInterop = (projectId: string, branchId: string, format: InteropExportFormat, id: string) =>
  request(`${branchPath(projectId, branchId)}/interop/export?${new URLSearchParams({ format, id }).toString()}`, interopFileSchema);

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const backupUrl = (projectId: string) => `${projectPath(projectId)}/backup`;
export const previewBackup = (file: Blob, signal?: AbortSignal) => request(backupPreviewPath, backupPreviewSchema, signal, archive(file));
export const restoreBackup = (file: Blob, fingerprint: string, mode: "original" | "copy", preferences: boolean, signal?: AbortSignal) =>
  request(`${backupRestorePath}?${new URLSearchParams({ fingerprint, mode, preferences: String(preferences) }).toString()}`, importResultSchema, signal, archive(file));
