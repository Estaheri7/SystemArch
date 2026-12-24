import { blueprintSelectionSchema } from "@systemarch/domain";
import { archiveLimits } from "@systemarch/interchange";
import {
  archiveMime, branchParamsSchema, buildPackSchema, exportQuerySchema, importPath, importPreviewPath, importQuerySchema, instantiateProjectSchema,
  instantiateSchema, packImportQuerySchema, packParamsSchema, packsPath, visualsPath,
} from "@systemarch/local-http";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { ProjectProblem } from "../../infra/db/project-problem.js";
import { parse } from "../projects/routes.js";
import { exchange } from "./exchange.js";
import type { Storage } from "./exchange.js";

export function sendFile(reply: FastifyReply, filename: string, type: string, bytes: Uint8Array | string) {
  return reply.type(type).header("Content-Disposition", `attachment; filename="${filename.replace(/["\\\r\n]/g, "")}"`)
    .send(typeof bytes === "string" ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
}

export function uploaded(request: FastifyRequest) {
  if (!Buffer.isBuffer(request.body)) throw new ProjectProblem(415, "invalid_file", "Choose a SystemArch file.");
  return new Uint8Array(request.body);
}

export function registerExchange(routes: FastifyInstance, one: string, storage: Storage) {
  const service = exchange(storage, storage.version);
  const large = { bodyLimit: archiveLimits.compressedBytes };
  const fingerprint = (request: FastifyRequest) => parse(z.strictObject({ fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }), request.query).fingerprint;
  routes.addContentTypeParser(archiveMime, { parseAs: "buffer", ...large }, (_request, body, done) => done(null, body));

  routes.get(`${one}/branches/:bid/export`, (request, reply) => {
    const { pid, bid } = parse(branchParamsSchema, request.params);
    const { layout, revision } = parse(exportQuerySchema, request.query);
    const { filename, bytes } = service.exportProject(pid, bid, layout, revision);
    return sendFile(reply, filename, archiveMime, bytes);
  });
  routes.post(importPreviewPath, large, async (request) => service.preview(uploaded(request)));
  routes.post(importPath, large, async (request, reply) => {
    const { fingerprint: expected, ...mode } = parse(importQuerySchema, request.query);
    return reply.code(201).send(service.importProject(uploaded(request), expected, mode));
  });

  routes.get(packsPath, async () => storage.packs.list());
  routes.post(packsPath, async (request, reply) => reply.code(201).send(service.createPack(parse(buildPackSchema, request.body))));
  routes.post(`${packsPath}/preview`, large, async (request) => service.previewPack(uploaded(request)));
  routes.post(`${packsPath}/import`, large, async (request, reply) => {
    const query = parse(packImportQuerySchema, request.query);
    return reply.code(201).send(service.importPack(uploaded(request), query.fingerprint, query.fork));
  });
  routes.post(`${packsPath}/example`, async (_request, reply) => reply.code(201).send(service.installExample()));
  const onePack = `${packsPath}/:namespace/:name/:version`;
  routes.get(`${onePack}/download`, (request, reply) => {
    const { namespace, name, version } = parse(packParamsSchema, request.params);
    return sendFile(reply, `${name}-${version}.systemarch-pack`, archiveMime, storage.packs.archive(`${namespace}/${name}`, version));
  });
  routes.get(`${onePack}/blueprint`, async (request) => {
    const { namespace, name, version } = parse(packParamsSchema, request.params);
    return service.blueprint(`${namespace}/${name}`, version);
  });
  routes.get(visualsPath, async () => storage.packs.visuals());
  routes.get(`${visualsPath}/icons/:hash`, (request, reply) => {
    const { hash } = parse(z.strictObject({ hash: z.string().regex(/^[a-f0-9]{64}$/) }), request.params);
    const { mime, bytes } = storage.packs.icon(hash);
    return reply.type(mime).send(bytes);
  });

  const captureSchema = z.strictObject({ expectedWorkingVersion: z.int().nonnegative(), selection: blueprintSelectionSchema });
  routes.post(`${one}/branches/:bid/blueprint-preview`, async (request) => {
    const { pid, bid } = parse(branchParamsSchema, request.params);
    const { expectedWorkingVersion, selection } = parse(captureSchema, request.body);
    return service.capture(pid, bid, expectedWorkingVersion, selection).blueprint;
  });
  for (const action of ["instantiate-preview", "instantiate"] as const) routes.post(`${one}/branches/:bid/${action}`, async (request) => {
    const { pid, bid } = parse(branchParamsSchema, request.params);
    const { packId, version, scopeId, expectedWorkingVersion, ...options } = parse(instantiateSchema, request.body);
    return action === "instantiate" ? service.instantiate(pid, bid, expectedWorkingVersion, packId, version, scopeId, options)
      : service.previewInstance(pid, bid, packId, version, scopeId, options);
  });
  routes.post(`${packsPath}/instantiate-project`, async (request, reply) => {
    const { packId, version, name, ...options } = parse(instantiateProjectSchema, request.body);
    return reply.code(201).send(service.instantiateProject(packId, version, name, options));
  });
}
