import { ref } from "./builder.js";
import type { SampleBuilder } from "./builder.js";
import { appPage, codePackage, jobLane, olderCodePackage } from "./library.js";

const web = { protocol: "http" }, inProcess = { protocol: "in-process" }, message = { protocol: "message" }, sql = { protocol: "sql" }, file = { protocol: "file" }, module = { protocol: "esm" };

/** The outside view: who uses SystemArch, what runs, and where the data is kept. */
export function outline(design: SampleBuilder) {
  design.relationshipKind("uses", "uses", "The person at the start works with the program at the end.");
  design.component("architect", "root", "You", "actor", { description: "The person who designs a system. There are no accounts: everything belongs to the person at this computer." });
  design.component("browser", "root", "Web app", "web-client", { description: "The pages you see. It draws the 3D world and the diagrams, and sends every edit to the local server.", values: { protocol: "http" }, tags: ["zone:browser", "code:apps/web"] });
  design.component("server", "root", "Local server", "node-service", {
    description: "One small program on your computer. It serves the web app, checks every edit and owns the database.",
    values: { "replica-count": 1, "event-loop-workers": 1, "assumed-service-time": { value: 8, unit: "ms" }, "memory-limit": { value: 1_024, unit: "MiB" } }, tags: ["zone:server", "code:apps/server"],
  });
  design.component("database", "root", "Project database", "sqlite", {
    description: "A single file, .systemarch/data/systemarch.sqlite. It holds every project, revision, picture and simulation run.",
    values: { "replica-count": 1, persistence: "disk", "journal-mode": "wal", "assumed-service-time": { value: 3, unit: "ms" } }, tags: ["zone:disk"],
  });

  design.port("browser:http", "Requests", "out", "sync-request", web);
  design.port("server:http", "Local web address", "in", "sync-request", web);
  design.port("server:sql", "Stored data", "out", "data-access", sql);
  design.port("database:sql", "Database file", "bidirectional", "data-access", sql);
  design.link("architect", "browser", { custom: "uses" }, "Designs a system");
  design.link("browser:http", "server:http", "calls", "Reads projects and sends edits", { properties: { address: "127.0.0.1:4173", "reaches-the-internet": false } });
  design.link("server:sql", "database:sql", "writes", "Reads and saves projects", { properties: { transactions: true } });

  design.view("world", "root", "3D overview", "world", { architect: [0, 3], browser: [4, 0], server: [9, 0], database: [14, 0] });
  design.view("diagram", "root", "Diagram", "structural", { architect: [0, 220], browser: [300, 0], server: [680, 0], database: [1_060, 0] });
}

