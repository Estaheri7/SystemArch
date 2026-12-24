import { runDetailSchema, runListSchema, runTraceSchema } from "@systemarch/local-http";
import type { StartRun } from "@systemarch/local-http";
import { projectPath, request } from "../projects/api.js";

const runsPath = (projectId: string) => `${projectPath(projectId)}/runs`;
export const readRuns = (projectId: string, signal?: AbortSignal) => request(runsPath(projectId), runListSchema, signal);
export const readRun = (projectId: string, id: string, signal?: AbortSignal) => request(`${runsPath(projectId)}/${id}`, runDetailSchema, signal);
export const readTrace = (projectId: string, id: string, signal?: AbortSignal) => request(`${runsPath(projectId)}/${id}/trace`, runTraceSchema, signal);
export const startRun = (projectId: string, body: StartRun) => request(runsPath(projectId), runListSchema, undefined, { method: "POST", body });
export const cancelRun = (projectId: string, id: string) => request(`${runsPath(projectId)}/${id}/cancel`, runDetailSchema, undefined, { method: "POST" });
export const deleteRun = (projectId: string, id: string) => request(`${runsPath(projectId)}/${id}`, runListSchema, undefined, { method: "DELETE" });
