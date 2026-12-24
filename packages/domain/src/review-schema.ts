import { z } from "zod";
import { comparisonKinds } from "./artifact-schema.js";
import { propertyKeySchema, quantitySchema } from "./definitions.js";
import { editFailure, editSuccess } from "./edit-result.js";
import { definitionRefSchema, entityIdSchema } from "./identity.js";
import { relationshipKinds } from "./link-schema.js";
import type { ArchitectureDocument } from "./schema.js";

export const findingSeverities = ["error", "warning", "info"] as const;
export const ruleLimits = { depth: 6, conditions: 50, pathDepth: 20 };

export const reviewSettingSchema = z.strictObject({
  enabled: z.boolean(),
  severity: z.enum(findingSeverities).optional(),
  parameters: z.record(propertyKeySchema, z.number().min(0).max(1_000_000_000)).optional(),
});
export const reviewRuleIdSchema = propertyKeySchema;

/** Every stated field must match. An empty selector matches every component. */
export const ruleSelectorSchema = z.strictObject({
  definitionId: definitionRefSchema.unwrap().shape.definitionId.optional(),
  category: z.string().trim().min(1).max(256).optional(),
  capability: propertyKeySchema.optional(),
  tag: z.string().trim().min(1).max(64).optional(),
});
export type RuleSelector = z.infer<typeof ruleSelectorSchema>;

const direction = z.enum(["in", "out", "both"]);
const relationship = z.enum(relationshipKinds).optional();
const leaves = [
  z.strictObject({ op: z.literal("property"), key: propertyKeySchema, test: z.enum(["present", "missing"]) }),
  z.strictObject({
    op: z.literal("compare"), key: propertyKeySchema, comparison: z.enum(comparisonKinds),
    value: z.union([z.string().max(4_096), z.number(), z.boolean(), quantitySchema]),
  }),
  z.strictObject({ op: z.literal("links"), direction, relationship, comparison: z.enum(comparisonKinds), count: z.int().min(0).max(10_000) }),
  z.strictObject({ op: z.literal("path"), direction, relationship, maxDepth: z.int().min(1).max(ruleLimits.pathDepth), to: ruleSelectorSchema }),
] as const;
export type RuleCondition = z.infer<typeof leaves[number]>
  | { op: "all" | "any"; conditions: RuleCondition[] } | { op: "not"; condition: RuleCondition };

const conditionShape: z.ZodType<RuleCondition> = z.lazy(() => z.discriminatedUnion("op", [
  ...leaves,
  z.strictObject({ op: z.literal("all"), conditions: z.array(conditionShape).min(1).max(20) }),
  z.strictObject({ op: z.literal("any"), conditions: z.array(conditionShape).min(1).max(20) }),
  z.strictObject({ op: z.literal("not"), condition: conditionShape }),
]));

// Bound the tree before the recursive parser sees it.
const conditionSchema = z.unknown().superRefine((input, context) => {
  const pending = [{ value: input, depth: 1 }];
  let count = 0;
  for (let entry = pending.pop(); entry; entry = pending.pop()) {
    count += 1;
    if (entry.depth > ruleLimits.depth || count > ruleLimits.conditions) {
      context.addIssue({ code: "custom", message: `A rule supports ${ruleLimits.conditions} conditions nested up to ${ruleLimits.depth} levels.` });
      return;
    }
    const { conditions, condition } = (entry.value ?? {}) as { conditions?: unknown; condition?: unknown };
    for (const value of [...(Array.isArray(conditions) ? conditions as unknown[] : []), ...(condition === undefined ? [] : [condition])]) {
      pending.push({ value, depth: entry.depth + 1 });
    }
  }
}).pipe(conditionShape);

export const reviewRuleSchema = z.strictObject({
  id: entityIdSchema,
  version: z.int().positive(),
  name: z.string().trim().min(1).max(256),
  enabled: z.boolean(),
  severity: z.enum(findingSeverities),
  selector: ruleSelectorSchema,
  /** A component is reported when this condition holds. */
  condition: conditionSchema,
  message: z.string().trim().min(1).max(1_024),
  suggestion: z.string().trim().max(1_024),
});
export type ReviewSetting = z.infer<typeof reviewSettingSchema>;
export type ReviewRule = z.infer<typeof reviewRuleSchema>;

export const reviewPayloads = {
  "review.configure": z.strictObject({ ruleId: reviewRuleIdSchema, setting: reviewSettingSchema.nullable() }),
  "review-rule.save": reviewRuleSchema.omit({ version: true }),
  "review-rule.delete": z.strictObject({ id: entityIdSchema }),
};
type ReviewCommand = {
  [K in keyof typeof reviewPayloads]: { kind: K; payload: z.infer<typeof reviewPayloads[K]> }
}[keyof typeof reviewPayloads];

export function reduceReview(document: ArchitectureDocument, command: ReviewCommand) {
  const settings = { ...document.semantic.reviewSettings }, rules = { ...document.semantic.reviewRules };
  const save = (summary: string) => editSuccess({ ...document, semantic: {
    ...document.semantic,
    ...((document.semantic.reviewSettings || Object.keys(settings).length > 0) && { reviewSettings: settings }),
    ...((document.semantic.reviewRules || Object.keys(rules).length > 0) && { reviewRules: rules }),
  } }, summary);
  switch (command.kind) {
    case "review.configure": {
      const { ruleId, setting } = command.payload;
      if (setting) settings[ruleId] = setting;
      else delete settings[ruleId];
      return save("Configure review rule");
    }
    case "review-rule.save": {
      const current = rules[command.payload.id];
      rules[command.payload.id] = { ...command.payload, version: (current?.version ?? 0) + 1 };
      return save(current ? "Update review rule" : "Create review rule");
    }
    case "review-rule.delete":
      if (!rules[command.payload.id]) return editFailure("review_rule_missing", "This review rule no longer exists.");
      delete rules[command.payload.id];
      return save("Delete review rule");
  }
}
