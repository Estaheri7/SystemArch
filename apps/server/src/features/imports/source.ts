import { InterchangeError, readZip } from "@systemarch/interchange";
import type { ArchiveLimits } from "@systemarch/interchange";
import { ProjectProblem } from "../../infra/db/project-problem.js";
import { downloadLimit } from "./github.js";

/** The readable files of one downloaded commit, held in memory. Nothing is ever written out or run. */
export interface Source { files: Map<string, string>; skipped: number }

const limits: ArchiveLimits = { compressedBytes: downloadLimit, totalBytes: 100 * 1024 * 1024, entryBytes: 256 * 1024, entries: 20_000, ratio: 200 };
const maxFiles = 5_000;
/** Third-party and generated code says little about the design. */
const ignoredFolders = new Set([".git", "node_modules", "vendor", "dist", "build", "out", "coverage", "target", "__pycache__", ".next", ".venv", "venv"]);
const ignoredFiles = new Set(["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "cargo.lock", "poetry.lock", "composer.lock", "gemfile.lock", "go.sum"]);
const binary = /\.(png|jpe?g|gif|webp|ico|bmp|tiff?|psd|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|exe|dll|so|dylib|a|o|lib|bin|wasm|pyc|woff2?|ttf|eot|otf|mp[34]|mov|avi|webm|wav|flac|ogg|sqlite|db|parquet|onnx|pt|h5|npy|min\.js|min\.css|map)$/i;

export function readSource(zip: Uint8Array): Source {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let skipped = 0, kept = 0;
  let entries: Map<string, Uint8Array>;
  try {
    entries = readZip(zip, limits, {
      keep(path) {
        // The first folder is the one that GitHub adds around the repository.
        const parts = path.split("/").slice(1), name = parts.at(-1)?.toLowerCase();
        const wanted = name !== undefined && !parts.slice(0, -1).some((part) => ignoredFolders.has(part.toLowerCase())) && !ignoredFiles.has(name) && !binary.test(name) && kept < maxFiles;
        if (wanted) kept += 1; else skipped += 1;
        return wanted;
      },
      skipped: () => { skipped += 1; },
    });
  } catch (error) {
    if (error instanceof InterchangeError) throw new ProjectProblem(422, "repository_unreadable", `This repository cannot be imported. ${error.message}`);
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
