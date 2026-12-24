import { contentHash } from "@systemarch/domain";
import type { ArchitectureDocument, TraceRef } from "@systemarch/domain";
import { compareText, ReviewContext } from "./context.js";
import { checkCustomRule } from "./custom-rules.js";
import { refKey } from "./graph.js";
import { builtinRules } from "./rules.js";
import type { Certainty, Observation, RuleCategory, Severity } from "./rules.js";

export interface Finding {
  /** Rule and subjects only, so the same problem keeps its identity between runs. */
  id: string;
  ruleId: string;
  ruleName: string;
  ruleVersion: number;
  category: RuleCategory;
  severity: Severity;
  certainty: Certainty;
  subjectRefs: TraceRef[];
  evidenceRefs: TraceRef[];
  message: string;
  suggestion: string;
}
export interface Review { findings: Finding[]; rulesRun: number; truncated: boolean }
export interface ReviewRun extends Review { revisionHash: string }

export const maxFindings = 5_000;
const rank: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

export function review(document: ArchitectureDocument): Review {
  const context = new ReviewContext(document), findings = new Map<string, Finding>();
  const { reviewSettings = {}, reviewRules = {} } = document.semantic;
  let rulesRun = 0;
  function add(rule: { id: string; name: string; version: number; category: RuleCategory }, severity: Severity, observations: Observation[]) {
    rulesRun += 1;
    for (const { subjects, evidence = [], certainty, message, suggestion, detail } of observations) {
      const id = [rule.id, ...subjects.map(refKey).sort(compareText), ...(detail ? [detail] : [])].join("|");
      findings.set(id, { id, ruleId: rule.id, ruleName: rule.name, ruleVersion: rule.version, category: rule.category, severity, certainty, subjectRefs: subjects, evidenceRefs: evidence, message, suggestion });
    }
  }
  for (const rule of builtinRules) {
    const setting = reviewSettings[rule.id];
    if (!(setting?.enabled ?? rule.enabled ?? true)) continue;
    const parameters = Object.fromEntries(Object.entries(rule.parameters ?? {}).map(([key, { default: value }]) => [key, setting?.parameters?.[key] ?? value]));
    add(rule, setting?.severity ?? rule.severity, rule.check(context, parameters));
  }
  for (const rule of Object.values(reviewRules)) if (rule.enabled) add({ ...rule, category: "custom" }, rule.severity, checkCustomRule(context, rule));
  const sorted = [...findings.values()].sort((a, b) => rank[a.severity] - rank[b.severity] || compareText(a.ruleId, b.ruleId) || compareText(a.id, b.id));
  return { findings: sorted.slice(0, maxFindings), rulesRun, truncated: sorted.length > maxFindings };
}

/** A review of one exact model state. Compare `revisionHash` before showing it as current. */
export async function runReview(document: ArchitectureDocument): Promise<ReviewRun> {
  return { ...review(document), revisionHash: await contentHash(document.semantic) };
}
