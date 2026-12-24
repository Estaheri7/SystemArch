import { z } from "zod";
import { artifactInputSchema, traceLinkSchema } from "./artifact-schema.js";
import type { Artifact, TraceRef, TraceLink, SchemaField } from "./artifact-schema.js";
import { scenarioReferences } from "./scenario-schema.js";
import { entityIdSchema } from "./identity.js";
import { maxEngineeringViews, nameSchema } from "./schema.js";
import type { ArchitectureDocument } from "./schema.js";
import { editFailure, editSuccess } from "./edit-result.js";

export const sameTraceRef=(a:TraceRef,b:TraceRef)=>a.kind===b.kind&&a.id===b.id;
export const architectureRefKinds=["scope","component","interface","relationship","group"] as const;
export function isArchitectureRef(ref:TraceRef){return (architectureRefKinds as readonly string[]).includes(ref.kind);}
export type ArtifactChild={ref:TraceRef;name:string};
export function artifactChildren(artifact:Artifact):ArtifactChild[]{
  if(artifact.kind==="requirement")return artifact.body.criteria.map(c=>({ref:{kind:"criterion",id:c.id},name:c.statement||c.metric||"Untitled criterion"}));
  if(artifact.kind==="contract")return artifact.body.operations.flatMap(op=>[{ref:{kind:"operation" as const,id:op.id},name:op.name},...[...op.request,...op.response,...op.errors].map(f=>({ref:{kind:"schema-field" as const,id:f.id},name:f.name}))]);
  if(artifact.kind==="event-contract")return [...artifact.body.channels.map(c=>({ref:{kind:"channel" as const,id:c.id},name:c.name})),...artifact.body.messages.flatMap(m=>[{ref:{kind:"message" as const,id:m.id},name:m.name},...[...m.payload,...m.headers].map(f=>({ref:{kind:"schema-field" as const,id:f.id},name:f.name}))])];
  if(artifact.kind==="data-model")return [...artifact.body.entities.flatMap(e=>[{ref:{kind:"data-entity" as const,id:e.id},name:e.name},...e.attributes.map(a=>({ref:{kind:"data-attribute" as const,id:a.id},name:e.name+"."+a.name}))]),...artifact.body.relations.map(r=>({ref:{kind:"data-relation" as const,id:r.id},name:r.name})),...artifact.body.mappings.flatMap(m=>[{ref:{kind:"data-mapping" as const,id:m.id},name:m.name},...m.columns.map(c=>({ref:{kind:"data-column" as const,id:c.id},name:m.name+"."+c.name})),...m.indexes.map(i=>({ref:{kind:"data-index" as const,id:i.id},name:i.name})),...m.foreignKeys.map(f=>({ref:{kind:"data-fk" as const,id:f.id},name:f.name})),...(m.constraints??[]).map(c=>({ref:{kind:"data-constraint" as const,id:c.id},name:c.name}))])];
  if(artifact.kind==="flow")return [...artifact.body.steps.map(s=>({ref:{kind:"flow-step" as const,id:s.id},name:s.name})),...artifact.body.edges.map(e=>({ref:{kind:"flow-edge" as const,id:e.id},name:e.label||e.kind}))];
  if(artifact.kind==="deployment")return artifact.body.environments.flatMap(e=>[{ref:{kind:"environment" as const,id:e.id},name:e.name},...e.zones.map(z=>({ref:{kind:"deployment-zone" as const,id:z.id},name:z.name})),...e.resources.flatMap(r=>[{ref:{kind:"deployment-resource" as const,id:r.id},name:r.name},...r.capacity.map(c=>({ref:{kind:"deployment-capacity" as const,id:c.id},name:r.name+" · "+c.name}))]),...e.instances.map(i=>({ref:{kind:"deployment-instance" as const,id:i.id},name:i.name})),...e.routes.map(r=>({ref:{kind:"deployment-route" as const,id:r.id},name:r.name}))]);
  if(artifact.kind==="decision")return artifact.body.options.map(o=>({ref:{kind:"decision-option" as const,id:o.id},name:o.name}));
  return [];
}
export function parentArtifact(document:ArchitectureDocument,ref:TraceRef):Artifact|undefined{
  if(ref.kind==="artifact")return document.semantic.artifacts?.[ref.id];
  if(isArchitectureRef(ref))return;
  return Object.values(document.semantic.artifacts??{}).find(a=>artifactChildren(a).some(child=>sameTraceRef(child.ref,ref)));
}
function artifactChild(document:ArchitectureDocument,ref:TraceRef){return parentArtifact(document,ref)&&artifactChildren(parentArtifact(document,ref)!).find(c=>sameTraceRef(c.ref,ref));}
export function resolveTraceRef(document:ArchitectureDocument,ref:TraceRef) {
  const s=document.semantic;
  switch(ref.kind){
    case "scope":return s.scopes[ref.id];
    case "component":return s.components[ref.id];
    case "interface":return s.interfaces?.[ref.id];
    case "relationship":return s.relationships?.[ref.id];
    case "group":return s.groups?.[ref.id];
    case "criterion":return artifactChild(document,ref);
    case "operation":return artifactChild(document,ref);
    case "schema-field":return artifactChild(document,ref);
    case "message":return artifactChild(document,ref);
    case "channel":return artifactChild(document,ref);
    case "data-entity":return artifactChild(document,ref);
    case "data-attribute":return artifactChild(document,ref);
    case "data-relation":return artifactChild(document,ref);
    case "data-mapping":return artifactChild(document,ref);
    case "data-column":return artifactChild(document,ref);
    case "data-index":return artifactChild(document,ref);
    case "data-fk":return artifactChild(document,ref);
    case "data-constraint":return artifactChild(document,ref);
    case "flow-step":return artifactChild(document,ref);
    case "flow-edge":return artifactChild(document,ref);
    case "environment":return artifactChild(document,ref);
    case "deployment-zone":return artifactChild(document,ref);
    case "deployment-resource":return artifactChild(document,ref);
    case "deployment-instance":return artifactChild(document,ref);
    case "deployment-route":return artifactChild(document,ref);
    case "deployment-capacity":return artifactChild(document,ref);
    case "decision-option":return artifactChild(document,ref);
    case "artifact":return s.artifacts?.[ref.id];
  }
}
export function traceRefLabel(document:ArchitectureDocument,ref:TraceRef):string {
  const entity=resolveTraceRef(document,ref);
  if(!entity)return "Missing "+ref.kind;
  if("ref" in entity)return entity.name;
  if("title" in entity)return entity.title;
  if("name" in entity)return entity.name;
  if("source" in entity)return entity.label||entity.kind;
  return ref.kind;
}
export function traceRefs(document:ArchitectureDocument):TraceRef[]{
  const s=document.semantic;
  return [...([
    ["scope",s.scopes],["component",s.components],["interface",s.interfaces],
    ["relationship",s.relationships],["group",s.groups],["artifact",s.artifacts],
  ] as const).flatMap(([kind,entries])=>Object.keys(entries??{}).map(id=>({kind,id}))),...Object.values(s.artifacts??{}).flatMap(a=>artifactChildren(a).map(c=>c.ref))];
}
/** References from authored artifact content, excluding its own identity. */
export type EngineeringRefEdge={from:TraceRef;to:TraceRef;kind:string};
export function artifactReferenceEdges(artifact:Artifact):EngineeringRefEdge[]{
 const from:TraceRef={kind:"artifact",id:artifact.id},rows:EngineeringRefEdge[]=[];
 const add=(source:TraceRef,to:TraceRef|undefined,kind:string)=>{if(to)rows.push({from:source,to,kind});};
 add(from,artifact.ownerRef,"owns / owner");
 const fields=artifact.kind==="contract"?artifact.body.operations.flatMap(op=>[...op.request,...op.response,...op.errors]):artifact.kind==="event-contract"?artifact.body.messages.flatMap(m=>[...m.payload,...m.headers]):[];
 for(const f of fields)add({kind:"schema-field",id:f.id},f.dataRef,"logical data");
 if(artifact.kind==="event-contract")for(const c of artifact.body.channels){for(const p of c.publishers)add({kind:"channel",id:c.id},p,"publisher");for(const p of c.subscribers)add({kind:"channel",id:c.id},p,"subscriber");}
 if(artifact.kind==="data-model"){for(const e of artifact.body.entities)add({kind:"data-entity",id:e.id},e.ownerRef,"data owner");for(const m of artifact.body.mappings)add({kind:"data-mapping",id:m.id},m.ownerRef,"storage owner");}
 if(artifact.kind==="flow")for(const s of artifact.body.steps)add({kind:"flow-step",id:s.id},s.target,"step target");
 if(artifact.kind==="deployment")for(const e of artifact.body.environments)for(const i of e.instances)add({kind:"deployment-instance",id:i.id},{kind:"component",id:i.componentId},"deploys");
 if(artifact.kind==="decision"){add(from,artifact.body.supersedes,"supersedes");for(const r of artifact.body.affected)add(from,r,"affects");}
 if(artifact.kind==="verification"){add(from,artifact.body.target,"assertion target");for(const r of artifact.body.requirements)add(from,r,"verification definition (not evaluated)");}
 return rows;
}
export function artifactReferences(artifact:Artifact):TraceRef[]{return artifactReferenceEdges(artifact).map(e=>e.to);}
/** Independently addressable subentities; extended as concrete kinds are activated. */
export function artifactChildIds(artifact:Artifact):string[]{return artifactChildren(artifact).map(c=>c.ref.id);}
export function artifactDeleteRefs(artifact:Artifact):TraceRef[]{return [{kind:"artifact",id:artifact.id},...artifactChildren(artifact).map(c=>c.ref)];}
export function remapTraceRef(ref:TraceRef,replace:(id:string)=>string):TraceRef{return {...ref,id:replace(ref.id)};}
export function remapArtifact(artifact:Artifact,replace:(id:string)=>string):Artifact{
  const base={...artifact,id:replace(artifact.id),...(artifact.ownerRef&&{ownerRef:remapTraceRef(artifact.ownerRef,replace)})};
  if(artifact.kind==="requirement")return {...base,kind:artifact.kind,body:{...artifact.body,criteria:artifact.body.criteria.map(c=>({...c,id:replace(c.id)}))}};
  if(artifact.kind==="contract")return {...base,kind:artifact.kind,body:{...artifact.body,operations:artifact.body.operations.map(op=>({...op,id:replace(op.id),request:remapSchemaFields(op.request,replace),response:remapSchemaFields(op.response,replace),errors:remapSchemaFields(op.errors,replace)}))}};
  if(artifact.kind==="event-contract")return {...base,kind:artifact.kind,body:{...artifact.body,messages:artifact.body.messages.map(m=>({...m,id:replace(m.id),payload:remapSchemaFields(m.payload,replace),headers:remapSchemaFields(m.headers,replace)})),channels:artifact.body.channels.map(c=>({...c,id:replace(c.id),messageIds:c.messageIds.map(replace),publishers:c.publishers.map(r=>({...r,id:replace(r.id)})),subscribers:c.subscribers.map(r=>({...r,id:replace(r.id)}))}))}};
  if(artifact.kind==="data-model")return {...base,kind:artifact.kind,body:{entities:artifact.body.entities.map(e=>({...e,id:replace(e.id),...(e.ownerRef&&{ownerRef:remapTraceRef(e.ownerRef,replace)}),attributes:e.attributes.map(a=>({...a,id:replace(a.id)})),primaryKeyIds:e.primaryKeyIds.map(replace)})),relations:artifact.body.relations.map(r=>({...r,id:replace(r.id),fromId:replace(r.fromId),toId:replace(r.toId)})),mappings:artifact.body.mappings.map(m=>({...m,id:replace(m.id),...(m.entityId&&{entityId:replace(m.entityId)}),...(m.ownerRef&&{ownerRef:remapTraceRef(m.ownerRef,replace)}),columns:m.columns.map(c=>({...c,id:replace(c.id),...(c.attributeId&&{attributeId:replace(c.attributeId)})})),indexes:m.indexes.map(i=>({...i,id:replace(i.id),columnIds:i.columnIds.map(replace)})),foreignKeys:m.foreignKeys.map(f=>({...f,id:replace(f.id),columnIds:f.columnIds.map(replace),targetMappingId:replace(f.targetMappingId),targetColumnIds:f.targetColumnIds.map(replace)})),...(m.constraints&&{constraints:m.constraints.map(c=>({...c,id:replace(c.id),columnIds:c.columnIds.map(replace)}))})}))}};
  if(artifact.kind==="flow")return {...base,kind:artifact.kind,body:{steps:artifact.body.steps.map(s=>({...s,id:replace(s.id),...(s.target&&{target:remapTraceRef(s.target,replace)}),...(s.joinId&&{joinId:replace(s.joinId)})})),edges:artifact.body.edges.map(e=>({...e,id:replace(e.id),fromId:replace(e.fromId),toId:replace(e.toId)}))}};
  if(artifact.kind==="deployment")return {...base,kind:artifact.kind,body:{environments:artifact.body.environments.map(e=>({...e,id:replace(e.id),zones:e.zones.map(z=>({...z,id:replace(z.id)})),resources:e.resources.map(r=>({...r,id:replace(r.id),...(r.zoneId&&{zoneId:replace(r.zoneId)}),capacity:r.capacity.map(c=>({...c,id:replace(c.id)}))})),instances:e.instances.map(i=>({...i,id:replace(i.id),componentId:replace(i.componentId),...(i.resourceId&&{resourceId:replace(i.resourceId)})})),routes:e.routes.map(r=>({...r,id:replace(r.id),fromId:replace(r.fromId),toId:replace(r.toId)}))}))}};
  if(artifact.kind==="decision")return {...base,kind:artifact.kind,body:{...artifact.body,options:artifact.body.options.map(o=>({...o,id:replace(o.id)})),affected:artifact.body.affected.map(r=>remapTraceRef(r,replace)),...(artifact.body.supersedes&&{supersedes:remapTraceRef(artifact.body.supersedes,replace)})}};
  if(artifact.kind==="verification")return {...base,kind:artifact.kind,body:{...artifact.body,...(artifact.body.target&&{target:remapTraceRef(artifact.body.target,replace)}),requirements:artifact.body.requirements.map(r=>remapTraceRef(r,replace)),...(artifact.body.scenarioId&&{scenarioId:replace(artifact.body.scenarioId)})}};
  return base as Artifact;
}
export function remapTraceLink(link:TraceLink,replace:(id:string)=>string):TraceLink{
  return {...link,id:replace(link.id),from:remapTraceRef(link.from,replace),to:remapTraceRef(link.to,replace)};
}
export function relatedTraces(document:ArchitectureDocument,ref:TraceRef){
  return Object.values(document.semantic.traceLinks??{}).filter(link=>sameTraceRef(link.from,ref)||sameTraceRef(link.to,ref));
}
export function engineeringBlockers(document:ArchitectureDocument,refs:TraceRef[]):string[]{
  const keys=new Set(refs.map(ref=>ref.kind+":"+ref.id));
  const has=(ref:TraceRef)=>keys.has(ref.kind+":"+ref.id);
  return [
    ...Object.values(document.semantic.interfaces??{}).filter(p=>p.contractId&&has({kind:"artifact",id:p.contractId})).map(p=>"Bound port “"+p.name+"” ("+p.id+")"),
    ...Object.values(document.semantic.relationships??{}).filter(e=>e.contractId&&has({kind:"artifact",id:e.contractId})).map(e=>"Bound relationship “"+(e.label||e.kind)+"” ("+e.id+")"),
    ...Object.values(document.semantic.artifacts??{}).filter(a=>!has({kind:"artifact",id:a.id})&&artifactReferences(a).some(has))
      .map(a=>"Artifact “"+a.title+"” ("+a.id+")"),
    ...Object.values(document.semantic.traceLinks??{}).filter(l=>has(l.from)||has(l.to))
      .map(l=>"Trace "+(l.customKind??l.kind)+" ("+l.id+")"),
    ...Object.values(document.semantic.scenarios??{}).filter(s=>scenarioReferences(s).some(has)).map(s=>"Scenario “"+s.name+"” ("+s.id+")"),
  ];
}
export function artifactIssue(document:ArchitectureDocument,artifact:Artifact):string|undefined{
  if(artifact.updatedAt<artifact.createdAt)return "Artifact timestamps are inconsistent.";
  if(artifact.ownerRef&&!isArchitectureRef(artifact.ownerRef))return "Choose an architecture entity as owner, not another artifact. Use a trace for artifact-to-artifact links.";
  if(artifact.kind==="requirement"){
    if((artifact.body.category==="custom")!==!!artifact.body.customCategory)return "Custom requirements need a category name.";
    for(const c of artifact.body.criteria)if(c.threshold&&!c.comparison)return "Numeric threshold needs a comparison.";
  }
  if(artifact.kind==="contract"){
    if(artifact.body.timeout&&!["ms","s"].includes(artifact.body.timeout.unit))return "Contract timeout must use ms or s.";
    for(const op of artifact.body.operations)for(const fields of [op.request,op.response,op.errors]){
      const issue=schemaFieldsIssue(fields);if(issue)return op.name+": "+issue;
    }
  }
  if(artifact.kind==="event-contract"){
    const messages=new Set(artifact.body.messages.map(m=>m.id));
    for(const c of artifact.body.channels){
      if(c.messageIds.some(id=>!messages.has(id))||new Set(c.messageIds).size!==c.messageIds.length)return "Channel message references must be unique and belong to this contract.";
      for(const participants of [c.publishers,c.subscribers])if(new Set(participants.map(r=>r.kind+":"+r.id)).size!==participants.length)return "Channel participants must be unique.";
    }
    for(const m of artifact.body.messages)for(const fields of [m.payload,m.headers]){const issue=schemaFieldsIssue(fields);if(issue)return m.name+": "+issue;}
  }
  if(artifact.kind==="data-model"){

    const {entities,relations,mappings}=artifact.body;
    const valid=(ids:string[],available:string[])=>new Set(ids).size===ids.length&&ids.every(id=>available.includes(id));
    for(const e of entities){
      if(e.ownerRef&&!isArchitectureRef(e.ownerRef))return "Entity owner must be an architecture reference.";
      if(!valid(e.primaryKeyIds,e.attributes.map(a=>a.id)))return e.name+": invalid primary key.";
      if(e.attributes.some(a=>a.nullable&&e.primaryKeyIds.includes(a.id)))return e.name+": primary key attributes cannot be nullable.";
    }
    for(const r of relations)if(![r.fromId,r.toId].every(id=>entities.some(e=>e.id===id)))return r.name+": invalid relationship endpoint.";
    for(const m of mappings){
      if(m.ownerRef&&!isArchitectureRef(m.ownerRef))return "Mapping owner must be an architecture reference.";
      const entity=entities.find(e=>e.id===m.entityId),columns=m.columns.map(c=>c.id);
      if(m.entityId&&!entity)return m.name+": missing logical entity.";
      if(m.columns.some(c=>c.attributeId&&!entity?.attributes.some(a=>a.id===c.attributeId)))return m.name+": missing logical attribute.";
      for(const i of m.indexes)if(!valid(i.columnIds,columns))return i.name+": invalid index columns.";
      for(const c of m.columns){const issue=columnDefaultIssue(c);if(issue)return m.name+"."+c.name+": "+issue;}
      for(const c of m.constraints??[]){
        if(!valid(c.columnIds,columns))return c.name+": invalid constraint columns.";
        if(!c.expression.trim())return c.name+": enter the rule this constraint applies.";
      }
      for(const f of m.foreignKeys){
        const target=mappings.find(t=>t.id===f.targetMappingId);
        if(m.shape!=="relational"||target?.shape!=="relational"||f.columnIds.length!==f.targetColumnIds.length||!valid(f.columnIds,columns)||!valid(f.targetColumnIds,target.columns.map(c=>c.id)))return f.name+": invalid foreign-key mapping.";
        if(!target.indexes.some(i=>i.unique&&i.columnIds.join()===f.targetColumnIds.join()))return f.name+": target must have a matching unique index.";
        if(f.columnIds.some((id,i)=>m.columns.find(c=>c.id===id)?.type!==target.columns.find(c=>c.id===f.targetColumnIds[i])?.type))return f.name+": foreign-key column types must match.";
      }
    }

  }
  if(artifact.kind==="flow"){

    const {steps,edges}=artifact.body;
    for(const s of steps){
      if(s.target&&!["component","interface","relationship","operation"].includes(s.target.kind))return "Step target must be an architecture component, port, relationship or contract operation.";
      if(s.duration&&!["ms","s"].includes(s.duration.unit))return "Step duration must use ms or s.";
      if(s.joinId&&(s.kind!=="fork"||!steps.some(j=>j.id===s.joinId&&j.kind==="join")))return "Fork join must reference a join step in this flow.";
    }
    for(const e of edges)if(![e.fromId,e.toId].every(id=>steps.some(s=>s.id===id)))return "Flow edge refers to a missing step.";

  }
  if(artifact.kind==="deployment"){

    for(const e of artifact.body.environments){
      const ids=new Set([...e.resources,...e.instances].map(n=>n.id));
      for(const r of e.resources)if(r.zoneId&&!e.zones.some(z=>z.id===r.zoneId))return r.name+": zone must be in the same environment.";
      for(const i of e.instances)if(i.resourceId&&!e.resources.some(r=>r.id===i.resourceId))return i.name+": resource must be in the same environment.";
      for(const r of e.routes)if(!ids.has(r.fromId)||!ids.has(r.toId)||r.fromId===r.toId)return r.name+": route needs distinct endpoints in the same environment.";
    }

  }
  if(artifact.kind==="decision"){

    const b=artifact.body;
    if(new Set(b.affected.map(r=>r.kind+":"+r.id)).size!==b.affected.length)return "Affected references must be unique.";
    if(b.affected.some(r=>r.kind==="artifact"&&r.id===artifact.id))return "Decision cannot affect itself.";
    if(b.decisionStatus==="accepted"&&(!b.context.trim()||!b.decision.trim()||!b.reason.trim()))return "Accepted decision requires context, decision and reasoning.";
    if(b.supersedes){
      const seen=new Set([artifact.id]);let ref:TraceRef|undefined=b.supersedes;
      while(ref){if(ref.kind!=="artifact"||seen.has(ref.id))return "Supersedes must be an acyclic ADR reference.";seen.add(ref.id);const other:Artifact|undefined=document.semantic.artifacts?.[ref.id];if(other?.kind!=="decision")return "Supersedes must reference an existing ADR.";ref=other.body.supersedes;}
    }

  }
  if(artifact.kind==="documentation"){
    const hashes=(artifact.body.attachments??[]).map(a=>a.hash);
    if(new Set(hashes).size!==hashes.length)return "Each image may be attached to a document once.";
  }
  if(artifact.kind==="verification"){

    const b=artifact.body;
    if(new Set(b.requirements.map(r=>r.kind+":"+r.id)).size!==b.requirements.length)return "Verification requirements must be unique.";
    for(const r of b.requirements)if(parentArtifact(document,r)?.kind!=="requirement"||!["criterion","artifact"].includes(r.kind))return "Select a requirement artifact or acceptance criterion.";
    if(b.target&&b.target.kind==="artifact"&&b.target.id===artifact.id)return "Verification target cannot reference itself.";
    if(b.metric&&b.threshold&&!verificationMetricFields[b.metric].units.includes(b.threshold.unit))return "Threshold unit does not match the selected metric.";
    if(b.metric&&b.target&&!verificationMetricFields[b.metric].targets.includes(b.target.kind))return "Target kind does not match the selected metric.";
    if(b.metric&&verificationMetricFields[b.metric].mode!==b.mode)return "Metric does not match static/dynamic mode.";
    if(b.scenarioId&&(b.mode!=="dynamic"||document.semantic.scenarios?.[b.scenarioId]?.kind!=="load"))return "Only a dynamic check can use a scenario, and it must be an existing load scenario.";
    if(b.readiness==="ready"){const missing=verificationReadiness(artifact,document);if(missing.length)return missing.join(" ");}

  }
  for(const ref of artifactReferences(artifact))if(!resolveTraceRef(document,ref))return "Artifact reference does not exist: "+ref.kind+" "+ref.id;
}
export function traceIssue(document:ArchitectureDocument,link:TraceLink):string|undefined{
  if(sameTraceRef(link.from,link.to))return "Trace endpoints must be different.";
  if(!resolveTraceRef(document,link.from)||!resolveTraceRef(document,link.to))return "Both trace endpoints must exist.";
  if((link.kind==="custom")!==!!link.customKind)return "A custom trace requires a name; built-in kinds cannot have a custom name.";
}
export function engineeringLayoutIds(a:Artifact):string[]{return a.kind==="data-model"?a.body.entities.map(e=>e.id):a.kind==="flow"?a.body.steps.map(s=>s.id):a.kind==="deployment"?a.body.environments.flatMap(e=>[...e.resources,...e.instances].map(n=>n.id)):[];}
export const artifactPayloads={
  "engineering-view.create":z.strictObject({id:entityIdSchema,artifactId:entityIdSchema,name:nameSchema,fromViewId:entityIdSchema.optional()}),
  "engineering-view.rename":z.strictObject({id:entityIdSchema,name:nameSchema}),
  "engineering-view.delete":z.strictObject({id:entityIdSchema}),
  "engineering.layout":z.strictObject({id:entityIdSchema,viewId:entityIdSchema.optional(),nodeId:entityIdSchema,position:z.strictObject({x:z.number().min(-1000000).max(1000000),y:z.number().min(-1000000).max(1000000)})}),
  "artifact.create":artifactInputSchema,
  "artifact.update":artifactInputSchema,
  "artifact.delete":z.strictObject({id:entityIdSchema}),
  "trace.create":traceLinkSchema,
  "trace.update":traceLinkSchema,
  "trace.delete":z.strictObject({id:entityIdSchema}),
  "contract.bind":z.strictObject({id:entityIdSchema,target:z.enum(["interface","relationship"]),contractId:entityIdSchema.nullable()}),
};
type ArtifactCommand={[K in keyof typeof artifactPayloads]:{kind:K;payload:z.infer<typeof artifactPayloads[K]>}}[keyof typeof artifactPayloads];
export function reduceArtifact(document:ArchitectureDocument,command:ArtifactCommand,now:number) {
  const artifacts={...document.semantic.artifacts},traceLinks={...document.semantic.traceLinks};
  const {id}=command.payload;
  const layouts={...document.presentation.engineeringLayouts};
  const saved={...document.presentation.engineeringViews};
  const success=(summary:string)=>editSuccess({...document,semantic:{...document.semantic,artifacts,traceLinks},presentation:{...document.presentation,...(document.presentation.engineeringLayouts&&{engineeringLayouts:layouts}),...(document.presentation.engineeringViews&&{engineeringViews:saved})}},summary);
  const saveViews=(summary:string)=>editSuccess({...document,presentation:{...document.presentation,engineeringViews:saved}},summary);
  switch(command.kind){
    case "engineering.layout":{
      const a=artifacts[id],{nodeId,position}=command.payload;
      if(!a||!engineeringLayoutIds(a).includes(nodeId))return editFailure("invalid_layout","Layout node no longer exists.");
      const {viewId}=command.payload;
      if(viewId){
        const view=saved[viewId];if(view?.artifactId!==id)return editFailure("invalid_layout","This saved layout no longer exists.");
        saved[viewId]={...view,layoutByNodeId:{...view.layoutByNodeId,[nodeId]:position}};return saveViews("Move engineering node");
      }
      return editSuccess({...document,presentation:{...document.presentation,engineeringLayouts:{...layouts,[id]:{...layouts[id],[nodeId]:position}}}},"Move engineering node");
    }
    case "engineering-view.create":{
      const {artifactId,name,fromViewId}=command.payload,a=artifacts[artifactId],from=fromViewId?saved[fromViewId]:undefined;
      if(!a||!["data-model","flow","deployment"].includes(a.kind))return editFailure("invalid_layout","Only data models, flows and deployments have diagram layouts.");
      if(fromViewId&&from?.artifactId!==artifactId)return editFailure("invalid_layout","The layout to copy no longer exists.");
      if(saved[id]||document.presentation.views?.[id])return editFailure("duplicate_id","This layout ID is already in use.");
      if(Object.keys(saved).length>=maxEngineeringViews)return editFailure("view_limit",`A branch supports up to ${maxEngineeringViews} saved diagram layouts.`);
      saved[id]={id,artifactId,name,layoutByNodeId:{...(from?from.layoutByNodeId:layouts[artifactId])}};return saveViews("Create diagram layout");
    }
    case "engineering-view.rename":
    case "engineering-view.delete":{
      const view=saved[id];if(!view)return editFailure("invalid_layout","This saved layout no longer exists.");
      if(command.kind==="engineering-view.delete"){delete saved[id];return saveViews("Delete diagram layout");}
      saved[id]={...view,name:command.payload.name};return saveViews("Rename diagram layout");
    }
    case "contract.bind":{
      const target=command.payload.target,ref={kind:target,id};
      const current=target==="interface"?document.semantic.interfaces?.[id]:document.semantic.relationships?.[id];
      if(!current)return editFailure("binding_missing","Port or relationship no longer exists.");
      if(command.payload.contractId){const issue=contractBindingIssue(document,ref,command.payload.contractId);if(issue)return editFailure("invalid_binding",issue);}
      if(target==="interface"){
        const {contractId:_old,...entry}=document.semantic.interfaces![id]!;
        return editSuccess({...document,semantic:{...document.semantic,interfaces:{...document.semantic.interfaces,[id]:{...entry,...(command.payload.contractId&&{contractId:command.payload.contractId})}}}},"Bind port contract");
      }
      const {contractId:_old,...entry}=document.semantic.relationships![id]!;
      return editSuccess({...document,semantic:{...document.semantic,relationships:{...document.semantic.relationships,[id]:{...entry,...(command.payload.contractId&&{contractId:command.payload.contractId})}}}},"Bind relationship contract");
    }
    case "artifact.create":
    case "artifact.update":{
      const current=artifacts[id],creating=command.kind==="artifact.create";
      if(creating?!!current:!current)return editFailure("artifact_identity","Artifact already exists or is missing.");
      if(current&&current.kind!==command.payload.kind)return editFailure("artifact_kind","Artifact kind cannot change.");
      const next:Artifact={...command.payload,createdAt:current?.createdAt??now,updatedAt:Math.max(now,current?.updatedAt??now)};
      if(current){
        const nextIds=new Set(artifactChildIds(next));
        const removed=artifactChildren(current).filter(c=>!nextIds.has(c.ref.id)).map(c=>c.ref);
        if(removed.length&&engineeringBlockers(document,removed).length)return editFailure("artifact_child_referenced","Clear references to removed artifact children before saving.");
      }
      artifacts[id]=next;
      const nodes=new Set(engineeringLayoutIds(next)),prune=<T>(layout:Readonly<Record<string,T>>)=>Object.fromEntries(Object.entries(layout).filter(([nodeId])=>nodes.has(nodeId)));
      if(layouts[id])layouts[id]=prune(layouts[id]);
      for(const view of Object.values(saved))if(view.artifactId===id)saved[view.id]={...view,layoutByNodeId:prune(view.layoutByNodeId)};
      const issue=artifactIssue({...document,semantic:{...document.semantic,artifacts}},next);
      if(issue)return editFailure("invalid_artifact",issue);
      return success(creating?"Create artifact":"Update artifact");
    }
    case "artifact.delete":{
      if(!artifacts[id])return editFailure("artifact_missing","Artifact no longer exists.");
      if(engineeringBlockers(document,artifactDeleteRefs(artifacts[id]!)).length)return editFailure("artifact_referenced","Remove or repair the listed artifact and trace references first.");
      for(const view of Object.values(saved))if(view.artifactId===id)delete saved[view.id];
      delete layouts[id];delete artifacts[id];return success("Delete artifact");
    }
    case "trace.create":
    case "trace.update":{
      if(command.kind==="trace.create"?!!traceLinks[id]:!traceLinks[id])return editFailure("trace_identity","Trace already exists or is missing.");
      const issue=traceIssue(document,command.payload);if(issue)return editFailure("invalid_trace",issue);
      traceLinks[id]=command.payload;return success(command.kind==="trace.create"?"Create trace link":"Update trace link");
    }
    case "trace.delete":
      if(!traceLinks[id])return editFailure("trace_missing","Trace link no longer exists.");
      delete traceLinks[id];return success("Delete trace link");
  }
}
/** Capture only a closed engineering graph. Cross-boundary links must be repaired explicitly. */
export function captureEngineering(document:ArchitectureDocument,contained:Set<string>){
  const artifacts:Record<string,Artifact>={},traceLinks:Record<string,TraceLink>={};
  let changed=true;
  const links=Object.values(document.semantic.traceLinks??{});
  const all=Object.values(document.semantic.artifacts??{});
  const contractIds=new Set([...Object.values(document.semantic.interfaces??{}),...Object.values(document.semantic.relationships??{})].filter(e=>contained.has(e.id)&&e.contractId).map(e=>e.contractId!));
  for(const id of contractIds){const a=document.semantic.artifacts?.[id];if(a){contained.add(id);for(const child of artifactChildIds(a))contained.add(child);artifacts[id]=a;}}
  while(changed){
    changed=false;
    for(const a of all)if(!contained.has(a.id)&&artifactReferences(a).some(ref=>contained.has(ref.id))){
      contained.add(a.id);for(const id of artifactChildIds(a))contained.add(id);artifacts[a.id]=a;changed=true;
    }
    for(const a of Object.values(artifacts))for(const ref of artifactReferences(a))if(!contained.has(ref.id)&&!isArchitectureRef(ref)){
      const dependency=parentArtifact(document,ref);if(dependency&&!contained.has(dependency.id)){contained.add(dependency.id);for(const id of artifactChildIds(dependency))contained.add(id);artifacts[dependency.id]=dependency;changed=true;}
    }
    for(const link of links)if(contained.has(link.from.id)||contained.has(link.to.id)){
      for(const ref of [link.from,link.to])if(!contained.has(ref.id)&&!isArchitectureRef(ref)){
        const a=parentArtifact(document,ref);if(a){contained.add(a.id);for(const id of artifactChildIds(a))contained.add(id);artifacts[a.id]=a;changed=true;}
      }
      traceLinks[link.id]=link;
    }
  }
  for(const a of Object.values(artifacts))if(artifactReferences(a).some(ref=>!contained.has(ref.id)))throw Error("Artifact “"+a.title+"” references an entity outside the captured interior.");
  for(const link of Object.values(traceLinks))if(!contained.has(link.from.id)||!contained.has(link.to.id))throw Error("An engineering trace crosses the captured interior boundary. Repair it before capture.");
  return {artifacts,traceLinks};
}