/** Files, the command line and shared code, plus what is inside the web app, the server and the packages. */
export function interiors(design: SampleBuilder) {
  design.component("cli", "root", "Command line tool", "cli-client", { description: "Checks, compares, simulates and exports project files without the web app. Run it with: npm run cli -- --help", tags: ["zone:terminal", "code:packages/cli"] });
  design.component("files", "root", "Project files", "filesystem", {
    description: "Files you chose to save: projects, folders, full backups, packs and exported diagrams.",
    values: { "encryption-at-rest": false, "mount-path": "Any folder you choose" }, tags: ["zone:disk"],
  });
  design.component("git", "root", "Git repository", "git-repository", { description: "Optional. A project saved as a folder has one small file per part, so changes are easy to read in Git.", values: { branch: "main", "auth-mode": "none" } });
  design.component("packages", "root", "Shared packages", "composite", { description: "The rules of the design model and the engines that work on it. The web app, the server and the command line tool all use the same code.", tags: ["code:packages"] });
  design.component("computer", "root", "Your computer", "deployment-node", { description: "Everything runs here. Nothing needs a network connection.", values: { memory: { value: 16, unit: "GiB" } } });

  design.port("browser:files", "Download or choose a file", "out", "data-access", file);
  design.port("cli:files", "Read and write files", "out", "data-access", file);
  design.port("files:access", "Files", "bidirectional", "data-access", file);
  design.link("architect", "cli", { custom: "uses" }, "Automates checks");
  design.link("browser:files", "files:access", "writes", "Exports and imports");
  design.link("cli:files", "files:access", "reads", "Checks project files");
  design.link("git", "files", "references", "Tracks project folders");
  design.link("server", "computer", "deploys-on", "Runs on");

  // Shared packages
  design.scope("packages-interior", "packages", "Shared packages", "The arrows show which package builds on which. The design model does not depend on any of the others.");
  const code = (key: string, name: string, packageName: string, description: string, offers: string[], pure = true) =>
    design.component(key, "packages-interior", name, codePackage, { description, values: { "package-name": packageName, "runs-in": "everywhere", offers, pure }, tags: [`code:packages/${packageName.split("/")[1]}`] });
  code("domain", "Design model", "@systemarch/domain", "What a design may contain, how an edit changes it, and how two versions are compared and merged.", ["validateDocument", "reduceEdit", "diffDocuments", "mergeDocuments"]);
  code("catalog", "Component catalog", "@systemarch/catalog", "The built-in components with their properties and ports.", ["starters", "expandedCatalog"]);
  code("interchange", "File formats", "@systemarch/interchange", "Project files, backups, packs, diagrams, and imports such as OpenAPI and SQL.", ["buildPack", "readNativeProject", "render"]);
  code("analysis", "Review engine", "@systemarch/analysis", "Review rules, connection queries, and the effect of a change.", ["review", "query", "impact"]);
  // An older definition version on purpose: the inspector offers the upgrade.
  design.component("simulation", "packages-interior", "Simulation engine", olderCodePackage, {
    description: "Follows a flow step by step or runs thousands of requests through it. The same input always gives the same result. This component still uses version 1.0.0 of “Code package”, so you can try an upgrade.",
    values: { "package-name": "@systemarch/simulation", "runs-in": "everywhere" }, tags: ["code:packages/simulation"],
  });
  code("messages", "Local web messages", "@systemarch/local-http", "The shape of every request and answer between the web app and the server.", ["projectsPath", "startRunSchema"]);
  design.port("domain:import", "Import", "in", "generic", module);
  design.port("interchange:import", "Import", "in", "generic", module);
  design.port("simulation:import", "Import", "in", "generic", module);
  design.port("packages:model", "Design model", "in", "generic", { ...module, mapping: "domain:import" });
  design.port("packages:formats", "File formats", "in", "generic", { ...module, mapping: "interchange:import" });
  design.port("packages:simulation", "Simulation engine", "in", "generic", { ...module, mapping: "simulation:import" });
  for (const key of ["catalog", "interchange", "analysis", "simulation", "messages"]) design.link(key, "domain", "depends-on", "Builds on the design model");
  design.link("messages", "simulation", "depends-on", "Describes results");
  design.link("browser", "packages:model", "depends-on", "Checks edits before sending", { properties: { packages: "all except cli" } });
  design.link("server", "packages:simulation", "depends-on", "Checks and simulates", { properties: { packages: "domain, catalog, interchange, simulation, local-http" } });
  design.link("cli", "packages:formats", "depends-on", "Reads the same files", { properties: { packages: "domain, catalog, interchange, analysis, simulation" } });
  design.group("foundations", "packages-interior", "Foundations", ["domain", "catalog", "messages"]);
  design.group("engines", "packages-interior", "Engines", ["interchange", "analysis", "simulation"]);

  // Web app
  design.scope("browser-interior", "browser", "Web app", "Every tab is one page. Pages that change the design share one queue of edits.");
  design.relationshipKind("opens", "opens", "The page at the start shows the page at the end.");
  const page = (key: string, name: string, purpose: string, saves: boolean, main?: string) =>
    design.component(key, "browser-interior", name, appPage, { description: purpose, values: { purpose, "saves-changes": saves, ...(main && { "main-package": ref("component", main) }) } });
  page("shell", "Workspace", "Holds the tabs, the current branch and the saved state.", true);
  page("architecture-page", "Architecture tab", "What are the parts, and how are they connected?", true, "domain");
  page("engineering-page", "Engineering tab", "Why is it built this way, and what exactly was agreed?", true, "domain");
  page("analysis-page", "Analyze tab", "What is missing, and what would a change affect?", true, "analysis");
  page("simulation-page", "Simulate tab", "What follows from the numbers we assume?", true, "simulation");
  page("history-page", "History tab", "What changed, and can we go back?", true, "domain");
  page("library-page", "Library tab", "Which parts can we use again?", true, "interchange");
  page("files-page", "Files tab", "How do we share it with others and with other tools?", true, "interchange");
  design.component("three", "browser-interior", "3D drawing", olderCodePackage, { description: "An open-source library that draws the 3D world.", values: { "package-name": "three", "runs-in": "browser" } });
  design.component("canvas", "browser-interior", "Diagram canvas", olderCodePackage, { description: "An open-source library for diagrams that can be moved and zoomed.", values: { "package-name": "@xyflow/react", "runs-in": "browser" } });
  design.component("commands", "browser-interior", "Edit queue", "service", { description: "Sends one edit at a time and waits for the answer. An edit that fails can be sent again without being applied twice.", values: { replicas: 1 } });
  design.component("client", "browser-interior", "Request client", "service", { description: "Adds the session token to every change and checks the shape of every answer.", values: { protocol: "http" } });
  const pages = ["architecture-page", "engineering-page", "analysis-page", "simulation-page", "history-page", "library-page", "files-page"];
  for (const key of pages) design.link("shell", key, { custom: "opens" }, "Opens");
  design.link("architecture-page", "three", "depends-on", "Draws the 3D world");
  design.link("architecture-page", "canvas", "depends-on", "Draws the diagram");
  design.link("engineering-page", "canvas", "depends-on", "Draws flows and tables");
  for (const key of ["architecture-page", "engineering-page", "analysis-page", "simulation-page"]) design.link(key, "commands", "depends-on", "Saves edits");
  for (const key of ["simulation-page", "history-page", "library-page", "files-page"]) design.link(key, "client", "depends-on", "Loads and starts work");
  design.port("commands:send", "Next edit", "out", "sync-request", inProcess);
  design.port("client:edits", "Edits", "in", "sync-request", inProcess);
  design.port("client:http", "Requests", "out", "sync-request", web);
  design.port("files-page:files", "Download or choose a file", "out", "data-access", file);
  design.port("browser:http", "Requests", "out", "sync-request", { ...web, mapping: "client:http" });
  design.port("browser:files", "Download or choose a file", "out", "data-access", { ...file, mapping: "files-page:files" });
  design.link("commands:send", "client:edits", "calls", "Sends one edit");
  design.group("pages", "browser-interior", "Tabs", pages);
  design.group("libraries", "browser-interior", "Open-source libraries", ["three", "canvas"]);

  // Server
  design.scope("server-interior", "server", "Local server", "Every request enters through one guarded door. Only the storage layer talks to the database.");
  design.component("boundary", "server-interior", "Front door", "api-gateway", { description: "Accepts requests from this computer's browser only. Checks the address, the origin and the session token.", values: { protocol: "http", authentication: "token" }, tags: ["code:infra/http"] });
  const service = (key: string, name: string, description: string, folder: string) => design.component(key, "server-interior", name, "service", { description, values: { protocol: "http", replicas: 1 }, tags: [`code:${folder}`] });
  service("projects", "Project service", "Creates projects, applies edits, and handles undo and redo.", "features/projects");
  service("revisions", "Revision service", "Saves named revisions, starts branches and merges them.", "features/projects");
  service("exchange", "Exchange service", "Imports and exports projects, packs, backups and formats of other tools.", "features/exchange");
  service("storage", "Storage layer", "The only code that reads and writes the database. Checks every design before it is saved.", "infra/db");
  design.port("boundary:http", "Local web address", "in", "sync-request", web);
  design.port("boundary:routes", "Checked requests", "out", "sync-request", web);
  design.port("storage:calls", "Storage functions", "in", "sync-request", inProcess);
  design.port("storage:sql", "Database access", "out", "data-access", sql);
  design.port("server:http", "Local web address", "in", "sync-request", { ...web, mapping: "boundary:http" });
  design.port("server:sql", "Stored data", "out", "data-access", { ...sql, mapping: "storage:sql" });
  for (const [key, label] of [["projects", "Projects and edits"], ["revisions", "Revisions and branches"], ["exchange", "Files and packs"]] as const) serviceLinks(design, key, label);
  design.group("services", "server-interior", "Services", ["projects", "revisions", "exchange"]);

  design.place("world", { cli: [4, 8], files: [14, 8], git: [19, 8], packages: [8, 5], computer: [9, -5] });
  design.place("diagram", { cli: [300, 520], files: [1_060, 520], git: [1_400, 520], packages: [680, 330], computer: [680, -200] }, {
    // Around the packages instead of behind them.
    "browser:files > files:access": { style: "orthogonal", waypoints: [{ x: 392, y: 115 }, { x: 980, y: 115 }, { x: 980, y: 555 }] },
  });
  design.view("grouped", "root", "Diagram with curved lines", "structural", { architect: [0, 220], browser: [300, 0], server: [680, 0], database: [1_060, 0], cli: [300, 520], files: [1_060, 520], git: [1_400, 520], packages: [680, 330], computer: [680, -200] }, {
    routes: { "browser:files > files:access": { style: "curved", waypoints: [] }, "cli > packages:formats": { style: "curved", waypoints: [] }, "server > packages:simulation": { style: "straight", waypoints: [] }, "browser > packages:model": { style: "orthogonal", waypoints: [{ x: 560, y: 200 }] } },
  });
  design.view("browser-world", "browser-interior", "3D overview", "world", { shell: [9, 0], ...Object.fromEntries(pages.map((key, index) => [key, [index * 3, 4] as const])), three: [0, 9], canvas: [4, 9], commands: [9, 9], client: [14, 10] });
  const cards = { shell: [780, 0], ...Object.fromEntries(pages.map((key, index) => [key, [index * 260, 190] as const])), three: [0, 420], canvas: [260, 420], commands: [650, 420], client: [1_170, 420] } as const;
  design.view("browser-diagram", "browser-interior", "Diagram", "structural", cards);
  design.view("browser-folded", "browser-interior", "Diagram, tabs folded", "structural", cards, { collapsed: ["pages"] });
  design.view("server-world", "server-interior", "3D overview", "world", { boundary: [0, 3], projects: [5, 0], revisions: [5, 3], exchange: [5, 6], storage: [10, 3] });
  design.view("server-diagram", "server-interior", "Diagram", "structural", { boundary: [-160, 200], projects: [330, 0], revisions: [330, 200], exchange: [330, 400], storage: [820, 200] });
  design.view("packages-world", "packages-interior", "3D overview", "world", { catalog: [0, 0], interchange: [3, 0], analysis: [6, 0], simulation: [9, 0], messages: [12, 3], domain: [5, 5] });
  design.view("packages-diagram", "packages-interior", "Diagram", "structural", { catalog: [0, 0], interchange: [0, 120], analysis: [0, 240], simulation: [0, 360], messages: [0, 480], domain: [660, 90] });
}

