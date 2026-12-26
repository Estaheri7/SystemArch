import { readFileSync } from "node:fs";
import { captureBlueprint } from "@systemarch/domain";
import type { ArchitectureDocument } from "@systemarch/domain";
import { buildPack, readPack, readZip, writeZip } from "@systemarch/interchange";
import type { PackContent, PackInfo } from "@systemarch/interchange";
import { sampleProjectId } from "@systemarch/local-http";
import { sweepParameters } from "@systemarch/simulation";
import { createHash } from "node:crypto";
import type { openStorage } from "../../infra/db/storage.js";
import type { simulationRunner } from "../simulation/runner.js";
import { externalAgents } from "./agents.js";
import { backgroundRuns, interiors, outline, teamServer } from "./architecture.js";
import { id, SampleBuilder } from "./builder.js";
import { completeEngineering, engineering, runDocuments } from "./engineering.js";
import type { Picture } from "./engineering.js";
import { blueprintPack, definitionPack, definitions, visualPack, visuals } from "./library.js";
import { scenarios, teamScenario } from "./scenarios.js";

type Storage = Awaited<ReturnType<typeof openStorage>>;
type Runner = ReturnType<typeof simulationRunner>;

const name = "SystemArch";
const description = "The architecture of this app, drawn with itself. A sample with something to explore in every tab.";

function installPack({ packs }: Storage, info: PackInfo, content: PackContent) {
  const archive = writeZip(buildPack(info, content, packs.visualHash));
  packs.install(readPack(readZip(archive)), archive);
}

const picture = () => {
  const bytes = readFileSync(new URL("../../../assets/sample-overview.png", import.meta.url));
  const about: Picture = { hash: createHash("sha256").update(bytes).digest("hex"), mime: "image/png", size: bytes.length, alt: "The outside view of SystemArch in 3D, exported from this project" };
  return { bytes, about };
};

const agentsBranch = "feature/external-agents", untouched = "Complete sample";

/** Save one revision. Without a document it keeps the current content. */
function saveRevision({ repository: { revisions, working } }: Storage, branchId: string, label: string, note: string, document?: ArchitectureDocument) {
  if (document) working.replaceState(sampleProjectId, branchId, working.readState(sampleProjectId, branchId).workingVersion, document, label);
  return revisions.save(sampleProjectId, branchId, working.readState(sampleProjectId, branchId).workingVersion, label, note).id;
}

/** Write the project step by step, the way a person would, so that its history is real. */
function writeProject(storage: Storage) {
  const { repository, catalog } = storage, { revisions, working } = repository, { bytes, about } = picture();

  installPack(storage, visualPack, { kind: "visual", visuals, icons: new Map() });
  installPack(storage, definitionPack, { kind: "definition", definitions: definitions(catalog.resolve) });

  const design = SampleBuilder.create(catalog.resolve, "root", name, "The outside view. Open a part to see what is inside.");
  outline(design);
  repository.insertImported({ id: sampleProjectId, name, description, document: design.document(), assets: new Map([[about.hash, new Uint8Array(bytes)]]) });
  const main = repository.branches(sampleProjectId)[0]!.id;
  const save = (branchId: string, label: string, note: string, document?: ArchitectureDocument) => saveRevision(storage, branchId, label, note, document);

  save(main, "First outline", "The four parts that everything else builds on.");
  interiors(design);
  const detailed = save(main, "Look inside the parts", "Adds files, the command line, the shared packages, and the inside of the web app and the server.", design.document());

  const background = revisions.fork(sampleProjectId, "feature/background-simulations", detailed), lane = design.copy();
  backgroundRuns(lane);
  runDocuments(lane);
  save(background, "Run simulations in the background", "A queue and a worker, made from the reusable job lane.", lane.document());

  engineering(design);
  save(main, "Write down requirements, contracts and tables", "Documents for everything that is not a simulation.", design.document());
  const merge = (sourceBranchId: string, label: string, note: string) => {
    const request = { sourceBranchId, targetBranchId: main, resolutions: {} };
    revisions.merge(sampleProjectId, request, revisions.previewMerge(sampleProjectId, request).fingerprint, label, note);
  };
  merge(background, "Merge background simulations", "Both branches changed different parts, so nothing had to be decided by hand.");

  backgroundRuns(design);
  runDocuments(design);
  completeEngineering(design, about);
  scenarios(design);
  const measured = save(main, "Add scenarios, checks and review rules", "Everything that Simulate and Analyze need.", design.document());
  // The template is the plain server, without the address for agents.
  const template = design.document();

  const agents = revisions.fork(sampleProjectId, agentsBranch, measured);
  externalAgents(design);
  save(agents, "Let coding agents ask and propose", "A connector, a service that keeps proposals, and the rules for both.", design.document());
  merge(agents, "Merge external agents", "From here on, Claude, Codex and other agents can work with a design.");

  const team = revisions.fork(sampleProjectId, "idea/team-server", revisions.head(sampleProjectId, main)!), idea = design.copy();
  teamServer(idea);
  teamScenario(idea);
  idea.reviseBody("dec-team", { decision: "Shared server", reason: "Worth trying: two servers behind one address, with a cache in front of a larger database.", consequences: "Sign-in, updates and backups would need an owner." });
  const sketched = save(team, "Sketch a server for teams", "An idea, not a plan. The load scenario shows what happens while one server restarts.", idea.document());

  // Both branches change the same decision, so that a merge has something to decide.
  design.reviseBody("dec-team", { reason: "Open. Most people work alone, and files and Git cover the rest. The branch “idea/team-server” shows what a server would look like." });
  const complete = save(main, untouched, "Go back to this revision to get the untouched sample.", design.document());
  // Undo should not take the sample apart.
  for (const branch of [main, background, agents, team]) working.clearHistory(sampleProjectId, branch);

  const capture = (omitIds: string[]) => captureBlueprint(template, {
    mode: "scope", scopeId: id("server-interior"), componentIds: [], viewIds: [id("server-world"), id("server-diagram")], omitIds,
    artifactIds: [id("route-contract"), id("function-contract"), id("run-events")],
    parameters: [{ key: "workers", label: "Workers for background jobs", componentId: id("run-worker"), propertyKey: "replicas" }],
  });
  // The links to requirements belong to this project, so the template leaves them out.
  const blueprint = capture(capture([]).externals.map((external) => external.id));
  installPack(storage, blueprintPack, { kind: "blueprint", blueprint, assets: new Map() });
  return { complete, sketched, document: design.document() };
}

