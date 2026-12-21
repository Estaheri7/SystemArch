import { z } from "zod";
import { artifactInputSchema, traceLinkSchema } from "./artifact-schema.js";
import type { Artifact, TraceRef, TraceLink } from "./artifact-schema.js";
import { entityIdSchema } from "./identity.js";
import type { ArchitectureDocument } from "./schema.js";
import { editFailure, editSuccess } from "./edit-result.js";

export const sameTraceRef=(a:TraceRef,b:TraceRef)=>a.kind===b.kind&&a.id===b.id;
export const architectureRefKinds=["scope","component","interface","relationship","group"] as const;
export function isArchitectureRef(ref:TraceRef){return (architectureRefKinds as readonly string[]).includes(ref.kind);}
export type ArtifactChild={ref:TraceRef;name:string};
export function artifactChildren(artifact:Artifact):ArtifactChild[]{
  if(artifact.kind==="requirement")return artifact.body.criteria.map(c=>({ref:{kind:"criterion",id:c.id},name:c.statement||c.metric||"Untitled criterion"}));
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
  return refs;
}
/** Independently addressable subentities; extended as concrete kinds are activated. */
export function artifactChildIds(artifact:Artifact):string[]{return artifactChildren(artifact).map(c=>c.ref.id);}
export function artifactDeleteRefs(artifact:Artifact):TraceRef[]{return [{kind:"artifact",id:artifact.id},...artifactChildren(artifact).map(c=>c.ref)];}
export function remapTraceRef(ref:TraceRef,replace:(id:string)=>string):TraceRef{return {...ref,id:replace(ref.id)};}
export function remapArtifact(artifact:Artifact,replace:(id:string)=>string):Artifact{
  const base={...artifact,id:replace(artifact.id),...(artifact.ownerRef&&{ownerRef:remapTraceRef(artifact.ownerRef,replace)})};
  if(artifact.kind==="requirement")return {...base,kind:artifact.kind,body:{...artifact.body,criteria:artifact.body.criteria.map(c=>({...c,id:replace(c.id)}))}};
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
};
type ArtifactCommand={[K in keyof typeof artifactPayloads]:{kind:K;payload:z.infer<typeof artifactPayloads[K]>}}[keyof typeof artifactPayloads];
export function reduceArtifact(document:ArchitectureDocument,command:ArtifactCommand,now:number) {
  const artifacts={...document.semantic.artifacts},traceLinks={...document.semantic.traceLinks};
  const {id}=command.payload;
  const success=(summary:string)=>editSuccess({...document,semantic:{...document.semantic,artifacts,traceLinks}},summary);
  switch(command.kind){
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