/** A service behind the front door that also uses the storage layer. */
export function serviceLinks(design: SampleBuilder, key: string, label: string) {
  design.port(`${key}:http`, "Requests", "in", "sync-request", web);
  design.port(`${key}:storage`, "Storage functions", "out", "sync-request", inProcess);
  design.link("boundary:routes", `${key}:http`, "routes-to", label);
  design.link(`${key}:storage`, "storage:calls", "calls", "Reads and saves");
}
export const serviceKeys = ["projects", "revisions", "exchange", "runner"] as const;

/** Simulations in the background. This stage is written on its own branch and merged. */
export function backgroundRuns(design: SampleBuilder) {
  design.component("runner", "server-interior", "Simulation service", "service", { description: "Checks a scenario, saves the run and hands it to the job lane. Up to eight simulations can wait.", values: { protocol: "http", replicas: 1 }, tags: ["code:features/simulation"] });
  design.instance("jobs", "server-interior", "Simulation lane", jobLane, {
    "lane:submit": "jobs:submit", "lane:finished": "jobs:finished", "lane-interior": "jobs-interior", "lane-queue": "run-queue", "lane-worker": "run-worker", "lane-world": "jobs-world", "lane-diagram": "jobs-diagram",
  }, { description: "Made from the reusable “Job lane” in the Library. Calculations run beside the server, so editing never waits for them.", values: { workers: 1 } });
  serviceLinks(design, "runner", "Simulations");
  design.port("runner:jobs", "New simulation", "out", "async-message", message);
  design.port("runner:results", "Finished simulation", "in", "async-message", message);
  design.link("runner:jobs", "jobs:submit", "publishes", "Queues a simulation");
  design.link("jobs:finished", "runner:results", "publishes", "Returns the result");
  design.place("server-world", { runner: [5, 9], jobs: [10, 9] });
  design.place("server-diagram", { runner: [330, -200], jobs: [820, -200] });
}

