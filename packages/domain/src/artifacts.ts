import { z } from "zod";
import { artifactInputSchema, traceLinkSchema } from "./artifact-schema.js";
import type { Artifact, TraceRef, TraceLink } from "./artifact-schema.js";
import { entityIdSchema } from "./identity.js";
import type { ArchitectureDocument } from "./schema.js";
import { editFailure, editSuccess } from "./edit-result.js";

export const sameTraceRef=(a:TraceRef,b:TraceRef)=>a.kind===b.kind&&a.id===b.id;
export function resolveTraceRef(document:ArchitectureDocument,ref:TraceRef) {
  const s=document.semantic;
  switch(ref.kind){
    case "scope":return s.scopes[ref.id];
    case "component":return s.components[ref.id];
    case "interface":return s.interfaces?.[ref.id];
    case "relationship":return s.relationships?.[ref.id];
    case "group":return s.groups?.[ref.id];
    case "artifact":return s.artifacts?.[ref.id];
  }
}
export function traceRefLabel(document:ArchitectureDocument,ref:TraceRef):string {
  const entity=resolveTraceRef(document,ref);
  if(!entity)return "Missing "+ref.kind;
  if("title" in entity)return entity.title;
  if("name" in entity)return entity.name;
  if("source" in entity)return entity.label||entity.kind;
  return ref.kind;
}
export function traceRefs(document:ArchitectureDocument):TraceRef[]{
  const s=document.semantic;
  return ([
    ["scope",s.scopes],["component",s.components],["interface",s.interfaces],
    ["relationship",s.relationships],["group",s.groups],["artifact",s.artifacts],
  ] as const).flatMap(([kind,entries])=>Object.keys(entries??{}).map(id=>({kind,id})));
}
/** References from authored artifact content, excluding its own identity. */
export function artifactReferences(artifact:Artifact):TraceRef[]{
  return artifact.ownerRef?[artifact.ownerRef]:[];
}
/** Independently addressable subentities; extended as concrete kinds are activated. */
export function artifactChildIds(_artifact:Artifact):string[]{return [];}
export function remapTraceRef(ref:TraceRef,replace:(id:string)=>string):TraceRef{return {...ref,id:replace(ref.id)};}
export function remapArtifact(artifact:Artifact,replace:(id:string)=>string):Artifact{
  return {...artifact,id:replace(artifact.id),...(artifact.ownerRef&&{ownerRef:remapTraceRef(artifact.ownerRef,replace)})};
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
  if(artifact.ownerRef?.kind==="artifact")return "Choose an architecture entity as owner, not another artifact. Use a trace for artifact-to-artifact links.";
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
      artifacts[id]=next;
      const issue=artifactIssue({...document,semantic:{...document.semantic,artifacts}},next);
      if(issue)return editFailure("invalid_artifact",issue);
      return success(creating?"Create artifact":"Update artifact");
    }
    case "artifact.delete":{
      if(!artifacts[id])return editFailure("artifact_missing","Artifact no longer exists.");
      if(engineeringBlockers(document,[{kind:"artifact",id}]).length)return editFailure("artifact_referenced","Remove or repair the listed artifact and trace references first.");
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
      for(const ref of [link.from,link.to])if(!contained.has(ref.id)&&ref.kind==="artifact"){
        const a=document.semantic.artifacts?.[ref.id];if(a){contained.add(a.id);for(const id of artifactChildIds(a))contained.add(id);artifacts[a.id]=a;changed=true;}
      }
      traceLinks[link.id]=link;
    }
  }
  for(const a of Object.values(artifacts))if(artifactReferences(a).some(ref=>!contained.has(ref.id)))throw Error("Artifact “"+a.title+"” references an entity outside the captured interior.");
  for(const link of Object.values(traceLinks))if(!contained.has(link.from.id)||!contained.has(link.to.id))throw Error("An engineering trace crosses the captured interior boundary. Repair it before capture.");
  return {artifacts,traceLinks};
}
