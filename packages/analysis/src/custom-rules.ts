import { compareValues } from "@systemarch/domain";
import type { Component, ReviewRule, RuleCondition, RuleSelector, TraceRef } from "@systemarch/domain";
import type { ReviewContext } from "./context.js";
import { traverse } from "./graph.js";
import type { PathStep } from "./graph.js";
import type { Observation } from "./rules.js";

type Outcome = boolean | "unknown";
const pathBudget = 2_000;

export function matchesSelector(context: ReviewContext, component: Component, selector: RuleSelector) {
  const definition = context.definition(component);
  return (!selector.definitionId || component.definitionRef.definitionId === selector.definitionId) &&
    (!selector.category || definition?.category === selector.category) &&
    (!selector.capability || !!definition?.capabilities.includes(selector.capability)) &&
    (!selector.tag || !!component.tags?.includes(selector.tag));
}

function evaluate(context: ReviewContext, component: Component, condition: RuleCondition, evidence: Map<string, TraceRef>): Outcome {
  const steps = (ref: TraceRef, direction: "in" | "out" | "both", kind: string | undefined): PathStep[] => [
    ...(direction === "in" ? [] : context.graph.out(ref).map((edge) => ({ edge, reversed: false }))),
    ...(direction === "out" ? [] : context.graph.in(ref).map((edge) => ({ edge, reversed: true }))),
  ].filter(({ edge }) => edge.family === "connections" && (!kind || edge.kind === kind));
  const self: TraceRef = { kind: "component", id: component.id };

  switch (condition.op) {
    case "all": {
      const results = condition.conditions.map((entry) => evaluate(context, component, entry, evidence));
      return results.includes(false) ? false : results.includes("unknown") ? "unknown" : true;
    }
    case "any": {
      const results = condition.conditions.map((entry) => evaluate(context, component, entry, evidence));
      return results.includes(true) ? true : results.includes("unknown") ? "unknown" : false;
    }
    case "not": {
      const result = evaluate(context, component, condition.condition, evidence);
      return result === "unknown" ? result : !result;
    }
    case "property": return (component.values?.[condition.key] !== undefined) === (condition.test === "present");
    case "compare": {
      const value = component.values?.[condition.key];
      return value === undefined ? "unknown" : compareValues(value, condition.value, condition.comparison) ?? "unknown";
    }
    case "links": {
      const links = steps(self, condition.direction, condition.relationship);
      for (const { edge } of links) if (edge.via) evidence.set(edge.via.id, edge.via);
      return compareValues(new Set(links.map(({ edge }) => edge.via?.id)).size, condition.count, condition.comparison) ?? "unknown";
    }
    case "path": {
      const result = traverse(context.graph, self, { maxDepth: condition.maxDepth, maxNodes: pathBudget }, (ref) => steps(ref, condition.direction, condition.relationship));
      const hit = result.hits.find(({ ref }) => {
        const target = context.component(ref.id);
        return target && matchesSelector(context, target, condition.to);
      });
      if (hit) for (const { edge } of hit.path) if (edge.via) evidence.set(edge.via.id, edge.via);
      return hit ? true : result.truncated ? "unknown" : false;
    }
  }
}

/** Only the fixed operators above run. Rules are data and cannot execute code. */
export function checkCustomRule(context: ReviewContext, rule: ReviewRule): Observation[] {
  return context.components.filter((component) => matchesSelector(context, component, rule.selector)).flatMap((component) => {
    const evidence = new Map<string, TraceRef>();
    const outcome = evaluate(context, component, rule.condition, evidence);
    return outcome === false ? [] : [{
      subjects: [{ kind: "component" as const, id: component.id }], evidence: [...evidence.values()], certainty: outcome === "unknown" ? "unknown" as const : "risk" as const,
      message: `${context.name({ kind: "component", id: component.id })}: ${rule.message}${outcome === "unknown" ? " (A value this rule needs is not declared.)" : ""}`,
      suggestion: rule.suggestion,
    }];
  });
}