/** An idea on its own branch: the same product for a team. Nothing of this exists yet. */
export function teamServer(design: SampleBuilder) {
  design.revise("server", { name: "Team server A", description: "The local server, installed on a machine that the whole team can reach. This is an idea, not a finished feature." });
  design.component("server-b", "root", "Team server B", "node-service", { description: "A second copy, so that one can be updated while the other keeps working.", values: { "replica-count": 1 }, tags: ["zone:server", "idea"] });
  design.component("balancer", "root", "Load balancer", "load-balancer", { description: "Takes turns between the two servers.", values: { strategy: "round-robin" }, tags: ["zone:server", "idea"] });
  design.component("session-cache", "root", "Project cache", "redis", { description: "Keeps projects that were opened a moment ago.", values: { eviction: "lru", "assumed-service-time": { value: 1, unit: "ms" } }, tags: ["zone:server", "idea"] });
  design.component("team-database", "root", "Team database", "postgresql", { description: "Replaces the single file, because two servers write at the same time.", values: { "replica-count": 1, replication: "streaming" }, tags: ["zone:server", "idea"] });
  design.port("balancer:in", "Team address", "in", "sync-request", web);
  design.port("balancer:out", "Chosen server", "out", "sync-request", web);
  design.port("server-b:http", "Requests", "in", "sync-request", web);
  design.port("server-b:sql", "Stored data", "out", "data-access", sql);
  design.port("session-cache:data", "Cached projects", "bidirectional", "data-access", sql);
  design.port("team-database:sql", "Shared data", "bidirectional", "data-access", sql);
  design.link("balancer:out", "server:http", "routes-to", "Every other request");
  design.link("balancer:out", "server-b:http", "routes-to", "Every other request");
  design.link("server:sql", "session-cache:data", "reads", "Looks up projects");
  design.link("server-b:sql", "session-cache:data", "reads", "Looks up projects");
  design.link("server-b:sql", "team-database:sql", "writes", "Saves projects");
  design.group("idea", "root", "Team idea", ["balancer", "server-b", "session-cache", "team-database"]);
  design.place("world", { balancer: [9, -9], "server-b": [14, -5], "session-cache": [19, -2], "team-database": [19, -8] });
  design.place("diagram", { balancer: [680, -400], "server-b": [1_060, -200], "session-cache": [1_400, -100], "team-database": [1_400, -320] });
}
