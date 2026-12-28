import { InterchangeError, readZip } from "@systemarch/interchange";
import type { ArchiveLimits } from "@systemarch/interchange";
import { excludedByPath, selectSource, sourceLimits } from "@systemarch/interchange/source";
import { writeZip } from "@systemarch/interchange/zip";
import { ProjectProblem } from "../../infra/db/project-problem.js";
import { downloadLimit } from "./github.js";

/** The readable files of one download or folder, held in memory. Nothing is ever written out or run. */
export interface Source { files: Map<string, string>; skipped: number }

const limits: ArchiveLimits = { compressedBytes: downloadLimit, totalBytes: 100 * 1024 * 1024, entryBytes: sourceLimits.entryBytes, entries: 20_000, ratio: 200 };

export function readSource(zip: Uint8Array): Source {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let skipped = 0, kept = 0;
  let entries: Map<string, Uint8Array>;
  try {
    entries = readZip(zip, limits, {
      keep(path) {
        // The first folder is the one around the repository or the chosen folder.
        const inside = path.slice(path.indexOf("/") + 1);
        const wanted = path.includes("/") && !excludedByPath(inside) && kept < sourceLimits.files;
        if (wanted) kept += 1; else skipped += 1;
        return wanted;
      },
      skipped: () => { skipped += 1; },
    });
  } catch (error) {
    if (error instanceof InterchangeError) throw new ProjectProblem(422, "source_unreadable", `This code cannot be imported. ${error.message}`);
    throw error;
  }
  const files = new Map<string, string>();
  for (const [path, bytes] of [...entries].sort(([a], [b]) => a < b ? -1 : 1)) {
    const name = path.slice(path.indexOf("/") + 1);
    try {
      if (bytes.includes(0)) skipped += 1;
      else files.set(name, decoder.decode(bytes));
    } catch { skipped += 1; }
  }
  return { files, skipped };
}

/**
 * A folder that the browser sent. The rules for private code are applied here again, and only what passes them
 * is stored for the agent.
 */
export async function readFolder(upload: Uint8Array) {
  const unreadable = (detail: string) => new ProjectProblem(422, "source_unreadable", `This folder cannot be imported. ${detail}`);
  let entries: Map<string, Uint8Array>;
  try {
    entries = readZip(upload, limits, { keep: (_path, size) => size <= sourceLimits.entryBytes });
  } catch (error) {
    if (error instanceof InterchangeError) throw unreadable(error.message);
    throw error;
  }
  const roots = new Set([...entries.keys()].map((path) => path.includes("/") ? path.slice(0, path.indexOf("/")) : ""));
  const [name] = roots;
  if (!entries.size) throw unreadable("It has no readable files.");
  if (roots.size !== 1 || !name) throw unreadable("Choose one folder.");
  const { files, leftOut } = await selectSource([...entries].map(([path, content]) => ({ path: path.slice(name.length + 1), size: content.length, read: async () => content })));
  if (!files.size) throw unreadable("It has no readable files.");
  const zip = writeZip(new Map([...files].map(([path, content]) => [`source/${path}`, content])));
  return { name, zip, leftOut: leftOut.length };
}
