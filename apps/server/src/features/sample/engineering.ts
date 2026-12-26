import { fields, id, ref, tables } from "./builder.js";
import type { SampleBuilder } from "./builder.js";
import { serviceKeys } from "./architecture.js";
import { tour } from "./tour.js";

export interface Picture { hash: string; mime: "image/png"; size: number; alt: string }
const root = ref("scope", "root"), part = (key: string) => ref("component", key), document = (key: string) => ref("artifact", key);

function requirements(design: SampleBuilder) {
  const add = (key: string, title: string, priority: "low" | "medium" | "high" | "critical", rationale: string, criteria: { statement: string; metric?: string; limit?: { comparison: "lte" | "eq"; threshold: { value: number; unit: "ms" | "count" | "percent" } } }[],
    more: { category?: "functional" | "nonfunctional"; custom?: string; status?: "draft" | "reviewed" | "accepted"; tags?: string[]; source?: string } = {}) =>
    design.artifact(key, { kind: "requirement", title, owner: root, status: more.status ?? "accepted", tags: more.tags ?? [], body: {
      category: more.custom ? "custom" : more.category ?? "functional", ...(more.custom && { customCategory: more.custom }), rationale, priority, source: more.source ?? "Product goals",
      criteria: criteria.map(({ statement, metric = "", limit }, index) => ({ id: id(`${key}/criterion ${index}`), statement, metric, ...limit })),
    } });
  add("req-offline", "Works without the internet", "critical", "A design often holds confidential plans. It should not leave the computer unless you send it.", [
    { statement: "The app starts and every page works with the network turned off." }, { statement: "The app never contacts another computer." }], { category: "nonfunctional", tags: ["privacy"] });
  add("req-saved", "A confirmed edit is never lost", "critical", "People stop trusting a tool that loses work once.", [
    { statement: "“Saved” appears only after the database has stored the edit." }, { statement: "An edit based on an old version is refused, not merged silently." }], { tags: ["data"] });
  add("req-fast", "Editing feels immediate", "high", "A diagram that answers slowly interrupts thinking.", [
    { statement: "Nineteen of twenty edits are saved within 100 ms, even while a script sends edits.", metric: "95th percentile of the time to save", limit: { comparison: "lte", threshold: { value: 100, unit: "ms" } } }], { category: "nonfunctional", tags: ["speed"] });
  add("req-lock", "Short database locks stay unnoticed", "medium", "A backup tool or virus scanner can hold the database file for a moment.", [
    { statement: "At most 1% of edits fail when the file is locked for two seconds.", metric: "Failed edits", limit: { comparison: "lte", threshold: { value: 1, unit: "percent" } } }], { category: "nonfunctional", status: "reviewed", tags: ["speed"] });
  add("req-private", "Other websites cannot change your designs", "critical", "Any page in the same browser could try to call a local address.", [
    { statement: "A change without the session token is refused." }, { statement: "Requests from another origin or host name are refused." }], { category: "nonfunctional", tags: ["privacy"], source: "Security review" });
  add("req-portable", "Projects can leave the app", "high", "A design should outlive the tool that made it.", [
    { statement: "A project can be saved as one file, as a folder for Git, or as a full backup with its history." }, { statement: "Every file is checked and shown before it is imported." }], { tags: ["files"] });
  add("req-single", "One program to start", "medium", "Nobody should have to install a database server to draw an architecture.", [
    { statement: "One command starts everything.", metric: "Server programs", limit: { comparison: "eq", threshold: { value: 1, unit: "count" } } }], { custom: "Constraint" });
  // Left without a link on purpose. The tour asks the reader to connect it.
  add("req-keyboard", "Every action works with the keyboard", "high", "Some people cannot use a mouse. Try it: link this requirement to the part that fulfills it, and the finding in Analyze disappears.", [
    { statement: "Parts can be selected, moved and connected without a mouse." }], { category: "nonfunctional", status: "draft", tags: ["accessibility"] });
}

