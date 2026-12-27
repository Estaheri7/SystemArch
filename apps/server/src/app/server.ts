import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { catalogPath } from "@systemarch/catalog";
import fastifyStatic from "@fastify/static";
import {
  healthPath,
  healthResponse,
  sessionPath,
  sessionResponse,
} from "@systemarch/local-http";
import type { HealthResponse, SessionResponse } from "@systemarch/local-http";
import Fastify from "fastify";
import { registerAgents } from "../features/agents/routes.js";
import type { Fetcher } from "../features/imports/github.js";
import { registerProjects } from "../features/projects/routes.js";
import { LimitsProblem } from "../infra/db/limits.js";
import { openStorage } from "../infra/db/storage.js";
import { registerLocalBoundary } from "../infra/http/local-boundary.js";
import { ProjectProblem } from "../infra/db/project-problem.js";
import { sendError } from "../infra/http/response.js";

interface ServerOptions {
  host: string;
  origin: string;
  version: string;
  webDist?: string;
  workspaceRoot: string;
  dataDirectory?: string;
  /** Replaces the network for the GitHub import. Tests use it, so that they never leave the computer. */
  fetcher?: Fetcher | undefined;
  /** Replaces the user's home folder, where the agents keep their settings. Tests use it, so that they never touch the real ones. */
  agentHome?: string | undefined;
}

export async function createServer({ host, origin, version, webDist, workspaceRoot, dataDirectory, fetcher, agentHome }: ServerOptions) {
  // Avoid logging request headers or session responses.
  const app = Fastify({ logger: false, trustProxy: false, bodyLimit: 1024 * 1024 });
  const token = registerLocalBoundary(app, host, origin);
  const health = healthResponse.parse({ status: "ok", version });
  const session = sessionResponse.parse({ token });

  app.get<{ Reply: HealthResponse }>(healthPath, () => health);
  app.get<{ Reply: SessionResponse }>(sessionPath, () => session);

  app.setErrorHandler((error, _request, reply) => {
    const status = error instanceof Error && "statusCode" in error && typeof error.statusCode === "number"
      ? error.statusCode
      : 500;
    if (status === 413) return sendError(reply, status, "body_too_large", "The request body is too large.");
    if (status === 404) return sendError(reply, status, "not_found", "No resource matched this request.");
    if (status >= 400 && status < 500) {
      return sendError(reply, status, "invalid_request", "The request could not be accepted.");
    }
    return sendError(reply, 500, "internal_error", "The local server could not complete the request.");
  });

  let shell: Buffer | undefined;
  if (webDist !== undefined) {
    shell = await readFile(join(webDist, "index.html")).catch(() => {
      throw new Error("The web build is unavailable. Run npm run build before npm start.");
    });
    app.register(fastifyStatic, {
      root: join(webDist, "assets"),
      prefix: "/assets/",
      decorateReply: false,
      dotfiles: "deny",
      index: false,
      cacheControl: false,
    });
    const index = shell;
    app.get("/", (_request, reply) => reply.type("text/html; charset=utf-8").send(index));
  }

  app.setNotFoundHandler((request, reply) => {
    const pathname = request.url.split("?", 1)[0] ?? "";
    const isApiOrAsset = /^\/(?:api|assets)(?:\/|$)/.test(pathname);
    if (
      shell !== undefined && (request.method === "GET" || request.method === "HEAD") &&
      !isApiOrAsset && !extname(pathname) && request.headers.accept?.includes("text/html")
    ) {
      return reply.type("text/html; charset=utf-8").send(shell);
    }
    return sendError(reply, 404, "not_found", "No resource matched this request.");
  });

  const storage = await openStorage(workspaceRoot, dataDirectory, version).catch((error: unknown) => {
    if (error instanceof LimitsProblem) throw error;
    console.error("SystemArch local storage is unavailable. Check the SQLite installation, data directory, and database version. Existing data was preserved.");
    return undefined;
  });
  if (storage) app.addHook("onClose", async () => { storage.close(); });
  registerProjects(app, storage);
  registerAgents(app, storage, { host, workspaceRoot, fetcher, agentHome });
  app.get(catalogPath, (_request, reply) => {
    if (!storage) return sendError(reply, 503, "storage_unavailable", "Local catalog storage is unavailable.");
    return storage.catalog.list();
  });
  app.post(catalogPath,(request,reply)=>{
    if(!storage)return sendError(reply,503,"storage_unavailable","Local catalog storage is unavailable.");
    try{return reply.code(201).send(storage.catalog.save(request.body));}
    catch(error){if(error instanceof ProjectProblem)return sendError(reply,error.status,error.code,error.message);throw error;}
  });
  return app;
}
