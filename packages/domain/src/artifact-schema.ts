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
  z.strictObject({kind:z.literal("decision-option"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("deployment-capacity"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("deployment-route"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("deployment-instance"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("deployment-resource"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("deployment-zone"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("environment"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("flow-edge"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("flow-step"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("data-fk"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("data-index"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("data-constraint"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("data-column"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("data-mapping"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("data-relation"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("data-attribute"),id:entityIdSchema}),
  z.strictObject({kind:z.literal("data-entity"),id:entityIdSchema}),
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
export const assetMimeTypes=["image/png","image/jpeg","image/webp"] as const;
export const assetMetaSchema=z.strictObject({hash:z.string().regex(/^[0-9a-f]{64}$/),mime:z.enum(assetMimeTypes),size:z.int().min(1).max(10*1024*1024)});
export const attachmentSchema=assetMetaSchema.extend({alt:artifactTitle});
export const documentationFields={...artifactFields,kind:z.literal("documentation"),body:z.strictObject({markdown:artifactText,attachments:z.array(attachmentSchema).max(50).optional()})};
export const comparisonKinds=["lt","lte","eq","gte","gt"] as const;
export const requirementFields={...artifactFields,kind:z.literal("requirement"),body:z.strictObject({
  category:z.enum(["functional","nonfunctional","custom"]),customCategory:artifactTitle.optional(),
  rationale:artifactText,priority:z.enum(["low","medium","high","critical"]),source:artifactText,
  criteria:z.array(z.strictObject({id:entityIdSchema,statement:artifactText,metric:artifactText,comparison:z.enum(comparisonKinds).optional(),threshold:quantitySchema.optional()})).max(100),
})};
export const schemaFieldTypes=["object","array","string","number","integer","boolean","null","reference"] as const;
export const schemaFieldSchema=z.strictObject({id:entityIdSchema,name:artifactTitle,parentId:entityIdSchema.optional(),
  type:z.enum(schemaFieldTypes),required:z.boolean(),description:artifactText,externalRef:artifactText.optional(),dataRef:traceRefSchema.optional()});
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

export const dataClassifications=["public","internal","confidential","restricted","PII"] as const;
export const dataShapes=["relational","document","graph","key-value","time-series","object","vector"] as const;
const attribute=z.strictObject({id:entityIdSchema,name:artifactTitle,type:artifactTitle,nullable:z.boolean(),classification:z.enum(dataClassifications),description:artifactText});
const dataEntity=z.strictObject({id:entityIdSchema,name:artifactTitle,classification:z.enum(dataClassifications),ownerRef:traceRefSchema.optional(),attributes:z.array(attribute).max(256),primaryKeyIds:z.array(entityIdSchema).max(256)});
const cardinality=z.strictObject({min:z.union([z.literal(0),z.literal(1)]),max:z.union([z.literal(1),z.literal("many")])});
const dataRelation=z.strictObject({id:entityIdSchema,name:artifactTitle,fromId:entityIdSchema,toId:entityIdSchema,from:cardinality,to:cardinality});
/** Values are kept as text so that large numbers and engine expressions are never rounded or evaluated. */
export const columnDefaultKinds=["text","number","boolean","null","expression"] as const;
export const constraintKinds=["check","other"] as const;
export const referentialActions=["no action","restrict","cascade","set null","set default"] as const;
const columnDefault=z.strictObject({kind:z.enum(columnDefaultKinds),value:artifactText});
const dataMapping=z.strictObject({id:entityIdSchema,name:artifactTitle,shape:z.enum(dataShapes),dialect:artifactText,entityId:entityIdSchema.optional(),ownerRef:traceRefSchema.optional(),partition:artifactText,consistency:artifactText,
columns:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,type:artifactTitle,attributeId:entityIdSchema.optional(),nullable:z.boolean(),default:columnDefault.optional()})).max(256),
indexes:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,columnIds:z.array(entityIdSchema).min(1).max(256),unique:z.boolean()})).max(100),
foreignKeys:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,columnIds:z.array(entityIdSchema).min(1).max(256),targetMappingId:entityIdSchema,targetColumnIds:z.array(entityIdSchema).min(1).max(256),
onDelete:z.enum(referentialActions).optional(),onUpdate:z.enum(referentialActions).optional()})).max(100),
constraints:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,kind:z.enum(constraintKinds),expression:artifactText,columnIds:z.array(entityIdSchema).max(256)})).max(100).optional()});
export const dataModelFields={...artifactFields,kind:z.literal("data-model"),body:z.strictObject({entities:z.array(dataEntity).max(200),relations:z.array(dataRelation).max(1000),mappings:z.array(dataMapping).max(200)})};


export const flowStepKinds=["start","end","action","decision","fork","join","loop","send","receive","wait","timeout","failure","recovery"] as const;
export const flowEdgeKinds=["next","condition","choice","loop","parallel","timeout","failure","recovery"] as const;
export const flowFields={...artifactFields,kind:z.literal("flow"),body:z.strictObject({
  steps:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,kind:z.enum(flowStepKinds),description:artifactText,target:traceRefSchema.optional(),duration:quantitySchema.optional(),joinId:entityIdSchema.optional()})).max(200),
  edges:z.array(z.strictObject({id:entityIdSchema,fromId:entityIdSchema,toId:entityIdSchema,label:artifactText,kind:z.enum(flowEdgeKinds),choice:artifactText,probability:z.number().min(0).max(1).optional(),loopMax:z.int().min(1).max(10000).optional()})).max(1000)
})};