function startRuns(runner: Runner, { complete, sketched, document }: ReturnType<typeof writeProject>) {
  const run = (scenarioKey: string, revisionId = complete) => runner.start(sampleProjectId, { source: { kind: "revision", revisionId }, scenarioId: id(scenarioKey) });
  const sweep = (scenarioKey: string, path: string[], values: number[]) => {
    const scenario = document.semantic.scenarios?.[id(scenarioKey)];
    const label = scenario?.kind === "load" ? sweepParameters(document, scenario).find((entry) => entry.path.join() === path.join())?.label : undefined;
    if (!label) throw new Error("The sample project compares a number that its scenario does not have.");
    runner.start(sampleProjectId, { source: { kind: "revision", revisionId: complete }, scenarioId: id(scenarioKey), sweep: { path, label, values } });
  };
  run("load-person");
  run("load-team", sketched);
  run("load-queue");
  // Checks use the latest run of a scenario, so the scenario itself comes after its comparison.
  sweep("load-script", ["arrivals", "meanInterval"], [20, 15, 12, 10, 8]);
  run("load-script");
  sweep("load-lock", ["calls", id("edit-flow/save"), "maxRetries"], [0, 1, 2, 3, 4, 5]);
  run("load-lock");
}

/**
 * A sample from before external agents gets them the way a person would add them: on a branch that starts at the untouched
 * sample, and then as a merge. Changes made by the person stay. If both changed the same thing, the branch waits for a decision.
 */
function addAgents(storage: Storage, runner: Runner) {
  const { repository, catalog } = storage, { revisions, working } = repository, branches = repository.branches(sampleProjectId);
  const start = revisions.list(sampleProjectId).find(({ label, kind }) => label === untouched && kind === "named"), main = branches.find(({ name: branch }) => branch === "main");
  if (!start || !main || branches.some(({ name: branch }) => branch === agentsBranch)) return;
  const complete = repository.transact(() => {
    const { bytes, about } = picture(), design = SampleBuilder.from(catalog.resolve, "root", revisions.read(sampleProjectId, start.id).state);
    repository.assets.put(sampleProjectId, about.mime, bytes);
    externalAgents(design);
    design.reviseBody("tour", { attachments: [about] });
    const agents = revisions.fork(sampleProjectId, agentsBranch, start.id);
    saveRevision(storage, agents, `${untouched} with external agents`, "Go back to this revision to get the untouched sample.", design.document());
    working.clearHistory(sampleProjectId, agents);
    // Unsaved work becomes a revision of its own first, so it can always be found again.
    revisions.pin(sampleProjectId, main.id, "Before adding external agents");
    const request = { sourceBranchId: agents, targetBranchId: main.id, resolutions: {} }, preview = revisions.previewMerge(sampleProjectId, request);
    if (!preview.ready) return undefined;
    revisions.merge(sampleProjectId, request, preview.fingerprint, "Merge external agents", "The sample now shows how Claude, Codex and other agents work with a design. Your own changes are still here.");
    return revisions.head(sampleProjectId, main.id)!;
  });
  // The model changed, so the checks need new runs.
  if (complete) for (const key of ["load-person", "load-queue", "load-script", "load-lock"]) runner.start(sampleProjectId, { source: { kind: "revision", revisionId: complete }, scenarioId: id(key) });
}

/** The sample project, created on the first call. Later calls return the same project with every change made to it. */
export function openSample(storage: Storage, runner: Runner) {
  const { repository } = storage;
  if (!repository.exists(sampleProjectId)) {
    const written = repository.transact(() => writeProject(storage));
    // The project is complete without its runs, so a full queue must not stop it from opening.
    try { startRuns(runner, written); } catch (error) { console.error(`The sample project has no finished simulations yet. ${error instanceof Error ? error.message : ""}`); }
  }
  let project = repository.get(sampleProjectId);
  if (project.archived) project = repository.change(project.id, project.metaVersion, { archived: false });
  // The sample opens without them too.
  try { addAgents(storage, runner); } catch (error) { console.error(`The sample project could not be extended. ${error instanceof Error ? error.message : ""}`); }
  return repository.get(project.id);
}
