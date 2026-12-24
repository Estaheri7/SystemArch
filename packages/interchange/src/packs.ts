import { blueprintSchema, canonicalJson, checkBlueprint, definitionRefSchema, pinSchema, validateCompositeDefinition } from "@systemarch/domain";
import type { Blueprint, DefinitionPin } from "@systemarch/domain";
import { z } from "zod";
import { InterchangeError } from "./errors.js";
import { entriesSchema, hashSchema, jsonBytes, listEntries, parseJson, parseWith, readManifest, sha256, sniffImage, verifyEntries } from "./package-files.js";
import type { FileMap } from "./zip-write.js";

export const packKinds = ["definition", "blueprint", "visual"] as const;
export const silhouettes = ["Clients", "Compute", "Routing", "Data", "Messaging", "Storage", "Structure", "Platform", "Security", "Delivery", "Data & AI", "Observability"] as const;
const color = z.string().regex(/^#[0-9a-f]{6}$/);
const text = z.string().trim().min(1).max(256);
const { definitionId: packId, version } = definitionRefSchema.unwrap().shape;

/** Declarative appearance only: a built-in shape, colors, and an optional raster icon. */
export const visualSchema = z.strictObject({
  id: packId, version, name: text, silhouette: z.enum(silhouettes),
  colors: z.strictObject({ top: color, left: color, right: color, accent: color }),
  iconHash: hashSchema.optional(),
});
export type Visual = z.infer<typeof visualSchema>;

export const packInfoSchema = z.strictObject({
  packId, version, name: text, description: z.string().max(4_096),
  license: text, author: text, provenance: z.string().max(4_096),
});
export const packManifestSchema = packInfoSchema.extend({
  format: z.literal("systemarch-pack"),
  formatVersion: z.literal(1),
  kind: z.enum(packKinds),
  compatible: z.strictObject({ minSchemaVersion: z.int().positive(), maxSchemaVersion: z.int().positive() }),
  dependencies: z.array(z.strictObject({ kind: z.enum(["definition", "visual"]), id: packId, version, hash: hashSchema })).max(2_000),
  requiredFeatures: z.array(z.string().max(64)).max(64),
  entries: entriesSchema,
});
export type PackInfo = z.infer<typeof packInfoSchema>;
export type PackManifest = z.infer<typeof packManifestSchema>;
export type PackContent =
  | { kind: "definition"; definitions: DefinitionPin[] }
  | { kind: "visual"; visuals: Visual[]; icons: Map<string, Uint8Array> }
  | { kind: "blueprint"; blueprint: Blueprint; assets: Map<string, Uint8Array> };
export interface Pack { manifest: PackManifest; hash: string; content: PackContent }

const maxIconBytes = 256 * 1024;
const refKey = (id: string, refVersion: string) => `${id}@${refVersion}`;
export const visualHash = (visual: Visual) => sha256(canonicalJson(visual));
export const isBuiltinVisual = (id: string) => id.startsWith("systemarch.visual/");
type VisualRef = { id: string; version: string };

/** The visuals that these definitions use and that do not ship with the app. */
export function customVisuals(definitions: readonly DefinitionPin[]): VisualRef[] {
  const refs = new Map(definitions.map(({ definition: { visualRef } }) => [refKey(visualRef.id, visualRef.version), visualRef] as const));
  return [...refs].filter(([, { id }]) => !isBuiltinVisual(id)).sort(([a], [b]) => a < b ? -1 : 1).map(([, ref]) => ref);
}

/** `findVisual` returns the hash of an installed visual. Visuals it does not know are not declared. */
export function buildPack(info: PackInfo, content: PackContent, findVisual: (ref: VisualRef) => string | undefined): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  let dependencies: PackManifest["dependencies"] = [];
  if (content.kind === "definition") {
    const definitions = [...content.definitions].sort((a, b) => refKey(a.definition.id, a.definition.version) < refKey(b.definition.id, b.definition.version) ? -1 : 1);
    files.set("payload.json", jsonBytes({ definitions }));
    const included = new Set(definitions.map(({ definition }) => refKey(definition.id, definition.version)));
    const required = new Map(definitions.flatMap(({ definition }) => (definition.composite?.dependencies ?? [])
      .map((entry) => [refKey(entry.definitionId, entry.version), entry] as const)));
    dependencies = [...required].filter(([key]) => !included.has(key)).sort(([a], [b]) => a < b ? -1 : 1)
      .map(([, entry]) => ({ kind: "definition", id: entry.definitionId, version: entry.version, hash: entry.hash }));
  } else if (content.kind === "visual") {
    files.set("payload.json", jsonBytes({ visuals: content.visuals }));
    for (const [hash, bytes] of content.icons) files.set(`assets/${hash}`, bytes);
  } else {
    files.set("payload.json", jsonBytes(content.blueprint));
    for (const [hash, bytes] of content.assets) files.set(`assets/${hash}`, bytes);
  }
  if (content.kind !== "visual") for (const { id, version: wanted } of customVisuals(content.kind === "definition" ? content.definitions : content.blueprint.definitions)) {
    const hash = findVisual({ id, version: wanted });
    if (hash) dependencies.push({ kind: "visual", id, version: wanted, hash });
  }
  const manifest = packManifestSchema.parse({
    ...info, format: "systemarch-pack", formatVersion: 1, kind: content.kind, compatible: { minSchemaVersion: 1, maxSchemaVersion: 1 },
    dependencies, requiredFeatures: [], entries: listEntries(files),
  });
  files.set("manifest.json", jsonBytes(manifest));
  return files;
}