export const deploymentFields={...artifactFields,kind:z.literal("deployment"),body:z.strictObject({
 environments:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,description:artifactText,
 zones:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,region:artifactText,boundary:artifactText})).max(100),
 resources:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,kind:artifactTitle,zoneId:entityIdSchema.optional(),capacity:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,quantity:quantitySchema})).max(32),configuration:artifactText})).max(200),
 instances:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,componentId:entityIdSchema,resourceId:entityIdSchema.optional(),replicas:z.int().min(1).max(100000),configuration:artifactText})).max(200),
 routes:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,fromId:entityIdSchema,toId:entityIdSchema,protocol:artifactText,boundary:artifactText})).max(1000)
 })).max(50)
})};


export const decisionStatuses=["proposed","accepted","superseded"] as const;
export const decisionFields={...artifactFields,kind:z.literal("decision"),body:z.strictObject({
 decisionStatus:z.enum(decisionStatuses),context:artifactText,options:z.array(z.strictObject({id:entityIdSchema,name:artifactTitle,description:artifactText})).max(100),
 decision:artifactText,reason:artifactText,consequences:artifactText,supersedes:traceRefSchema.optional(),affected:z.array(traceRefSchema).max(200)
})};


export const verificationMetrics=["component-count","relationship-count","port-count","replica-count","latency-p95","throughput","queue-max","error-rate","utilization"] as const;
export const verificationFields={...artifactFields,kind:z.literal("verification"),body:z.strictObject({
 mode:z.enum(["static","dynamic"]),readiness:z.enum(["draft","ready"]),metric:z.enum(verificationMetrics).optional(),target:traceRefSchema.optional(),
 comparison:z.enum(comparisonKinds).optional(),threshold:quantitySchema.optional(),requirements:z.array(traceRefSchema).max(200),expectedEvidence:artifactText,
 /** The load scenario that measures a dynamic check. Without it, every load run does. */
 scenarioId:entityIdSchema.optional()
})};

export const artifactInputSchema=z.discriminatedUnion("kind",[z.strictObject(documentationFields),z.strictObject(requirementFields),z.strictObject(contractFields),z.strictObject(eventFields),z.strictObject(dataModelFields),z.strictObject(flowFields),z.strictObject(deploymentFields),z.strictObject(decisionFields),z.strictObject(verificationFields)]);
export const artifactSchema=z.discriminatedUnion("kind",[z.strictObject({...documentationFields,...artifactTimes}),z.strictObject({...requirementFields,...artifactTimes}),z.strictObject({...contractFields,...artifactTimes}),z.strictObject({...eventFields,...artifactTimes}),z.strictObject({...dataModelFields,...artifactTimes}),z.strictObject({...flowFields,...artifactTimes}),z.strictObject({...deploymentFields,...artifactTimes}),z.strictObject({...decisionFields,...artifactTimes}),z.strictObject({...verificationFields,...artifactTimes})]);
export const traceLinkSchema=z.strictObject({
  id:entityIdSchema,from:traceRefSchema,to:traceRefSchema,kind:z.enum(traceKinds),
  customKind:artifactTitle.optional(),note:artifactText,
});
export type ArtifactInput=z.infer<typeof artifactInputSchema>;
export type Artifact=z.infer<typeof artifactSchema>;
export type TraceLink=z.infer<typeof traceLinkSchema>;

/** One evaluated check. Runs store these; the model never does. */
export const verificationResultSchema=z.strictObject({
 id:entityIdSchema,assertionId:entityIdSchema,runId:entityIdSchema,sourceHash:z.string().regex(/^[0-9a-f]{64}$/),assertionHash:z.string().regex(/^[0-9a-f]{64}$/),
 status:z.enum(["pass","fail","unknown","incomplete","truncated","stale"]),complete:z.boolean(),observed:quantitySchema.optional(),
 evidence:z.array(z.strictObject({ref:traceRefSchema.optional(),description:artifactTitle})).max(1000),evaluatedAt:z.int().nonnegative()
}).refine(r=>!["pass","fail"].includes(r.status)||r.complete&&!!r.observed&&r.evidence.length>0,"A pass or fail needs complete real evidence and an observed metric.").readonly();
