import { z } from "zod";
import { quantitySchema } from "./definitions.js";
import { entityIdSchema } from "./identity.js";

export const artifactTitle = z.string().trim().min(1).max(256);
export const artifactText = z.string().max(65536).refine(v=>new TextEncoder().encode(v).length<=65536,"Text must fit within 64 KiB of UTF-8.");
export const artifactStatuses = ["draft","reviewed","accepted","deprecated"] as const;
export const traceKinds = ["implements","depends-on","satisfies","verifies","documents","refines","impacts","related","custom"] as const;
export const traceRefSchema = z.discriminatedUnion("kind",[
  z.strictObject({kind:z.literal("scope"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("component"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("interface"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("relationship"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("group"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("artifact"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("channel"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("message"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("schema-field"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("operation"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("criterion"),id:entityIdSchema}),
]);
export type TraceRef = z.infer<typeof traceRefSchema>;
export const artifactFields = {
  id:entityIdSchema,title:artifactTitle,ownerRef:traceRefSchema.optional(),
  description:artifactText,status:z.enum(artifactStatuses),
  tags:z.array(z.string().trim().min(1).max(64)).max(32).refine(v=>new Set(v).size===v.length,"Tags must be unique."),
  provenance:z.strictObject({source:z.literal("authored"),note:artifactText.optional()}),
};
export const artifactTimes={createdAt:z.int().nonnegative(),updatedAt:z.int().nonnegative()};
export const documentationFields={...artifactFields,kind:z.literal("documentation"),body:z.strictObject({markdown:artifactText})};
export const comparisonKinds=["lt","lte","eq","gte","gt"] as const;
export const requirementFields={...artifactFields,kind:z.literal("requirement"),body:z.strictObject({
  category:z.enum(["functional","nonfunctional","custom"]),customCategory:artifactTitle.optional(),
  rationale:artifactText,priority:z.enum(["low","medium","high","critical"]),source:artifactText,
  criteria:z.array(z.strictObject({id:entityIdSchema,statement:artifactText,metric:artifactText,comparison:z.enum(comparisonKinds).optional(),threshold:quantitySchema.optional()})).max(100),
})};
export const schemaFieldTypes=["object","array","string","number","integer","boolean","null","reference"] as const;
export const schemaFieldSchema=z.strictObject({id:entityIdSchema,name:artifactTitle,parentId:entityIdSchema.optional(),
  type:z.enum(schemaFieldTypes),required:z.boolean(),description:artifactText,externalRef:artifactText.optional()});
export const schemaFieldsSchema=z.array(schemaFieldSchema).max(256);
export type SchemaField=z.infer<typeof schemaFieldSchema>;
export const contractProtocols=["http","rpc","graphql","generic-data","stream"] as const;
export const contractFields={...artifactFields,kind:z.literal("contract"),body:z.strictObject({
  protocol:z.enum(contractProtocols),version:artifactTitle,auth:artifactText,timeout:quantitySchema.optional(),
  operations:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,method:artifactText,path:artifactText,
    request:schemaFieldsSchema,response:schemaFieldsSchema,errors:schemaFieldsSchema})).max(100),
})};
const participantRef=z.discriminatedUnion("kind",[
  z.strictObject({kind:z.literal("component"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("interface"),id:entityIdSchema}),
]);
export const eventFields={...artifactFields,kind:z.literal("event-contract"),body:z.strictObject({
  version:artifactTitle,messages:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,description:artifactText,payload:schemaFieldsSchema,headers:schemaFieldsSchema})).max(100),
  channels:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,protocol:artifactText,messageIds:z.array(entityIdSchema).max(100),
    publishers:z.array(participantRef).max(200),subscribers:z.array(participantRef).max(200),
    delivery:z.enum(["at-most-once","at-least-once","exactly-once"]).optional(),
    ordering:artifactText,retention:artifactText,deduplication:artifactText,correlation:artifactText,deadLetter:artifactText,
  })).max(100),
})};
export const artifactInputSchema=z.discriminatedUnion("kind",[z.strictObject(documentationFields),z.strictObject(requirementFields),z.strictObject(contractFields),z.strictObject(eventFields)]);
export const artifactSchema=z.discriminatedUnion("kind",[z.strictObject({...documentationFields,...artifactTimes}),z.strictObject({...requirementFields,...artifactTimes}),z.strictObject({...contractFields,...artifactTimes}),z.strictObject({...eventFields,...artifactTimes})]);
export const traceLinkSchema=z.strictObject({
  id:entityIdSchema,from:traceRefSchema,to:traceRefSchema,kind:z.enum(traceKinds),
  customKind:artifactTitle.optional(),note:artifactText,
});
export type ArtifactInput=z.infer<typeof artifactInputSchema>;
export type Artifact=z.infer<typeof artifactSchema>;
export type TraceLink=z.infer<typeof traceLinkSchema>;
