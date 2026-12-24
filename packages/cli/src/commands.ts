import { ArchitectureGraph, describePath, edgeFamilies, queryGraph, review, traversalLimits } from "@systemarch/analysis";
import { definitionSchema } from "@systemarch/catalog";
import { expandedCatalog, starters } from "@systemarch/catalog/starters";
import { artifactChildren, canonicalJson, diffDocuments, relationshipKinds, resolveTraceRef, traceRefSchema } from "@systemarch/domain";
import type { ArchitectureDocument, DefinitionPin, TraceRef } from "@systemarch/domain";
import { importExternal, importFormats, sha256 } from "@systemarch/interchange";
import type { NodeChoice } from "@systemarch/interchange";
import { compileScenario, evaluate, interpretFlow, simulate, verifications } from "@systemarch/simulation";
import { exportFile } from "./export.js";
import { loadProject, readBounded } from "./input.js";
import type { Loaded } from "./input.js";
import { UsageError, wholeNumber } from "./options.js";
import type { Invocation } from "./options.js";

export interface Outcome { code: 0 | 1; data: unknown; lines: string[]; notes?: string[]; file?: { path: string; bytes: Uint8Array; force: boolean } }

function oneOf<T extends string>(option: string, value: string, allowed: readonly T[]): T {
  const found = allowed.find((entry) => entry === value);
  if (found === undefined) throw new UsageError(`--${option} must be one of: ${allowed.join(", ")}.`);
  return found;
}
const listOf = <T extends string>(option: string, value: string | undefined, allowed: readonly T[]) => value === undefined ? [] : value.split(",").map((entry) => oneOf(option, entry.trim(), allowed));

const refKinds = traceRefSchema.options.map((option) => option.shape.kind.value);
function findRef(document: ArchitectureDocument, option: string, id: string, kinds: readonly TraceRef["kind"][] = refKinds): TraceRef {
  for (const kind of kinds) {
    const ref = traceRefSchema.safeParse({ kind, id });
    if (ref.success && resolveTraceRef(document, ref.data)) return ref.data;
  }
  throw new UsageError(`--${option}: there is no ${kinds.length < refKinds.length ? kinds.join(" or ") : "item"} with the ID ${id}. Run “systemarch list” to see the IDs.`);
}

function items({ semantic, presentation }: ArchitectureDocument) {
  const named = (kind: string, entries: { id: string; name: string }[]) => entries.map(({ id, name }) => ({ kind, id, name })).sort((a, b) => a.name.localeCompare(b.name, "en") || (a.id < b.id ? -1 : 1));
  const artifacts = Object.values(semantic.artifacts ?? {});
  return [
    ...named("scope", Object.values(semantic.scopes)), ...named("view", Object.values(presentation.views ?? {})), ...named("diagram-layout", Object.values(presentation.engineeringViews ?? {})), ...named("component", Object.values(semantic.components)),
    ...named("port", Object.values(semantic.interfaces ?? {})),
    ...named("relationship", Object.values(semantic.relationships ?? {}).map(({ id, label, source, target }) => ({ id, name: label || `${semantic.components[source.componentId]?.name ?? ""} → ${semantic.components[target.componentId]?.name ?? ""}` }))),
    ...artifacts.flatMap((artifact) => [{ kind: artifact.kind, id: artifact.id, name: artifact.title }, ...artifactChildren(artifact).map(({ ref, name }) => ({ kind: ref.kind, id: ref.id, name: `${artifact.title} › ${name}` }))]),
    ...named("scenario", Object.values(semantic.scenarios ?? {})),
  ];
}

function validate({ project, document, source, branches, revisions, runs, assets }: Loaded): Outcome {
  const { scopes, components, relationships = {}, artifacts = {}, scenarios = {} } = document.semantic;
  const counts = { scopes: Object.keys(scopes).length, components: Object.keys(components).length, relationships: Object.keys(relationships).length, documents: Object.keys(artifacts).length, scenarios: Object.keys(scenarios).length, images: assets.size };
  const backup = branches && { branches: branches.map(({ name }) => name), revisions, runs };
  return {
    code: 0, data: { valid: true, source, project, counts, ...(backup && { backup }) },
    lines: [`${project.name} is valid.`, Object.entries(counts).map(([name, count]) => `${count} ${name}`).join(", "), ...(backup ? [`Full backup: ${backup.branches.length} branches, ${revisions} revisions, ${runs} runs. Every saved state was checked.`] : [])],
  };
}