export function requirementCoverage(document:ArchitectureDocument,requirement:Extract<Artifact,{kind:"requirement"}>){
  const refs=artifactDeleteRefs(requirement);
  const links=Object.values(document.semantic.traceLinks??{}).filter(l=>["implements","satisfies","verifies"].includes(l.kind)&&refs.some(ref=>sameTraceRef(ref,l.from)||sameTraceRef(ref,l.to)));
  const incomplete=requirement.body.criteria.filter(c=>!c.statement.trim()||!!c.metric.trim()&&(!c.threshold||!c.comparison)||!!c.threshold&&!c.metric.trim()).length;
  return {status:links.length?"covered" as const:"missing" as const,links,incomplete,total:requirement.body.criteria.length};
}

export function schemaFieldsIssue(fields:SchemaField[]):string|undefined{
  if(fields.some(f=>f.dataRef&&!["data-entity","data-attribute"].includes(f.dataRef.kind)))return "Schema data reference must be a logical entity or attribute.";
  const byId=new Map(fields.map(f=>[f.id,f]));
  const siblingNames=new Set<string>();
  for(const field of fields){
    const key=(field.parentId??"root")+":"+field.name;
    if(siblingNames.has(key))return "Field names must be unique within their parent.";
    siblingNames.add(key);
    const visited=new Set([field.id]);let parent=field.parentId,depth=0;
    while(parent){
      const entry=byId.get(parent);
      if(!entry||!["object","array"].includes(entry.type))return "Field parent must be an object or array in this schema.";
      if(visited.has(parent)||++depth>12)return "Schema fields contain a cycle or exceed depth 12.";
      visited.add(parent);parent=entry.parentId;
    }
  }
}
export function remapSchemaFields(fields:SchemaField[],replace:(id:string)=>string):SchemaField[]{
  return fields.map(f=>({...f,id:replace(f.id),...(f.parentId&&{parentId:replace(f.parentId)}),...(f.dataRef&&{dataRef:remapTraceRef(f.dataRef,replace)})}));
}
export function architectureScope(document:ArchitectureDocument,ref:TraceRef|undefined):string|undefined{
  if(!ref)return;
  const s=document.semantic;
  switch(ref.kind){
    case "scope":return ref.id;
    case "component":return s.components[ref.id]?.scopeId;
    case "interface":return s.components[s.interfaces?.[ref.id]?.ownerComponentId??""]?.scopeId;
    case "relationship":return s.components[s.relationships?.[ref.id]?.source.componentId??""]?.scopeId;
    case "group":return s.groups?.[ref.id]?.scopeId;
    default:return architectureScope(document,parentArtifact(document,ref)?.ownerRef&&isArchitectureRef(parentArtifact(document,ref)!.ownerRef!)?parentArtifact(document,ref)!.ownerRef:undefined);
  }
}
export function contractBindingIssue(document:ArchitectureDocument,ref:TraceRef,contractId:string):string|undefined{
  const a=document.semantic.artifacts?.[contractId];
  if(a?.kind!=="contract"&&a?.kind!=="event-contract")return "Binding requires an interface or event contract artifact.";
  if(a.kind==="event-contract"&&ref.kind==="relationship"&&!["publishes","consumes"].includes(document.semantic.relationships?.[ref.id]?.kind??""))return "Event contracts bind to publishes or consumes relationships.";
  const scope=architectureScope(document,ref);
  if(!scope||architectureScope(document,a.ownerRef)!==scope)return "Contract owner and binding must be in the same scope.";
}
export function contractNotices(document:ArchitectureDocument,ref:TraceRef,contractId:string):string[]{
  const a=document.semantic.artifacts?.[contractId];if(a?.kind!=="contract"&&a?.kind!=="event-contract")return [];
  const s=document.semantic;
  const ports=ref.kind==="interface"?[s.interfaces?.[ref.id]]:ref.kind==="relationship"?
    [s.interfaces?.[s.relationships?.[ref.id]?.source.interfaceId??""],s.interfaces?.[s.relationships?.[ref.id]?.target.interfaceId??""]]:[];
  if(a.kind==="event-contract"){
    const declared=a.body.channels.map(c=>c.protocol.toLowerCase().trim()).filter(Boolean);
    return [...ports.flatMap(p=>p&&p.interaction&&!["async-message","stream","generic"].includes(p.interaction)?["Port "+p.name+" is not declared asynchronous."]:[]),
      ...ports.flatMap(p=>p?.protocol&&declared.length&&!declared.includes(p.protocol.toLowerCase())?["Port "+p.name+" protocol differs from declared channel protocols."]:[]),
      ...a.body.channels.filter(c=>!c.subscribers.length).map(c=>"Channel "+c.name+" has no subscriber.")];
  }
  const known=(protocol:string)=>a.body.protocol==="http"?["http","https","rest"].includes(protocol.toLowerCase()):a.body.protocol==="rpc"?["rpc","grpc","json-rpc"].includes(protocol.toLowerCase()):a.body.protocol==="graphql"?protocol.toLowerCase()==="graphql":true;
  return ports.flatMap(p=>p?.protocol&&!known(p.protocol)?["Port "+p.name+" declares "+p.protocol+", different from contract "+a.body.protocol+"."]:[]);
}

