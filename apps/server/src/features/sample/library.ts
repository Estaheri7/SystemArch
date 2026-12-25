import { definitionSchema } from "@systemarch/catalog";
import { canonicalJson } from "@systemarch/domain";
import type { Definition, DefinitionPin } from "@systemarch/domain";
import type { PackInfo, Visual } from "@systemarch/interchange";
import { digest } from "../../infra/db/revisions.js";
import { id, SampleBuilder } from "./builder.js";
import type { Resolve } from "./builder.js";

/** Raise a version here whenever its content changes. An installed version never changes. */
const version = "1.0.0";
const info = (packId: string, name: string, description: string): PackInfo => ({
  packId: `systemarch.examples/${packId}`, version, name, description, license: "Included with SystemArch", author: "SystemArch",
  provenance: "Part of the built-in sample project.",
});
export const visualPack = info("building-block-looks", "Looks for app pages and packages", "Two looks used by the sample project: one for the pages of the app and one for its code packages.");
export const definitionPack = info("building-blocks", "SystemArch building blocks", "The custom components of the sample project: an app page, a code package in two versions, and a job lane with its own interior.");
export const blueprintPack = info("local-first-server", "Local-first server", "The server of the sample project as a template: a guarded entrance, services, one storage layer, and a lane for background jobs.");

export const visuals: Visual[] = [
  { id: "systemarch.examples/app-page", version, name: "App page", silhouette: "Clients", colors: { top: "#ffd27a", left: "#c98a2b", right: "#e3a743", accent: "#fff1cf" } },
  { id: "systemarch.examples/code-package", version, name: "Code package", silhouette: "Delivery", colors: { top: "#c9b6ff", left: "#6f55c9", right: "#8f77e0", accent: "#efe9ff" } },
];

const custom = (key: string) => `systemarch.custom/${id(`definition ${key}`)}`;
export const appPage = { definitionId: custom("app page"), version: "1.0.0" };
export const codePackage = { definitionId: custom("code package"), version: "1.1.0" };
export const olderCodePackage = { ...codePackage, version: "1.0.0" };
export const jobLane = { definitionId: custom("job lane"), version: "1.0.0" };

const pageDefinition: Definition = {
  id: appPage.definitionId, version: appPage.version, name: "App page", category: "Clients", kind: "generic", capabilities: ["show-page"], defaultInterfaces: [],
  description: "One page of the SystemArch web app. This custom component belongs to the sample project.",
  properties: [
    { key: "purpose", label: "What it is for", description: "The question this page answers.", type: "string", required: true },
    { key: "saves-changes", label: "Saves changes", description: "Whether edits on this page change the design.", type: "boolean", required: false },
    { key: "main-package", label: "Main package", description: "The package that does most of the work.", type: "reference", required: false, constraints: { referenceKind: "component" } },
  ],
  visualRef: { id: "systemarch.examples/app-page", version }, structuralProfile: { kind: "client" }, provenance: { source: "custom" },
};
const firstPackage: Definition = {
  id: olderCodePackage.definitionId, version: olderCodePackage.version, name: "Code package", category: "Delivery", kind: "generic", capabilities: ["share-code"], defaultInterfaces: [],
  description: "A package of shared code. This custom component belongs to the sample project.",
  properties: [
    { key: "package-name", label: "Package name", description: "The name that other code imports.", type: "string", required: true },
    { key: "runs-in", label: "Runs in", description: "Where the code is used.", type: "enum", options: ["browser", "server", "everywhere"], required: false, default: "everywhere" },
  ],
  visualRef: { id: "systemarch.examples/code-package", version }, structuralProfile: { kind: "delivery" }, provenance: { source: "custom" },
};
const secondPackage: Definition = {
  ...firstPackage, version: codePackage.version, provenance: { source: "custom", derivedFrom: olderCodePackage },
  description: "A package of shared code. Version 1.1.0 can also list what the package offers.",
  properties: [
    ...firstPackage.properties,
    { key: "offers", label: "Offers", description: "What other code can use from this package.", type: "list", required: false, constraints: { itemType: "string", maxLength: 20 } },
    { key: "pure", label: "No input or output", description: "Whether the code avoids files, network and clock.", type: "boolean", required: false },
  ],
};

export function pinOf(input: Definition): DefinitionPin {
  const definition = definitionSchema.parse(input);
  return { definition, hash: digest(canonicalJson(definition)) };
}

/** A queue and a worker that travel together. The keys here are the ones that `instance` maps. */
function laneDefinition(resolve: Resolve) {
  const lane = SampleBuilder.create(resolve, "lane root", "Job lane template");
  lane.component("lane", "lane root", "Job lane", "composite", { description: "Takes jobs in order and works on them one at a time." });
  lane.scope("lane-interior", "lane", "Job lane", "Jobs wait in the queue until the worker is free.");
  lane.component("lane-queue", "lane-interior", "Waiting jobs", "queue", { description: "Keeps jobs in the order they arrived.", values: { delivery: "at-most-once" } });
  lane.component("lane-worker", "lane-interior", "Job worker", "worker", { description: "Works away from the thread that answers requests.", values: { replicas: 1 } });
  lane.port("lane-queue:in", "New job", "in", "async-message", { protocol: "message" });
  lane.port("lane-queue:next", "Next job", "out", "async-message", { protocol: "message" });
  lane.port("lane-worker:take", "Take a job", "in", "async-message", { protocol: "message" });
  lane.port("lane-worker:done", "Finished job", "out", "async-message", { protocol: "message" });
  lane.port("lane:submit", "New job", "in", "async-message", { protocol: "message", mapping: "lane-queue:in" });
  lane.port("lane:finished", "Finished job", "out", "async-message", { protocol: "message", mapping: "lane-worker:done" });
  lane.link("lane-worker:take", "lane-queue:next", "consumes", "Takes the next job");
  lane.view("lane-world", "lane-interior", "Job lane", "world", { "lane-queue": [0, 0], "lane-worker": [4, 0] });
  lane.view("lane-diagram", "lane-interior", "Diagram", "structural", { "lane-queue": [0, 0], "lane-worker": [320, 0] });
  return lane.reusable("lane", jobLane.definitionId, "Job lane", [
    { key: "workers", component: "lane-worker", property: "replicas" }, { key: "delivery", component: "lane-queue", property: "delivery" }]);
}

export const definitions = (resolve: Resolve) => [pageDefinition, firstPackage, secondPackage, laneDefinition(resolve)].map(pinOf);