function contracts(design: SampleBuilder) {
  const operation = (contract: string, name: string, method: string, path: string, parts: { request?: string[]; response?: string[]; errors?: string[]; about?: Record<string, string>; data?: Record<string, ReturnType<typeof ref>> }) => {
    const key = `${contract}/${name}`;
    return { id: id(key), name, method, path, request: fields(`${key}/request`, parts.request ?? [], parts.about), response: fields(`${key}/response`, parts.response ?? [], parts.about, parts.data), errors: fields(`${key}/errors`, parts.errors ?? [], parts.about) };
  };
  const refused = ["error: object", "error.code: string", "error.message: string"], about = { "error.message": "A sentence that the app can show as it is." };
  design.artifact("api", { kind: "contract", title: "Local web API", owner: part("server"), tags: ["http"], description: "The most important requests between the web app and the server. Try Files → Other formats to export this contract as OpenAPI.", body: {
    protocol: "http", version: "1", auth: "A session token on every change. The server also checks the host name and the origin.", operations: [
      operation("api", "listProjects", "GET", "/api/v1/projects", { response: ["projects: array", "projects.id: string", "projects.name: string", "projects.archived: boolean"], data: { projects: ref("data-entity", "storage/project") } }),
      operation("api", "readBranch", "GET", "/api/v1/projects/{projectId}/branches/{branchId}/state", { response: ["workingVersion: integer", "state: object", "history: object", "history.canUndo: boolean", "history.canRedo: boolean"], errors: refused, about: { ...about, workingVersion: "Goes up by one with every edit." }, data: { state: ref("data-entity", "storage/branch") } }),
      operation("api", "sendEdit", "POST", "/api/v1/projects/{projectId}/branches/{branchId}/commands", {
        request: ["commandId: string", "expectedWorkingVersion: integer", "kind: string", "payload: object"], response: ["workingVersion: integer", "state: object", "commandId: string"], errors: refused,
        about: { ...about, commandId: "A new ID for each edit. Sending the same edit twice has no second effect.", expectedWorkingVersion: "The version that the edit was made on. If the branch moved on, the edit is refused.", kind: "What to do, for example component.move." } }),
      operation("api", "saveRevision", "POST", "/api/v1/projects/{projectId}/branches/{branchId}/revisions", { request: ["expectedWorkingVersion: integer", "label: string", "note: string?"], response: ["id: string", "label: string", "createdAt: string"], errors: refused, about, data: { id: ref("data-attribute", "storage/revision.id") } }),
      operation("api", "startSimulation", "POST", "/api/v1/projects/{projectId}/runs", { request: ["source: object", "scenarioId: string", "sweep: object?"], response: ["runs: array", "runs.id: string", "runs.status: string"], errors: refused, about }),
    ],
  } });
  design.artifact("storage-contract", { kind: "contract", title: "Database access", owner: part("database"), description: "What the server may ask of the database file.", body: {
    protocol: "generic-data", version: "1", auth: "File permissions of the data folder. Only the server opens the file.", timeout: { value: 5, unit: "s" }, operations: [
      operation("storage-contract", "readState", "SELECT", "branches", { request: ["projectId: string", "branchId: string"], response: ["semantic_json: string", "presentation_json: string", "working_version: integer"] }),
      operation("storage-contract", "saveState", "UPDATE", "branches", { request: ["branchId: string", "expectedVersion: integer", "semantic_json: string", "presentation_json: string"], response: ["changes: integer"], about: { changes: "0 means that another edit came first." } }),
    ],
  } });
  design.artifact("file-contract", { kind: "contract", title: "Project files", owner: part("files"), description: "The files that SystemArch writes and reads.", body: {
    protocol: "generic-data", version: "1", auth: "You choose every file yourself.", operations: [
      operation("file-contract", "saveProject", "WRITE", "*.systemarch", { request: ["manifest: object", "semantic: object", "presentation: object", "assets: array?"], about: { manifest: "Lists every part with its checksum." } }),
      operation("file-contract", "openProject", "READ", "*.systemarch", { response: ["name: string", "collections: object", "notices: array"], errors: ["error: string"] }),
    ],
  } });
  design.artifact("route-contract", { kind: "contract", title: "Requests behind the front door", owner: part("boundary"), description: "The front door hands checked requests to a service. No time limit is declared here, so Analyze reports it.", body: {
    protocol: "http", version: "1", auth: "Already checked by the front door", operations: [operation("route-contract", "handle", "ANY", "/api/v1/…", { request: ["params: object", "body: object?"], response: ["status: integer", "body: object"] })],
  } });
  design.artifact("function-contract", { kind: "contract", title: "Storage functions", owner: part("storage"), description: "Plain function calls inside one program.", body: {
    protocol: "generic-data", version: "1", auth: "Same program", timeout: { value: 5, unit: "s" }, operations: [
      operation("function-contract", "transact", "CALL", "repository.transact", { request: ["action: object"], response: ["result: object"], about: { action: "Everything inside is saved together, or not at all." } }),
      operation("function-contract", "executeCommand", "CALL", "repository.executeCommand", { request: ["projectId: string", "branchId: string", "command: object"], response: ["workingVersion: integer", "state: object"] })],
  } });
  design.bind("api", "browser:http > server:http");
  design.bind("storage-contract", "server:sql > database:sql");
  design.bind("file-contract", "browser:files > files:access");
}