function runReviewCommand({ document }: Loaded, level: string): Outcome {
  const levels = ["info", "warning", "error", "never"] as const, threshold = levels.indexOf(oneOf("fail-on", level, levels));
  const result = review(document), failing = result.findings.filter(({ severity }) => levels.indexOf(severity) >= threshold).length;
  return {
    code: failing ? 1 : 0, data: { ...result, failing },
    lines: [...result.findings.map(({ severity, category, certainty, ruleName, message, suggestion }) => `${severity.toUpperCase()} (${category}, ${certainty}) ${ruleName}: ${message}${suggestion ? ` ${suggestion}` : ""}`), `${result.findings.length} findings, ${failing} at or above the chosen level.`],
    ...(result.truncated && { notes: ["More findings exist than are listed."] }),
  };
}

function runQuery({ document }: Loaded, values: Invocation["values"]): Outcome {
  const graph = new ArchitectureGraph(document), start = findRef(document, "from", values.from!), families = listOf("family", values.family, edgeFamilies);
  if (values.scope !== undefined) findRef(document, "scope", values.scope, ["scope"]);
  const result = queryGraph(graph, {
    start, families: families.length ? families : ["connections"], relationshipKinds: listOf("kind", values.kind, relationshipKinds),
    direction: oneOf("direction", values.direction ?? "outbound", ["outbound", "inbound", "both"]),
    maxDepth: wholeNumber("depth", values.depth, 5, traversalLimits.depth), maxNodes: wholeNumber("max-items", values["max-items"], 1_000, traversalLimits.nodes),
    ...(values.scope !== undefined && { scopeId: values.scope }),
  });
  const hits = result.hits.map(({ ref, label, depth, path }) => ({ ref, label, depth, path: describePath(graph, start, path) }));
  return {
    code: 0, data: { start, label: graph.label(start), hits, truncated: result.truncated, deeper: result.deeper },
    lines: [`${hits.length} items reached from ${graph.label(start)}.`, ...hits.map(({ ref, label, depth, path }) => `${depth}  ${ref.kind} ${ref.id}  ${label}\n   ${path}`)],
    notes: [...(result.truncated ? ["The item limit was reached. Raise --max-items to see more."] : []), ...(result.deeper ? ["More items are connected beyond this depth."] : [])],
  };
}

function runSimulation({ document }: Loaded, id: string, withTrace: boolean): Outcome {
  const scenario = document.semantic.scenarios?.[id];
  if (!scenario) throw new UsageError(`--scenario: there is no scenario with the ID ${id}. Run “systemarch list” to see the IDs.`);
  if (scenario.kind !== "load") {
    const trace = interpretFlow(document, scenario);
    return {
      code: trace.status === "completed" && trace.outcome !== "failure" ? 0 : 1, data: { scenario: { id, name: scenario.name, kind: scenario.kind }, ...trace },
      lines: [`${scenario.name}: ${trace.status}${trace.outcome ? `, ${trace.outcome}` : ""}`, ...trace.events.map(({ seq, note }) => `${seq}  ${note}`), ...trace.gaps.map(({ message }) => `Stopped: ${message}`)],
    };
  }
  const { plan, diagnostics } = compileScenario(document, scenario), notes = diagnostics.map(({ severity, message }) => `${severity}: ${message}`);
  if (!plan) throw new UsageError(`This scenario cannot run. ${diagnostics.filter(({ severity }) => severity === "error").map(({ message }) => message).join(" ")}`);
  const { result, trace } = simulate(plan);
  const checks = verifications(document).map((assertion) => ({ title: assertion.title, ...evaluate(document, assertion, { scenario, result }) }));
  // The app calculates the same hash, so both results can be compared.
  const resultHash = sha256(canonicalJson({ result, trace })), { requests, latency } = result;
  return {
    code: result.status !== "completed" || checks.some(({ status }) => status === "fail") ? 1 : 0,
    data: { scenario: { id, name: scenario.name, kind: scenario.kind, version: scenario.version }, resultHash, result, checks, diagnostics, ...(withTrace && { trace }) },
    lines: [
      `${scenario.name}: ${result.status}${result.reason ? ` (${result.reason})` : ""}`, `Result hash: ${resultHash}`,
      `Requests: ${requests.arrived} arrived, ${requests.succeeded} succeeded, ${requests.failed} failed, ${requests.open} open`,
      latency ? `Latency in ms: p50 ${latency.p50Us / 1_000}, p95 ${latency.p95Us / 1_000}, p99 ${latency.p99Us / 1_000}` : "Latency: no successful requests",
      ...checks.map(({ title, status, observed }) => `Check ${status}: ${title}${observed ? ` (${observed.value} ${observed.unit})` : ""}`),
    ], notes,
  };
}

