import { z } from "zod";
import { definitionRefSchema, entityRefSchema, entityIdSchema } from "./identity.js";

export const propertyKeySchema = z.string().max(80).regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
  .refine((value) => value !== "constructor" && value !== "prototype");
const key = propertyKeySchema;
const label = z.string().trim().min(1).max(256);
const description = z.string().trim().min(1).max(4096);
const constraintsSchema=z.strictObject({
  min:z.number().optional(),max:z.number().optional(),minLength:z.int().min(0).max(4096).optional(),
  maxLength:z.int().min(0).max(4096).optional(),referenceKind:z.enum(["scope","component"]).optional(),
  itemType:z.enum(["string","number","boolean","reference"]).optional(),
});
const base = { key, label, description, required: z.boolean(), constraints:constraintsSchema.optional() };
export const quantityUnits = ["ms", "s", "bytes", "MiB", "GiB", "count", "percent", "requests/s", "cores", "messages/s", "MiB/s"] as const;
export const quantityUnit = z.enum(quantityUnits);
export const quantitySchema=z.strictObject({value:z.number().nonnegative(),unit:quantityUnit});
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
  const c=property.constraints;
  if(c){
    const numeric=["integer","number","quantity"].includes(property.type), length=["string","list"].includes(property.type);
    if((!numeric&&(c.min!==undefined||c.max!==undefined))||(!length&&(c.minLength!==undefined||c.maxLength!==undefined))||
      (c.referenceKind!==undefined&&!["reference","list"].includes(property.type))||
      (c.itemType!==undefined&&property.type!=="list")||(c.min!==undefined&&c.max!==undefined&&c.min>c.max)||
      (c.minLength!==undefined&&c.maxLength!==undefined&&c.minLength>c.maxLength)||
      (property.type==="list"&&((c.minLength??0)>256||(c.maxLength??0)>256))){
      ctx.addIssue({code:"custom",path:["constraints"],message:"Constraints do not match the property type or allowed bounds."});
    }
  }
  if(property.default!==undefined&&!propertyMatches(property,property.default)){
    ctx.addIssue({code:"custom",path:["default"],message:"Default does not satisfy the declared type and constraints."});
  }
  if(property.default!==undefined&&propertyReferences(property.default).length){
    ctx.addIssue({code:"custom",path:["default"],message:"Reusable defaults cannot contain project-specific entity references."});
  }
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

export const structuralKinds = ["client","compute","routing","data","messaging","storage","platform","security","observability","delivery","data-ai","external"] as const;
export const behaviorKinds = ["request-handler","worker","router","database","cache","stream","queue","blob-storage","runtime","policy","telemetry","pipeline","batch-transform","external"] as const;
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
    interaction:z.enum(["sync-request","async-message","stream","data-access","generic"]).optional(),
  })).max(64),
  visualRef: z.strictObject({ id: definitionRefSchema.unwrap().shape.definitionId, version: definitionRefSchema.unwrap().shape.version }),
  structuralProfile:z.strictObject({kind:z.enum(structuralKinds)}).optional(),
  behaviorProfile:z.strictObject({kind:z.enum(behaviorKinds)}).optional(),
  quantitativeProfile:z.strictObject({kind:z.literal("explicit-inputs"),inputs:z.array(z.strictObject({propertyKey:propertyKeySchema,unit:quantityUnit})).max(32)}).optional(),
  composite:z.strictObject({
    ownerId:entityIdSchema,
    graph:z.json(),
    dependencies:z.array(z.strictObject({...definitionRefSchema.unwrap().shape,hash:z.string().regex(/^[a-f0-9]{64}$/)})).max(1000),
    bindings:z.array(z.strictObject({key:propertyKeySchema,componentId:entityIdSchema,propertyKey:propertyKeySchema})).max(100),
  }).optional(),
  provenance: z.strictObject({ source: z.enum(["builtin", "custom"]), derivedFrom:definitionRefSchema.optional(), license:z.string().max(256).optional() }),
}).refine(d=>!d.quantitativeProfile||d.quantitativeProfile.inputs.every(i=>d.properties.some(p=>p.key===i.propertyKey&&p.type==="quantity"&&p.unit===i.unit)),"Quantitative profile inputs must reference declared quantity properties with matching units.").refine(d=>d.composite?d.kind==="composite":d.kind!=="composite"||d.provenance.source==="builtin","Custom composite definitions require a template.").refine((definition) =>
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
  const c=property.constraints;
  const number=typeof value==="number"?value:typeof value==="object"&&!Array.isArray(value)&&"unit" in value?value.value:undefined;
  const length=typeof value==="string"||Array.isArray(value)?value.length:undefined;
  if(c){
    if(c.min!==undefined&&(number===undefined||number<c.min)||c.max!==undefined&&(number===undefined||number>c.max))return false;
    if(c.minLength!==undefined&&(length===undefined||length<c.minLength)||c.maxLength!==undefined&&(length===undefined||length>c.maxLength))return false;
    if(c.itemType&&Array.isArray(value)&&!value.every(item=>c.itemType==="reference"?entityRefSchema.safeParse(item).success:typeof item===c.itemType))return false;
    if(c.referenceKind&&propertyReferences(value).some(ref=>ref.kind!==c.referenceKind))return false;
  }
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
