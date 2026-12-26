import assert from "node:assert/strict";
import { test } from "node:test";
import { sampleProjectId } from "@systemarch/local-http";
import { backgroundRuns, interiors, outline } from "../src/features/sample/architecture.js";
import { id, SampleBuilder } from "../src/features/sample/builder.js";
import { completeEngineering, engineering, runDocuments } from "../src/features/sample/engineering.js";
import { definitions } from "../src/features/sample/library.js";
import { openSample } from "../src/features/sample/sample.js";
import { scenarios } from "../src/features/sample/scenarios.js";
import { openLocal } from "./support/local.js";
import { temporaryDirectory } from "./support/server.js";

/** Storage whose sample can be opened. Simulations are counted and not calculated. */
async function open() {
  const folder = await temporaryDirectory(), { storage } = await openLocal(folder.path), started: string[] = [];
  const { repository } = storage, runner = { start: (_project: string, { scenarioId }: { scenarioId: string }) => { started.push(scenarioId); return []; } };
  const main = () => repository.branches(sampleProjectId).find(({ name }) => name === "main")!.id;
  return {
    storage, repository, started, main, open: () => openSample(storage, runner as never),
    design: () => repository.working.readState(sampleProjectId, main()).state,
    branches: () => repository.branches(sampleProjectId).map(({ name }) => name),
    labels: () => repository.revisions.list(sampleProjectId).map(({ label }) => label),
    async close() { storage.close(); await folder.remove(); },
  };
}
type Sample = Awaited<ReturnType<typeof open>>;

/** The sample as it was before external agents, with one revision. */
function writeOlderSample({ storage: { catalog }, repository, main }: Sample) {
  catalog.install(definitions(catalog.resolve));
  const design = SampleBuilder.create(catalog.resolve, "root", "SystemArch");
  for (const stage of [outline, interiors, engineering, backgroundRuns, runDocuments]) stage(design);
  completeEngineering(design, { hash: "0".repeat(64), mime: "image/png", size: 1, alt: "" });
  scenarios(design);
  design.reviseBody("tour", { markdown: "An older tour", attachments: [] });
  repository.insertImported({ id: sampleProjectId, name: "SystemArch", description: "", document: design.document(), assets: new Map() });
  repository.revisions.save(sampleProjectId, main(), repository.working.version(sampleProjectId, main()), "Complete sample");
}
function edit({ repository, main }: Sample, change: (design: { semantic: { components: Record<string, { name: string }>; artifacts: Record<string, { body: { markdown?: string } }> } }) => void) {
  const { state, workingVersion } = repository.working.readState(sampleProjectId, main()), next = structuredClone(state);
  change(next as never);
  repository.working.replaceState(sampleProjectId, main(), workingVersion, next, "My edit");
}

test("a new sample shows how external agents connect, and opening it again changes nothing", async () => {
  const sample = await open();
  try {
    sample.open();
    const { semantic } = sample.design(), version = sample.repository.working.version(sampleProjectId, sample.main()), runs = sample.started.length;
    for (const key of ["agent", "connector", "agent-service"]) assert.ok(semantic.components[id(key)], key);
    for (const key of ["req-agents", "agent-contract", "agent-flow", "dec-agents", "agent-guide"]) assert.ok(semantic.artifacts?.[id(key)], key);
    assert.ok(sample.branches().includes("feature/external-agents"));
    sample.open();
    assert.equal(sample.repository.working.version(sampleProjectId, sample.main()), version);
    assert.equal(sample.started.length, runs);
  } finally { await sample.close(); }
});

test("an older sample gets external agents once and keeps unsaved changes", async () => {
  const sample = await open();
  try {
    writeOlderSample(sample);
    edit(sample, ({ semantic }) => { semantic.components[id("server")]!.name = "My server"; });
    sample.open();
    const { semantic } = sample.design(), labels = sample.labels();
    assert.equal(semantic.components[id("server")]?.name, "My server");
    assert.ok(semantic.components[id("connector")]);
    assert.ok(labels.includes("Before adding external agents") && labels.includes("Merge external agents"));
    sample.open();
    assert.deepEqual(sample.labels(), labels);
  } finally { await sample.close(); }
});

test("an older sample with a conflicting change keeps it, and the new parts wait on their branch", async () => {
  const sample = await open();
  try {
    writeOlderSample(sample);
    edit(sample, ({ semantic }) => { semantic.artifacts[id("tour")]!.body.markdown = "My tour"; });
    sample.open();
    const { semantic } = sample.design(), tour = semantic.artifacts?.[id("tour")];
    assert.equal(tour?.kind === "documentation" && tour.body.markdown, "My tour");
    assert.equal(semantic.components[id("connector")], undefined);
    assert.ok(sample.branches().includes("feature/external-agents"));
  } finally { await sample.close(); }
});