/** The built-in definitions, for imports that place components. */
function definitionResolver(document: ArchitectureDocument) {
  const builtIn = [...starters, ...expandedCatalog].map((entry): DefinitionPin => {
    const definition = definitionSchema.parse(entry);
    return { definition, hash: sha256(canonicalJson(definition)) };
  }).sort((a, b) => a.definition.version < b.definition.version ? -1 : 1);
  return (id: string) => [document.semantic.definitions ?? [], builtIn].map((pins) => pins.filter(({ definition }) => definition.id === id).at(-1)).find((pin) => pin !== undefined);
}
function readNodes(text: string): Record<string, NodeChoice> {
  const invalid = () => new UsageError("--nodes must hold a JSON object such as {\"node-id\": {\"action\": \"create\"}}.");
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw invalid(); }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid();
  return Object.fromEntries(Object.entries(value).map(([id, choice]: [string, unknown]): [string, NodeChoice] => {
    const { action, definitionId, componentId } = (typeof choice === "object" && choice !== null ? choice : {}) as Record<string, unknown>;
    if (action === "omit") return [id, { action }];
    if (action === "match" && typeof componentId === "string") return [id, { action, componentId }];
    if (action === "create" && (definitionId === undefined || typeof definitionId === "string")) return [id, { action, ...(definitionId !== undefined && { definitionId }) }];
    throw invalid();
  }));
}
async function importPreview({ document }: Loaded, file: string, values: Invocation["values"]): Promise<Outcome> {
  const decode = (bytes: Uint8Array) => { try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { throw new UsageError("The file is not UTF-8 text."); } };
  const text = decode(await readBounded(file, 2 * 1024 * 1024));
  const owner = findRef(document, "owner", values.owner!, ["scope", "component"]), bind = values.bind === undefined ? undefined : findRef(document, "bind", values.bind, ["interface", "relationship"]);
  const nodes = values.nodes === undefined ? undefined : readNodes(decode(await readBounded(values.nodes, 2 * 1024 * 1024)));
  // Equal input gives equal preview output. The app creates its own IDs when it imports.
  let count = 0;
  const newId = () => {
    const hex = sha256(`${text}:${count++}`);
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  };
  const { title, format, mapping, diagnostics } = importExternal(document, oneOf("format", values.format!, importFormats), text, {
    owner: owner as { kind: "scope" | "component"; id: string }, ...(bind && { bindTo: bind as { kind: "interface" | "relationship"; id: string } }), ...(nodes && { nodes }),
  }, { newId, now: 0, resolve: definitionResolver(document) });
  return {
    code: 0, data: { title, format, mapping: mapping.map(({ path, kind, name }) => ({ path, kind, name })), diagnostics },
    lines: [`${title} (${format}): ${mapping.length} items would be imported. Nothing was changed.`, ...mapping.map(({ kind, name, path }) => `${kind}  ${name}  ${path}`)],
    notes: diagnostics.map(({ severity, path, feature, reason, action }) => `${severity}: ${path} ${feature}. ${reason} ${action}`),
  };
}

export async function runCommand({ command, inputs, values, flags, branch }: Invocation, version: string): Promise<Outcome> {
  const loaded = await loadProject(inputs[0]!, branch);
  switch (command) {
    case "validate": return validate(loaded);
    case "list": {
      const found = items(loaded.document);
      return { code: 0, data: { items: found }, lines: found.map(({ kind, id, name }) => `${kind}  ${id}  ${name}`) };
    }
    case "review": return runReviewCommand(loaded, values["fail-on"] ?? "error");
    case "query": return runQuery(loaded, values);
    case "diff": {
      const changes = diffDocuments(loaded.document, (await loadProject(inputs[1]!, branch)).document);
      return { code: changes.length && flags.includes("fail-on-change") ? 1 : 0, data: { changes }, lines: [`${changes.length} changes.`, ...changes.map(({ area, change, label }) => `${change}  ${area}  ${label}`)] };
    }
    case "simulate": return runSimulation(loaded, values.scenario!, flags.includes("trace"));
    case "export": {
      const { bytes, diagnostics } = await exportFile(loaded, values, version), path = values.output!;
      return {
        code: 0, data: { output: path, bytes: bytes.length, sha256: sha256(bytes), diagnostics }, lines: [`Wrote ${path} (${bytes.length} bytes).`], file: { path, bytes, force: flags.includes("force") },
        notes: diagnostics.map(({ severity, path: at, feature, reason, action }) => `${severity}: ${at} ${feature}. ${reason} ${action}`),
      };
    }
    case "import-preview": return importPreview(loaded, inputs[1]!, values);
  }
}
