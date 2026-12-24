import { createHash } from "node:crypto";
import type { ArchitectureDocument, DefinitionPin } from "@systemarch/domain";
import { calmNodeTypes, exportExternal, importExternal } from "@systemarch/interchange";
import { branchParamsSchema, interopApplySchema, interopExportQuerySchema, interopImportSchema, maxInteropBody } from "@systemarch/local-http";
import type { InteropFile, InteropImport, InteropPreview } from "@systemarch/local-http";
import type { FastifyInstance } from "fastify";
import { ProjectProblem } from "../../infra/db/project-problem.js";
import { parse } from "../projects/routes.js";
import type { Storage } from "./exchange.js";

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

/** IDs follow from the branch, its version and the file, so applying gives exactly the previewed IDs. */
function stableIds(seed: string) {
  let count = 0;
  return () => {
    const hex = digest(`${seed}:${count++}`);
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  };
}

export function registerInterop(routes: FastifyInstance, one: string, { repository, catalog }: Storage) {
  function read(projectId: string, branchId: string, { format, text, options, expectedWorkingVersion }: InteropImport) {
    const { state, workingVersion } = repository.readState(projectId, branchId);
    if (workingVersion !== expectedWorkingVersion) throw new ProjectProblem(409, "working_version_conflict", "The branch changed. Preview the import again.");
    const available = catalog.list();
    const resolve = (id: string) => pinned(state, id) ?? available.filter(({ definition }) => definition.id === id).at(-1);
    const outcome = importExternal(state, format, text, options, { newId: stableIds(`${branchId}:${workingVersion}:${digest(text)}`), now: Date.now(), resolve });
    return { outcome, fingerprint: digest(JSON.stringify([branchId, workingVersion, format, options, digest(text)])) };
  }
  const limit = { bodyLimit: maxInteropBody };
  routes.post(`${one}/branches/:bid/interop/preview`, limit, async (request): Promise<InteropPreview> => {
    const { pid, bid } = parse(branchParamsSchema, request.params), input = parse(interopImportSchema, request.body);
    const { outcome: { title, format, mapping, diagnostics }, fingerprint } = read(pid, bid, input);
    return { fingerprint, title, format, mapping, diagnostics, nodes: input.format === "calm" ? calmNodeTypes(input.text) : [] };
  });
  routes.post(`${one}/branches/:bid/interop/import`, limit, async (request) => {
    const { pid, bid } = parse(branchParamsSchema, request.params), { fingerprint: expected, ...input } = parse(interopApplySchema, request.body);
    return repository.transact(() => {
      const { outcome, fingerprint } = read(pid, bid, input);
      if (fingerprint !== expected) throw new ProjectProblem(409, "preview_changed", "The file or its mapping changed. Preview it again.");
      return repository.working.replaceState(pid, bid, input.expectedWorkingVersion, outcome.document, `Import ${outcome.format}: ${outcome.title}`.slice(0, 256));
    });
  });
  routes.get(`${one}/branches/:bid/interop/export`, async (request): Promise<InteropFile> => {
    const { pid, bid } = parse(branchParamsSchema, request.params), { format, id } = parse(interopExportQuerySchema, request.query);
    return exportExternal(repository.readState(pid, bid).state, format, id);
  });
}

const pinned = (document: ArchitectureDocument, id: string): DefinitionPin | undefined =>
  (document.semantic.definitions ?? []).filter(({ definition }) => definition.id === id).at(-1);
