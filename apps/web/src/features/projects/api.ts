import { catalogPath, catalogSchema, catalogEntrySchema } from "@systemarch/catalog";
import { validateDocument } from "@systemarch/domain";
import type { BranchCommand } from "@systemarch/domain";
import {
  branchListSchema, branchStateSchema, commandResponseSchema, preferencesPath, preferencesSchema, projectListSchema,
  portDeletePreviewSchema, projectSchema, projectsPath, scopeDeletePreviewSchema, sessionHeader, sessionPath, sessionResponse,
} from "@systemarch/local-http";
import type { Preferences } from "@systemarch/local-http";

type ResponseSchema<T> = {
  safeParse(input: unknown): { success: true; data: T } | { success: false };
};

type Mutation = { method: "POST" | "PATCH"; body: object };

export class ProjectRequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

async function request<T>(
  path: string, schema: ResponseSchema<T>, signal?: AbortSignal, mutation?: Mutation,
): Promise<T> {
  const headers = new Headers({ Accept: "application/json" });
  if (mutation) {
    const { token } = await request(sessionPath, sessionResponse, signal);
    headers.set(sessionHeader, token);
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, {
    headers,
    mode: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal,
    method: mutation?.method,
    body: mutation ? JSON.stringify(mutation.body) : undefined,
  }).catch((error: unknown) => {
    if (signal?.aborted) throw error;
    throw new Error("Could not reach the local API. Start or restart it, then retry.");
  });
  const result: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    if (result && typeof result === "object" && "error" in result &&
      result.error && typeof result.error === "object" &&
      "message" in result.error && typeof result.error.message === "string") {
      const code = "code" in result.error && typeof result.error.code === "string" ? result.error.code : "request_failed";
      throw new ProjectRequestError(response.status, code, result.error.message);
    }
    throw new Error("The local API could not complete the request. Check the API connection and retry.");
  }
  const parsed = schema.safeParse(result);
  if (!parsed.success) throw new Error("The API returned an unexpected response. Check the running API version.");
  return parsed.data;
}

const projectPath = (id: string) => `${projectsPath}/${encodeURIComponent(id)}`;
const branchPath = (projectId: string, branchId: string) => `${projectPath(projectId)}/branches/${encodeURIComponent(branchId)}`;

export function listProjects(signal: AbortSignal) {
  return Promise.all([
    request(projectsPath, projectListSchema, signal),
    request(preferencesPath, preferencesSchema, signal),
  ]);
}

export async function openProject(id: string, signal: AbortSignal) {
  const path = projectPath(id);
  const [project, branches] = await Promise.all([
    request(path, projectSchema, signal),
    request(`${path}/branches`, branchListSchema, signal),
  ]);
  const branch = branches.find((candidate) => candidate.name === "main");
  if (!branch) throw new Error("This project has no main branch.");
  const working = await readBranch(id, branch.id, signal);
  return { project, branch, working };
}

export async function readBranch(projectId: string, branchId: string, signal: AbortSignal) {
  const working = await request(`${branchPath(projectId, branchId)}/state`, branchStateSchema, signal);
  const parsed = validateDocument(working.state);
  if (!parsed.ok) throw new Error("The project's saved model failed integrity validation.");
  return { ...working, state: parsed.document };
}

export async function executeBranchCommand(projectId: string, branchId: string, command: BranchCommand, signal: AbortSignal) {
  const response = await request(`${branchPath(projectId, branchId)}/commands`, commandResponseSchema, signal, {
    method: "POST", body: command,
  });
  if (response.commandId !== command.commandId || response.workingVersion !== command.expectedWorkingVersion + 1) {
    throw new Error("The local API did not confirm the requested edit.");
  }
  const parsed = validateDocument(response.state);
  if (!parsed.ok) throw new Error("The command response failed integrity validation.");
  return { ...response, state: parsed.document };
}

export function readProject(id: string) {
  return request(projectPath(id), projectSchema);
}

export function createProject(name: string) {
  return request(projectsPath, projectSchema, undefined, { method: "POST", body: { name } });
}

export function renameProject(id: string, expectedMetaVersion: number, name: string) {
  return request(projectPath(id), projectSchema, undefined, {
    method: "PATCH", body: { expectedMetaVersion, name },
  });
}

export function archiveProject(id: string, expectedMetaVersion: number, archived: boolean) {
  const action = archived ? "archive" : "unarchive";
  return request(`${projectPath(id)}/${action}`, projectSchema, undefined, {
    method: "POST", body: { expectedMetaVersion },
  });
}

export function duplicateProject(id: string, expectedMetaVersion: number, name: string) {
  return request(`${projectPath(id)}/duplicate`, projectSchema, undefined, {
    method: "POST", body: { expectedMetaVersion, name },
  });
}

export function savePreferences(preferences: Preferences) {
  return request(preferencesPath, preferencesSchema, undefined, { method: "PATCH", body: preferences });
}

export function projectPage(id: string) {
  return `/projects/${encodeURIComponent(id)}`;
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "The request failed. Try again.";
}

export function readCatalog(signal: AbortSignal) {
  return request(catalogPath, catalogSchema, signal);
}


export function previewPortDelete(projectId: string, branchId: string, id: string, signal: AbortSignal) {
  return request(`${branchPath(projectId, branchId)}/port-delete-preview`, portDeletePreviewSchema, signal, {
    method: "POST", body: { id },
  });
}


export function previewScopeDelete(projectId: string, branchId: string, id: string, signal: AbortSignal) {
  return request(`${branchPath(projectId, branchId)}/scope-delete-preview`, scopeDeletePreviewSchema, signal, {
    method: "POST", body: { id },
  });
}

export function saveDefinition(definition:object){
  return request(catalogPath,catalogEntrySchema,undefined,{method:"POST",body:definition});
}
