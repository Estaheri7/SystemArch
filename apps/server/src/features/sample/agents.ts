import { serviceLinks } from "./architecture.js";
import { fields, id, ref, tables } from "./builder.js";
import type { SampleBuilder } from "./builder.js";
import { appPage } from "./library.js";
import { bindServices, environmentParts } from "./engineering.js";
import { tour } from "./tour.js";

const web = { protocol: "http" }, tools = { protocol: "json-rpc" };
const root = ref("scope", "root"), part = (key: string) => ref("component", key), document = (key: string) => ref("artifact", key);

function components(design: SampleBuilder) {
  design.component("agent", "root", "Your coding agent", "modeled-agent", { description: "A program that you already use, for example Claude Code or Codex. It is not part of SystemArch, and nothing connects until you allow it." });
  design.component("model-provider", "root", "Model provider", "external-llm", { description: "The company behind the agent's language model. SystemArch never contacts it, but your agent may send it what it reads here." });
  design.component("connector", "root", "Agent connector", "node-service", { description: "A small program that your agent starts. It offers eight tools and passes every call on to the local server. It never opens the database.", tags: ["code:packages/mcp"] });
  design.port("agent:tools", "Tool calls", "out", "sync-request", tools);
  design.port("connector:tools", "Eight tools", "in", "sync-request", tools);
  design.port("connector:http", "Requests with a token", "out", "sync-request", web);

  // Inside the server and the web app
  design.port("boundary:agents", "Address for agents", "in", "sync-request", web);
  design.port("server:agents", "Address for agents", "in", "sync-request", { ...web, mapping: "boundary:agents" });
  design.component("agent-service", "server-interior", "Agent service", "service", {
    description: "Checks the token, answers questions in small pieces, and keeps every change as a proposal until you decide.", values: { protocol: "http", replicas: 1 }, tags: ["code:features/agents"],
  });
  serviceLinks(design, "agent-service", "Questions and proposals");
  const purpose = "Which agents may connect, and what do they want to change?";
  design.component("agents-page", "browser-interior", "External agents page", appPage, { description: `${purpose} Open it with Settings → Manage agents.`, values: { purpose, "saves-changes": true } });
  design.link("shell", "agents-page", { custom: "opens" }, "Opens");
  design.link("agents-page", "client", "depends-on", "Loads proposals and sends decisions");

  design.link("architect", "agent", { custom: "uses" }, "Asks about the design");
  design.link("agent:tools", "connector:tools", "calls", "Tool calls");
  design.link("connector:http", "server:agents", "calls", "Passes tool calls on", { properties: { address: "127.0.0.1:4173", "reaches-the-internet": false } });
  design.link("agent", "model-provider", "depends-on", "Sends what it read", { properties: { "reaches-the-internet": true, "part-of-systemarch": false } });
  design.group("agent-side", "root", "Outside SystemArch", ["agent", "model-provider"]);
}

function places(design: SampleBuilder) {
  design.place("world", { agent: [-1, -4], "model-provider": [-1, -7], connector: [4, -4] });
  const cards = { agent: [0, -110], "model-provider": [0, -330], connector: [300, -110] } as const;
  design.place("diagram", cards);
  design.place("grouped", cards);
  design.place("server-world", { "agent-service": [5, -3] });
  design.place("server-diagram", { "agent-service": [330, 700] });
  design.place("browser-world", { "agents-page": [21, 4] });
  for (const view of ["browser-diagram", "browser-folded"]) design.place(view, { "agents-page": [1_820, 190] });
}

