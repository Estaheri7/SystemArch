/**
 * Compares targeted agent requests with reading the whole branch, on synthetic designs of three sizes.
 * It uses a temporary database and a free port, and no model provider. Run: npm run bench
 */
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Client } from "@modelcontextprotocol/client";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { availableParallelism, cpus, totalmem } from "node:os";
import { join } from "node:path";
import { agentLimits, agentTools, framedBytes } from "@systemarch/local-http/agent";
import type { AgentToolPath } from "@systemarch/local-http/agent";
import { projectsPath } from "@systemarch/local-http";
import { openStorage } from "../../../apps/server/src/infra/db/storage.js";
import { buildCommerce, ids } from "../../../apps/server/test/support/commerce.js";
import type { ArchitectureDocument } from "../../../apps/server/test/support/commerce.js";
import { startServer, temporaryDirectory, workspaceRoot } from "../../../apps/server/test/support/server.js";
import type { Json, TestServer } from "../../../apps/server/test/support/server.js";

const rounds = 25;
/** Every one needs a real edit, which takes over a second in the large design. */
const coldRounds = 3;
const percentile = (values: number[], part: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.ceil(values.length * part) - 1)]!;
const ms = (value: number) => value.toFixed(1), kib = (value: number) => (value / 1024).toFixed(1);
const table = (head: string[], rows: (string | number)[][]) => console.log(["", `| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((row) => `| ${row.join(" | ")} |`)].join("\n"));

/** Repeats the shop with new IDs, so that every copy has all kinds of engineering content. */
function enlarge(source: ArchitectureDocument, copies: number): ArchitectureDocument {
  const next = structuredClone(source) as Json, mainView = next.presentation.views[ids.view];
  for (let copy = 1; copy < copies; copy += 1) {
    const prefix = copy.toString(16).padStart(8, "0");
    const other = JSON.parse(JSON.stringify(source).replaceAll(/00000000-0000-4000-8000-(\d{12})/g, `${prefix}-0000-4000-8000-$1`)) as Json;
    for (const part of ["scopes", "components", "interfaces", "relationships", "groups", "artifacts", "traceLinks"]) {
      for (const [id, value] of Object.entries<Json>(other.semantic[part] ?? {})) {
        if (next.semantic[part][id]) continue;
        for (const key of ["name", "title", "label"]) if (typeof value[key] === "string") value[key] += ` ${copy}`;
        next.semantic[part][id] = value;
      }
    }
    for (const [id, place] of Object.entries<Json>(other.presentation.views[`${prefix}${ids.view.slice(8)}`].layoutByEntityId)) mainView.layoutByEntityId[id] = { ...place, y: place.y + copy * 200 };
  }
  return next;
}

interface Task { name: string; run: (call: (tool: AgentToolPath, input: object) => Promise<Json>, at: { projectId: string; branchId: string }, version: number) => Promise<unknown> }
const one = (kind: string, id: string) => [{ kind, id }];
const tasks: Task[] = [
  { name: "Find a service with its ports and connections", run: async (call, at) => {
    const { items } = await call("query", { ...at, text: "Order Service", kinds: ["component"], limit: 5 });
    if (!items.some(({ id }: Json) => id === ids.orders)) throw new Error("The service was not found.");
    await call("get", { ...at, refs: one("component", ids.orders), include: ["detail", "children", "links"] });
  } },
  { name: "Trace a requirement to the design", run: async (call, at) => {
    await call("query", { ...at, type: "requirement", kinds: ["artifact"], limit: 3 });
    await call("get", { ...at, refs: one("artifact", ids.requirement), include: ["full", "links"] });
  } },
  { name: "Inspect one API operation", run: async (call, at) => {
    await call("query", { ...at, kinds: ["operation"], parent: { kind: "artifact", id: ids.contract } });
    await call("get", { ...at, refs: one("operation", ids.createOrder), include: ["full"] });
  } },
  { name: "Read one deployment instance", run: async (call, at) => {
    await call("query", { ...at, kinds: ["deployment-instance"], parent: { kind: "artifact", id: ids.deployment } });
    await call("get", { ...at, refs: one("deployment-instance", ids.instance), include: ["detail"] });
  } },
  { name: "Plan and preview one edit", run: async (call, at, version) => {
    await call("context", at);
    await call("query", { ...at, text: "Order Service", kinds: ["component"], limit: 5 });
    await call("schema", { operations: ["component.update"] });
    // Without a changed value this stops as no_change only after the full check, and leaves no proposal behind.
    await call("preview", { ...at, baseVersion: version, clientRequestId: randomUUID(), operations: [{ op: "component.update", input: { id: ids.orders, name: "Order Service", values: {} } }] });
  } },
  { name: "See what one edit changed", run: (call, at, version) => call("changes", { ...at, sinceVersion: version - 1 }) },
];

async function measure(server: TestServer, name: string, at: { projectId: string; branchId: string }) {
  const path = `${projectsPath}/${at.projectId}/branches/${at.branchId}`, state = await server.must(`${path}/state`);
  const { semantic } = state.state as ArchitectureDocument, count = (part: object | undefined) => Object.keys(part ?? {}).length;
  console.log(`\n## ${name}: ${count(semantic.components)} components, ${count(semantic.relationships)} connections, ${count(semantic.interfaces)} ports, ${count(semantic.artifacts)} documents, ${count(semantic.traceLinks)} trace links`);
  let version = state.workingVersion as number;
  /** A real edit, so that the next request cannot use anything prepared for the version before. */
  const edit = async () => {
    const answer = await server.must(`${path}/commands`, { commandId: randomUUID(), expectedWorkingVersion: version, kind: "component.tags", payload: { id: ids.web, tags: [`t${version}`] } });
    version = answer.workingVersion;
  };
  await edit();
  const whole: number[] = [];
  let wholeBytes = 0;
  for (let round = 0; round < 12; round += 1) { const start = performance.now(); wholeBytes = (await server.web(`${path}/state`)).bytes; whole.push(performance.now() - start); }

  const rows: (string | number)[][] = [];
  for (const task of tasks) {
    const cold: number[] = [], warm: number[] = [];
    // One connection for each task keeps the request limits out of the measurement.
    const { token } = await server.grant([at], { mode: "review", label: task.name });
    let calls = 0, sent = 0, received = 0;
    const call = async (tool: AgentToolPath, input: object) => {
      const answer = await server.agent(token, tool, input), framed = framedBytes(JSON.stringify(answer.body)), limit = tool === "context" ? 4 * 1024 : agentLimits.defaultBytes;
      if (answer.status !== 200 && answer.body.error.code !== "no_change") throw new Error(`${tool}: ${JSON.stringify(answer.body)}`);
      if (framed > limit) throw new Error(`${tool}: ${framed} bytes is over the limit.`);
      calls += 1; sent += JSON.stringify(input).length; received += framed;
      return answer.body;
    };
    const run = async (times: number[]) => { calls = sent = received = 0; const start = performance.now(); await task.run(call, at, version); times.push(performance.now() - start); };
    for (let round = 0; round < coldRounds; round += 1) { await edit(); await run(cold); await run(warm); }
    // Previews have a lower limit per minute.
    while (warm.length < (task.name.startsWith("Plan") ? 10 : rounds)) await run(warm);
    if (received > 24 * 1024 || calls > 6) throw new Error(`${task.name}: ${calls} calls and ${received} bytes are over the target.`);
    rows.push([task.name, calls, sent, kib(received), `${(wholeBytes / received).toFixed(0)}×`, ms(percentile(warm, 0.5)), ms(percentile(warm, 0.95)), ms(percentile(cold, 0.5)), ms(Math.max(...cold))]);
  }
  rows.push(["Whole branch (`/state`, for comparison)", 1, 0, kib(wholeBytes), "1×", ms(percentile(whole, 0.5)), ms(percentile(whole, 0.95)), "", ""]);
  table(["Task", "Calls", "Sent (bytes)", "Received (KiB)", "Whole branch is larger by", "p50 (ms)", "p95 (ms)", "First after an edit, p50 (ms)", "slowest (ms)"], rows);

  const { token } = await server.grant([at]), start = performance.now();
  const answers = await Promise.all(Array.from({ length: agentLimits.concurrentRequests }, (_, index) => server.agent(token, "query", { ...at, text: `Service ${index + 1}` })));
  if (answers.some(({ status }) => status !== 200)) throw new Error("A concurrent request failed.");
  console.log(`\n${answers.length} different searches at the same time: ${ms(performance.now() - start)} ms for all.`);
}

const data = await temporaryDirectory();
try {
  const sizes = [["Small", 1], ["Medium", 20], ["Large", 100]] as const, places: { name: string; at: { projectId: string; branchId: string } }[] = [];
  {
    // Large designs are written once through the storage layer; the measurements use HTTP only.
    const storage = await openStorage(workspaceRoot, data.path, "0.1.0"), { repository } = storage;
    for (const [name, copies] of sizes) {
      const { id } = repository.create(name, ""), at = { projectId: id, branchId: repository.branches(id)[0]!.id };
      const small = await buildCommerce((command) => repository.executeCommand(at.projectId, at.branchId, command as never), repository.readState(at.projectId, at.branchId));
      if (copies > 1) repository.transact(() => repository.working.replaceState(at.projectId, at.branchId, small.workingVersion, enlarge(small.state, copies), "Benchmark fixture"));
      places.push({ name, at });
    }
    storage.close();
  }
  const server = await startServer({ dataDirectory: data.path });
  try {
    await server.enable();
    console.log(`# Agent interface benchmark\n\n${new Date().toISOString().slice(0, 10)}, Node ${process.version}, ${process.platform} ${process.arch}, ${cpus()[0]?.model.trim()} (${availableParallelism()} threads), ${(totalmem() / 2 ** 30).toFixed(0)} GiB memory. Received bytes include the MCP message around each answer.`);
    for (const { name, at } of places) {
      const before = process.memoryUsage().rss, cpu = process.cpuUsage();
      await measure(server, name, at);
      const used = process.cpuUsage(cpu);
      console.log(`Process memory ${(before / 2 ** 20).toFixed(0)} → ${(process.memoryUsage().rss / 2 ** 20).toFixed(0)} MiB, processor time ${((used.user + used.system) / 1e6).toFixed(1)} s for the whole set, including the client and the edits.`);
    }

    const entry = join(workspaceRoot, "packages/mcp/dist/main.js");
    if (existsSync(entry)) {
      const at = places[1]!.at, { token } = await server.grant([at], { label: "MCP" }), file = join(data.path, "grant.json");
      await writeFile(file, JSON.stringify({ url: server.url, token }), { mode: 0o600 });
      const client = new Client({ name: "benchmark", version: "1.0.0" }), start = performance.now();
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, "--grant-file", file] }));
      const started = performance.now() - start, list = JSON.stringify(await client.listTools()).length, through: number[] = [], direct: number[] = [], input = { ...at, refs: one("component", ids.orders), include: ["detail"] };
      for (let round = 0; round < 50; round += 1) {
        let begin = performance.now(); await client.callTool({ name: "systemarch_get", arguments: input }); through.push(performance.now() - begin);
        begin = performance.now(); await server.agent(token, "get", input); direct.push(performance.now() - begin);
      }
      await client.close();
      console.log(`\n## MCP adapter\n\n${agentTools.length} tools, ${list} bytes for the tool list. Start and first handshake ${ms(started)} ms. The same read through the adapter: p50 ${ms(percentile(through, 0.5))} ms, p95 ${ms(percentile(through, 0.95))} ms; straight to the gateway: p50 ${ms(percentile(direct, 0.5))} ms.`);
      await rm(file);
    } else console.log("\nThe adapter is not built, so it was not measured.");
  } finally { await server.close(); }
} finally { await data.remove(); }
