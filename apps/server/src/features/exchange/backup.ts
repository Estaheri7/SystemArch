import { createHash } from "node:crypto";
import { backupLimits, safeFilename } from "@systemarch/interchange";
import { archiveMime, backupPreviewPath, backupRestorePath, backupRestoreQuerySchema, projectParamsSchema } from "@systemarch/local-http";
import type { BackupPreview } from "@systemarch/local-http";
import type { FastifyInstance } from "fastify";
import { ProjectProblem } from "../../infra/db/project-problem.js";
import { parse } from "../projects/routes.js";
import type { Storage } from "./exchange.js";
import { sendFile, uploaded } from "./routes.js";

export function registerBackup(routes: FastifyInstance, one: string, { repository, backups }: Storage) {
  const limit = { bodyLimit: backupLimits.compressedBytes }, digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  routes.get(`${one}/backup`, (request, reply) => {
    const { bytes, name } = backups.create(parse(projectParamsSchema, request.params).pid);
    return sendFile(reply, `${safeFilename(name)}.backup.systemarch`, archiveMime, bytes);
  });
  routes.post(backupPreviewPath, limit, async (request): Promise<BackupPreview> => {
    const bytes = uploaded(request), backup = backups.open(bytes);
    return {
      fingerprint: digest(bytes), projectId: backup.project.id, name: backup.project.name, createdByVersion: backup.createdByVersion, projectExists: repository.exists(backup.project.id),
      branches: backup.branches.map(({ name }) => name), revisions: backup.revisions.length, runs: backup.runs.length, images: backup.assets.size, packs: backup.packs.length,
    };
  });
  routes.post(backupRestorePath, limit, async (request, reply) => {
    const { fingerprint, mode, preferences } = parse(backupRestoreQuerySchema, request.query), bytes = uploaded(request);
    if (digest(bytes) !== fingerprint) throw new ProjectProblem(409, "preview_changed", "This file differs from the previewed one. Preview it again.");
    return reply.code(201).send(backups.restore(backups.open(bytes), mode === "copy", preferences));
  });
}
