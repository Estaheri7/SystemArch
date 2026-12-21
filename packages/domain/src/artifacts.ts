import { z } from "zod";
import { artifactInputSchema, traceLinkSchema } from "./artifact-schema.js";
import type { Artifact, TraceRef, TraceLink, SchemaField } from "./artifact-schema.js";
import { entityIdSchema } from "./identity.js";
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
export function artifactReferences(artifact:Artifact):TraceRef[]{
  const refs:TraceRef[]=artifact.ownerRef?[artifact.ownerRef]:[];
  if(artifact.kind==="event-contract")refs.push(...(artifact.body.channels.flatMap(c=>[...c.publishers,...c.subscribers])));
  return refs;
}
/** Independently addressable subentities; extended as concrete kinds are activated. */
export function artifactChildIds(artifact:Artifact):string[]{return artifactChildren(artifact).map(c=>c.ref.id);}
export function artifactDeleteRefs(artifact:Artifact):TraceRef[]{return [{kind:"artifact",id:artifact.id},...artifactChildren(artifact).map(c=>c.ref)];}
export function remapTraceRef(ref:TraceRef,replace:(id:string)=>string):TraceRef{return {...ref,id:replace(ref.id)};}
export function remapArtifact(artifact:Artifact,replace:(id:string)=>string):Artifact{
  const base={...artifact,id:replace(artifact.id),...(artifact.ownerRef&&{ownerRef:remapTraceRef(artifact.ownerRef,replace)})};
  if(artifact.kind==="requirement")return {...base,kind:artifact.kind,body:{...artifact.body,criteria:artifact.body.criteria.map(c=>({...c,id:replace(c.id)}))}};
  if(artifact.kind==="contract")return {...base,kind:artifact.kind,body:{...artifact.body,operations:artifact.body.operations.map(op=>({...op,id:replace(op.id),request:remapSchemaFields(op.request,replace),response:remapSchemaFields(op.response,replace),errors:remapSchemaFields(op.errors,replace)}))}};
  if(artifact.kind==="event-contract")return {...base,kind:artifact.kind,body:{...artifact.body,messages:artifact.body.messages.map(m=>({...m,id:replace(m.id),payload:remapSchemaFields(m.payload,replace),headers:remapSchemaFields(m.headers,replace)})),channels:artifact.body.channels.map(c=>({...c,id:replace(c.id),messageIds:c.messageIds.map(replace),publishers:c.publishers.map(r=>({...r,id:replace(r.id)})),subscribers:c.subscribers.map(r=>({...r,id:replace(r.id)}))}))}};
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
  for(const ref of artifactReferences(artifact))if(!resolveTraceRef(document,ref))return "Artifact reference does not exist: "+ref.kind+" "+ref.id;
}
export function traceIssue(document:ArchitectureDocument,link:TraceLink):string|undefined{
  if(sameTraceRef(link.from,link.to))return "Trace endpoints must be different.";
  if(!resolveTraceRef(document,link.from)||!resolveTraceRef(document,link.to))return "Both trace endpoints must exist.";
  if((link.kind==="custom")!==!!link.customKind)return "A custom trace requires a name; built-in kinds cannot have a custom name.";
}
export const artifactPayloads={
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
  const success=(summary:string)=>editSuccess({...document,semantic:{...document.semantic,artifacts,traceLinks}},summary);
  switch(command.kind){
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
      const issue=artifactIssue({...document,semantic:{...document.semantic,artifacts}},next);
      if(issue)return editFailure("invalid_artifact",issue);
      return success(creating?"Create artifact":"Update artifact");
    }
    case "artifact.delete":{
      if(!artifacts[id])return editFailure("artifact_missing","Artifact no longer exists.");
      if(engineeringBlockers(document,artifactDeleteRefs(artifacts[id]!)).length)return editFailure("artifact_referenced","Remove or repair the listed artifact and trace references first.");
      delete artifacts[id];return success("Delete artifact");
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
  return fields.map(f=>({...f,id:replace(f.id),...(f.parentId&&{parentId:replace(f.parentId)})}));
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
