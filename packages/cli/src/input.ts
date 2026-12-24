import { lstat, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ArchitectureDocument } from "@systemarch/domain";
import { archiveLimits, backupLimits, InterchangeError, readBackup, readNativeProject, readZip } from "@systemarch/interchange";
import type { NativeProject } from "@systemarch/interchange";
import { UsageError } from "./options.js";

export type Loaded = NativeProject & { source: "file" | "folder" | "backup"; branches?: { name: string; document: ArchitectureDocument }[]; revisions?: number; runs?: number };

/** File problems are input problems, so they name the path and never show a stack trace. */
async function access<T>(path: string, action: () => Promise<T>) {
  try { return await action(); } catch (error) {
    if (error instanceof UsageError || error instanceof InterchangeError || !(error instanceof Error && "code" in error)) throw error;
    throw new UsageError(error.code === "ENOENT" ? `${path} does not exist.` : `${path} cannot be read (${String(error.code)}).`);
  }
}

export const readBounded = (path: string, limit: number) => access(path, async () => {
  const info = await stat(path);
  if (!info.isFile()) throw new UsageError(`${path} is not a file.`);
  if (info.size > limit) throw new UsageError(`${path} is larger than ${Math.floor(limit / 1024 / 1024)} MiB.`);
  return new Uint8Array(await readFile(path));
});

/** Reads the exported folder layout. Links are refused, so nothing outside the folder is read. */
async function readFolder(root: string) {
  const files = new Map<string, Uint8Array>();
  let total = 0;
  const visit = async (folder: string, prefix: string): Promise<void> => {
    for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : 1)) {
      if (!prefix && entry.name === ".git") continue;
      const path = join(folder, entry.name), name = prefix + entry.name;
      if (entry.isDirectory()) { await visit(path, `${name}/`); continue; }
      if (!entry.isFile()) throw new UsageError(`${name} is a link or special file. Project folders hold plain files only.`);
      total += (await lstat(path)).size;
      if (files.size >= archiveLimits.entries || total > archiveLimits.totalBytes) throw new UsageError("This folder is larger than a project can be.");
      files.set(name, new Uint8Array(await readFile(path)));
    }
  };
  await visit(root, "");
  return files;
}

export async function loadProject(path: string, branch: string): Promise<Loaded> {
  if ((await access(path, () => stat(path))).isDirectory()) return { ...readNativeProject(await access(path, () => readFolder(path))), source: "folder" };
  const files = readZip(await readBounded(path, backupLimits.compressedBytes), backupLimits);
  try { return { ...readNativeProject(files), source: "file" }; } catch (error) {
    if (!(error instanceof InterchangeError) || error.code !== "full_backup") throw error;
  }
  const backup = readBackup(files);
  const branches = backup.branches.map(({ name, semanticHash, presentationHash }) => ({ name, document: backup.documents.get(`${semanticHash}:${presentationHash}`)! }));
  const chosen = branches.find(({ name }) => name === branch);
  if (!chosen) throw new UsageError(`This backup has no branch “${branch}”. It has ${branches.map(({ name }) => name).join(", ")}.`);
  const { id, name, description } = backup.project;
  return { project: { id, name, description }, document: chosen.document, assets: backup.assets, source: "backup", branches, revisions: backup.revisions.length, runs: backup.runs.length };
}
