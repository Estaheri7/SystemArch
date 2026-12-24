import { canonicalJson, entityIdSchema, scenarioSchema, validateDocument, verificationResultSchema } from "@systemarch/domain";
import type { ArchitectureDocument } from "@systemarch/domain";
import { z } from "zod";
import { InterchangeError } from "./errors.js";
import { finish, openManifest, projectFormat, take } from "./native.js";
import { hashSchema, jsonBytes, parseWith, sha256, sniffImage } from "./package-files.js";
import type { ArchiveLimits } from "./zip-read.js";
import type { FileMap } from "./zip-write.js";

export const backupLimits: ArchiveLimits = { compressedBytes: 512 * 1024 * 1024, totalBytes: 512 * 1024 * 1024, entryBytes: 256 * 1024 * 1024, entries: 20_000, ratio: 200 };

const name = z.string().min(1).max(256), date = z.iso.datetime();
const projectSchema = z.strictObject({ id: entityIdSchema, name, description: z.string().max(65_536), createdAt: date, updatedAt: date, archived: z.boolean() });
const branchSchema = z.strictObject({ id: entityIdSchema, name, headRevisionId: entityIdSchema.nullable(), workingVersion: z.int().nonnegative(), semanticHash: hashSchema, presentationHash: hashSchema });
const revisionSchema = z.strictObject({
  id: entityIdSchema, kind: z.enum(["named", "recovery", "snapshot", "merge", "import"]), parents: z.array(entityIdSchema).max(2),
  semanticHash: hashSchema, presentationHash: hashSchema, label: z.string().max(256), note: z.string().max(65_536), createdAt: date,
});
const runSchema = z.strictObject({
  id: entityIdSchema, groupId: entityIdSchema, position: z.int().nonnegative(), revisionId: entityIdSchema, scenario: scenarioSchema, label: z.string(), inputHash: hashSchema,
  status: z.enum(["completed", "truncated", "incomplete", "failed", "canceled", "interrupted"]), message: z.string(), createdAt: date, finishedAt: date.nullable(),
  result: z.record(z.string(), z.unknown()).nullable(), resultHash: hashSchema.nullable(), checks: z.array(verificationResultSchema),
});
export type BackupBranch = z.infer<typeof branchSchema>;
export type BackupRevision = z.infer<typeof revisionSchema>;
export type BackupRun = z.infer<typeof runSchema>;

/** Everything stored for one project. Revisions are listed from oldest to newest. */
export interface BackupContent {
  project: z.infer<typeof projectSchema>;
  branches: BackupBranch[];
  revisions: BackupRevision[];
  runs: BackupRun[];
  /** Canonical JSON of semantic and presentation states, by SHA-256. */
  blobs: Map<string, Uint8Array>;
  assets: Map<string, Uint8Array>;
  /** Compressed event traces by run ID. */
  traces: Map<string, Uint8Array>;
  /** Installed visual packs that the project uses, as archives. */
  packs: Uint8Array[];
  preferences: Record<string, unknown>;
}

export function backupFiles(content: BackupContent, version: string): Map<string, Uint8Array> {
  return finish(projectFormat, "full-backup", content.project.id, version, new Map([
    ["project.json", jsonBytes(content.project)], ["branches.json", jsonBytes(content.branches)], ["revisions.json", jsonBytes(content.revisions)],
    ["runs.json", jsonBytes(content.runs)], ["preferences.json", jsonBytes(content.preferences)],
    ...[...content.blobs].map(([hash, bytes]) => [`blobs/${hash}`, bytes] as const),
    ...[...content.assets].map(([hash, bytes]) => [`assets/${hash}`, bytes] as const),
    ...[...content.traces].map(([id, bytes]) => [`traces/${id}.json.gz`, bytes] as const),
    ...content.packs.map((bytes) => [`packs/${sha256(bytes)}.systemarch-pack`, bytes] as const),
  ]));
}

const damaged = (message: string): never => { throw new InterchangeError(`This backup is not complete: ${message}`, "invalid_backup"); };