export function readPack(input: FileMap): Pack {
  const raw = readManifest(input) as { format?: unknown; formatVersion?: unknown; requiredFeatures?: unknown };
  if (raw?.format !== "systemarch-pack") throw new InterchangeError("This is not a SystemArch pack.", "unsupported_format");
  if (raw.formatVersion !== 1 || (Array.isArray(raw.requiredFeatures) && raw.requiredFeatures.length)) {
    throw new InterchangeError("This pack needs a newer SystemArch version.", "unsupported_version");
  }
  const manifest = parseWith(packManifestSchema, raw, "manifest.json");
  if (manifest.compatible.minSchemaVersion > 1 || manifest.compatible.maxSchemaVersion < 1) throw new InterchangeError("This pack is not compatible with this model version.", "unsupported_version");
  verifyEntries(input, manifest.entries);
  const payload = input.get("payload.json");
  if (!payload) throw new InterchangeError("payload.json is missing.");
  const assets = new Map<string, Uint8Array>();
  for (const [path, bytes] of input) {
    if (path === "manifest.json" || path === "payload.json") continue;
    const hash = path.slice("assets/".length);
    if (!path.startsWith("assets/") || !hashSchema.safeParse(hash).success || sha256(bytes) !== hash || !sniffImage(bytes)) {
      throw new InterchangeError(`${path} is not a supported pack file. Packs hold data and PNG, JPEG or WebP images only.`);
    }
    assets.set(hash, bytes);
  }
  const value = parseJson(payload, "payload.json");
  const unique = (keys: string[]) => { if (new Set(keys).size !== keys.length) throw new InterchangeError("The pack repeats an ID and version."); };
  // The manifest lists every checksum, so its bytes identify the whole pack.
  const hash = sha256(input.get("manifest.json")!);
  if (manifest.kind === "definition") {
    if (assets.size) throw new InterchangeError("Definition packs cannot contain images.");
    const { definitions } = parseWith(z.strictObject({ definitions: z.array(pinSchema).min(1).max(1_000) }), value, "payload.json");
    unique(definitions.map(({ definition }) => refKey(definition.id, definition.version)));
    for (const pin of definitions) if (sha256(canonicalJson(pin.definition)) !== pin.hash) throw new InterchangeError(`${pin.definition.name} does not match its hash.`);
    return { manifest, hash, content: { kind: "definition", definitions } };
  }
  if (manifest.kind === "visual") {
    const { visuals } = parseWith(z.strictObject({ visuals: z.array(visualSchema).min(1).max(200) }), value, "payload.json");
    unique(visuals.map((visual) => refKey(visual.id, visual.version)));
    const used = new Set(visuals.flatMap(({ iconHash }) => iconHash ? [iconHash] : []));
    if (used.size !== assets.size || [...used].some((icon) => !assets.has(icon)) || [...assets.values()].some(({ length }) => length > maxIconBytes)) {
      throw new InterchangeError("Visual icons must be listed, present, and at most 256 KiB each.");
    }
    return { manifest, hash, content: { kind: "visual", visuals, icons: assets } };
  }
  const blueprint = parseWith(blueprintSchema, value, "payload.json");
  try { checkBlueprint(blueprint); } catch (error) { throw new InterchangeError(error instanceof Error ? error.message : "The blueprint is not valid."); }
  for (const pin of blueprint.definitions) if (sha256(canonicalJson(pin.definition)) !== pin.hash) throw new InterchangeError(`${pin.definition.name} does not match its hash.`);
  const required = new Map(blueprint.attachments.map((entry) => [entry.hash, entry]));
  if (required.size !== assets.size || [...assets].some(([hash, bytes]) => required.get(hash)?.size !== bytes.length || required.get(hash)?.mime !== sniffImage(bytes))) {
    throw new InterchangeError("Blueprint images do not match the listed attachments.");
  }
  return { manifest, hash, content: { kind: "blueprint", blueprint, assets } };
}