/** Checks the form of a default. Column types are free text, so type compatibility is not claimed. */
export function columnDefaultIssue(column:{nullable:boolean;default?:{kind:string;value:string}|undefined}):string|undefined{
  const value=column.default;if(!value)return;
  if(value.kind==="number"&&!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(value.value))return "enter a number as the default.";
  if(value.kind==="boolean"&&!["true","false"].includes(value.value))return "a boolean default must be true or false.";
  if(value.kind==="null"&&value.value)return "a null default has no value.";
  if(value.kind==="null"&&!column.nullable)return "a required field cannot default to null.";
  if(value.kind==="expression"&&!value.value.trim())return "enter the default expression.";
}
/** Descriptive readiness only. No execution or interpretation of authored prose. */
export function flowReadiness(a:Extract<Artifact,{kind:"flow"}>|Extract<import("./artifact-schema.js").ArtifactInput,{kind:"flow"}>):string[]{
 const {steps,edges}=a.body,issues:string[]=[];
 const starts=steps.filter(s=>s.kind==="start"),ends=steps.filter(s=>s.kind==="end");
 if(starts.length!==1)issues.push("Exactly one start is required.");
 if(!ends.length)issues.push("At least one end is required.");
 const reachable=(initial:string,links:typeof edges,reverse=false)=>{const seen=new Set<string>(),queue=[initial];while(queue.length){const id=queue.pop()!;if(seen.has(id))continue;seen.add(id);for(const l of links)if((reverse?l.toId:l.fromId)===id)queue.push(reverse?l.fromId:l.toId);}return seen;};
 const reached=starts[0]?reachable(starts[0].id,edges):new Set<string>();
 const finish=new Set(ends.flatMap(s=>[...reachable(s.id,edges,true)]));
 for(const s of steps){
   const out=edges.filter(e=>e.fromId===s.id),incoming=edges.filter(e=>e.toId===s.id),normal=out.filter(e=>!["failure","timeout","recovery"].includes(e.kind));
   if(!reached.has(s.id))issues.push(s.name+": unreachable from start.");
   if(!finish.has(s.id))issues.push(s.name+": no path to end.");
   if(s.kind==="start"&&incoming.length)issues.push(s.name+": start cannot have incoming edges.");
   if(s.kind==="end"&&out.length)issues.push(s.name+": end cannot have outgoing edges.");
   if(!["end","decision","fork","loop"].includes(s.kind)&&normal.length!==1)issues.push(s.name+": needs exactly one normal successor.");
   if(["action","send","receive"].includes(s.kind)&&!s.target)issues.push(s.name+": select a concrete target.");
   if(["wait","timeout"].includes(s.kind)&&!s.duration)issues.push(s.name+": declare duration.");
   if(s.kind==="decision"){
     if(normal.length<2||normal.some(e=>!["choice","condition"].includes(e.kind)||!e.choice.trim())||new Set(normal.map(e=>e.choice)).size!==normal.length)issues.push(s.name+": declare distinct branch choices.");
     if(normal.some(e=>e.probability!==undefined)&&(normal.some(e=>e.probability===undefined)||Math.abs(normal.reduce((n,e)=>n+(e.probability??0),0)-1)>1e-8))issues.push(s.name+": probabilities must total 1.");
     if(normal.every(e=>e.probability===undefined))issues.push(s.name+": explicit routing probabilities required for simulation readiness.");
   }
   if(s.kind==="fork"&&(!s.joinId||normal.length<2||normal.some(e=>e.kind!=="parallel"||!reachable(e.toId,edges).has(s.joinId!))))issues.push(s.name+": declare parallel branches and their reachable join.");
   if(s.kind==="join"&&(incoming.length<2||steps.filter(f=>f.kind==="fork"&&f.joinId===s.id).length!==1))issues.push(s.name+": needs one matching fork and multiple incoming paths.");
   if(s.kind==="loop"&&(!normal.some(e=>e.kind==="loop"&&e.loopMax!==undefined)||!normal.some(e=>e.kind!=="loop")))issues.push(s.name+": bounded repeat and exit required.");
 }
 for(const e of edges)if(e.kind==="loop"&&!e.loopMax)issues.push((e.label||"Loop")+": declare maximum iterations.");
 const unbounded=edges.filter(e=>e.kind!=="loop"||!e.loopMax);
 if(unbounded.some(e=>reachable(e.toId,unbounded).has(e.fromId)))issues.push("Control graph contains a cycle without a bounded loop edge.");
 return [...new Set(issues)];
}

