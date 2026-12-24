import { catalogPath, catalogSchema, catalogEntrySchema } from "@systemarch/catalog";
import { assetMetaSchema,validateDocument } from "@systemarch/domain";
import type { BranchCommand } from "@systemarch/domain";
import {
  branchListSchema, branchStateSchema, commandResponseSchema, preferencesPath, preferencesSchema, projectListSchema,
  portDeletePreviewSchema, projectSchema, projectsPath, revisionStateSchema, scopeDeletePreviewSchema, sessionHeader, sessionPath, sessionResponse,
} from "@systemarch/local-http";
import type { Preferences } from "@systemarch/local-http";

type ResponseSchema<T> = {
  safeParse(input: unknown): { success: true; data: T } | { success: false };
};

type Mutation = { method: "POST" | "PATCH" | "DELETE"; body?: object | Blob };

// Firefox sends Origin: null for same-origin writes that inherit no-referrer.
const mutationReferrerPolicy = "strict-origin";

export class ProjectRequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export async function request<T>(
  path: string, schema: ResponseSchema<T>, signal?: AbortSignal, mutation?: Mutation,
): Promise<T> {
  const headers = new Headers({ Accept: "application/json" });
  if (mutation) {
    const { token } = await request(sessionPath, sessionResponse, signal);
    headers.set(sessionHeader, token);
    if (mutation.body) headers.set("Content-Type", mutation.body instanceof Blob ? mutation.body.type : "application/json");
  }

  const response = await fetch(path, {
    headers,
    mode: "same-origin",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: mutation ? mutationReferrerPolicy : undefined,
    signal,
    method: mutation?.method,
    body: mutation?.body instanceof Blob ? mutation.body : mutation?.body && JSON.stringify(mutation.body),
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

export const projectPath = (id: string) => `${projectsPath}/${encodeURIComponent(id)}`;
export const branchPath = (projectId: string, branchId: string) => `${projectPath(projectId)}/branches/${encodeURIComponent(branchId)}`;

export function listProjects(signal: AbortSignal) {
  return Promise.all([
    request(projectsPath, projectListSchema, signal),
    request(preferencesPath, preferencesSchema, signal),
  ]);
}

export async function openProject(id: string, signal: AbortSignal, requested: { branchId?: string; revisionId?: string } = {}) {
  const path = projectPath(id);
  const [project, branches] = await Promise.all([
    request(path, projectSchema, signal),
    request(`${path}/branches`, branchListSchema, signal),
  ]);
  const branch = branches.find((candidate) => candidate.id === requested.branchId) ??
    branches.find((candidate) => candidate.name === "main");
  if (!branch) throw new Error("This project has no main branch.");
  if (requested.revisionId) {
    const { revision, state } = await readRevision(id, requested.revisionId, signal);
    const working = { workingVersion: branch.workingVersion, state, history: { canUndo: false, canRedo: false } };
    return { project, branch, working, revision };
  }
  const working = await readBranch(id, branch.id, signal);
  return { project, branch, working };
}

export async function readRevision(projectId: string, revisionId: string, signal?: AbortSignal) {
  const saved = await request(`${projectPath(projectId)}/revisions/${encodeURIComponent(revisionId)}`, revisionStateSchema, signal);
  const parsed = validateDocument(saved.state);
  if (!parsed.ok) throw new Error("The saved revision failed integrity validation.");
  return { revision: saved.revision, state: parsed.document };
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

export function projectPage(id: string, branchId?: string, revisionId?: string) {
  const query = new URLSearchParams({ ...(branchId && { branch: branchId }), ...(revisionId && { revision: revisionId }) }).toString();
  return `/projects/${encodeURIComponent(id)}${query && `?${query}`}`;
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

export function assetUrl(projectId:string,hash:string){return projectPath(projectId)+"/assets/"+encodeURIComponent(hash);}
export async function uploadAsset(projectId:string,file:File){
  const {token}=await request(sessionPath,sessionResponse);
  const response=await fetch(projectPath(projectId)+"/assets",{
    method:"POST",mode:"same-origin",redirect:"error",cache:"no-store",referrerPolicy:mutationReferrerPolicy,
    headers:{"Content-Type":file.type,[sessionHeader]:token},body:file,
  });
  const data:unknown=await response.json().catch(()=>undefined);
  if(!response.ok)throw new Error((data as {error?:{message?:string}})?.error?.message??"Image upload failed.");
  const parsed=assetMetaSchema.safeParse(data);if(!parsed.success)throw new Error("Invalid image upload response.");return parsed.data;
}
export async function listAssets(projectId:string){
  const response=await fetch(projectPath(projectId)+"/assets",{mode:"same-origin",redirect:"error",cache:"no-store"});
  if(!response.ok)throw new Error("Could not list project images.");
  const items:unknown=await response.json();if(!Array.isArray(items))throw new Error("Invalid image list.");
  return items.map(x=>assetMetaSchema.parse(x));
}
export async function releaseAsset(projectId:string,hash:string){
 const {token}=await request(sessionPath,sessionResponse);
 const response=await fetch(assetUrl(projectId,hash),{
   method:"DELETE",mode:"same-origin",redirect:"error",cache:"no-store",referrerPolicy:mutationReferrerPolicy,
   headers:{[sessionHeader]:token},
 });
 if(!response.ok){const data=await response.json().catch(()=>undefined) as {error?:{message?:string}}|undefined;throw new Error(data?.error?.message??"Image is still retained.");}
}
