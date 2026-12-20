import type { ArchitectureDocument } from "./schema.js";
import type { Endpoint, Port, Relationship } from "./link-schema.js";
type Semantic=ArchitectureDocument["semantic"];

export function childScopeOf(semantic:Semantic, componentId:string) {
  return Object.values(semantic.scopes).find(s=>s.ownerComponentId===componentId);
}
export function isComposite(semantic:Semantic, componentId:string) {
  const component=semantic.components[componentId];
  return !!component && (Boolean(childScopeOf(semantic,componentId)) ||
    Boolean(semantic.definitions?.some(({definition:d})=>d.id===component.definitionRef.definitionId &&
      d.version===component.definitionRef.version && d.kind==="composite")));
}
export function mappingIssue(semantic:Semantic, port:Port):string|undefined {
  if(!port.mapping)return;
  const scope=childScopeOf(semantic,port.ownerComponentId);
  const target=semantic.interfaces?.[port.mapping.interfaceId];
  if(!scope||!isComposite(semantic,port.ownerComponentId))return "Only a composite with an interior can map a public port.";
  if(!target||target.id===port.id||semantic.components[target.ownerComponentId]?.scopeId!==scope.id)
    return "Public port mapping must target a port on a direct interior component; use nested public ports to cross additional boundaries.";
}
export function mappingParents(document:ArchitectureDocument, id:string) {
  return Object.values(document.semantic.interfaces??{}).filter(p=>p.mapping?.interfaceId===id).sort((a,b)=>a.id.localeCompare(b.id));
}
export function mappingImpact(document:ArchitectureDocument,id:string) {
  const parents:Port[]=[];
  const seen=new Set([id]),pending=[id];
  const byTarget=new Map<string,Port[]>();
  for(const p of Object.values(document.semantic.interfaces??{})){
    if(!p.mapping)continue;
    const entries=byTarget.get(p.mapping.interfaceId)??[];
    entries.push(p);byTarget.set(p.mapping.interfaceId,entries);
  }
  for(const current of pending)for(const parent of byTarget.get(current)??[]){
    if(seen.has(parent.id))continue;seen.add(parent.id);parents.push(parent);pending.push(parent.id);
  }
  const relationships=Object.values(document.semantic.relationships??{}).filter(e=>
    [e.source.interfaceId,e.target.interfaceId].some(p=>p!==undefined&&seen.has(p)));
  return {parents:parents.sort((a,b)=>a.id.localeCompare(b.id)),relationships:relationships.sort((a,b)=>a.id.localeCompare(b.id))};
}
export type EndpointPath = {path:Endpoint[];status:"resolved"|"unresolved";reason?:string};
export function resolveEndpointPath(document:ArchitectureDocument, endpoint:Endpoint):EndpointPath {
  const {semantic}=document, path:Endpoint[]=[];
  const visited=new Set<string>();
  let current=endpoint;
  const unresolved=(reason:string):EndpointPath=>({path,status:"unresolved",reason});
  for(;;){
    path.push(current);
    const component=semantic.components[current.componentId],port=current.interfaceId?semantic.interfaces?.[current.interfaceId]:undefined;
    if(!component)return unresolved("Endpoint component is missing.");
    if(current.interfaceId&&port?.ownerComponentId!==component.id)return unresolved("Endpoint port does not belong to its component.");
    if(!isComposite(semantic,component.id))return {path,status:"resolved"};
    if(!port||!port.mapping)return unresolved("Composite public endpoint is not mapped to an interior port.");
    if(visited.has(port.id))return unresolved("Cyclic public port mapping.");
    visited.add(port.id);
    const issue=mappingIssue(semantic,port);
    if(issue)return unresolved(issue);
    const target=semantic.interfaces?.[port.mapping.interfaceId];
    if(!target)return unresolved("Mapped port is missing.");
    current={componentId:target.ownerComponentId,interfaceId:target.id};
  }
}
export function resolveRelationshipPaths(document:ArchitectureDocument, relationship:Relationship) {
  return {source:resolveEndpointPath(document,relationship.source),target:resolveEndpointPath(document,relationship.target)};
}
export function mappingNotices(semantic:Semantic,port:Port):string[] {
  const target=port.mapping&&semantic.interfaces?.[port.mapping.interfaceId];
  if(!target)return isComposite(semantic,port.ownerComponentId)?["Public port is unmapped."]:[];
  const notices:string[]=[];
  if(port.direction!==target.direction&&target.direction!=="bidirectional")notices.push("Mapped port direction differs from public direction.");
  if(port.protocol&&target.protocol&&port.protocol!==target.protocol)notices.push("Mapped protocol differs from public protocol.");
  if(port.interaction&&target.interaction&&port.interaction!==target.interaction)notices.push("Mapped interaction differs from public interaction.");
  return notices;
}