function contracts(design: SampleBuilder) {
  const at = ["projectId: string", "branchId: string"], refused = ["error: object", "error.code: string", "error.message: string", "error.hint: string?"];
  const about = {
    "error.hint": "What the agent can do next.", baseVersion: "The version that the agent has read. An outdated one is refused.", clientRequestId: "An ID chosen by the agent. Sending the same proposal twice has no second effect.",
    digest: "A checksum of the exact changes. An approval counts only for this content.", next: "Where the following page starts.", sinceVersion: "The last version that the agent has read.",
  };
  const operation = (name: string, request: string[], response: string[]) => {
    const key = `agent-contract/${name}`;
    return { id: id(key), name, method: "POST", path: `/api/agent/v1/${name}`, request: fields(`${key}/request`, request, about), response: fields(`${key}/response`, response, about), errors: fields(`${key}/errors`, refused, about) };
  };
  design.artifact("agent-contract", { kind: "contract", title: "Requests from agents", owner: part("server"), tags: ["agents"], description: "The eight requests behind the agent tools, slightly shortened. Answers are small, so that an agent reads only what it needs.", body: {
    protocol: "http", version: "1", auth: "The token of one connection. It works only for the branches you chose, and only until it expires or you revoke it.", timeout: { value: 15, unit: "s" }, operations: [
      operation("context", [], ["contexts: array"]),
      operation("query", [...at, "kinds: array?", "text: string?", "related: object?"], ["items: array", "next: string?"]),
      operation("get", [...at, "refs: array", "include: array?"], ["items: array"]),
      operation("changes", [...at, "sinceVersion: integer"], ["changes: array", "next: string?"]),
      operation("schema", ["operations: array?"], ["operations: array"]),
      operation("preview", [...at, "baseVersion: integer", "clientRequestId: string", "operations: array", "reason: string?"], ["proposalId: string", "state: string", "digest: string"]),
      operation("proposal", [...at, "proposalId: string"], ["proposalId: string", "state: string", "summary: object"]),
      operation("apply", [...at, "proposalId: string", "digest: string"], ["proposalId: string", "state: string", "receipt: object"]),
    ],
  } });
  const call = (name: string, method: string, request: string[], response: string[]) => ({
    id: id(`tool-contract/${name}`), name, method, path: "Standard input and output", errors: [], request: fields(`tool-contract/${name}/request`, request), response: fields(`tool-contract/${name}/response`, response),
  });
  design.artifact("tool-contract", { kind: "contract", title: "Tool calls (MCP)", owner: part("connector"), tags: ["agents"], description: "The agent talks to the connector with the Model Context Protocol, an open standard. Any agent that supports it can connect.", body: {
    protocol: "rpc", version: "1", auth: "The agent starts the connector itself. The connector reads its token from a private file.", timeout: { value: 15, unit: "s" }, operations: [
      call("listTools", "tools/list", [], ["tools: array", "tools.name: string", "tools.description: string", "tools.inputSchema: object"]),
      call("callTool", "tools/call", ["name: string", "arguments: object"], ["content: array", "isError: boolean?"]),
    ],
  } });
  design.bind("agent-contract", "connector:http > server:agents");
  design.bind("tool-contract", "agent:tools > connector:tools");
  bindServices(design, ["agent-service"]);
}

