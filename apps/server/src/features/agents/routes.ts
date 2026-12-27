import {
  activityQuery, agentAdminPath, agentIdParams, agentPath, agentSettingsSchema, agentTools, connectAgentSchema, createGrantSchema, decisionSchema, proposalListQuery, proposalPageQuery, setupAgentParams,
} from "@systemarch/local-http/agent";
import type { FastifyInstance, FastifyReply } from "fastify";
import { ProjectProblem } from "../../infra/db/project-problem.js";
import type { openStorage } from "../../infra/db/storage.js";
import type { Fetcher } from "../imports/github.js";
import { registerImports } from "../imports/routes.js";
import { sendError } from "../../infra/http/response.js";
import { parse } from "../projects/routes.js";
import type { Caller } from "./policy.js";
import { AgentProblem, toAgentProblem } from "./problem.js";
import { agentService } from "./service.js";
import type { AgentService } from "./service.js";

declare module "fastify" {
  interface FastifyRequest { agentCaller?: Caller }
}

const sendProblem = (reply: FastifyReply, { status, body }: AgentProblem) => reply.code(status).type("application/json; charset=utf-8").send(JSON.stringify({ error: body }));

/** The gateway for external agents. The local boundary has already checked the address, the host and that no browser is asking. */
function registerGateway(app: FastifyInstance, service: AgentService | undefined) {
  app.register((routes, _options, done) => {
    routes.removeContentTypeParser("text/plain");
    routes.setErrorHandler((error, _request, reply) => {
      const status = error instanceof Error && "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : 500;
      if (error instanceof AgentProblem || status >= 500) return sendProblem(reply, toAgentProblem(error));
      return sendProblem(reply, status === 413 ? new AgentProblem("input_too_large", "The request is too large.", { hint: "Send a smaller batch." })
        : new AgentProblem("invalid_input", "Send one JSON object with content type application/json."));
    });
    // The token is checked before the body is read.
    routes.addHook("onRequest", async (request, reply) => {
      if (!service) return sendProblem(reply, new AgentProblem("unavailable", "SystemArch storage is not available.", { hint: "Check the SystemArch window for the reason." }));
      try {
        const caller = service.authenticate(request.headers.authorization), leave = service.enter(caller);
        request.agentCaller = caller;
        reply.raw.once("close", leave);
      } catch (error) { return sendProblem(reply, toAgentProblem(error)); }
    });
    for (const tool of agentTools) {
      routes.post(`${agentPath}/${tool.path}`, { bodyLimit: tool.path === "preview" ? 160 * 1024 : 32 * 1024, config: { agent: true } }, async (request, reply) => {
        // Let a pending disconnect arrive first, so an abandoned apply does not start.
        await new Promise((resolve) => { setImmediate(resolve); });
        const { status, body } = service!.call(request.agentCaller!, tool.path, request.body, Number(request.headers["content-length"] ?? 0), () => request.raw.socket.destroyed);
        return reply.code(status).type("application/json; charset=utf-8").send(body);
      });
    }
    done();
  });
}

/** Administration for the person using the web app. The boundary requires the app's own origin and session and refuses agent tokens. */
function registerAdministration(app: FastifyInstance, service: AgentService | undefined) {
  app.register((routes, _options, done) => {
    routes.setErrorHandler((error, _request, reply) => {
      if (error instanceof ProjectProblem) return sendError(reply, error.status, error.code, error.message);
      if (error instanceof AgentProblem) return sendError(reply, error.status === 401 ? 409 : error.status, error.body.code, error.message);
      if (error instanceof Error && "statusCode" in error && typeof error.statusCode === "number" && error.statusCode < 500) throw error;
      const problem = toAgentProblem(error);
      return sendError(reply, problem.status, problem.body.code, problem.message);
    });
    const use = () => {
      if (!service) throw new ProjectProblem(503, "storage_unavailable", "Local storage is unavailable.");
      return service;
    };
    routes.get(agentAdminPath, async () => use().overview());
    routes.patch(agentAdminPath, async (request) => use().setEnabled(parse(agentSettingsSchema, request.body).enabled));
    routes.get(`${agentAdminPath}/setup`, async () => use().setups());
    routes.post(`${agentAdminPath}/setup/:agent`, async (request) => use().connect(parse(setupAgentParams, request.params).agent, parse(connectAgentSchema, request.body).projects));
    routes.post(`${agentAdminPath}/setup/:agent/remove`, async (request) => use().disconnect(parse(setupAgentParams, request.params).agent));
    routes.post(`${agentAdminPath}/grants`, async (request, reply) => reply.code(201).send(use().createGrant(parse(createGrantSchema, request.body))));
    routes.post(`${agentAdminPath}/grants/:id/rotate`, async (request) => use().rotate(parse(agentIdParams, request.params).id));
    routes.post(`${agentAdminPath}/grants/:id/revoke`, async (request) => use().revoke(parse(agentIdParams, request.params).id));
    routes.get(`${agentAdminPath}/proposals`, async (request) => use().proposals.list(parse(proposalListQuery, request.query)));
    routes.get(`${agentAdminPath}/proposals/:id`, async (request) => use().proposals.page(parse(agentIdParams, request.params).id, parse(proposalPageQuery, request.query).offset));
    routes.post(`${agentAdminPath}/proposals/:id/decision`, async (request) => {
      const { decision, digest } = parse(decisionSchema, request.body);
      return use().decide(parse(agentIdParams, request.params).id, decision, digest);
    });
    routes.get(`${agentAdminPath}/activity`, async (request) => use().activity(parse(activityQuery, request.query)));
    done();
  });
}

export function registerAgents(app: FastifyInstance, storage: Awaited<ReturnType<typeof openStorage>> | undefined, options: { host: string; workspaceRoot: string; fetcher?: Fetcher | undefined; agentHome?: string | undefined }) {
  const service = storage && agentService(storage, options);
  registerGateway(app, service);
  registerAdministration(app, service);
  registerImports(app, service?.imports);
  return service;
}
