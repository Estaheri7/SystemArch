import { canonicalJson, definitionKey, definitionSchema } from "@systemarch/domain";
import type { DefinitionPin } from "@systemarch/domain";
import { InterchangeError } from "./errors.js";
import { sha256 } from "./package-files.js";
import { buildPack, isBuiltinVisual } from "./packs.js";
import type { Pack, PackContent } from "./packs.js";

export interface PackCollisions { pack: boolean; definitions: string[]; visuals: string[] }
export interface PackFork { files: Map<string, Uint8Array>; mapping: { from: string; to: string }[] }

/** A stable UUID, so the same file always produces the same copy. */
function derivedId(seed: string) {
  const hex = sha256(seed);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
const keyOf = ({ definition }: DefinitionPin) => definitionKey(definition.id, definition.version);

/** Point every reference to a renamed definition at its new ID. */
function rewrite(value: unknown, ids: ReadonlyMap<string, string>): unknown {
  if (Array.isArray(value)) return value.map((entry) => rewrite(entry, ids));
  if (!value || typeof value !== "object") return value;
  const entry = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewrite(item, ids)]));
  const { definitionId, version } = entry;
  // Review rules name a definition without its version. All versions of an ID move to the same new ID.
  const next = typeof definitionId !== "string" ? undefined : typeof version === "string" ? ids.get(definitionKey(definitionId, version)) : [...ids].find(([key]) => key.startsWith(`${definitionId}@`))?.[1];
  return next === undefined ? entry : { ...entry, definitionId: next };
}

function forkDefinitions(pins: DefinitionPin[], collisions: readonly string[], seed: string) {
  const byKey = new Map(pins.map((pin) => [keyOf(pin), pin])), renamed = new Set<string>();
  const custom = pins.filter(({ definition }) => definition.provenance.source === "custom");
  // All versions of an ID move together. So does everything that contains a moved definition.
  for (let size = -1; size !== renamed.size;) {
    size = renamed.size;
    for (const pin of custom) {
      if (collisions.includes(keyOf(pin)) || pin.definition.composite?.dependencies.some((ref) => renamed.has(ref.definitionId) && byKey.has(definitionKey(ref.definitionId, ref.version)))) renamed.add(pin.definition.id);
    }
  }
  const ids = new Map(custom.filter(({ definition }) => renamed.has(definition.id)).map((pin) => [keyOf(pin), `systemarch.custom/${derivedId(`${seed}|${pin.definition.id}`)}`]));
  const finished = new Map<string, DefinitionPin>(), active = new Set<string>();
  function rebuild(pin: DefinitionPin): DefinitionPin {
    const key = keyOf(pin), id = ids.get(key), known = finished.get(key);
    if (known) return known;
    if (id === undefined) return pin;
    if (active.has(key)) throw new InterchangeError("The pack contains a definition that includes itself.");
    active.add(key);
    const composite = pin.definition.composite;
    const next = rewrite(pin.definition, ids) as Record<string, unknown>;
    const definition = definitionSchema.parse({ ...next, id, ...(composite && { composite: { ...next.composite as object, dependencies: composite.dependencies.map((ref) => {
      const source = byKey.get(definitionKey(ref.definitionId, ref.version));
      if (!source) return ref;
      const child = rebuild(source);
      return { definitionId: child.definition.id, version: child.definition.version, hash: child.definition.id === ref.definitionId ? ref.hash : child.hash };
    }) } }) });
    active.delete(key);
    const result = { definition, hash: sha256(canonicalJson(definition)) };
    finished.set(key, result);
    return result;
  }
  return { pins: pins.map(rebuild), ids };
}

/** Rebuild a colliding pack under new IDs. Content that does not collide keeps its identity. */
export function forkPack({ manifest, hash, content }: Pack, collisions: PackCollisions): PackFork {
  const packId = `${manifest.packId}-${hash.slice(0, 8)}`;
  if (packId.length > 256) throw new InterchangeError("The pack ID is too long to add a new ending.");
  const origin = `Forked from ${manifest.packId}@${manifest.version} (${hash}).`;
  const info = { packId, version: manifest.version, name: manifest.name, description: manifest.description, license: manifest.license, author: manifest.author,
    provenance: `${origin} ${manifest.provenance}`.trim().slice(0, 4_096) };
  const mapping = [{ from: `${manifest.packId}@${manifest.version}`, to: `${packId}@${manifest.version}` }];
  let next: PackContent;
  if (content.kind === "visual") {
    const renamed = new Set(content.visuals.filter(({ id, version }) => collisions.visuals.includes(`${id}@${version}`)).map(({ id }) => id));
    next = { ...content, visuals: content.visuals.map((visual) => {
      if (!renamed.has(visual.id) || isBuiltinVisual(visual.id)) return visual;
      const id = `${visual.id}-${hash.slice(0, 8)}`;
      if (id.length > 256) throw new InterchangeError(`${visual.id} is too long to add a new ending.`);
      mapping.push({ from: `${visual.id}@${visual.version}`, to: `${id}@${visual.version}` });
      return { ...visual, id };
    }) };
  } else {
    const forked = forkDefinitions(content.kind === "definition" ? content.definitions : content.blueprint.definitions, collisions.definitions, hash);
    for (const [from, id] of forked.ids) mapping.push({ from, to: `${id}@${from.slice(from.lastIndexOf("@") + 1)}` });
    next = content.kind === "definition" ? { ...content, definitions: forked.pins }
      : { ...content, blueprint: { ...content.blueprint, definitions: forked.pins, graph: rewrite(content.blueprint.graph, forked.ids) as typeof content.blueprint.graph } };
  }
  const visuals = new Map(manifest.dependencies.filter(({ kind }) => kind === "visual").map((entry) => [`${entry.id}@${entry.version}`, entry.hash]));
  return { files: buildPack(info, next, ({ id, version }) => visuals.get(`${id}@${version}`)), mapping };
}
