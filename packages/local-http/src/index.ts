import { z } from "zod";
export * from "./backup.js";
export * from "./imports.js";
export * from "./interop.js";
export * from "./projects.js";
export * from "./revisions.js";
export * from "./exchange.js";
export * from "./simulation.js";

export const healthPath = "/api/v1/health";
export const sessionPath = "/api/v1/session";
export const sessionHeader = "x-systemarch-session";

export const healthResponse = z.strictObject({
  status: z.literal("ok"),
  version: z.string().min(1).max(64),
});

export const sessionResponse = z.strictObject({
  token: z.string().regex(/^[a-f0-9]{64}$/),
});

export type HealthResponse = z.infer<typeof healthResponse>;
export type SessionResponse = z.infer<typeof sessionResponse>;

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
  };
}