/** Contracts of the server's inner connections. The simulation service joins later. */
export function bindServices(design: SampleBuilder, keys: readonly string[]) {
  for (const key of keys) {
    design.bind("route-contract", `boundary:routes > ${key}:http`);
    design.bind("function-contract", `${key}:storage > storage:calls`);
  }
}

function storageModel(design: SampleBuilder) {
  const database = part("database"), text = (name: string, about: string, more = {}) => ({ name, type: "TEXT", about, ...more }), whole = (name: string, about: string, more = {}) => ({ name, type: "INTEGER", about, ...more });
  const model = tables("storage", [
    { key: "project", entity: "Project", table: "projects", level: "internal", owner: database, columns: [text("id", "Never changes", { key: true }), text("metadata_json", "Name, description and dates", { level: "confidential" }), whole("meta_version", "Counts changes to the name or description")],
      checks: [{ name: "meta_version_counts_up", column: "meta_version", expression: "meta_version >= 0" }], defaults: { meta_version: { kind: "number", value: "0" } } },
    { key: "branch", entity: "Branch", table: "branches", level: "internal", owner: database, columns: [text("id", "Never changes", { key: true }), text("project_id", "The project it belongs to"), text("name", "For example main"), text("head_revision_id", "The last saved revision", { nullable: true }), whole("working_version", "Goes up by one with every edit"), text("semantic_json", "The design itself", { level: "confidential" }), text("presentation_json", "Positions in every view")],
      references: [{ column: "project_id", table: "project", target: "id", onDelete: "no action" }], unique: [["project_id", "name"]], checks: [{ name: "working_version_counts_up", column: "working_version", expression: "working_version >= 0" }] },
    { key: "undo", entity: "Undo step", table: "undo_entries", level: "confidential", owner: database, columns: [text("branch_id", "The branch it belongs to", { key: true }), whole("position", "Order of the steps", { key: true }), text("before_json", "The design before the edit"), text("after_json", "The design after the edit"), text("summary", "Shown in the undo menu", { level: "internal" })],
      references: [{ column: "branch_id", table: "branch", target: "id", onDelete: "cascade" }] },
    { key: "revision", entity: "Revision", table: "revisions", level: "internal", owner: database, columns: [text("id", "Never changes", { key: true }), text("project_id", "The project it belongs to"), text("kind", "named, snapshot, merge and others"), text("parents_json", "One earlier revision, or two after a merge"), text("semantic_hash", "Checksum of the design"), text("label", "The name you gave it"), text("created_at", "When it was saved")],
      references: [{ column: "project_id", table: "project", target: "id" }, { column: "semantic_hash", table: "content", target: "hash" }], indexes: [["project_id", "created_at"]], checks: [{ name: "known_kind", column: "kind", expression: "kind IN ('named', 'recovery', 'snapshot', 'merge', 'import')" }] },
    { key: "content", entity: "Revision content", table: "revision_blobs", level: "confidential", owner: database, columns: [text("hash", "SHA-256 checksum. Equal content is stored once.", { key: true, level: "internal" }), text("content", "The saved design as JSON")] },
    { key: "run", entity: "Simulation run", table: "simulation_runs", level: "internal", owner: database, columns: [text("id", "Never changes", { key: true }), text("project_id", "The project it belongs to"), text("revision_id", "The exact design that was simulated"), text("scenario_json", "The assumptions that were used"), text("status", "queued, running, completed and others"), text("result_json", "The measured numbers", { nullable: true })],
      references: [{ column: "project_id", table: "project", target: "id" }, { column: "revision_id", table: "revision", target: "id" }], indexes: [["project_id"]], defaults: { status: { kind: "text", value: "queued" } } },
  ]);
  const one = { min: 1, max: 1 } as const, many = { min: 0, max: "many" } as const, relation = (name: string, from: string, to: string, end: { min: 0 | 1; max: 1 | "many" } = many) => ({ id: id(`storage/relation ${from} ${to}`), name, fromId: id(`storage/${from}`), toId: id(`storage/${to}`), from: one, to: end });
  design.artifact("storage-model", { kind: "data-model", title: "What the database stores", owner: database, tags: ["sqlite"], description: "The main tables of the real database, slightly shortened. Files → Other formats turns this into SQL or DBML.", body: {
    entities: model.entities,
    relations: [relation("has branches", "project", "branch", { min: 1, max: "many" }), relation("remembers steps", "branch", "undo"), relation("has revisions", "project", "revision"), relation("is shared by", "content", "revision", { min: 1, max: "many" }), relation("was simulated as", "revision", "run")],
    mappings: [...model.mappings, { id: id("storage/project file"), name: "Project file", shape: "document", dialect: "zip with JSON files", entityId: id("storage/project"), ownerRef: part("files"), partition: "One JSON file per part", consistency: "A manifest lists the checksum of every file",
      columns: [{ id: id("storage/project file#id"), name: "project.id", type: "string", attributeId: id("storage/project.id"), nullable: false }, { id: id("storage/project file#metadata"), name: "project.name", type: "string", attributeId: id("storage/project.metadata_json"), nullable: false }], indexes: [], foreignKeys: [] }],
  } });
  const [project, branch, undo, revision, content, run] = ["project", "branch", "undo", "revision", "content", "run"].map((key) => `storage/${key}`) as [string, string, string, string, string, string];
  design.arrange("storage-model", { [project]: [1, 0], [branch]: [0, 1], [undo]: [0, 2], [revision]: [1, 1], [content]: [2, 1], [run]: [1, 2] }, [300, 330]);
  design.arrange("storage-model", { [project]: [0, 0], [branch]: [1, 0], [undo]: [2, 0], [revision]: [1, 1], [content]: [2, 1], [run]: [3, 1] }, [290, 340], "From left to right");
}

