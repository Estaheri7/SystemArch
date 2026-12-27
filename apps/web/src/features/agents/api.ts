import { branchListSchema } from "@systemarch/local-http";
import {
  activitySchema, agentAdminPath, agentOverviewSchema, agentSetupListSchema, agentSetupSchema, branchVersionSchema, grantSchema, newGrantSchema, proposalListSchema, proposalPageSchema, proposalSchema,
} from "@systemarch/local-http/agent";
import type { CreateGrant, ProposalState, SetupAgent } from "@systemarch/local-http/agent";
import { branchPath, projectPath, request } from "../projects/api.js";

const post = (body?: object) => ({ method: "POST" as const, ...(body && { body }) });
const search = (values: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(values).flatMap(([key, value]) => value === undefined || value === "" ? [] : [[key, String(value)]])).toString();

export type Decision = "approve" | "deny" | "approve-and-apply";
export const readAgents = (signal?: AbortSignal) => request(agentAdminPath, agentOverviewSchema, signal);
export const setAgentsEnabled = (enabled: boolean) => request(agentAdminPath, agentOverviewSchema, undefined, { method: "PATCH", body: { enabled } });
export const readAgentSetups = (signal?: AbortSignal) => request(`${agentAdminPath}/setup`, agentSetupListSchema, signal);
export const connectAgent = (agent: SetupAgent, projects: boolean) => request(`${agentAdminPath}/setup/${agent}`, agentSetupSchema, undefined, post({ projects }));
export const disconnectAgent = (agent: SetupAgent) => request(`${agentAdminPath}/setup/${agent}/remove`, agentSetupSchema, undefined, post());
export const createGrant = (grant: CreateGrant) => request(`${agentAdminPath}/grants`, newGrantSchema, undefined, post(grant));
export const rotateGrant = (id: string) => request(`${agentAdminPath}/grants/${id}/rotate`, newGrantSchema, undefined, post());
export const revokeGrant = (id: string) => request(`${agentAdminPath}/grants/${id}/revoke`, grantSchema, undefined, post());
export const listProposals = (filter: { branchId?: string | undefined; state?: ProposalState | "open" | undefined; offset?: number }, signal?: AbortSignal) =>
  request(`${agentAdminPath}/proposals?${search(filter)}`, proposalListSchema, signal);
export const readProposal = (id: string, offset: number, signal?: AbortSignal) => request(`${agentAdminPath}/proposals/${id}?offset=${offset}`, proposalPageSchema, signal);
export const decideProposal = (id: string, decision: Decision, digest: string) =>
  request(`${agentAdminPath}/proposals/${id}/decision`, proposalSchema, undefined, post({ decision, digest }));
export const readActivity = (filter: { grantId?: string; branchId?: string; outcome?: string; before?: number }, signal?: AbortSignal) =>
  request(`${agentAdminPath}/activity?${search(filter)}`, activitySchema, signal);
export const readBranches = (projectId: string, signal: AbortSignal) => request(`${projectPath(projectId)}/branches`, branchListSchema, signal);
export const readBranchVersion = (projectId: string, branchId: string, signal: AbortSignal) =>
  request(`${branchPath(projectId, branchId)}/version`, branchVersionSchema, signal);
