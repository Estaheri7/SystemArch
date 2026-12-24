import { compareValues, sameTraceRef, scopePath, traceRefLabel, verificationReadiness } from "@systemarch/domain";
import type { ArchitectureDocument, Artifact, LoadScenario, Quantity, TraceRef } from "@systemarch/domain";
import type { SimulationResult } from "./result-schema.js";

export type Verification = Extract<Artifact, { kind: "verification" }>;
export type CheckStatus = "pass" | "fail" | "unknown" | "incomplete" | "truncated";
export interface Check {
  assertionId: string;
  status: CheckStatus;
  observed?: { value: number; unit: Quantity["unit"] };
  evidence: { ref?: TraceRef; description: string }[];
}
type Observation = { value?: number; unit?: Quantity["unit"]; evidence: string };

export const verifications = (document: ArchitectureDocument) => Object.values(document.semantic.artifacts ?? {})
  .filter((entry): entry is Verification => entry.kind === "verification").sort((a, b) => a.id < b.id ? -1 : 1);

function staticValue(document: ArchitectureDocument, metric: string, target: TraceRef): Observation {
  const { components, relationships = {}, interfaces = {}, groups = {}, artifacts = {} } = document.semantic;
  const inside = (componentId: string, scopeId: string) => scopePath(document, components[componentId]?.scopeId ?? "").some(({ id }) => id === scopeId);
  const label = traceRefLabel(document, target), counted = (value: number, what: string): Observation => ({ value, unit: "count", evidence: `${value} ${what} in ${label}` });
  if (metric === "component-count") return target.kind === "group" ? counted(groups[target.id]?.memberIds.length ?? 0, "members")
    : counted(Object.keys(components).filter((id) => inside(id, target.id)).length, "components, including interiors,");
  if (metric === "relationship-count") return counted(Object.values(relationships).filter(({ source, target: end }) =>
    target.kind === "component" ? source.componentId === target.id || end.componentId === target.id : inside(source.componentId, target.id)).length, "relationships");
  if (metric === "port-count") return counted(Object.values(interfaces).filter(({ ownerComponentId }) => ownerComponentId === target.id).length, "ports");
  if (metric === "replica-count") {
    const environments = Object.values(artifacts).flatMap((entry) => entry.kind === "deployment" ? entry.body.environments : []);
    const instances = target.kind === "environment" ? environments.find(({ id }) => id === target.id)?.instances : environments.flatMap((entry) => entry.instances).filter(({ id }) => id === target.id);
    return counted((instances ?? []).reduce((sum, { replicas }) => sum + replicas, 0), "replicas");
  }
  return { evidence: "This metric cannot be read from the model." };
}

function dynamicValue(document: ArchitectureDocument, scenario: LoadScenario, result: SimulationResult, metric: string, target: TraceRef, unit: string): Observation {
  const label = traceRefLabel(document, target), whole = target.kind === "artifact" && target.id === scenario.flowId;
  const resource = target.kind === "component" ? result.resources.find(({ componentId }) => componentId === target.id) : undefined;
  const flow = document.semantic.artifacts?.[scenario.flowId];
  const calling = flow?.kind === "flow" ? flow.body.steps.filter((entry) => target.kind === "flow-step" ? entry.id === target.id : entry.target && sameTraceRef(entry.target, target)) : [];
  // Several steps with one target would need combined percentiles, which this result does not hold.
  const step = calling.length === 1 ? result.steps.find(({ stepId }) => stepId === calling[0]!.id) : undefined;
  const missing: Observation = { evidence: `The run has no ${metric} for ${label}.` };
  const seconds = result.horizonUs / 1_000_000, percent = (part: number, all: number, what: string): Observation => all ? { value: 100 * part / all, unit: "percent", evidence: `${part} of ${all} ${what}` } : missing;
  switch (metric) {
    case "latency-p95": {
      const latency = whole ? result.latency : resource ? resource.latency : step?.latency;
      return latency ? { value: latency.p95Us / 1_000, unit: "ms", evidence: `95th percentile of ${latency.count} successes at ${label}` } : missing;
    }
    case "throughput":
      if (unit === "messages/s") return resource?.broker ? { value: resource.broker.consumed / seconds, unit: "messages/s", evidence: `${resource.broker.consumed} messages consumed in ${seconds} s` } : missing;
      { const done = whole ? result.requests.succeeded : resource ? resource.completed : step?.succeeded;
        return done === undefined ? missing : { value: done / seconds, unit: "requests/s", evidence: `${done} completed in ${seconds} s` }; }
    case "queue-max": return resource && (resource.kind === "service" || resource.kind === "broker") ? { value: resource.maxWaiting, unit: "count", evidence: `Most waiting at ${label}` } : missing;
    case "error-rate":
      if (whole) return percent(result.requests.failed, result.requests.arrived, "requests failed");
      if (resource) return percent(resource.rejected + resource.unavailable + resource.failed, resource.received, "calls failed");
      return step ? percent(step.failed, step.calls, "calls failed") : missing;
    case "utilization": return resource?.utilization === undefined ? missing : { value: 100 * resource.utilization, unit: "percent", evidence: `Busy share of ${resource.capacity ?? 0} slots over ${seconds} s` };
    default: return missing;
  }
}

/** Only complete evidence can pass or fail. */
export function evaluate(document: ArchitectureDocument, assertion: Verification, run?: { scenario: LoadScenario; result: SimulationResult }): Check {
  const { body } = assertion, { metric, target, comparison, threshold } = body, base = { assertionId: assertion.id };
  const issues = verificationReadiness(assertion, document);
  if (issues.length || !metric || !target || !comparison || !threshold) return { ...base, status: "unknown", evidence: [{ description: `Not ready: ${issues.join(" ")}`.slice(0, 256) }] };
  if (body.mode === "dynamic" && !run) return { ...base, status: "unknown", evidence: [{ description: "No run measures this." }] };
  if (body.mode === "dynamic" && body.scenarioId && body.scenarioId !== run!.scenario.id) {
    return { ...base, status: "unknown", evidence: [{ description: "This check is measured by another scenario." }] };
  }
  if (body.mode === "dynamic" && run!.result.status !== "completed") {
    return { ...base, status: run!.result.status === "truncated" ? "truncated" : "incomplete", evidence: [{ description: (run!.result.reason ?? "The run did not complete.").slice(0, 256) }] };
  }
  const { value, unit, evidence } = body.mode === "static" ? staticValue(document, metric, target) : dynamicValue(document, run!.scenario, run!.result, metric, target, threshold.unit);
  const proof = [{ ref: target, description: evidence.slice(0, 256) }];
  if (value === undefined || !unit) return { ...base, status: "unknown", evidence: proof };
  const met = compareValues({ value, unit }, threshold, comparison);
  return { ...base, status: met === undefined ? "unknown" : met ? "pass" : "fail", observed: { value, unit }, evidence: proof };
}