/** Four more tables of the real database. */
function storage(design: SampleBuilder) {
  const owner = part("database"), text = (name: string, about: string, more = {}) => ({ name, type: "TEXT", about, ...more }), whole = (name: string, about: string, more = {}) => ({ name, type: "INTEGER", about, ...more });
  const added = tables("storage", [
    { key: "grant", entity: "Agent connection", table: "agent_grants", level: "internal", owner, columns: [text("id", "Never changes", { key: true }), text("label", "The name you gave it"), text("token_hash", "Checksum of the token. The token itself is shown once and never saved.", { level: "confidential" }), text("mode", "read, review or auto"), whole("expires_at", "When it stops working"), whole("revoked_at", "When you ended it", { nullable: true })],
      unique: [["token_hash"]], checks: [{ name: "known_mode", column: "mode", expression: "mode IN ('read', 'review', 'auto')" }] },
    { key: "grant-branch", entity: "Allowed branch", table: "agent_grant_contexts", level: "internal", owner, columns: [text("grant_id", "The connection", { key: true }), text("branch_id", "A branch it may use", { key: true }), text("project_id", "The project of that branch")],
      references: [{ column: "grant_id", table: "grant", target: "id", onDelete: "cascade" }, { column: "branch_id", table: "branch", target: "id", onDelete: "cascade" }, { column: "project_id", table: "project", target: "id", onDelete: "cascade" }] },
    { key: "proposal", entity: "Proposal", table: "agent_proposals", level: "internal", owner, columns: [text("id", "Never changes", { key: true }), text("grant_id", "The connection that asked"), text("branch_id", "The branch it wants to change"), whole("base_version", "The version it was made on"), text("state", "pending_review, approved, denied, applied and others"), text("digest", "Checksum of the exact changes"), text("commands_json", "What would be done", { level: "confidential" }), whole("expires_at", "Open proposals end after fifteen minutes")],
      references: [{ column: "grant_id", table: "grant", target: "id", onDelete: "cascade" }, { column: "branch_id", table: "branch", target: "id", onDelete: "cascade" }], indexes: [["branch_id"]], checks: [{ name: "base_version_counts_up", column: "base_version", expression: "base_version >= 0" }] },
    { key: "activity", entity: "Agent activity", table: "agent_audit", level: "internal", owner, columns: [whole("id", "Goes up with every entry", { key: true }), whole("at", "When it happened"), text("event", "For example a decision or a saved proposal"), text("outcome", "ok, or the reason why it was refused"), text("grant_id", "The connection, if there was one", { nullable: true }), text("proposal_id", "The proposal, if there was one", { nullable: true })] },
  ]);
  const relation = (name: string, from: string, to: string) => ({ id: id(`storage/relation ${from} ${to}`), name, fromId: id(`storage/${from}`), toId: id(`storage/${to}`), from: { min: 1, max: 1 } as const, to: { min: 0, max: "many" } as const });
  design.reviseBody("storage-model", (body: { entities: object[]; mappings: object[]; relations: object[] }) => ({
    entities: [...body.entities, ...added.entities], mappings: [...body.mappings, ...added.mappings],
    relations: [...body.relations, relation("may use", "grant", "grant-branch"), relation("is open to", "branch", "grant-branch"), relation("asks for", "grant", "proposal"), relation("is changed by", "branch", "proposal")],
  }));
  design.arrange("storage-model", { "storage/grant-branch": [-1, 1], "storage/proposal": [-1, 2], "storage/grant": [-2, 1], "storage/activity": [-2, 2] }, [300, 330]);
  design.arrange("storage-model", { "storage/grant": [0, 2], "storage/grant-branch": [1, 2], "storage/proposal": [2, 2], "storage/activity": [3, 2] }, [290, 340], "From left to right");
}