function editFlow(design: SampleBuilder) {
  design.flow("edit-flow", { title: "Save an edit", owner: part("server"), description: "What happens after you move, rename or connect something. The Simulate tab follows these steps." }, {
    start: { kind: "start", name: "An edit arrives", at: [1, 0] },
    check: { kind: "action", name: "Check address and token", at: [1, 1], target: part("boundary"), description: "Refuses other websites and old browser windows." },
    apply: { kind: "action", name: "Apply the edit", at: [1, 2], target: part("projects"), description: "The whole design is checked again. A broken design is never saved." },
    current: { kind: "decision", name: "Is it based on the latest version?", at: [1, 3] },
    refresh: { kind: "action", name: "Load the latest version", at: [0, 4], target: part("projects"), description: "The web app shows the latest version, and the change is made again on top of it." },
    repeated: { kind: "recovery", name: "Edit applied again", at: [0, 5] },
    save: { kind: "action", name: "Save in one transaction", at: [1, 6], target: part("database"), description: "The design and its undo step are saved together, or not at all." },
    done: { kind: "end", name: "Saved", at: [1, 7] },
    locked: { kind: "timeout", name: "The file stayed locked", at: [2, 5], duration: { value: 50, unit: "ms" } },
    refused: { kind: "failure", name: "Explain what went wrong", at: [2, 4] },
    unchanged: { kind: "end", name: "Nothing changed", at: [2, 7] },
  }, [
    ["start", "check", "next"], ["check", "apply", "next"], ["check", "refused", "failure"], ["apply", "current", "next"], ["apply", "refused", "failure"],
    ["current", "save", "choice", { choice: "Yes", probability: .98 }], ["current", "refresh", "choice", { choice: "No, another edit came first", probability: .02 }],
    ["refresh", "repeated", "next"], ["refresh", "refused", "failure"], ["repeated", "save", "next"],
    ["save", "done", "next"], ["save", "locked", "timeout"], ["save", "refused", "failure"], ["locked", "refused", "next"], ["refused", "unchanged", "next"],
  ]);
}

