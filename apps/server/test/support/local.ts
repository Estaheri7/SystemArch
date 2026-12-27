import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { branchCommandSchema } from "@systemarch/domain";
import type { BranchCommand } from "@systemarch/domain";
import type { AgentToolPath, CreateGrant } from "@systemarch/local-http/agent";
import { framedBytes } from "@systemarch/local-http/agent";
import { agentService } from "../../src/features/agents/service.js";
import type { AgentService } from "../../src/features/agents/service.js";
import { openStorage } from "../../src/infra/db/storage.js";
import { buildCommerce } from "./commerce.js";
import { temporaryDirectory, workspaceRoot } from "./server.js";
import type { Json } from "./server.js";

/** The service without HTTP and with a clock that a test can move. */
export async function openLocal(directory?: string, fetcher?: typeof fetch) {
  const own = directory === undefined ? await temporaryDirectory() : undefined, path = directory ?? own!.path;
  const storage = await openStorage(workspaceRoot, path, "0.1.0");
  const time = { now: Date.now() };
  const service: AgentService = agentService(storage, { host: "127.0.0.1:4174", workspaceRoot, clock: () => time.now, fetcher, agentHome: join(path, "home") });
  const { repository } = storage;
  const project = (name = "Shop") => {
    const created = repository.create(name, ""), [branch] = repository.branches(created.id);
    return { projectId: created.id, branchId: branch!.id };
  };
  return {
    storage, service, time, directory: path,
    project,
    async commerce(name?: string) {
      const context = project(name);
      await buildCommerce((command) => repository.executeCommand(context.projectId, context.branchId, branchCommandSchema.parse(command)), repository.readState(context.projectId, context.branchId));
      return context;
    },
    /** An edit as the web app makes it. */
    edit(context: { projectId: string; branchId: string }, kind: BranchCommand["kind"], payload: unknown, version = repository.readState(context.projectId, context.branchId).workingVersion) {
      return repository.executeCommand(context.projectId, context.branchId, branchCommandSchema.parse({ commandId: randomUUID(), expectedWorkingVersion: version, kind, payload }));
    },
    state: ({ projectId, branchId }: { projectId: string; branchId: string }) => repository.readState(projectId, branchId),
    connect(contexts: { projectId: string; branchId: string }[], more: Partial<CreateGrant> = {}) {
      service.setEnabled(true);
      const { grant, token } = service.createGrant({ label: "Test agent", mode: "read", expiresInDays: 30, contexts, ...more });
      const connection = {
        id: grant.id, token,
        raw(tool: AgentToolPath, input: unknown): { status: number; body: Json; bytes: number } {
          const { status, body } = service.call(service.authenticate(`Bearer ${connection.token}`), tool, input, 0, () => false);
          return { status, body: JSON.parse(body), bytes: framedBytes(body) };
        },
        /** The answer, or a failed test when it is an error. */
        ok(tool: AgentToolPath, input: unknown): Json {
          const { status, body } = connection.raw(tool, input);
          if (status !== 200) throw new Error(`${tool}: ${JSON.stringify(body)}`);
          return body;
        },
        code(tool: AgentToolPath, input: unknown): string { return connection.raw(tool, input).body.error?.code ?? "ok"; },
      };
      return connection;
    },
    async close() {
      storage.close();
      await own?.remove();
    },
  };
}
export type Local = Awaited<ReturnType<typeof openLocal>>;
