import { samplePath } from "@systemarch/local-http";
import type { FastifyInstance } from "fastify";
import type { openStorage } from "../../infra/db/storage.js";
import type { simulationRunner } from "../simulation/runner.js";
import { openSample } from "./sample.js";

/** A new installation starts with the sample project. An existing one gets it on request. */
export function registerSample(routes: FastifyInstance, storage: Awaited<ReturnType<typeof openStorage>>, runner: ReturnType<typeof simulationRunner>) {
  routes.post(samplePath, async (_request, reply) => reply.code(201).send(openSample(storage, runner)));
  if (!storage.created) return;
  try { openSample(storage, runner); } catch (error) {
    // The app works without it, and the start page can try again.
    console.error(`The sample project could not be prepared. ${error instanceof Error ? error.message : ""}`);
  }
}