function decisions(design: SampleBuilder) {
  const add = (key: string, title: string, status: "proposed" | "accepted" | "superseded", input: { context: string; options: [string, string][]; decision: string; reason: string; consequences: string; affected: ReturnType<typeof ref>[]; supersedes?: string }) =>
    design.artifact(key, { kind: "decision", title, owner: root, status: status === "accepted" ? "accepted" : status === "superseded" ? "deprecated" : "draft", body: {
      decisionStatus: status, context: input.context, options: input.options.map(([name, description]) => ({ id: id(`${key}/${name}`), name, description })), decision: input.decision, reason: input.reason, consequences: input.consequences,
      ...(input.supersedes && { supersedes: document(input.supersedes) }), affected: input.affected,
    } });
  add("dec-sqlite", "Keep everything in one database file", "accepted", {
    context: "Designs, revisions and results must be saved safely, without asking anyone to install a database server.",
    options: [["One SQLite file", "Real transactions and nothing to install."], ["Many JSON files", "Easy to read, but an interrupted save can leave half a change."], ["PostgreSQL", "Good for teams, but every user would have to run a server."]],
    decision: "One SQLite file", reason: "It gives real transactions and starts with the app.", consequences: "Two servers cannot share the data. The idea of a team server would change this decision.", affected: [part("database"), part("storage")],
  });
  add("dec-commands", "Send edits as small commands", "accepted", {
    context: "The app could send the whole design after each change, or only describe the change.",
    options: [["Small commands", "“Move this part here”, with the version it was made on."], ["The whole design", "Simple, but the last window to save would win."]],
    decision: "Small commands", reason: "The server can check each edit, undo it, and notice when two windows change the same branch.", consequences: "Every new kind of edit needs its own command and check.", affected: [part("commands"), part("projects"), document("api")],
  });
  add("dec-team", "Offer a server for teams", "proposed", {
    context: "Some teams want to work on one design together. Today they exchange files or use Git.",
    options: [["Stay on one computer", "No accounts and nothing to protect on a network."], ["Shared server", "Needs sign-in, a larger database and two running copies."]],
    decision: "", reason: "Open. The branch “idea/team-server” shows what it would look like.", consequences: "", affected: [part("server"), part("database")],
  });
}

/** The engineering documents that describe the app without background simulations. */
export function engineering(design: SampleBuilder) {
  requirements(design);
  storageModel(design);
  contracts(design);
  bindServices(design, serviceKeys.slice(0, 3));
  editFlow(design);
  decisions(design);
  const satisfies = (key: string, requirement: string, note = "") => design.trace(part(key), document(requirement), "satisfies", note);
  satisfies("computer", "req-offline", "Every part runs on this computer.");
  satisfies("projects", "req-saved", "Answers only after the transaction is finished.");
  satisfies("commands", "req-saved", "Sends an edit again with the same ID when no answer arrives.");
  satisfies("projects", "req-fast");
  satisfies("storage", "req-lock", "Waits up to five seconds for the file.");
  satisfies("boundary", "req-private");
  satisfies("exchange", "req-portable");
  satisfies("server", "req-single");
  design.trace(document("edit-flow"), document("req-saved"), "implements");
  design.trace(document("dec-sqlite"), document("req-single"), "related");
  design.trace(document("dec-commands"), ref("relationship", "browser:http > server:http"), "impacts");
  design.trace(document("storage-model"), part("database"), "documents");
  design.trace(ref("criterion", "req-saved/criterion 1"), ref("operation", "api/sendEdit"), "refines", "The expected version is part of every edit.");
  design.trace(document("file-contract"), document("storage-model"), "depends-on");
  design.trace(part("git"), document("req-portable"), "custom", "A folder with one small file per part keeps changes readable.", "makes easier");
}