type Verification=Extract<Artifact,{kind:"verification"}>|Extract<import("./artifact-schema.js").ArtifactInput,{kind:"verification"}>;
export const verificationMetricFields:Record<NonNullable<Verification["body"]["metric"]>,{mode:"static"|"dynamic";units:string[];targets:TraceRef["kind"][]}> = {
 "component-count":{mode:"static",units:["count"],targets:["scope","group"]},
 "relationship-count":{mode:"static",units:["count"],targets:["scope","component"]},
 "port-count":{mode:"static",units:["count"],targets:["component"]},
 "replica-count":{mode:"static",units:["count"],targets:["deployment-instance","environment"]},
 "latency-p95":{mode:"dynamic",units:["ms","s"],targets:["scope","component","relationship","operation","flow-step","artifact"]},
 "throughput":{mode:"dynamic",units:["requests/s","messages/s"],targets:["scope","component","relationship","channel","artifact"]},
 "queue-max":{mode:"dynamic",units:["count"],targets:["component","channel","deployment-resource"]},
 "error-rate":{mode:"dynamic",units:["percent"],targets:["scope","component","relationship","operation","artifact"]},
 "utilization":{mode:"dynamic",units:["percent"],targets:["component","deployment-resource","deployment-instance"]},
};
export function verificationReadiness(a:Verification,document:ArchitectureDocument):string[]{
 const b=a.body,issues:string[]=[];
 if(!b.metric)issues.push("Select a metric.");
 if(!b.target||!resolveTraceRef(document,b.target))issues.push("Select an existing target.");
 if(!b.comparison||!b.threshold)issues.push("Provide comparison, threshold and unit.");
 if(!b.requirements.length)issues.push("Link a requirement or acceptance criterion.");
 if(!b.expectedEvidence.trim())issues.push("Declare expected evidence.");
 if(b.metric){const f=verificationMetricFields[b.metric];if(f.mode!==b.mode)issues.push("Metric mode mismatch.");if(b.target&&!f.targets.includes(b.target.kind))issues.push("Metric target mismatch.");if(b.threshold&&!f.units.includes(b.threshold.unit))issues.push("Metric unit mismatch.");}
 return issues;
}
/** Rows distinguish explicit user trace links from references embedded in model fields. */
export function engineeringTraceMatrix(document:ArchitectureDocument){
 const s=document.semantic;
 const explicit=Object.values(s.traceLinks??{}).map(l=>({id:l.id,from:l.from,to:l.to,kind:l.customKind??l.kind,note:l.note,source:"trace" as const}));
 const embedded=Object.values(s.artifacts??{}).flatMap(a=>artifactReferenceEdges(a)).map((r,i)=>({...r,id:"ref-"+i,note:"",source:"reference" as const}));
 const bound=[...Object.values(s.interfaces??{}).flatMap(p=>p.contractId?[{id:"binding-"+p.id,from:{kind:"interface" as const,id:p.id},to:{kind:"artifact" as const,id:p.contractId},kind:"contract binding",note:"",source:"reference" as const}]:[]),
 ...Object.values(s.relationships??{}).flatMap(e=>e.contractId?[{id:"binding-"+e.id,from:{kind:"relationship" as const,id:e.id},to:{kind:"artifact" as const,id:e.contractId},kind:"contract binding",note:"",source:"reference" as const}]:[])];
 const internal:typeof embedded=[];
 const add=(from:TraceRef,to:TraceRef,kind:string)=>internal.push({id:"internal-"+internal.length,from,to,kind,note:"",source:"reference"});
 for(const a of Object.values(s.artifacts??{})){
   for(const c of artifactChildren(a))add({kind:"artifact",id:a.id},c.ref,"artifact member");
   if(a.kind==="contract")for(const o of a.body.operations)for(const f of [...o.request,...o.response,...o.errors])if(f.parentId)add({kind:"schema-field",id:f.id},{kind:"schema-field",id:f.parentId},"schema parent");
   if(a.kind==="event-contract"){for(const c of a.body.channels)for(const id of c.messageIds)add({kind:"channel",id:c.id},{kind:"message",id},"channel message");for(const m of a.body.messages)for(const f of [...m.payload,...m.headers])if(f.parentId)add({kind:"schema-field",id:f.id},{kind:"schema-field",id:f.parentId},"schema parent");}
   if(a.kind==="data-model"){for(const e of a.body.entities)for(const id of e.primaryKeyIds)add({kind:"data-entity",id:e.id},{kind:"data-attribute",id},"primary key");for(const r of a.body.relations)for(const id of [r.fromId,r.toId])add({kind:"data-relation",id:r.id},{kind:"data-entity",id},"cardinality endpoint");for(const m of a.body.mappings){if(m.entityId)add({kind:"data-mapping",id:m.id},{kind:"data-entity",id:m.entityId},"logical mapping");for(const c of m.columns)if(c.attributeId)add({kind:"data-column",id:c.id},{kind:"data-attribute",id:c.attributeId},"logical field");for(const i of m.indexes)for(const id of i.columnIds)add({kind:"data-index",id:i.id},{kind:"data-column",id},"index column");for(const f of m.foreignKeys){add({kind:"data-fk",id:f.id},{kind:"data-mapping",id:f.targetMappingId},"foreign-key target");for(const id of [...f.columnIds,...f.targetColumnIds])add({kind:"data-fk",id:f.id},{kind:"data-column",id},"foreign-key column");}for(const c of m.constraints??[])for(const id of c.columnIds)add({kind:"data-constraint",id:c.id},{kind:"data-column",id},"constraint column");}}
   if(a.kind==="flow"){for(const step of a.body.steps)if(step.joinId)add({kind:"flow-step",id:step.id},{kind:"flow-step",id:step.joinId},"fork join");for(const e of a.body.edges){add({kind:"flow-edge",id:e.id},{kind:"flow-step",id:e.fromId},"control source");add({kind:"flow-edge",id:e.id},{kind:"flow-step",id:e.toId},"control target");}}
   if(a.kind==="deployment")for(const e of a.body.environments){for(const r of e.resources)if(r.zoneId)add({kind:"deployment-resource",id:r.id},{kind:"deployment-zone",id:r.zoneId},"zone");for(const i of e.instances)if(i.resourceId)add({kind:"deployment-instance",id:i.id},{kind:"deployment-resource",id:i.resourceId},"placement");for(const r of e.routes)for(const id of [r.fromId,r.toId])add({kind:"deployment-route",id:r.id},{kind:e.resources.some(n=>n.id===id)?"deployment-resource":"deployment-instance",id},"route endpoint");}
 }
 return [...explicit,...embedded,...bound,...internal];
}
