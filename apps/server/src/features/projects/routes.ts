import { assetMimeTypes } from "@systemarch/domain";
import { engineeringBlockers } from "@systemarch/domain";
import { branchCommandSchema, portRelationships, mappingParents } from "@systemarch/domain";
import {
  branchParamsSchema,
  createProjectSchema,
  duplicateProjectSchema,
  metadataVersionSchema,
  preferencesPath,
  preferencesSchema,
  projectParamsSchema,
  portDeletePreviewInput,
  scopeDeletePreviewInput,
  projectsPath,
  updateProjectSchema,
} from "@systemarch/local-http";
import type { FastifyInstance } from "fastify";
import { ProjectProblem } from "../../infra/db/project-problem.js";
import type { openStorage } from "../../infra/db/storage.js";
import { InterchangeError } from "@systemarch/interchange";
import { registerSimulation } from "../simulation/routes.js";
import { registerExchange } from "../exchange/routes.js";
import { registerBackup } from "../exchange/backup.js";
import { registerInterop } from "../exchange/interop.js";
import { sendError } from "../../infra/http/response.js";
import { registerRevisions } from "./revision-routes.js";

export function parse<T>(schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } }, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ProjectProblem(400, "invalid_request", "Check the project name, identifiers, and request fields.");
  }
  return result.data;
}

type Storage = Awaited<ReturnType<typeof openStorage>>;

export function registerProjects(app: FastifyInstance, storage: Storage | undefined) {
  const repository = storage?.repository;
  function store() {
    if (!repository) {
      throw new ProjectProblem(
        503, "storage_unavailable",
        "Local storage is unavailable. Check the configured data directory and restart the API.",
      );
    }
    return repository;
  }

  app.register((routes, _options, done) => {
    routes.setErrorHandler((error, _request, reply) => {
      if (error instanceof InterchangeError) return sendError(reply, 422, error.code, error.message);
      if (error instanceof ProjectProblem) return sendError(reply, error.status, error.code, error.message);
      if (error instanceof Error && "statusCode" in error && typeof error.statusCode === "number" &&
        error.statusCode >= 400 && error.statusCode < 500) {
        throw error;
      }
      if (error instanceof Error && "code" in error && typeof error.code === "string" && error.code.startsWith("SQLITE_BUSY")) {
        return sendError(reply, 503, "storage_busy", "Local storage is busy. Wait a moment, then retry.");
      }
      return sendError(reply, 500, "storage_error", "Local storage could not complete the request. Check that the database is accessible and retry.");
    });

    const one = `${projectsPath}/:pid`;
    routes.addContentTypeParser([...assetMimeTypes],{parseAs:"buffer",bodyLimit:10*1024*1024},(_req,body,done)=>done(null,body));
    routes.get(`${one}/assets`,request=>store().assets.list(parse(projectParamsSchema,request.params).pid));
    routes.post(`${one}/assets`,{bodyLimit:10*1024*1024},(request,reply)=>{
      const {pid}=parse(projectParamsSchema,request.params);
      if(!Buffer.isBuffer(request.body))throw new ProjectProblem(415,"invalid_image","Upload a PNG, JPEG or WebP image.");
      return reply.code(201).send(store().assets.put(pid,request.headers["content-type"]??"",request.body));
    });
    routes.get<{Params:{pid:string;hash:string}}>(`${one}/assets/:hash`,(request,reply)=>{
      const {pid,hash}=request.params;
      const image=store().assets.get(pid,hash);
      return reply.type(image.mime).header("Content-Disposition","inline").send(image.bytes);
    });
    routes.delete<{Params:{pid:string;hash:string}}>(`${one}/assets/:hash`,(request,reply)=>{
      store().assets.release(request.params.pid,request.params.hash);
      return reply.code(204).send();
    });
    routes.get(projectsPath, async () => store().list());
    routes.post(projectsPath, async (request, reply) => {
      const input = parse(createProjectSchema, request.body);
      const project = store().create(input.name, input.description ?? "");
      return reply.code(201).send(project);
    });
    routes.get(one, async (request) => store().get(parse(projectParamsSchema, request.params).pid));
    routes.patch(one, async (request) => {
      const { pid } = parse(projectParamsSchema, request.params);
      const input = parse(updateProjectSchema, request.body);
      return store().change(pid, input.expectedMetaVersion, { name: input.name, ...(input.description !== undefined && { description: input.description }) });
    });
    routes.post(`${one}/duplicate`, async (request, reply) => {
      const { pid } = parse(projectParamsSchema, request.params);
      const input = parse(duplicateProjectSchema, request.body);
      return reply.code(201).send(store().duplicate(pid, input.expectedMetaVersion, input.name));
    });
    for (const [action, archived] of [["archive", true], ["unarchive", false]] as const) {
      routes.post(`${one}/${action}`, async (request) => {
        const { pid } = parse(projectParamsSchema, request.params);
        const input = parse(metadataVersionSchema, request.body);
        return store().change(pid, input.expectedMetaVersion, { archived });
      });
    }
    routes.get(`${one}/branches`, async (request) =>
      store().branches(parse(projectParamsSchema, request.params).pid));
    routes.get(`${one}/branches/:bid/state`, async (request) => {
      const { pid, bid } = parse(branchParamsSchema, request.params);
      return store().readState(pid, bid);
    });
    // A small answer for open pages that wait for edits made elsewhere.
    routes.get(`${one}/branches/:bid/version`, async (request) => {
      const { pid, bid } = parse(branchParamsSchema, request.params);
      return { workingVersion: store().working.version(pid, bid) };
    });
    routes.post(`${one}/branches/:bid/scope-delete-preview`, async (request) => {
      const { pid, bid } = parse(branchParamsSchema, request.params);
      const { id } = parse(scopeDeletePreviewInput, request.body);
      return store().scopeDeletionPreview(pid, bid, id);
    });
    routes.post(`${one}/branches/:bid/port-delete-preview`, async (request) => {
      const { pid, bid } = parse(branchParamsSchema, request.params);
      const { id } = parse(portDeletePreviewInput, request.body);
      const { state, workingVersion } = store().readState(pid, bid);
      if (!state.semantic.interfaces?.[id]) throw new ProjectProblem(404, "interface_not_found", "This port no longer exists.");
      return { workingVersion, engineeringReferences:engineeringBlockers(state,[{kind:"interface",id},...portRelationships(state,id).map(e=>({kind:"relationship" as const,id:e.id}))]), relationships: portRelationships(state, id), mappingParents: mappingParents(state,id).map(({id,name,ownerComponentId})=>({id,name,ownerComponentId})) };
    });
    routes.post(`${one}/branches/:bid/commands`, { bodyLimit: 20 * 1024 * 1024 }, async (request) => {
      const { pid, bid } = parse(branchParamsSchema, request.params);
      return store().executeCommand(pid, bid, parse(branchCommandSchema, request.body));
    });
    registerRevisions(routes, one, store);
    if (storage) {
      registerExchange(routes, one, storage);
      registerInterop(routes, one, storage);
      registerBackup(routes, one, storage);
      registerSimulation(routes, one, storage);
    }
    routes.get(preferencesPath, async () => store().getPreferences());
    routes.patch(preferencesPath, async (request) => store().setPreferences(parse(preferencesSchema, request.body)));
    done();
  });
}