/** Documents that belong to background simulations. They arrive with the same branch as the components. */
export function runDocuments(design: SampleBuilder) {
  design.artifact("req-background", { kind: "requirement", title: "Simulations never block editing", owner: root, tags: ["speed"], body: {
    category: "nonfunctional", rationale: "A long calculation should not freeze the page you are working on.", priority: "high", source: "Product goals", criteria: [
      { id: id("req-background/criterion 0"), statement: "At most eight simulations wait. The next one is refused with a clear message.", metric: "Waiting simulations", comparison: "lte", threshold: { value: 8, unit: "count" } },
      { id: id("req-background/criterion 1"), statement: "The same input gives the same result.", metric: "" }],
  } });
  design.artifact("run-events", { kind: "event-contract", title: "Simulation messages", owner: part("runner"), tags: ["messages"], description: "Messages between the simulation service and the job lane. Files → Other formats exports them as AsyncAPI.", body: {
    version: "1",
    messages: [
      { id: id("run-events/queued"), name: "RunQueued", description: "Everything the worker needs. It never reads the database.", headers: fields("run-events/queued/headers", ["runId: string"]), payload: fields("run-events/queued/payload", ["plan: object", "plan.seed: integer", "plan.horizonUs: integer", "plan.steps: array", "plan.resources: array"], { "plan.horizonUs": "Length of the simulated time in microseconds." }) },
      { id: id("run-events/finished"), name: "RunFinished", description: "The result and the recorded events.", headers: fields("run-events/finished/headers", ["runId: string"]), payload: fields("run-events/finished/payload", ["result: object", "resultHash: string", "trace: object"], { resultHash: "Equal inputs give an equal checksum." }) },
    ],
    channels: [
      { id: id("run-events/new"), name: "simulations.new", protocol: "message", messageIds: [id("run-events/queued")], publishers: [ref("interface", "runner:jobs")], subscribers: [ref("interface", "jobs:submit")], delivery: "at-most-once", ordering: "In the order they were started", retention: "Until the server stops", deduplication: "Not needed", correlation: "runId", deadLetter: "None. A run that was cut off is marked as interrupted at the next start." },
      { id: id("run-events/results"), name: "simulations.finished", protocol: "message", messageIds: [id("run-events/finished")], publishers: [ref("interface", "jobs:finished")], subscribers: [ref("interface", "runner:results")], delivery: "at-most-once", ordering: "One at a time", retention: "Saved with the run", deduplication: "Not needed", correlation: "runId", deadLetter: "None" },
    ],
  } });
  design.bind("run-events", "runner:jobs > jobs:submit", "jobs:finished > runner:results");
  const option = (key: string, name: string, description: string) => ({ id: id(`${key}/${name}`), name, description });
  design.artifact("dec-inline", { kind: "decision", title: "Calculate during the request", owner: root, status: "deprecated", body: {
    decisionStatus: "superseded", context: "The simplest way to run a simulation is inside the request that starts it.", options: [option("dec-inline", "During the request", "No queue and no second thread.")],
    decision: "During the request", reason: "Least code.", consequences: "Every other request waits until the calculation ends.", affected: [part("runner")],
  } });
  design.artifact("dec-worker", { kind: "decision", title: "Run simulations beside the server", owner: root, body: {
    decisionStatus: "accepted", context: "A run can take up to a minute, and one program answers all requests.", options: [option("dec-worker", "Worker thread", "Runs beside the server in the same program."), option("dec-worker", "In the browser", "Stops when the page is closed.")],
    decision: "Worker thread", reason: "Editing stays quick, and a run continues when the page is closed.", consequences: "Runs need a queue, a limit, and a way to cancel them.", supersedes: document("dec-inline"), affected: [part("runner"), part("jobs"), document("run-events")],
  } });
  design.trace(part("jobs"), document("req-background"), "satisfies", "Calculations happen in the lane.");
  design.trace(part("runner"), document("req-background"), "implements", "Refuses a ninth waiting simulation.");
  design.trace(document("dec-worker"), document("req-background"), "related");
}

