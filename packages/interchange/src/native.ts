import { canonicalJson, entityIdSchema, isPlainObject, pinSchema, validateDocument } from "@systemarch/domain";
import type { ArchitectureDocument } from "@systemarch/domain";
import { z } from "zod";
import { InterchangeError } from "./errors.js";
import {
  entriesSchema, hashSchema, jsonBytes, listEntries, parseJson, parseWith, readableJsonBytes, readManifest, sha256, sniffImage, verifyEntries,
} from "./package-files.js";
import type { FileMap } from "./zip-write.js";

export const projectFormat = "systemarch-project";
export const directoryFormat = "systemarch-directory";

export const manifestSchema = z.strictObject({
  format: z.enum([projectFormat, directoryFormat]),
  formatVersion: z.literal(1),
  projectId: entityIdSchema,
  exportKind: z.enum(["working", "full-backup"]),
  schemaVersion: z.literal(1),
  createdByVersion: z.string().max(64),
  entries: entriesSchema,
  requiredFeatures: z.array(z.string().max(64)).max(64),
});

export const projectFileSchema = z.strictObject({
  id: entityIdSchema,
  name: z.string().trim().min(1).max(256),
  description: z.string().max(65_536),
});
export type ProjectFile = z.infer<typeof projectFileSchema>;
export interface NativeProject {
  project: ProjectFile;
  document: ArchitectureDocument;
  assets: Map<string, Uint8Array>;
}

export const definitionPath = (id: string, version: string) => `definitions/${id.replace("/", "__")}/${version}.json`;

/** Hashes of stored images mentioned anywhere in the model, including captured composites. */
export function referencedAssets(document: ArchitectureDocument, available: Iterable<string>) {
  const text = canonicalJson(document.semantic);
  return [...available].filter((hash) => text.includes(hash)).sort();
}

export function finish(format: z.infer<typeof manifestSchema>["format"], exportKind: "working" | "full-backup", projectId: string, version: string, files: Map<string, Uint8Array>) {
  const manifest = manifestSchema.parse({
    format, formatVersion: 1, projectId, exportKind, schemaVersion: 1, createdByVersion: version, entries: listEntries(files), requiredFeatures: [],
  });
  return new Map([...files, ["manifest.json", (format === directoryFormat ? readableJsonBytes : jsonBytes)(manifest)]]);
}

function sharedFiles({ document, assets }: NativeProject, encode: (value: unknown) => Uint8Array) {
  return new Map<string, Uint8Array>([
    ...(document.semantic.definitions ?? []).map((pin) => [definitionPath(pin.definition.id, pin.definition.version), encode(pin)] as const),
    ...[...assets].map(([hash, bytes]) => [`assets/${hash}`, bytes] as const),
  ]);
}

export function projectArchiveFiles(input: NativeProject, version: string): Map<string, Uint8Array> {
  const { definitions: _pins, ...semantic } = input.document.semantic;
  const files = sharedFiles(input, jsonBytes);
  files.set("project.json", jsonBytes(input.project));
  files.set("semantic.json", jsonBytes(semantic));
  files.set("presentation.json", jsonBytes(input.document.presentation));
  return finish(projectFormat, "working", input.project.id, version, files);
}

const indexSchema = z.strictObject({
  rootScopeId: entityIdSchema, semanticCollections: z.array(z.string().max(64)).max(64), presentationCollections: z.array(z.string().max(64)).max(64),
});

/** One file per entity, named by its stable ID, so renames and layout edits stay local. */
export function projectDirectoryFiles(input: NativeProject, version: string): Map<string, Uint8Array> {
  const { definitions: _pins, rootScopeId, ...semantic } = input.document.semantic;
  const files = sharedFiles(input, readableJsonBytes);
  files.set("project.json", readableJsonBytes(input.project));
  files.set(".gitattributes", new TextEncoder().encode("* -text\n"));
  const areas = { semantic, presentation: input.document.presentation };
  files.set("index.json", readableJsonBytes({
    rootScopeId, semanticCollections: Object.keys(areas.semantic).sort(), presentationCollections: Object.keys(areas.presentation).sort(),
  }));
  for (const [area, collections] of Object.entries(areas)) for (const [collection, entities] of Object.entries(collections)) {
    for (const [id, entity] of Object.entries(entities as Record<string, unknown>)) files.set(`${area}/${collection}/${id}.json`, readableJsonBytes(entity));
  }
  return finish(directoryFormat, "working", input.project.id, version, files);
}

export function take(files: Map<string, Uint8Array>, path: string) {
  const bytes = files.get(path);
  if (!bytes) throw new InterchangeError(`${path} is missing.`);
  files.delete(path);
  return parseJson(bytes, path);
}

