import { randomBytes, timingSafeEqual } from "node:crypto";
import { sessionHeader } from "@systemarch/local-http";
import { localResponseHeaders } from "@systemarch/local-http/config";
import type { FastifyInstance } from "fastify";
import { sendError } from "./response.js";

export function registerLocalBoundary(app: FastifyInstance, host: string, origin: string) {
  const token = randomBytes(32).toString("hex");
  const sessionBytes = Buffer.from(token);
  const headers = localResponseHeaders();

  app.addHook("onRequest", async (request, reply) => {
    reply.headers(headers);

    if (request.headers.host !== host) {
      return sendError(reply, 403, "untrusted_host", "Use the configured loopback address.");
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
