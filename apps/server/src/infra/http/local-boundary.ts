import { randomBytes, timingSafeEqual } from "node:crypto";
import { sessionHeader } from "@systemarch/local-http";
import { localResponseHeaders } from "@systemarch/local-http/config";
import type { FastifyInstance } from "fastify";
import { sendError } from "./response.js";

declare module "fastify" {
  interface FastifyContextConfig {
    /** A route for external agents. It takes a bearer token and never a browser request. */
    agent?: boolean;
  }
}

const loopbackAddresses = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export function registerLocalBoundary(app: FastifyInstance, host: string, origin: string) {
  const token = randomBytes(32).toString("hex");
  const sessionBytes = Buffer.from(token);
  const headers = localResponseHeaders();

  app.addHook("onRequest", async (request, reply) => {
    reply.headers(headers);

    if (request.headers.host !== host) {
      return sendError(reply, 403, request.routeOptions.config.agent ? "not_allowed" : "untrusted_host", "Use the configured loopback address.");
    }

    if (request.routeOptions.config.agent) {
      const { remoteAddress, localAddress } = request.raw.socket;
      if (!loopbackAddresses.has(remoteAddress ?? "") || !loopbackAddresses.has(localAddress ?? "")) {
        return sendError(reply, 403, "not_allowed", "Agents can connect from this computer only.");
      }
      // Browsers always identify a cross-site or scripted request with one of these headers. So does Node's fetch;
      // the adapter uses the plain HTTP client.
      if (request.headers.origin !== undefined || Object.keys(request.headers).some((name) => name.startsWith("sec-fetch-"))) {
        return sendError(reply, 403, "not_allowed", "Web pages cannot use the agent interface.");
      }
      return;
    }
    if (request.headers.authorization !== undefined) {
      return sendError(reply, 403, "not_allowed", "Agent credentials work with the agent interface only.");
    }

    const requestOrigin = request.headers.origin;
    const fetchSite = request.headers["sec-fetch-site"];
    if (
      (requestOrigin !== undefined && requestOrigin !== origin) ||
      (fetchSite !== undefined && fetchSite !== "same-origin" && fetchSite !== "none")
    ) {
      return sendError(reply, 403, "untrusted_origin", "Open SystemArch from its loopback web address.");
    }

    // GET and HEAD are read-only. Previews and job starts use POST.
    if (request.method === "GET" || request.method === "HEAD") return;

    if (requestOrigin !== origin) {
      return sendError(reply, 403, "untrusted_origin", "This request needs the SystemArch web origin.");
    }

    const submitted = request.headers[sessionHeader];
    const submittedBytes = Buffer.from(typeof submitted === "string" ? submitted : "");
    if (submittedBytes.length !== sessionBytes.length || !timingSafeEqual(submittedBytes, sessionBytes)) {
      return sendError(reply, 403, "invalid_session", "Refresh the local session and try again.");
    }
  });

  return token;
}