function runFlows(design: SampleBuilder) {
  design.flow("run-flow", { title: "Start a simulation", owner: part("runner"), description: "From the button to the queue. The calculation itself follows in the background." }, {
    start: { kind: "start", name: "Run is pressed", at: [0, 0] },
    compile: { kind: "action", name: "Check the scenario", at: [0, 1], target: part("runner"), description: "Missing numbers stop the run. Nothing is filled in." },
    ready: { kind: "decision", name: "Is everything stated?", at: [0, 2] },
    record: { kind: "action", name: "Save the run", at: [0, 3], target: part("database"), description: "Together with the exact revision that is simulated." },
    queue: { kind: "send", name: "Add it to the queue", at: [0, 4], target: part("run-queue") },
    done: { kind: "end", name: "Waiting for its turn", at: [0, 5] },
    refused: { kind: "failure", name: "Say what is missing", at: [1, 3] },
    stopped: { kind: "end", name: "Not started", at: [1, 5] },
  }, [
    ["start", "compile", "next"], ["compile", "ready", "next"], ["compile", "refused", "failure"], ["ready", "record", "choice", { choice: "Yes", probability: .95 }], ["ready", "refused", "choice", { choice: "No", probability: .05 }],
    ["record", "queue", "next"], ["record", "refused", "failure"], ["queue", "done", "next"], ["queue", "refused", "failure"], ["refused", "stopped", "next"],
  ]);
  design.flow("follow-flow", { title: "Follow a simulation", owner: part("runner"), description: "Two things happen at once: the worker calculates, and the page asks for news. It uses parallel paths, a loop, and a message that is sent and received." }, {
    start: { kind: "start", name: "The run is saved", at: [1, 0] },
    split: { kind: "fork", name: "Work and watch", at: [1, 1], join: "meet" },
    queue: { kind: "send", name: "Send the job", at: [0, 2], target: part("run-queue") },
    take: { kind: "receive", name: "Take the job", at: [0, 3], target: part("run-queue") },
    calculate: { kind: "action", name: "Calculate", at: [0, 4], target: part("run-worker") },
    ask: { kind: "loop", name: "Still running?", at: [2, 2] },
    pause: { kind: "wait", name: "Wait a second", at: [3, 3], duration: { value: 1, unit: "s" } },
    status: { kind: "action", name: "Ask for the status", at: [3, 4], target: part("runner") },
    meet: { kind: "join", name: "Both are finished", at: [1, 5] },
    good: { kind: "decision", name: "Did it complete?", at: [1, 6] },
    show: { kind: "end", name: "Show the result", at: [0, 7] },
    failed: { kind: "failure", name: "Show the reason", at: [2, 7] },
    closed: { kind: "end", name: "No result", at: [2, 8] },
  }, [
    ["start", "split", "next"], ["split", "queue", "parallel"], ["split", "ask", "parallel"], ["queue", "take", "next"], ["take", "calculate", "next"], ["calculate", "meet", "next"],
    ["ask", "pause", "loop", { loopMax: 60 }], ["pause", "status", "next"], ["status", "ask", "next"], ["ask", "meet", "next"], ["meet", "good", "next"],
    ["good", "show", "choice", { choice: "Yes", probability: .97 }], ["good", "failed", "choice", { choice: "No", probability: .03 }], ["failed", "closed", "next"],
  ]);
}

interface EnvironmentInput {
  zones: [string, string, string][]; resources: [string, string, string, string, [string, number, "GiB" | "cores"][], string][]; instances: [string, string, string, string][]; routes: [string, string, string, string, string][];
}
/** The contents of one environment. Resources name their zone, and instances name their component and resource. */
export const environmentParts = (key: string, input: EnvironmentInput) => ({
  zones: input.zones.map(([zone, title, boundary]) => ({ id: id(`${key}/${zone}`), name: title, region: "This computer", boundary })),
  resources: input.resources.map(([resource, title, kind, zone, capacity, configuration]) => ({ id: id(`${key}/${resource}`), name: title, kind, zoneId: id(`${key}/${zone}`), configuration,
    capacity: capacity.map(([label, value, unit]) => ({ id: id(`${key}/${resource}/${label}`), name: label, quantity: { value, unit } })) })),
  instances: input.instances.map(([component, title, resource, configuration]) => ({ id: id(`${key}/${component} instance`), name: title, componentId: id(component), resourceId: id(`${key}/${resource}`), replicas: 1, configuration })),
  routes: input.routes.map(([from, to, title, protocol, boundary]) => ({ id: id(`${key}/${from} to ${to}`), name: title, fromId: id(`${key}/${from}`), toId: id(`${key}/${to}`), protocol, boundary })),
});

