import { projectParamsSchema, runParamsSchema, startRunSchema } from "@systemarch/local-http";
import type { FastifyInstance } from "fastify";
import type { openStorage } from "../../infra/db/storage.js";
import { parse } from "../projects/routes.js";
import { registerSample } from "../sample/routes.js";
import { simulationRunner } from "./runner.js";

export function registerSimulation(routes: FastifyInstance, one: string, storage: Awaited<ReturnType<typeof openStorage>>) {
  const { repository, runs } = storage;
  const runner = simulationRunner(repository, runs);
  // Child plugins close before the root closes the database.
  routes.addHook("onClose", async () => { runner.close(); });
  registerSample(routes, storage, runner);
  routes.get(`${one}/runs`, async (request) => {
    const { pid } = parse(projectParamsSchema, request.params);
    repository.get(pid);
    return runs.list(pid);
  });
  routes.post(`${one}/runs`, async (request, reply) =>
    reply.code(202).send(runner.start(parse(projectParamsSchema, request.params).pid, parse(startRunSchema, request.body))));
  routes.get(`${one}/runs/:run`, async (request) => {
    const { pid, run } = parse(runParamsSchema, request.params);
    return runs.read(pid, run);
  });
  routes.get(`${one}/runs/:run/trace`, async (request) => {
    const { pid, run } = parse(runParamsSchema, request.params);
    return runs.trace(pid, run);
  });
  routes.post(`${one}/runs/:run/cancel`, async (request) => {
    const { pid, run } = parse(runParamsSchema, request.params);
    return runner.cancel(pid, run);
  });
  routes.delete(`${one}/runs/:run`, async (request) => {
    const { pid, run } = parse(runParamsSchema, request.params);
    runs.remove(pid, run);
    return runs.list(pid);
  });
}
