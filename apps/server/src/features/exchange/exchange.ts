import { createHash, randomUUID } from "node:crypto";
import { captureBlueprint, duplicateDocument, instantiateBlueprint } from "@systemarch/domain";
import type { ArchitectureDocument, BlueprintSelection, InstantiateOptions } from "@systemarch/domain";
import {
  buildPack, customVisuals, forkPack, InterchangeError, projectArchiveFiles, projectDirectoryFiles, readNativeProject, readPack, readZip, referencedAssets, silhouettes, sniffImage, writeZip,
} from "@systemarch/interchange";
import type { Pack, PackContent } from "@systemarch/interchange";
import type { BuildPack, ImportPreview } from "@systemarch/local-http";
import { ProjectProblem } from "../../infra/db/project-problem.js";
import type { openStorage } from "../../infra/db/storage.js";
import { summarizePack } from "../../infra/db/packs.js";

import { exampleBlueprint, examplePack } from "./example.js";

export type Storage = Awaited<ReturnType<typeof openStorage>>;
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function exchange({ repository, catalog, packs }: Storage, appVersion: string) {
  /** Blueprint problems are user-facing messages, not server faults. */
  function guarded<T>(action: () => T): T {
    try { return action(); } catch (error) {
      if (error instanceof ProjectProblem || error instanceof InterchangeError || !(error instanceof Error) || "code" in error) throw error;
      throw new ProjectProblem(422, "invalid_blueprint", error.message);
    }
  }

  function projectAssets(projectId: string, document: ArchitectureDocument) {
    const hashes = referencedAssets(document, repository.assets.list(projectId).map(({ hash }) => hash));
    return new Map(hashes.map((hash) => [hash, new Uint8Array(repository.assets.get(projectId, hash).bytes)]));
  }

  function nativeProject(projectId: string, branchId: string, revisionId?: string) {
    const { id, name, description } = repository.get(projectId);
    const document = revisionId ? repository.revisions.read(projectId, revisionId).state : repository.readState(projectId, branchId).state;
    return { project: { id, name, description }, document, assets: projectAssets(projectId, document) };
  }

  function confirm(bytes: Uint8Array, fingerprint: string) {
    if (digest(bytes) !== fingerprint) throw new ProjectProblem(409, "preview_changed", "This file differs from the previewed one. Preview it again.");
  }

  function preview(bytes: Uint8Array): ImportPreview {
    const { manifest, project, document, assets } = readNativeProject(readZip(bytes));
    const builtins = "systemarch.visual/";
    const installed = new Set(packs.visuals().map(({ id, version }) => `${id}@${version}`));
    const visuals = new Set((document.semantic.definitions ?? []).map(({ definition }) => `${definition.visualRef.id}@${definition.visualRef.version}`));
    const collections = Object.entries({ ...document.semantic, ...document.presentation })
      .flatMap(([name, value]) => value && typeof value === "object" && !Array.isArray(value) ? [[name, Object.keys(value).length] as const] : []);
    return {
      fingerprint: digest(bytes), format: manifest.format, projectId: project.id, name: project.name, createdByVersion: manifest.createdByVersion,
      projectExists: repository.exists(project.id), definitionCount: document.semantic.definitions?.length ?? 0,
      assetCount: assets.size, assetBytes: [...assets.values()].reduce((size, { length }) => size + length, 0),
      collections: Object.fromEntries(collections),
      notices: [
        "This export holds one branch state. It has no revision history, other branches, or simulation results.",
        ...[...visuals].filter((key) => !key.startsWith(builtins) && !installed.has(key)).map((key) => `Visual ${key} is not installed. Its category style is used until you import its pack.`),
      ],
    };
  }

  type ImportMode = { mode: "retain" | "duplicate" } | { mode: "replace"; projectId: string; branchId: string; expectedWorkingVersion: number };
  function importProject(bytes: Uint8Array, fingerprint: string, target: ImportMode) {
    confirm(bytes, fingerprint);
    const { project, document, assets } = readNativeProject(readZip(bytes));
    return repository.transact(() => {
      if (target.mode === "replace") {
        repository.get(target.projectId);
        repository.storeAssets(target.projectId, assets);
        repository.revisions.replaceWithRecovery(target.projectId, target.branchId, target.expectedWorkingVersion, document, `importing “${project.name}”`);
        return { projectId: target.projectId, branchId: target.branchId };
      }
      if (target.mode === "retain" && repository.exists(project.id)) {
        throw new ProjectProblem(409, "project_exists", "This project already exists here. Import a separate copy, or replace a branch of the existing project.");
      }
      const duplicate = target.mode === "duplicate";
      const created = repository.insertImported({
        ...(!duplicate && { id: project.id }), name: project.name, description: project.description, assets,
        document: duplicate ? duplicateDocument(document, randomUUID) : document,
      });
      return { projectId: created.id };
    });
  }

  function capture(projectId: string, branchId: string, expectedVersion: number, selection: BlueprintSelection) {
    const { state, workingVersion } = repository.readState(projectId, branchId);
    if (workingVersion !== expectedVersion) throw new ProjectProblem(409, "working_version_conflict", "The branch changed. Review the blueprint again.");
    const blueprint = guarded(() => captureBlueprint(state, selection));
    const assets = new Map(blueprint.attachments.map(({ hash }) => [hash, new Uint8Array(repository.assets.get(projectId, hash).bytes)]));
    return { blueprint, assets };
  }

  function packContent(input: BuildPack): PackContent {
    if (input.kind === "definition") {
      return { kind: "definition", definitions: input.definitions.map((ref) => {
        const pin = catalog.resolve(ref);
        if (!pin) throw new ProjectProblem(404, "definition_not_found", `${ref.definitionId}@${ref.version} is not in the catalog.`);
        if (pin.definition.provenance.source !== "custom") throw new ProjectProblem(422, "builtin_definition", `${pin.definition.name} is built in and already available everywhere.`);
        return pin;
      }) };
    }
    if (input.kind === "blueprint") return { kind: "blueprint", ...capture(input.projectId, input.branchId, input.expectedWorkingVersion, input.selection) };
    const icon = input.iconBase64 ? new Uint8Array(Buffer.from(input.iconBase64, "base64")) : undefined;
    if (icon && !sniffImage(icon)) throw new ProjectProblem(415, "invalid_image", "Choose a PNG, JPEG or WebP icon.");
    const silhouette = silhouettes.find((name) => name === input.silhouette);
    if (!silhouette) throw new ProjectProblem(422, "invalid_visual", "Choose one of the listed shapes.");
    const iconHash = icon && digest(icon);
    return { kind: "visual", icons: new Map(icon && iconHash ? [[iconHash, icon]] : []), visuals: [{
      id: input.packId, version: input.version, name: input.name, silhouette, colors: input.colors, ...(iconHash && { iconHash }),
    }] };
  }

  function createPack(input: BuildPack) {
    const { packId, version, name, description, license, author, provenance } = input;
    const content = packContent(input);
    const missing = content.kind === "visual" ? undefined : customVisuals(content.kind === "definition" ? content.definitions : content.blueprint.definitions).find((ref) => !packs.visualHash(ref));
    if (missing) throw new ProjectProblem(422, "visual_missing", `Visual ${missing.id}@${missing.version} is not installed. Import its pack first, so that this pack can name it.`);
    const archive = writeZip(buildPack({ packId, version, name, description, license, author, provenance }, content, packs.visualHash));
    return packs.install(readPack(readZip(archive)), archive);
  }

  function blueprintPack(packId: string, version: string) {
    const pack = packs.read(packId, version);
    if (pack.content.kind !== "blueprint") throw new ProjectProblem(422, "not_blueprint", "Choose a blueprint pack.");
    return { pack, content: pack.content };
  }

  function installExample() {
    const archive = writeZip(buildPack(examplePack, { kind: "blueprint", blueprint: exampleBlueprint(catalog.resolve), assets: new Map() }, packs.visualHash));
    return packs.install(readPack(readZip(archive)), archive);
  }

  /** The same pack under new IDs, when its own IDs are already taken by other content. */
  function forked(pack: Pack) {
    const collisions = packs.collisions(pack);
    if (!collisions) return undefined;
    const { files, mapping } = forkPack(pack, collisions), archive = writeZip(files);
    return { archive, mapping, pack: readPack(readZip(archive)) };
  }

  return {
    installExample,
    exportProject(projectId: string, branchId: string, layout: "archive" | "directory", revisionId?: string) {
      const native = nativeProject(projectId, branchId, revisionId);
      const bytes = writeZip((layout === "archive" ? projectArchiveFiles : projectDirectoryFiles)(native, appVersion));
      const base = native.project.name.replace(/[^A-Za-z0-9 _.-]+/g, "").trim().slice(0, 80) || "project";
      return { bytes, filename: layout === "archive" ? `${base}.systemarch` : `${base}-files.zip` };
    },
    preview, importProject, capture, createPack,
    previewPack(bytes: Uint8Array) {
      const pack = readPack(readZip(bytes)), fork = forked(pack);
      return { fingerprint: digest(bytes), installed: packs.check(fork?.pack ?? pack), pack: summarizePack(fork?.pack ?? pack), ...(fork && { fork: fork.mapping }) };
    },
    importPack(bytes: Uint8Array, fingerprint: string, forkHash?: string) {
      confirm(bytes, fingerprint);
      const pack = readPack(readZip(bytes));
      if (forkHash === undefined) return packs.install(pack, bytes);
      const fork = forked(pack);
      if (fork?.pack.hash !== forkHash) throw new ProjectProblem(409, "preview_changed", "The installed content changed after this preview. Choose the file again.");
      return packs.install(fork.pack, fork.archive);
    },
    blueprint(packId: string, version: string) {
      const { pack, content } = blueprintPack(packId, version);
      return { pack: summarizePack(pack), blueprint: content.blueprint };
    },
    previewInstance(projectId: string, branchId: string, packId: string, version: string, scopeId: string, options: InstantiateOptions) {
      const { content } = blueprintPack(packId, version);
      const { state } = repository.readState(projectId, branchId);
      return guarded(() => instantiateBlueprint({ document: state, scopeId }, content.blueprint, options, randomUUID)).omitted;
    },
    instantiate(projectId: string, branchId: string, expectedVersion: number, packId: string, version: string, scopeId: string, options: InstantiateOptions) {
      const { pack, content } = blueprintPack(packId, version);
      return repository.transact(() => {
        const { state } = repository.readState(projectId, branchId);
        const { document } = guarded(() => instantiateBlueprint({ document: state, scopeId }, content.blueprint, options, randomUUID));
        repository.storeAssets(projectId, content.assets);
        return repository.working.replaceState(projectId, branchId, expectedVersion, document, `Add blueprint ${pack.manifest.name}`);
      });
    },
    instantiateProject(packId: string, version: string, name: string, options: InstantiateOptions) {
      const { pack, content } = blueprintPack(packId, version);
      return repository.transact(() => {
        const { document } = guarded(() => instantiateBlueprint(undefined, content.blueprint, options, randomUUID));
        return repository.insertImported({ name, description: pack.manifest.description, document, assets: content.assets });
      });
    },
  };
}
