import {
  applyMergeSchema, branchParamsSchema, createBranchSchema, mergeRequestSchema, projectParamsSchema,
  restoreRevisionSchema, revisionParamsSchema, saveRevisionSchema,
} from "@systemarch/local-http";
import type { FastifyInstance } from "fastify";
import type { ProjectRepository } from "../../infra/db/projects.js";
import { parse } from "./routes.js";

export function registerRevisions(routes: FastifyInstance, one: string, store: () => ProjectRepository) {
  routes.get(`${one}/revisions`, async (request) => {
    const { pid } = parse(projectParamsSchema, request.params);
    store().get(pid);
    return store().revisions.list(pid);
  });
  routes.get(`${one}/revisions/:rid`, async (request) => {
    const { pid, rid } = parse(revisionParamsSchema, request.params);
    return store().revisions.read(pid, rid);
  });
  routes.post(`${one}/branches/:bid/revisions`, async (request, reply) => {
    const { pid, bid } = parse(branchParamsSchema, request.params);
    const input = parse(saveRevisionSchema, request.body);
    return reply.code(201).send(store().revisions.save(pid, bid, input.expectedWorkingVersion, input.label, input.note));
  });
  routes.post(`${one}/branches/:bid/restore`, async (request) => {
    const { pid, bid } = parse(branchParamsSchema, request.params);
    const input = parse(restoreRevisionSchema, request.body);
    return store().revisions.restore(pid, bid, input.expectedWorkingVersion, input.revisionId);
  });
  routes.post(`${one}/branches`, async (request, reply) => {
    const { pid } = parse(projectParamsSchema, request.params);
    const input = parse(createBranchSchema, request.body);
    const id = store().revisions.fork(pid, input.name, input.revisionId);
    return reply.code(201).send(store().branches(pid).find((branch) => branch.id === id));
  });
  const large = { bodyLimit: 20 * 1024 * 1024 };
  routes.post(`${one}/merge-preview`, large, async (request) => {
    const { pid } = parse(projectParamsSchema, request.params);
    return store().revisions.previewMerge(pid, parse(mergeRequestSchema, request.body));
  });
  routes.post(`${one}/merge`, large, async (request) => {
    const { pid } = parse(projectParamsSchema, request.params);
    const { fingerprint, label, note, ...merge } = parse(applyMergeSchema, request.body);
    return store().revisions.merge(pid, merge, fingerprint, label, note);
  });
}
