import { z } from "zod";
import { entityIdSchema } from "./identity.js";

export const relationshipKinds = [
  "calls", "publishes", "consumes", "reads", "writes", "depends-on", "deploys-on", "routes-to", "references", "custom",
] as const;
export const interfaceDirections = ["in", "out", "bidirectional"] as const;
export const interfaceInteractions = ["sync-request", "async-message", "stream", "data-access", "generic"] as const;

export const portFields = z.strictObject({
  name: z.string().trim().min(1).max(256),
  direction: z.enum(interfaceDirections),
  interaction: z.enum(interfaceInteractions),
  protocol: z.string().trim().min(1).max(80).optional(),
});

export const interfaceSchema = portFields.extend({
  id: entityIdSchema,
  ownerComponentId: entityIdSchema,
  templateKey: z.string().max(80).optional(),
  contractId:entityIdSchema.optional(),
  mapping: z.strictObject({ interfaceId: entityIdSchema }).optional(),
  // Keep the accepted form of legacy interface records unchanged on read.
  name: z.string().min(1).max(256).refine((value) => value.trim().length > 0),
  protocol: z.string().max(80).optional(),
  // Older interfaces omitted interaction. Treat that omission as unknown.
  interaction: portFields.shape.interaction.optional(),
});

export const endpointSchema = z.strictObject({
  componentId: entityIdSchema,
  interfaceId: entityIdSchema.optional(),
});

const relationshipPropertyName = z.string().trim().min(1).max(80).refine((name) => !["__proto__", "constructor", "prototype"].includes(name), "Reserved property name.");
/** Facts stated by the author, such as a timeout or a data class. They have no built-in meaning. */
export const relationshipPropertiesSchema = z.unknown().superRefine((input, ctx) => {
  if (input && typeof input === "object" && (Object.hasOwn(input, "__proto__") || Object.keys(input).length > 50)) {
    ctx.addIssue({ code: "custom", message: "A relationship allows at most 50 properties with valid names." });
  }
}).pipe(z.record(relationshipPropertyName, z.union([z.string().max(4096), z.number(), z.boolean()])));

export const relationshipFields = z.strictObject({
  source: endpointSchema,
  target: endpointSchema,
  kind: z.enum(relationshipKinds),
  label: z.string().trim().max(256),
  vocabularyId: entityIdSchema.optional(),
  properties: relationshipPropertiesSchema.optional(),
});
export const relationshipSchema = relationshipFields.extend({ id: entityIdSchema,contractId:entityIdSchema.optional() });

export const vocabularyFields = z.strictObject({
  name: z.string().trim().min(1).max(256),
  directionMeaning: z.string().trim().min(1).max(1024),
});
export const vocabularySchema = vocabularyFields.extend({ id: entityIdSchema });

export type Port = z.infer<typeof interfaceSchema>;
export type Endpoint = z.infer<typeof endpointSchema>;
export type RelationshipProperties = z.infer<typeof relationshipPropertiesSchema>;
export type Relationship = z.infer<typeof relationshipSchema>;
export type RelationshipVocabulary = z.infer<typeof vocabularySchema>;
