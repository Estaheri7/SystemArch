import { branchListSchema, branchStateSchema, mergePreviewSchema, revisionListSchema, revisionSchema } from "@systemarch/local-http";
import type { MergeRequest } from "@systemarch/local-http";
import { branchPath, projectPath, request } from "../projects/api.js";

const post = (body: object) => ({ method: "POST" as const, body });

export function readHistory(projectId: string, signal?: AbortSignal) {
  return Promise.all([
    request(`${projectPath(projectId)}/revisions`, revisionListSchema, signal),
    request(`${projectPath(projectId)}/branches`, branchListSchema, signal),
  ]);
}

export function saveRevision(projectId: string, branchId: string, expectedWorkingVersion: number, label: string, note: string) {
  return request(`${branchPath(projectId, branchId)}/revisions`, revisionSchema, undefined, post({ expectedWorkingVersion, label, note }));
}

export function restoreRevision(projectId: string, branchId: string, expectedWorkingVersion: number, revisionId: string) {
  return request(`${branchPath(projectId, branchId)}/restore`, branchStateSchema, undefined, post({ expectedWorkingVersion, revisionId }));
}

export function createBranch(projectId: string, name: string, revisionId: string) {
  return request(`${projectPath(projectId)}/branches`, branchListSchema.element, undefined, post({ name, revisionId }));
}

export function previewMerge(projectId: string, merge: MergeRequest) {
  return request(`${projectPath(projectId)}/merge-preview`, mergePreviewSchema, undefined, post(merge));
}

export function applyMerge(projectId: string, merge: MergeRequest, fingerprint: string, label: string) {
  return request(`${projectPath(projectId)}/merge`, branchStateSchema, undefined, post({ ...merge, fingerprint, label }));
}
