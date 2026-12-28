import { archiveMime, createImportSchema, folderImportSchema, folderImportsPath, importParams, importsPath } from "@systemarch/local-http";
import type { FastifyInstance } from "fastify";
import { ProjectProblem } from "../../infra/db/project-problem.js";
import { sendError } from "../../infra/http/response.js";
import { downloadLimit } from "./github.js";
import { parse } from "../projects/routes.js";
import type { ImportService } from "./service.js";

/** For the person in the web app. The local boundary refuses agent tokens and other origins here. */
export function registerImports(app: FastifyInstance, service: ImportService | undefined) {
  app.register((routes, _options, done) => {
    routes.setErrorHandler((error, _request, reply) => {
      if (error instanceof ProjectProblem) return sendError(reply, error.status, error.code, error.message);
      if (error instanceof Error && "statusCode" in error && typeof error.statusCode === "number" && error.statusCode < 500) throw error;
      return sendError(reply, 500, "import_failed", "The import could not be completed. Check the SystemArch window, then try again.");
    });
    const use = () => {
      if (!service) throw new ProjectProblem(503, "storage_unavailable", "Local storage is unavailable.");
      return service;
    };
    const large = { bodyLimit: downloadLimit };
    if (!routes.hasContentTypeParser(archiveMime)) routes.addContentTypeParser(archiveMime, { parseAs: "buffer", ...large }, (_request, body, parsed) => parsed(null, body));
    routes.get(importsPath, async () => use().list());
    routes.post(importsPath, async (request, reply) => reply.code(201).send(await use().create(parse(createImportSchema, request.body))));
    routes.post(folderImportsPath, large, async (request, reply) => {
      if (!Buffer.isBuffer(request.body)) throw new ProjectProblem(400, "invalid_request", "Send the folder as a ZIP archive.");
      return reply.code(201).send(await use().createFolder(request.body, parse(folderImportSchema, request.query)));
    });
    for (const decision of ["keep", "discard"] as const) {
      routes.post(`${importsPath}/:id/${decision}`, async (request) => use().decide(parse(importParams, request.params).id, decision));
    }
    done();
  });
}