/** Check every state, link and file of a backup. Throws before returning anything partial. */
export function readBackup(input: FileMap): BackupContent & { createdByVersion: string; documents: Map<string, ArchitectureDocument> } {
  const manifest = openManifest(input);
  if (manifest.exportKind !== "full-backup") throw new InterchangeError("This file holds one branch, not a full backup. Import it as a project file.", "not_backup");
  const files = new Map(input);
  files.delete("manifest.json");
  const read = <T>(path: string, schema: z.ZodType<T>) => parseWith(schema, take(files, path), path);
  const project = read("project.json", projectSchema), branches = read("branches.json", z.array(branchSchema).min(1).max(100));
  const revisions = read("revisions.json", z.array(revisionSchema).max(5_000)), runs = read("runs.json", z.array(runSchema).max(500));
  const preferences = read("preferences.json", z.record(z.string(), z.unknown()));
  if (project.id !== manifest.projectId) damaged("the manifest names a different project.");

  const blobs = new Map<string, Uint8Array>(), assets = new Map<string, Uint8Array>(), traces = new Map<string, Uint8Array>(), packs: Uint8Array[] = [];
  for (const [path, bytes] of files) {
    const [area, file = ""] = path.split(/\/(.*)/s);
    if (area === "blobs" && sha256(bytes) === file) blobs.set(file, bytes);
    else if (area === "assets" && sha256(bytes) === file && sniffImage(bytes)) assets.set(file, bytes);
    else if (area === "traces" && runs.some(({ id }) => file === `${id}.json.gz`)) traces.set(file.slice(0, 36), bytes);
    else if (area === "packs" && file === `${sha256(bytes)}.systemarch-pack`) packs.push(bytes);
    else damaged(`${path} is unknown or does not match its name.`);
  }

  if (!branches.some((branch) => branch.name === "main")) damaged("the main branch is missing.");
  if (new Set(branches.map((branch) => branch.name)).size !== branches.length) damaged("two branches have the same name.");
  for (const list of [branches, revisions, runs]) if (new Set(list.map(({ id }) => id)).size !== list.length) damaged("an ID is used twice.");
  // Creation times can be out of order when a computer's clock was changed, so only the links count.
  const parents = new Map(revisions.map((revision) => [revision.id, revision.parents])), resolved = new Set<string>();
  for (const revision of revisions) if (revision.parents.some((id) => !parents.has(id))) damaged(`a parent of revision “${revision.label}” is missing.`);
  for (const { id } of revisions) {
    const open = [id], active = new Set<string>();
    while (open.length) {
      const current = open.at(-1)!, waiting = resolved.has(current) ? [] : parents.get(current)!.filter((parent) => !resolved.has(parent));
      if (waiting.some((parent) => active.has(parent))) damaged("its revisions form a circle.");
      if (waiting.length) { active.add(current); open.push(...waiting); continue; }
      resolved.add(current);
      active.delete(current);
      open.pop();
    }
  }
  for (const branch of branches) if (branch.headRevisionId && !parents.has(branch.headRevisionId)) damaged(`the saved revision of ${branch.name} is missing.`);
  for (const run of runs) if (!parents.has(run.revisionId)) damaged(`the model of run ${run.id} is missing.`);

  const documents = new Map<string, ArchitectureDocument>(), used = new Set<string>(), decoder = new TextDecoder("utf-8", { fatal: true });
  const parse = (hash: string): unknown => {
    const bytes = blobs.get(hash);
    if (!bytes) return damaged(`content ${hash} is missing.`);
    used.add(hash);
    try { return JSON.parse(decoder.decode(bytes)) as unknown; } catch { return damaged(`content ${hash} is not valid.`); }
  };
  for (const { semanticHash, presentationHash } of [...branches, ...revisions]) {
    const key = `${semanticHash}:${presentationHash}`;
    if (documents.has(key)) continue;
    const result = validateDocument({ schemaVersion: 1, semantic: parse(semanticHash), presentation: parse(presentationHash) });
    if (!result.ok) return damaged(`a saved state is not valid. ${result.issues[0]?.message ?? ""}`);
    for (const { definition, hash } of result.document.semantic.definitions ?? []) if (sha256(canonicalJson(definition)) !== hash) damaged(`definition ${definition.id} does not match its hash.`);
    for (const artifact of Object.values(result.document.semantic.artifacts ?? {})) if (artifact.kind === "documentation") for (const image of artifact.body.attachments ?? []) {
      const bytes = assets.get(image.hash);
      if (bytes?.length !== image.size || sniffImage(bytes) !== image.mime) damaged(`image ${image.hash} of “${artifact.title}” is missing.`);
    }
    documents.set(key, result.document);
  }
  if (used.size !== blobs.size) damaged("it contains content that no branch or revision uses.");
  return { project, branches, revisions, runs, blobs, assets, traces, packs, preferences, documents, createdByVersion: manifest.createdByVersion };
}