/** Declared visuals must be installed with the same content. */
export function checkVisuals(dependencies: PackManifest["dependencies"], findVisual: (ref: VisualRef) => string | undefined) {
  for (const { kind, id, version: wanted, hash } of dependencies) {
    if (kind !== "visual") continue;
    const installed = findVisual({ id, version: wanted });
    if (!installed) throw new InterchangeError(`Missing visual: ${refKey(id, wanted)}. Import its pack first.`, "missing_dependency");
    if (installed !== hash) throw new InterchangeError(`The installed visual ${refKey(id, wanted)} has different content.`, "version_conflict");
  }
}

/** Exact dependency and collision checks against what is already installed. */
export function checkDefinitions(definitions: DefinitionPin[], dependencies: PackManifest["dependencies"], resolve: (ref: { definitionId: string; version: string }) => DefinitionPin | undefined) {
  const bundled = new Map(definitions.map((pin) => [refKey(pin.definition.id, pin.definition.version), pin]));
  const find = (ref: { definitionId: string; version: string }) => bundled.get(refKey(ref.definitionId, ref.version)) ?? resolve(ref);
  for (const { kind, id, version: wanted, hash } of dependencies) {
    if (kind !== "definition") continue;
    const installed = resolve({ definitionId: id, version: wanted });
    if (!installed) throw new InterchangeError(`Missing dependency: ${refKey(id, wanted)}. Import it first.`, "missing_dependency");
    if (installed.hash !== hash) throw new InterchangeError(`The installed ${refKey(id, wanted)} has different content.`, "version_conflict");
  }
  for (const { definition, hash } of definitions) {
    const installed = resolve({ definitionId: definition.id, version: definition.version });
    if (installed && installed.hash !== hash) {
      throw new InterchangeError(`${refKey(definition.id, definition.version)} is already installed with different content. Versions never change once saved.`, "version_conflict");
    }
    if (!installed && (definition.provenance.source !== "custom" || definition.id.startsWith("systemarch.") && !definition.id.startsWith("systemarch.custom/"))) {
      throw new InterchangeError(`${definition.id} uses the built-in namespace.`);
    }
    if (definition.composite) {
      try { validateCompositeDefinition(definition, find); }
      catch (error) { throw new InterchangeError(`${definition.name}: ${error instanceof Error ? error.message : "invalid composite"}`, "missing_dependency"); }
    }
  }
}
