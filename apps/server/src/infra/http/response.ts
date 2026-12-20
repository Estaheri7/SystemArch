import type { ApiErrorResponse } from "@systemarch/local-http";
import type { FastifyReply } from "fastify";

export function sendError(reply: FastifyReply, status: number, code: string, message: string) {
  const body: ApiErrorResponse = { error: { code, message } };
  return reply.code(status).send(body);
}