function documents(design: SampleBuilder) {
  design.artifact("req-agents", { kind: "requirement", title: "An agent changes only what you allow", owner: root, tags: ["agents", "privacy"], body: {
    category: "nonfunctional", rationale: "An agent works fast and can misunderstand a request. You should always know what it wants to change.", priority: "critical", source: "Security review", criteria: [
      { id: id("req-agents/criterion 0"), statement: "No agent can connect until you turn this on and create a connection. A new connection can only read, unless you choose more.", metric: "" },
      { id: id("req-agents/criterion 1"), statement: "A change is saved only after you approved exactly this change. You can allow a connection to add new parts without asking, but never to change or delete.", metric: "" },
      { id: id("req-agents/criterion 2"), statement: "A connection works only for the branches you chose, and you can end it at any time.", metric: "" }],
  } });
  design.artifact("dec-agents", { kind: "decision", title: "Agents propose, people decide", owner: root, tags: ["agents"], body: {
    decisionStatus: "accepted", context: "Coding agents should know the architecture and help to keep it up to date. How much should they be able to do?",
    options: [
      { id: id("dec-agents/propose"), name: "Proposals", description: "The agent prepares a change, and you see it exactly as it would be saved." },
      { id: id("dec-agents/direct"), name: "Direct edits", description: "Fast, but a wrong change is noticed only later." },
      { id: id("dec-agents/chat"), name: "A chat inside SystemArch", description: "Needs an account, and the app itself would send designs to another company." },
    ],
    decision: "Proposals", reason: "You keep control, and you can use the agent that you already have.", consequences: "Someone has to review. An open proposal ends after fifteen minutes, or as soon as the branch changes.",
    affected: [part("agent-service"), part("connector"), document("agent-contract")],
  } });
  design.flow("agent-flow", { title: "An agent proposes a change", owner: part("agent-service"), tags: ["agents"], description: "From your question to a saved change, for a connection that can read and propose. Nothing is saved before you decide." }, {
    start: { kind: "start", name: "You ask for a change", at: [2, 0] },
    read: { kind: "action", name: "Read the parts it needs", at: [2, 1], target: part("agent-service"), description: "The agent searches first and then reads single items, never the whole project." },
    preview: { kind: "action", name: "Check it and store a proposal", at: [2, 2], target: part("agent-service"), description: "The change is tried on a copy. The design stays as it is." },
    decide: { kind: "decision", name: "Do you approve it?", at: [2, 3] },
    same: { kind: "decision", name: "Is the design still the same?", at: [2, 4] },
    save: { kind: "action", name: "Save exactly this change", at: [2, 5], target: part("database"), description: "In one transaction, with one undo step." },
    done: { kind: "end", name: "Saved", at: [2, 6] },
    denied: { kind: "end", name: "Denied, nothing changed", at: [0, 6] },
    outdated: { kind: "end", name: "A new proposal is needed", at: [1, 6] },
    refused: { kind: "failure", name: "Tell the agent why", at: [3, 3] },
    unchanged: { kind: "end", name: "Nothing changed", at: [3, 6] },
  }, [
    ["start", "read", "next"], ["read", "preview", "next"], ["read", "refused", "failure"], ["preview", "decide", "next"], ["preview", "refused", "failure"],
    ["decide", "same", "choice", { choice: "Yes", probability: .9 }], ["decide", "denied", "choice", { choice: "No", probability: .1 }],
    ["same", "save", "choice", { choice: "Yes", probability: .95 }], ["same", "outdated", "choice", { choice: "No, someone edited it", probability: .05 }],
    ["save", "done", "next"], ["save", "refused", "failure"], ["refused", "unchanged", "next"],
  ]);
  design.artifact("agent-guide", { kind: "documentation", title: "Work with a coding agent", owner: part("connector"), tags: ["agents"], description: "How to connect Claude or Codex to this project, and what to ask.", body: { markdown: [
    "## Connect", "", "1. Open **Settings → Manage agents** and turn external agents on. They are off until you do this.", "2. Create a connection for this branch. Choose **Read and propose** if the agent should suggest changes.",
    "3. Run the commands on that page. They add SystemArch to Claude or Codex.", "4. Keep SystemArch running and start your agent.",
    "", "## Ask about this project", "", "- “What depends on the storage layer in SystemArch?”", "- “Which requirements are not fulfilled by any part?”", "- “Explain how an edit reaches the database.”",
    "", "## Let it propose something", "", "- “Link the keyboard requirement to the part that should fulfill it.”", "- “Add a failure path for the worker to the flow Follow a simulation.”",
    "", "The change waits under **Proposals**. Read it there, then approve or deny it. A saved change can be undone like your own edits.",
    "", "## Good to know", "", "| Question | Answer |", "| --- | --- |", "| Does SystemArch talk to a language model? | No. Your agent does, and it may send what it reads here to its own provider. |", "| Can the agent see other projects? | Not through SystemArch. A connection works only for the branches you chose. |",
    "| How do I stop it? | Revoke the connection, or turn external agents off. |", "| Does this protect my files? | No. A connection does not limit what the agent can do on your computer in other ways. |",
  ].join("\n") } });

  design.artifact("check-connector", { kind: "verification", title: "The connector only talks to the agent and the server", owner: root, tags: ["agents"], description: "Try it: connect the agent connector to the database, and this check fails.", body: {
    mode: "static", readiness: "ready", metric: "relationship-count", target: part("connector"), comparison: "eq", threshold: { value: 2, unit: "count" }, requirements: [document("req-agents")], expectedEvidence: "One connection to the agent and one to the local server.",
  } });
  design.trace(document("check-connector"), document("req-agents"), "verifies");
  const satisfies = (key: string, note: string) => design.trace(part(key), document("req-agents"), "satisfies", note);
  satisfies("agent-service", "Keeps every change as a proposal and saves only what was approved.");
  satisfies("boundary", "Refuses agent tokens everywhere except at the address for agents.");
  satisfies("agents-page", "Shows each proposal exactly as it would be saved.");
  design.trace(document("agent-flow"), document("req-agents"), "implements");
  design.trace(document("dec-agents"), document("req-agents"), "related");
  design.trace(document("agent-guide"), part("connector"), "documents");
  design.trace(ref("criterion", "req-agents/criterion 1"), ref("operation", "agent-contract/apply"), "refines", "Without an approval, apply is refused.");
}