function deployment(design: SampleBuilder) {
  const environment = (key: string, name: string, description: string, input: EnvironmentInput) => ({ id: id(key), name, description, ...environmentParts(key, input) });
  const inside: [string, string, string, string][] = [["boundary", "Front door", "program", ""], ["projects", "Project service", "program", ""], ["runner", "Simulation service", "program", ""], ["run-queue", "Waiting jobs", "program", "In memory, up to 8 simulations"], ["run-worker", "Job worker", "program", "Worker thread, up to 1 GiB of memory"]];
  design.artifact("deployment", { kind: "deployment", title: "Where SystemArch runs", owner: root, description: "Two ways to start it. Everything stays on one computer in both.", body: { environments: [
    environment("env-normal", "Normal use", "npm start", {
      zones: [["browser-zone", "Browser", "Limits what a page may do"], ["process-zone", "Server program", "Accepts requests from this computer only"], ["disk-zone", "Data folder", "File permissions"]],
      resources: [["tab", "Browser tab", "Browser", "browser-zone", [], "http://127.0.0.1:4173"], ["program", "Node.js", "Program", "process-zone", [["Memory", 1, "GiB"], ["Processor", 1, "cores"]], "SYSTEMARCH_PORT changes the port"], ["folder", "Data folder", "Disk", "disk-zone", [["Space", 1, "GiB"]], ".systemarch/data"]],
      instances: [["browser", "Web app", "tab", ""], ["server", "Local server", "program", "One program for the pages and the API"], ...inside, ["database", "Database file", "folder", "systemarch.sqlite"]],
      routes: [["tab", "program", "Requests of the web app", "http", "Host, origin and session token are checked"], ["program", "folder", "Database file", "sqlite", "Only the server opens it"]],
    }),
    environment("env-development", "Development", "npm run dev", {
      zones: [["browser-zone", "Browser", "Limits what a page may do"], ["process-zone", "Development programs", "Accept requests from this computer only"]],
      resources: [["tab", "Browser tab", "Browser", "browser-zone", [], "http://127.0.0.1:5173"], ["vite", "Vite", "Program", "process-zone", [], "Serves the pages and reloads them after a change"], ["program", "Node.js", "Program", "process-zone", [], "API on port 4174"]],
      instances: [["browser", "Web app", "tab", ""], ["server", "Local server", "program", "Restarts after a change"]],
      routes: [["tab", "vite", "Pages", "http", ""], ["vite", "program", "Forwards API requests", "http", ""]],
    }),
  ] } });
  const normal = (key: string) => `env-normal/${key}`, inner = inside.map(([component], index) => [normal(`${component} instance`), [index, 3]] as const);
  design.arrange("deployment", {
    [normal("tab")]: [0, 0], [normal("browser instance")]: [0, 1], [normal("program")]: [2, 0], [normal("server instance")]: [2, 1], ...Object.fromEntries(inner), [normal("folder")]: [4, 0], [normal("database instance")]: [4, 1],
    "env-development/tab": [0, 0], "env-development/browser instance": [0, 1], "env-development/vite": [1, 0], "env-development/program": [2, 0], "env-development/server instance": [2, 1],
  }, [260, 150]);
}

/** Flows of the background simulations, the deployment and the tour. These follow the merge. */
export function completeEngineering(design: SampleBuilder, picture: Picture) {
  bindServices(design, ["runner"]);
  runFlows(design);
  deployment(design);
  design.artifact("tour", { kind: "documentation", title: "Start here: a tour of SystemArch", owner: root, tags: ["start here"], description: "What this sample shows, and one thing to try in every tab.", body: { markdown: tour, attachments: [picture] } });
  design.artifact("edit-notes", { kind: "documentation", title: "How an edit travels", owner: part("server"), description: "A short explanation for people who read the code.", body: { markdown: [
    "## From the mouse to the database", "", "1. The web app describes the change as a **command** and gives it an ID.", "2. The front door checks the host name, the origin and the session token.", "3. The project service applies the command to the saved design and checks the whole design again.",
    "4. The storage layer saves the new design and one undo step in a single transaction.", "5. The answer contains the saved design, and the web app shows it.", "", "| Situation | Result |", "| --- | --- |", "| The same command arrives twice | It is applied once |", "| Another window was faster | The edit is refused, and the latest version is loaded |", "| The design would be broken | Nothing is saved, and the reason is shown |",
    "", "The code starts in `apps/server/src/features/projects/routes.ts`.",
  ].join("\n") } });
  design.trace(document("edit-notes"), document("edit-flow"), "documents");
  design.trace(document("tour"), root, "documents");
  design.trace(document("run-flow"), document("req-background"), "implements");
}
