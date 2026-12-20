import { z } from "zod";
import { definitionRefSchema, entityRefSchema } from "./identity.js";

export const propertyKeySchema = z.string().max(80).regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
  .refine((value) => value !== "constructor" && value !== "prototype");
const key = propertyKeySchema;
const label = z.string().trim().min(1).max(256);
const description = z.string().trim().min(1).max(4096);
const base = { key, label, description, required: z.boolean() };
const quantityUnit = z.enum(["ms", "s", "bytes", "MiB", "GiB"]);
const scalar = z.union([z.string().max(4096), z.number(), z.boolean(), entityRefSchema]);

export const propertySchema = z.discriminatedUnion("type", [
  z.strictObject({ ...base, type: z.literal("string"), default: z.string().max(4096).optional() }),
  z.strictObject({ ...base, type: z.literal("boolean"), default: z.boolean().optional() }),
  z.strictObject({ ...base, type: z.literal("integer"), default: z.number().int().optional() }),
  z.strictObject({ ...base, type: z.literal("number"), default: z.number().optional() }),
  z.strictObject({ ...base, type: z.literal("enum"), options: z.array(key).min(1).max(64), default: key.optional() }),
  z.strictObject({
    ...base, type: z.literal("quantity"), unit: quantityUnit,
    default: z.strictObject({ value: z.number().nonnegative(), unit: quantityUnit }).optional(),
  }),
  z.strictObject({ ...base, type: z.literal("reference"), default: entityRefSchema.optional() }),
  z.strictObject({ ...base, type: z.literal("list"), default: z.array(scalar).max(256).optional() }),
]).superRefine((property, ctx) => {
  if (property.type === "enum") {
    if (new Set(property.options).size !== property.options.length) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "Enum options must be unique." });
    }
    if (property.default !== undefined && !property.options.includes(property.default)) {
      ctx.addIssue({ code: "custom", path: ["default"], message: "Default must match an enum option." });
    }
  }
  if (property.type === "quantity" && property.default && property.unit !== property.default.unit) {
    ctx.addIssue({ code: "custom", path: ["default"], message: "Default must use the declared unit." });
  }
});

export const definitionSchema = z.strictObject({
  id: definitionRefSchema.unwrap().shape.definitionId,
  version: definitionRefSchema.unwrap().shape.version,
  name: label,
  description,
  category: label,
  kind: z.enum(["generic", "technology", "composite"]),
  properties: z.array(propertySchema).max(100),
  capabilities: z.array(key).max(64),
  defaultInterfaces: z.array(z.strictObject({
    key, label, direction: z.enum(["in", "out", "bidirectional"]), protocol: key,
  })).max(64),
  visualRef: z.strictObject({ id: definitionRefSchema.unwrap().shape.definitionId, version: definitionRefSchema.unwrap().shape.version }),
  provenance: z.strictObject({ source: z.enum(["builtin", "custom"]) }),
}).refine((definition) =>
  new Set(definition.properties.map((item) => item.key)).size === definition.properties.length &&
  new Set(definition.defaultInterfaces.map((item) => item.key)).size === definition.defaultInterfaces.length &&
  new Set(definition.capabilities).size === definition.capabilities.length,
"Definition template keys and capabilities must be unique.");

export type Definition = z.infer<typeof definitionSchema>;
export type Property = z.infer<typeof propertySchema>;

const quantity = z.strictObject({ value: z.number().nonnegative(), unit: quantityUnit });
export const propertyValueSchema = z.union([scalar, quantity, z.array(scalar).max(256)]);
export const propertyValuesSchema = z.unknown().superRefine((input, ctx) => {
  if (input && typeof input === "object" &&
    (Object.hasOwn(input, "__proto__") || Object.keys(input).length > 100)) {
    ctx.addIssue({ code: "custom", message: "Invalid property map keys or size." });
  }
}).pipe(z.record(key, propertyValueSchema));

export const pinSchema = z.strictObject({
  definition: definitionSchema,
  hash: z.string().regex(/^[a-f0-9]{64}$/),
});
export type DefinitionPin = z.infer<typeof pinSchema>;
export type PropertyValue = z.infer<typeof propertyValueSchema>;
export type PropertyValues = z.infer<typeof propertyValuesSchema>;

export function definitionKey(definitionId: string, version: string) {
  return `${definitionId}@${version}`;
}

export function propertyMatches(property: Property, value: PropertyValue): boolean {
  switch (property.type) {
    case "string": return typeof value === "string";
    case "boolean": return typeof value === "boolean";
    case "integer": return typeof value === "number" && Number.isSafeInteger(value);
    case "number": return typeof value === "number";
    case "enum": return typeof value === "string" && property.options.includes(value);
    case "quantity": return quantity.safeParse(value).success && typeof value === "object" && "unit" in value && value.unit === property.unit;
    case "reference": return entityRefSchema.safeParse(value).success;
    case "list": return Array.isArray(value);
  }
}

export function propertyReferences(value: PropertyValue) {
  return (Array.isArray(value) ? value : [value]).flatMap((element) => {
    const ref = entityRefSchema.safeParse(element);
    return ref.success ? [ref.data] : [];
  });
}
