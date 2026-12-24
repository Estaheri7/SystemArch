import { canonicalJson } from "@systemarch/domain";
import { checkDefinitions, checkVisuals, InterchangeError, isBuiltinVisual, packManifestSchema, readPack, readZip, sniffImage, visualHash, visualSchema } from "@systemarch/interchange";
import type { Pack, PackCollisions } from "@systemarch/interchange";
import type { PackSummary } from "@systemarch/local-http";
import type Database from "better-sqlite3";
import type { catalogRepository } from "./catalog.js";
import { ProjectProblem } from "./project-problem.js";

interface PackRow { pack_id: string; version: string; kind: string; hash: string; manifest_json: string; archive: Buffer }

export function summarizePack({ manifest, hash, content }: Pack): PackSummary {
  const { packId, version, kind, name, description, license, author, provenance, dependencies } = manifest;
  const contents = content.kind === "definition" ? content.definitions.map(({ definition }) => `${definition.name} · ${definition.id}@${definition.version}`)
    : content.kind === "visual" ? content.visuals.map((visual) => `${visual.name} · ${visual.id}@${visual.version}`)
      : [`${content.blueprint.definitions.length} definitions`, `${content.blueprint.externals.length} external references`,
        `${content.blueprint.parameters.length} parameters`, `${content.assets.size} images`];
  return { packId, version, kind, hash, name, description, license, author, provenance, dependencies, contents };
}

export function packRepository(db: Database.Database, catalog: ReturnType<typeof catalogRepository>) {
  const find = db.prepare<[string, string], PackRow>("SELECT * FROM packs WHERE pack_id = ? AND version = ?");
  const all = db.prepare<[], PackRow>("SELECT * FROM packs ORDER BY pack_id, version");
  const add = db.prepare("INSERT INTO packs (pack_id, version, kind, hash, manifest_json, archive) VALUES (?, ?, ?, ?, ?, ?)");
  const findVisual = db.prepare<[string, string], { hash: string }>("SELECT hash FROM visuals WHERE id = ? AND version = ?");
  const addVisual = db.prepare("INSERT INTO visuals (id, version, hash, visual_json) VALUES (?, ?, ?, ?)");
  const addIcon = db.prepare("INSERT INTO visual_icons (hash, mime, bytes) VALUES (?, ?, ?) ON CONFLICT (hash) DO NOTHING");

  const visualHashOf = ({ id, version }: { id: string; version: string }) => findVisual.get(id, version)?.hash;

  /** Custom content that is already installed under the same ID and version with different content. */
  function collisions({ manifest, hash, content }: Pack): PackCollisions | undefined {
    const existing = find.get(manifest.packId, manifest.version);
    const pins = content.kind === "definition" ? content.definitions : content.kind === "blueprint" ? content.blueprint.definitions : [];
    const found: PackCollisions = {
      pack: existing !== undefined && existing.hash !== hash,
      definitions: pins.filter(({ definition, hash: expected }) => {
        const installed = definition.provenance.source === "custom" ? catalog.resolve({ definitionId: definition.id, version: definition.version }) : undefined;
        return installed !== undefined && installed.hash !== expected;
      }).map(({ definition }) => `${definition.id}@${definition.version}`),
      visuals: content.kind === "visual" ? content.visuals.filter((visual) => {
        const installed = isBuiltinVisual(visual.id) ? undefined : visualHashOf(visual);
        return installed !== undefined && installed !== visualHash(visual);
      }).map(({ id, version }) => `${id}@${version}`) : [],
    };
    return found.pack || found.definitions.length || found.visuals.length ? found : undefined;
  }

  /** Dependency and collision checks. Returns whether identical content is already installed. */
  function check(pack: Pack) {
    const { packId, version, dependencies } = pack.manifest;
    const existing = find.get(packId, version);
    if (existing && existing.hash !== pack.hash) {
      throw new InterchangeError(`${packId}@${version} is already installed with different content. Use a new version or ID.`, "version_conflict");
    }
    const { content } = pack;
    // An installed pack stays usable, so its dependencies are checked only on the way in.
    if (!existing) checkVisuals(dependencies, visualHashOf);
    if (content.kind === "definition") checkDefinitions(content.definitions, dependencies, catalog.resolve);
    if (content.kind === "blueprint") checkDefinitions(content.blueprint.definitions.filter(({ definition, hash }) =>
      definition.provenance.source === "custom" || catalog.resolve({ definitionId: definition.id, version: definition.version })?.hash !== hash), [], catalog.resolve);
    if (content.kind === "visual") for (const visual of content.visuals) {
      const installed = findVisual.get(visual.id, visual.version);
      if (installed && installed.hash !== visualHash(visual)) throw new InterchangeError(`${visual.id}@${visual.version} is already installed with different content.`, "version_conflict");
      if (isBuiltinVisual(visual.id)) throw new InterchangeError(`${visual.id} uses the built-in namespace.`);
    }
    return existing !== undefined;
  }

  const install = db.transaction((pack: Pack, archive: Uint8Array) => {
    if (!check(pack)) {
      const { manifest, content, hash } = pack;
      add.run(manifest.packId, manifest.version, manifest.kind, hash, canonicalJson(manifest), Buffer.from(archive));
      if (content.kind === "definition") catalog.install(content.definitions);
      if (content.kind === "visual") {
        for (const [iconHash, bytes] of content.icons) addIcon.run(iconHash, sniffImage(bytes), Buffer.from(bytes));
        for (const visual of content.visuals) if (!findVisual.get(visual.id, visual.version)) addVisual.run(visual.id, visual.version, visualHash(visual), canonicalJson(visual));
      }
    }
    return summarizePack(pack);
  });

  function archive(packId: string, version: string) {
    const row = find.get(packId, version);
    if (!row) throw new ProjectProblem(404, "pack_not_found", "This pack version is not installed.");
    return row.archive;
  }

  return {
    check, collisions, visualHash: visualHashOf, install: install.immediate, archive,
    read: (packId: string, version: string) => readPack(readZip(archive(packId, version))),
    list: () => all.all().map((row) => {
      packManifestSchema.parse(JSON.parse(row.manifest_json));
      return summarizePack(readPack(readZip(row.archive)));
    }),
    archives: () => all.all().map((row) => ({ packId: row.pack_id, version: row.version, archive: row.archive })),
    visuals: () => db.prepare<[], { visual_json: string }>("SELECT visual_json FROM visuals ORDER BY id, version").all()
      .map((row) => visualSchema.parse(JSON.parse(row.visual_json))),
    icon: (hash: string) => {
      const row = db.prepare<[string], { mime: string; bytes: Buffer }>("SELECT mime, bytes FROM visual_icons WHERE hash = ?").get(hash);
      if (!row) throw new ProjectProblem(404, "icon_not_found", "This icon is not installed.");
      return row;
    },
  };
}