/** Verify a manifest and its checksums before any content is interpreted. */
export function openManifest(files: FileMap) {
  const raw = readManifest(files);
  if (isPlainObject(raw)) {
    if (raw.format !== projectFormat && raw.format !== directoryFormat) throw new InterchangeError("This is not a SystemArch project export.", "unsupported_format");
    if (raw.formatVersion !== 1 || raw.schemaVersion !== 1) {
      throw new InterchangeError("This export uses a newer or unknown format version. Open it with a matching SystemArch version; the file was not changed.", "unsupported_version");
    }
    if (Array.isArray(raw.requiredFeatures) && raw.requiredFeatures.length) {
      throw new InterchangeError(`This export requires unsupported features: ${raw.requiredFeatures.join(", ")}.`, "unsupported_version");
    }
  }
  const manifest = parseWith(manifestSchema, raw, "manifest.json");
  verifyEntries(files, manifest.entries);
  return manifest;
}

/** Definitions and images, removed from `files` as they are read. */
export function takeShared(files: Map<string, Uint8Array>) {
  const pins: z.infer<typeof pinSchema>[] = [], assets = new Map<string, Uint8Array>();
  for (const [path, bytes] of [...files]) {
    if (path.startsWith("definitions/")) {
      const pin = parseWith(pinSchema, take(files, path), path);
      if (path !== definitionPath(pin.definition.id, pin.definition.version)) throw new InterchangeError(`${path} holds a different definition.`);
      if (sha256(canonicalJson(pin.definition)) !== pin.hash) throw new InterchangeError(`${path} does not match its definition hash.`);
      pins.push(pin);
    } else if (path.startsWith("assets/")) {
      const hash = path.slice("assets/".length);
      if (!hashSchema.safeParse(hash).success || sha256(bytes) !== hash || !sniffImage(bytes)) throw new InterchangeError(`${path} is not a supported image or does not match its name.`);
      assets.set(hash, bytes);
      files.delete(path);
    }
  }
  return { pins, assets };
}

export function checkedDocument(semantic: unknown, presentation: unknown, pins: z.infer<typeof pinSchema>[]): ArchitectureDocument {
  if (!isPlainObject(semantic) || Object.hasOwn(semantic, "definitions")) throw new InterchangeError("The semantic model is not valid.");
  const result = validateDocument({ schemaVersion: 1, semantic: { ...semantic, ...(pins.length && { definitions: pins }) }, presentation });
  if (!result.ok) {
    const problems = result.issues.slice(0, 8).map((issue) => `${issue.path.map(String).join("/")}: ${issue.message}`);
    throw new InterchangeError(`The model is not valid. ${problems.join(" ")}`);
  }
  return result.document;
}

/** Read a working archive or an exploded directory. Throws before returning anything partial. */
export function readNativeProject(input: FileMap): NativeProject & { manifest: z.infer<typeof manifestSchema> } {
  const manifest = openManifest(input);
  if (manifest.exportKind !== "working") throw new InterchangeError("This file is a full backup. Restore it from the project list.", "full_backup");
  const files = new Map(input);
  files.delete("manifest.json");
  const project = parseWith(projectFileSchema, take(files, "project.json"), "project.json");
  if (project.id !== manifest.projectId) throw new InterchangeError("The manifest and project file describe different projects.");
  const { pins, assets } = takeShared(files);
  let semantic: unknown, presentation: unknown;
  if (manifest.format === projectFormat) {
    semantic = take(files, "semantic.json");
    presentation = take(files, "presentation.json");
  } else {
    files.delete(".gitattributes");
    const index = parseWith(indexSchema, take(files, "index.json"), "index.json");
    const collect = (area: string, names: string[]) => Object.fromEntries(names.map((name) => [name, Object.fromEntries([...files.keys()]
      .filter((path) => path.startsWith(`${area}/${name}/`) && path.endsWith(".json"))
      .map((path) => [path.slice(area.length + name.length + 2, -".json".length), take(files, path)]))]));
    semantic = { rootScopeId: index.rootScopeId, ...collect("semantic", index.semanticCollections) };
    presentation = collect("presentation", index.presentationCollections);
  }
  if (files.size) throw new InterchangeError(`Files outside the supported layout: ${[...files.keys()].slice(0, 10).join(", ")}.`);
  const document = checkedDocument(semantic, presentation, pins);
  const text = canonicalJson(document.semantic);
  for (const hash of assets.keys()) if (!text.includes(hash)) throw new InterchangeError(`assets/${hash} is not used by the model.`);
  for (const artifact of Object.values(document.semantic.artifacts ?? {})) {
    if (artifact.kind !== "documentation") continue;
    for (const { hash, mime, size } of artifact.body.attachments ?? []) {
      const bytes = assets.get(hash);
      if (!bytes || bytes.length !== size || sniffImage(bytes) !== mime) throw new InterchangeError(`“${artifact.title}” needs image ${hash}, which is missing or different.`);
    }
  }
  return { manifest, project, document, assets };
}

