import { z } from "zod";

import { entityIdSchema, definitionRefSchema, entityRefSchema } from "./identity.js";
import { interfaceSchema, relationshipSchema, vocabularySchema } from "./link-schema.js";
import { pinSchema, propertyValuesSchema } from "./definitions.js";
import { scenarioLimits, scenarioSchema } from "./scenario-schema.js";
import { reviewRuleIdSchema, reviewRuleSchema, reviewSettingSchema } from "./review-schema.js";
import { artifactSchema, traceLinkSchema } from "./artifact-schema.js";

export { entityIdSchema, definitionRefSchema, entityRefSchema } from "./identity.js";

export const maxComponents = 2_000;
export const maxNestedScopes = 12;
export const maxViews = 100;
/** Extra named layouts of data models, flows and deployments, besides each diagram's main one. */
export const maxEngineeringViews = 500;

export const nameSchema = z.string().min(1).max(256).refine((value) => value.trim().length > 0, {
  message: "Name must contain a non-whitespace character.",
});

export const scopeDescriptionSchema = z.string().max(65_536).refine(
  (value) => new TextEncoder().encode(value).length <= 65_536,
  "Description must use at most 64 KiB of UTF-8.",
);

export const scopeSchema = z.strictObject({
  id: entityIdSchema,
  ownerComponentId: entityIdSchema.nullable(),
  name: nameSchema,
  description: scopeDescriptionSchema.optional(),
}).readonly();

const tagSchema=z.string().trim().min(1).max(64);
export const tagsSchema=z.array(tagSchema).max(32).refine(tags=>new Set(tags).size===tags.length,"Tags must be unique.");
export const memberIdsSchema=z.array(entityIdSchema).max(maxComponents).refine(ids=>new Set(ids).size===ids.length,"Group members must be unique.");
const groupSchema=z.strictObject({id:entityIdSchema,scopeId:entityIdSchema,name:nameSchema,memberIds:memberIdsSchema});
export const componentDescriptionSchema = z.string().max(4_096);
export const componentSchema = z.strictObject({
  id: entityIdSchema,
  scopeId: entityIdSchema,
  definitionRef: definitionRefSchema,
  name: nameSchema,
  values: propertyValuesSchema.optional(),
  description: componentDescriptionSchema.optional(),
  tags: tagsSchema.optional(),
}).readonly();

function entityMap<T extends z.ZodType>(entity: T, limit: number) {
  return z.unknown().superRefine((input, ctx) => {
    if (input === null || typeof input !== "object") return;
    const keys = Object.keys(input);
    if (keys.length > limit) {
      ctx.addIssue({ code: "custom", message: `This map allows at most ${limit} entities.` });
    }
    // Zod's record parser skips this key before validating record keys.
    if (Object.hasOwn(input, "__proto__")) {
      ctx.addIssue({ code: "custom", path: ["__proto__"], message: "Reserved entity map key." });
    }
  }).pipe(z.record(entityIdSchema, entity)).readonly();
}

export const pointSchema = z.strictObject({
  x: z.number().min(-1_000_000).max(1_000_000),
  y: z.number().min(-1_000_000).max(1_000_000),
});

export const worldPositionSchema = pointSchema.extend({ rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional() });
export const routeSchema = z.strictObject({
  style: z.enum(["straight", "orthogonal", "curved"]),
  waypoints: z.array(pointSchema).max(100),
});
const viewFields = {
  id: entityIdSchema,
  scopeId: entityIdSchema,
  name: nameSchema,
  layoutByEntityId: entityMap(pointSchema, maxComponents),
  routeByRelationshipId: entityMap(routeSchema, 10_000).optional(),
  groupStateById: entityMap(z.strictObject({collapsed:z.boolean()}), maxComponents).optional(),
};
const structuralViewSchema = z.strictObject({ ...viewFields, kind: z.literal("structural") });
const worldViewSchema = z.strictObject({ ...viewFields, layoutByEntityId: entityMap(worldPositionSchema, maxComponents), kind: z.literal("world") });
const engineeringViewSchema = z.strictObject({
  id: entityIdSchema, artifactId: entityIdSchema, name: nameSchema, layoutByNodeId: entityMap(pointSchema, 2_000),
});
const viewSchema = z.discriminatedUnion("kind", [structuralViewSchema, worldViewSchema]);

export const documentSchema = z.strictObject({
  schemaVersion: z.literal(1),
  semantic: z.strictObject({
    rootScopeId: entityIdSchema,
    scopes: entityMap(scopeSchema, maxComponents + 1),
    components: entityMap(componentSchema, maxComponents),
    groups: entityMap(groupSchema, maxComponents).optional(),
    interfaces: entityMap(interfaceSchema, maxComponents * 64).optional(),
    relationships: entityMap(relationshipSchema, 10_000).optional(),
    relationshipKinds: entityMap(vocabularySchema, 1_000).optional(),
    definitions: z.array(pinSchema).max(1000).optional(),
    artifacts: entityMap(artifactSchema,5000).optional(),
    traceLinks: entityMap(traceLinkSchema,10000).optional(),
    reviewSettings: z.record(reviewRuleIdSchema, reviewSettingSchema).refine((map) => Object.keys(map).length <= 200, "Too many review settings.").optional(),
    reviewRules: entityMap(reviewRuleSchema, 200).optional(),
    scenarios: entityMap(scenarioSchema, scenarioLimits.scenarios).optional(),
  }).readonly(),
  presentation: z.strictObject({ views: entityMap(viewSchema, maxViews).optional(), engineeringLayouts:entityMap(entityMap(pointSchema,2000),5000).optional(),
    engineeringViews: entityMap(engineeringViewSchema, maxEngineeringViews).optional() }).readonly(),
}).readonly();

export type EntityId = z.infer<typeof entityIdSchema>;
export type EntityRef = z.infer<typeof entityRefSchema>;
export type DefinitionRef = z.infer<typeof definitionRefSchema>;
export type Scope = z.infer<typeof scopeSchema>;
export type Component = z.infer<typeof componentSchema>;
export type ArchitectureDocument = z.infer<typeof documentSchema>;

export type StructuralView = z.infer<typeof structuralViewSchema>;

export type WorldView = z.infer<typeof worldViewSchema>;
export type View = z.infer<typeof viewSchema>;
export type EngineeringView = z.infer<typeof engineeringViewSchema>;

export type WorldPosition = z.infer<typeof worldPositionSchema>;
export type Route = z.infer<typeof routeSchema>;

export type Group = z.infer<typeof groupSchema>;