function deployment(design: SampleBuilder) {
  const added = environmentParts("env-normal", {
    zones: [["agent-zone", "Agent", "The rules of the agent apply here, not those of SystemArch"]],
    resources: [["agent-program", "Agent program", "Program", "agent-zone", [], "Installed by you"], ["connector-program", "Node.js for the connector", "Program", "agent-zone", [], "node packages/mcp/dist/main.js --grant-file …"]],
    instances: [["agent", "Your coding agent", "agent-program", ""], ["connector", "Agent connector", "connector-program", "Started and stopped by the agent"], ["agent-service", "Agent service", "program", "Off until you turn it on"]],
    routes: [["agent-program", "connector-program", "Tool calls", "json-rpc", ""], ["connector-program", "program", "Requests from agents", "http", "The token is checked on every request"]],
  });
  design.reviseBody("deployment", (body: { environments: (typeof added & { id: string })[] }) => ({
    environments: body.environments.map((entry) => entry.id !== id("env-normal") ? entry : {
      ...entry, zones: [...entry.zones, ...added.zones], resources: [...entry.resources, ...added.resources], instances: [...entry.instances, ...added.instances], routes: [...entry.routes, ...added.routes],
    }),
  }));
  design.arrange("deployment", {
    "env-normal/agent-program": [5, 0], "env-normal/agent instance": [5, 1], "env-normal/connector-program": [6, 0], "env-normal/connector instance": [6, 1], "env-normal/agent-service instance": [5, 3],
  }, [260, 150]);
}

function scenarios(design: SampleBuilder) {
  const path = (from: string, to: string) => id(`agent-flow/${from}>${to}`), step = (name: string) => id(`agent-flow/${name}`);
  const proposal = { kind: "behavior" as const, flowId: id("agent-flow"), loops: {}, maxSteps: 100, outcomes: {} };
  design.scenario("agent-approved", { ...proposal, name: "You approve what an agent proposes", assumptions: "Nobody edits the branch while you read the proposal.", choices: { [step("decide")]: [path("decide", "same")], [step("same")]: [path("same", "save")] } });
  design.scenario("agent-outdated", { ...proposal, name: "The design changed during the review", assumptions: "You approve the proposal, but the branch was edited after the agent read it. The old proposal must not be saved.", choices: { [step("decide")]: [path("decide", "same")], [step("same")]: [path("same", "outdated")] } });
}

/** The connection to Claude, Codex and other agents. It is one stage, so that a sample from before this feature can get it too. */
export function externalAgents(design: SampleBuilder) {
  components(design);
  places(design);
  contracts(design);
  storage(design);
  documents(design);
  deployment(design);
  scenarios(design);
  design.reviseBody("tour", { markdown: tour });
}
