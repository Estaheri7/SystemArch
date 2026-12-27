import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import { createServer as createNetServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { agentAdminPath, agentErrorSchema, agentPath } from "@systemarch/local-http/agent";
import type { AgentToolPath, CreateGrant } from "@systemarch/local-http/agent";
import { projectsPath, sessionHeader, sessionPath } from "@systemarch/local-http";
import { createServer } from "../../src/app/server.js";

export const workspaceRoot = resolve(import.meta.dirname, "../../../..");
export type Json = any; // Responses are checked by the assertions of each test.

/** A new empty folder. Tests never use the owner's data directory. */
export async function temporaryDirectory() {
  const path = await mkdtemp(join(tmpdir(), "systemarch-test-"));
  return { path, remove: () => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) };
}

async function freePort() {
  const server = createNetServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

export interface Answer { status: number; body: Json; bytes: number; headers: Headers }
async function read(response: Response): Promise<Answer> {
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined, bytes: Buffer.byteLength(text), headers: response.headers };
}

/** A plain HTTP request. Unlike fetch it adds no browser headers and allows any Host header. */
export const send = (port: number, path: string, headers: Record<string, string>, body = "", method = "POST") => new Promise<Omit<Answer, "headers">>((done, fail) => {
  const call = request({ host: "127.0.0.1", port, path, method, headers: { ...headers, "content-length": Buffer.byteLength(body) } }, (response) => {
    let text = "";
    response.setEncoding("utf8").on("data", (part) => { text += part; }).on("end", () => done({ status: response.statusCode ?? 0, body: text ? JSON.parse(text) : undefined, bytes: Buffer.byteLength(text) }));
  });
  call.on("error", fail);
  call.end(body);
});

/** The real server on a real loopback socket, with an isolated database. */
export async function startServer(options: { dataDirectory?: string; port?: number; fetcher?: typeof fetch } = {}) {
  const own = options.dataDirectory === undefined ? await temporaryDirectory() : undefined, dataDirectory = options.dataDirectory ?? own!.path;
  const port = options.port ?? await freePort(), host = `127.0.0.1:${port}`, url = `http://${host}`;
  const app = await createServer({ host, origin: url, version: "0.1.0", workspaceRoot, dataDirectory, fetcher: options.fetcher, agentHome: join(dataDirectory, "home") });
  await app.listen({ host: "127.0.0.1", port });
  const session = (await read(await fetch(url + sessionPath))).body.token as string;

  /** A request as the web app sends it. */
  const web = async (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") => read(await fetch(url + path, {
    method, headers: { origin: url, [sessionHeader]: session, ...(body !== undefined && { "content-type": "application/json" }) }, ...(body !== undefined && { body: JSON.stringify(body) }),
  }));
  const agent = (token: string, tool: AgentToolPath, input: unknown, headers: Record<string, string> = {}) =>
    send(port, `${agentPath}/${tool}`, { host, authorization: `Bearer ${token}`, "content-type": "application/json", ...headers }, typeof input === "string" ? input : JSON.stringify(input));
  return {
    app, url, host, port, dataDirectory, session, web, agent,
    async must(path: string, body?: unknown, method?: string): Promise<Json> {
      const answer = await web(path, body, method);
      if (answer.status >= 300) throw new Error(`${path}: ${answer.status} ${JSON.stringify(answer.body)}`);
      return answer.body;
    },
    async project(name = "Test") {
      const project = await this.must(projectsPath, { name }), [branch] = await this.must(`${projectsPath}/${project.id}/branches`);
      return { projectId: project.id as string, branchId: branch.id as string };
    },
    enable: (enabled = true) => web(agentAdminPath, { enabled }, "PATCH"),
    async grant(contexts: CreateGrant["contexts"], more: Partial<CreateGrant> = {}): Promise<{ token: string; id: string }> {
      const { grant, token } = await this.must(`${agentAdminPath}/grants`, { label: "Test agent", contexts, ...more });
      return { token, id: grant.id };
    },
    async close() {
      await app.close();
      await own?.remove();
    },
  };
}
export type TestServer = Awaited<ReturnType<typeof startServer>>;

export function errorOf(answer: { body: Json }) { return agentErrorSchema.parse(answer.body).error; }
export const requestId = () => randomUUID();
