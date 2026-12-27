import { lstat, mkdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import Database from "better-sqlite3";
import { agentRepository } from "./agents.js";
import { backupRepository } from "./backup.js";
import { catalogRepository } from "./catalog.js";
import { importRepository } from "./imports.js";
import { readLimits } from "./limits.js";
import { migrateDatabase } from "./migrations.js";
import { packRepository } from "./packs.js";
import { runRepository } from "./runs.js";
import { projectRepository } from "./projects.js";

function isWithin(directory: string, parent: string) {
  const path = relative(parent, directory);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

export async function openStorage(workspaceRoot: string, dataDirectory: string | undefined, version: string) {
  if (dataDirectory !== undefined && !dataDirectory.trim()) {
    throw new Error("The data directory setting is empty.");
  }
  const workspace = await realpath(workspaceRoot);
  const requested = resolve(workspace, dataDirectory ?? ".systemarch/data");
  const served = ["apps/web", "packages/domain/src", "packages/local-http/src", "packages/catalog/src", "packages/interchange/src", "packages/analysis/src", "packages/simulation/src"]
    .map((path) => resolve(workspace, path));
  if (served.some((root) => isWithin(requested, root))) {
    throw new Error("The configured data directory is within a web source directory.");
  }
  await mkdir(requested, { recursive: true, mode: 0o700 });
  const directory = await realpath(requested);
  if (served.some((root) => isWithin(directory, root))) {
    throw new Error("The data directory resolves to a web source directory.");
  }

  const file = join(directory, "systemarch.sqlite");
  const existing = await lstat(file).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  });
  if (existing && !existing.isFile()) throw new Error("The database path is not a regular file.");
  const limits = await readLimits(join(directory, "limits.json"));
  const db = new Database(file, { timeout: 5_000 });
  try {
    db.pragma("foreign_keys = ON");
    await migrateDatabase(db, file, directory);
    if (db.pragma("journal_mode = WAL", { simple: true }) !== "wal") {
      throw new Error("Could not enable SQLite WAL.");
    }
    const catalog = catalogRepository(db);
    const repository = projectRepository(db, catalog.resolve, limits);
    const packs = packRepository(db, catalog);
    return { version, directory, created: !existing, repository, catalog, packs, runs: runRepository(db), agents: agentRepository(db), imports: importRepository(db), backups: backupRepository(db, repository, catalog, packs, version), close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}
