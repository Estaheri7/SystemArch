import { captureEngineering,remapArtifact,remapTraceLink } from "./artifacts.js";
import { z } from "zod";
import { definitionSchema,definitionKey,propertyMatches,propertyReferences } from "./definitions.js";
import type { Definition,DefinitionPin,PropertyValues,PropertyValue } from "./definitions.js";
import type { ArchitectureDocument,DefinitionRef } from "./schema.js";
import { validateDocument } from "./document.js";
import { duplicateDocument } from "./duplicate.js";
import { entityRefSchema } from "./identity.js";
import { canonicalJson } from "./canonical.js";

type Resolver=(ref:DefinitionRef)=>DefinitionPin|undefined;
type Binding=NonNullable<Definition["composite"]>["bindings"][number];
const refOf=(d:Definition)=>({definitionId:d.id,version:d.version});
const keyOf=(ref:DefinitionRef)=>definitionKey(ref.definitionId,ref.version);
const fail=(message:string):never=>{throw Error(message);};

/** Pins reachable through exact composite dependencies. */
export function definitionClosure(initial:DefinitionRef[],resolve:Resolver,forbidden?:string){
  const found=new Map<string,DefinitionPin>(),active=new Set<string>();
  function visit(ref:DefinitionRef){
    const key=keyOf(ref);
    if(active.has(key)||key===forbidden)fail("Cyclic composite dependency.");
    if(found.has(key))return;
    const pin=resolve(ref)??fail("Missing definition dependency: "+key);
    active.add(key);
    for(const dep of pin.definition.composite?.dependencies??[]){
      const child=resolve(dep);
      if(!child||child.hash!==dep.hash)fail("Conflicting dependency: "+keyOf(dep));
      visit(dep);
    }
    active.delete(key);found.set(key,pin);
  }
  for(const ref of initial)visit(ref);
  return [...found.values()];
}

export function captureComposite(document:ArchitectureDocument,ownerId:string,id:string,name:string,wrapperId:string,bindings:Binding[]=[],revision?:{version:string;derivedFrom:DefinitionRef}):Definition {
  const s=document.semantic,owner=s.components[ownerId]??fail("Select a component.");
  const root=Object.values(s.scopes).find(x=>x.ownerComponentId===ownerId)??fail("Selected component has no interior.");
  const scopeIds=new Set([root.id]),componentIds=new Set([ownerId]);
  let changed=true;
  while(changed){changed=false;for(const c of Object.values(s.components))if(scopeIds.has(c.scopeId)&&!componentIds.has(c.id)){componentIds.add(c.id);changed=true;}
    for(const scope of Object.values(s.scopes))if(scope.ownerComponentId&&componentIds.has(scope.ownerComponentId)&&!scopeIds.has(scope.id)){scopeIds.add(scope.id);changed=true;}}
  const components=Object.fromEntries(Object.values(s.components).filter(c=>componentIds.has(c.id)).map(c=>[c.id,c.id===ownerId?{...c,scopeId:wrapperId}:c]));
  const scopes={...Object.fromEntries(Object.values(s.scopes).filter(x=>scopeIds.has(x.id)).map(x=>[x.id,x])),[wrapperId]:{id:wrapperId,ownerComponentId:null,name:"Template"}};
  const ports=Object.values(s.interfaces??{}).filter(p=>componentIds.has(p.ownerComponentId));
  const publicPorts=ports.filter(p=>p.ownerComponentId===ownerId);
  for(const p of publicPorts)if(!p.mapping)fail("Map public port "+p.name+" before capture.");
  const interfaces=Object.fromEntries(ports.map(p=>[p.id,p.ownerComponentId===ownerId?{...p,templateKey:p.templateKey??"public-"+p.id}:p]));
  const relationships=Object.fromEntries(Object.values(s.relationships??{}).filter(e=>componentIds.has(e.source.componentId)&&componentIds.has(e.target.componentId)&&e.source.componentId!==ownerId&&e.target.componentId!==ownerId).map(e=>[e.id,e]));
  const kinds=new Set(Object.values(relationships).flatMap(e=>e.vocabularyId?[e.vocabularyId]:[]));
  const dependencies=definitionClosure(Object.values(components).map(c=>c.definitionRef),ref=>s.definitions?.find(p=>keyOf(refOf(p.definition))===keyOf(ref)));
  const engineering=captureEngineering(document,new Set([...scopeIds,...componentIds,...Object.keys(interfaces),...Object.keys(relationships),...Object.values(s.groups??{}).filter(g=>scopeIds.has(g.scopeId)).map(g=>g.id)]));
  const graph={schemaVersion:1,semantic:{rootScopeId:wrapperId,scopes,components,interfaces,relationships,...engineering,
    relationshipKinds:Object.fromEntries(Object.values(s.relationshipKinds??{}).filter(k=>kinds.has(k.id)).map(k=>[k.id,k])),
    groups:Object.fromEntries(Object.values(s.groups??{}).filter(g=>scopeIds.has(g.scopeId)).map(g=>[g.id,g]))},
    presentation:{...(document.presentation.engineeringLayouts&&{engineeringLayouts:Object.fromEntries(Object.entries(document.presentation.engineeringLayouts).filter(([id])=>Object.hasOwn(engineering.artifacts,id)))}),
      ...(document.presentation.engineeringViews&&{engineeringViews:Object.fromEntries(Object.entries(document.presentation.engineeringViews).filter(([,v])=>Object.hasOwn(engineering.artifacts,v.artifactId)))}),views:Object.fromEntries(Object.values(document.presentation.views??{}).filter(v=>scopeIds.has(v.scopeId)).map(v=>[v.id,v]))}};
  const validated=validateDocument({...graph,semantic:{...graph.semantic,definitions:dependencies}});
  if(!validated.ok)fail("Cannot capture an incomplete or externally referenced interior: "+validated.issues.map(i=>i.message).join("; "));
  const properties=bindings.map(binding=>{
    if(binding.componentId===ownerId)fail("Bind a property of a descendant component.");
    const c=components[binding.componentId]??fail("Parameter target is outside the interior.");
    const p=dependencies.find(pin=>keyOf(refOf(pin.definition))===keyOf(c.definitionRef))?.definition.properties.find(p=>p.key===binding.propertyKey)??fail("Parameter target property is unavailable.");
    if(p.type==="reference"||p.type==="list")fail("Reference and list parameters require explicit external binding; not supported by this capture.");
    const value=c.values?.[p.key]??p.default;
    return {...p,key:binding.key,...(value!==undefined&&{default:value})};
  });
  return definitionSchema.parse({id,version:revision?.version??"1.0.0",name,description:"Reusable captured interior of "+owner.name,category:"Structure",kind:"composite",properties,
    capabilities:["contain-components"],defaultInterfaces:publicPorts.map(p=>({key:p.templateKey??"public-"+p.id,label:p.name,direction:p.direction,protocol:p.protocol??"generic",...(p.interaction&&{interaction:p.interaction})})),
    visualRef:{id:"systemarch.visual/structure",version:"1.0.0"},provenance:{source:"custom",...(revision&&{derivedFrom:revision.derivedFrom})},
    composite:{ownerId,graph:z.json().parse(graph),dependencies:dependencies.map(p=>({...refOf(p.definition),hash:p.hash})),bindings}});
}

export function validateCompositeDefinition(definition:Definition,resolve:Resolver):ArchitectureDocument {
  const template=definition.composite??fail("Composite template is absent.");
  const pins=definitionClosure(template.dependencies,resolve,keyOf(refOf(definition)));
  const expected=new Map(template.dependencies.map(d=>[keyOf(d),d.hash]));
  if(expected.size!==template.dependencies.length||pins.length!==expected.size||pins.some(p=>expected.get(keyOf(refOf(p.definition)))!==p.hash))fail("Composite dependency closure or hash mismatch.");
  const graph=template.graph as {semantic?:object};
  if(!graph||!graph.semantic)fail("Invalid composite graph.");
  const validated=validateDocument({...graph,semantic:{...graph.semantic,definitions:pins}});
  if(!validated.ok)return fail("Invalid composite interior: "+validated.issues.map(i=>i.message).join("; "));
  const doc=validated.document,s=doc.semantic,owner=s.components[template.ownerId];
  if(!owner||owner.scopeId!==s.rootScopeId||Object.values(s.components).filter(c=>c.scopeId===s.rootScopeId).length!==1||
    !Object.values(s.scopes).some(x=>x.ownerComponentId===owner.id))fail("The template must contain one root owner and its interior.");
  const publicPorts=Object.values(s.interfaces??{}).filter(p=>p.ownerComponentId===owner!.id);
  if(publicPorts.length!==definition.defaultInterfaces.length||publicPorts.some(p=>!p.mapping||!definition.defaultInterfaces.some(t=>t.key===p.templateKey&&t.label===p.name&&t.direction===p.direction&&t.protocol===(p.protocol??"generic"))))fail("Public interface mappings do not match the template.");
  const used=definitionClosure(Object.values(s.components).map(c=>c.definitionRef),resolve,keyOf(refOf(definition)));
  if(used.length!==pins.length)fail("Template contains unrelated definition dependencies.");
  const bound=new Set<string>(),paths=new Set<string>();
  for(const b of template.bindings){
    const target=s.components[b.componentId],parameter=definition.properties.find(p=>p.key===b.key);
    const property=target&&pins.find(p=>keyOf(refOf(p.definition))===keyOf(target.definitionRef))?.definition.properties.find(p=>p.key===b.propertyKey);
    if(!target||target.id===owner!.id||!property||!parameter||property.type==="reference"||property.type==="list"||bound.has(b.key)||paths.has(b.componentId+"/"+b.propertyKey)||canonicalJson({...parameter,key:property.key,default:undefinedSafe(parameter.default)})!==canonicalJson({...property,default:undefinedSafe(parameter.default)}))fail("Invalid or incompatible parameter binding.");
    bound.add(b.key);paths.add(b.componentId+"/"+b.propertyKey);
  }
  if(bound.size!==definition.properties.length)fail("Each parameter needs exactly one binding.");
  return doc;
}
// Represent absence consistently without introducing undefined into canonical JSON.
function undefinedSafe(value:PropertyValue|undefined){return value??null;}

export function instantiateComposite(document:ArchitectureDocument,ownerId:string,definition:Definition,values:PropertyValues,resolve:Resolver,newId:()=>string,onRemap?:(template:string,copy:string)=>void):ArchitectureDocument{
  const graph=validateCompositeDefinition(definition,resolve),template=definition.composite!;
  const remap=new Map<string,string>(),copy=duplicateDocument(graph,newId,(original,fresh)=>{remap.set(original,fresh);onRemap?.(original,fresh);});
  const oldOwner=remap.get(template.ownerId)!,oldRoot=copy.semantic.rootScopeId,owner=document.semantic.components[ownerId]!;
  const replace=(id:string)=>id===oldOwner?ownerId:id===oldRoot?owner.scopeId:id;
  const remapValue=(v:PropertyValue):PropertyValue=>{
    if(Array.isArray(v))return v.map(item=>{const parsed=entityRefSchema.safeParse(item);return parsed.success?{...parsed.data,id:replace(parsed.data.id)}:item;});
    const parsed=entityRefSchema.safeParse(v);return parsed.success?{...parsed.data,id:replace(parsed.data.id)}:v;
  };
  const s=copy.semantic,components={...document.semantic.components};
  for(const c of Object.values(s.components))if(c.id!==oldOwner)components[c.id]={...c,scopeId:replace(c.scopeId),...(c.values&&{values:Object.fromEntries(Object.entries(c.values).map(([k,v])=>[k,remapValue(v)]))})};
  for(const b of template.bindings)if(Object.hasOwn(values,b.key)){
    const c=components[remap.get(b.componentId)!]!,value=values[b.key]!;
    const prop=s.definitions!.find(p=>keyOf(refOf(p.definition))===keyOf(c.definitionRef))!.definition.properties.find(p=>p.key===b.propertyKey)!;
    if(!propertyMatches(prop,value)||propertyReferences(value).length)fail("Invalid parameter value: "+b.key);
    components[c.id]={...c,values:{...c.values,[b.propertyKey]:value}};
  }
  const pins=new Map((document.semantic.definitions??[]).map(p=>[keyOf(refOf(p.definition)),p]));
  for(const p of s.definitions??[]){const key=keyOf(refOf(p.definition));if(pins.has(key)&&pins.get(key)!.hash!==p.hash)fail("Conflicting pinned dependency.");pins.set(key,p);}
  const scopes={...document.semantic.scopes};
  for(const scope of Object.values(s.scopes))if(scope.id!==oldRoot)scopes[scope.id]={...scope,ownerComponentId:scope.ownerComponentId?replace(scope.ownerComponentId):null};
  const interfaces={...document.semantic.interfaces};
  for(const p of Object.values(s.interfaces??{}))interfaces[p.id]={...p,ownerComponentId:replace(p.ownerComponentId)};
  const relationships={...document.semantic.relationships};
  for(const e of Object.values(s.relationships??{}))relationships[e.id]={...e,source:{...e.source,componentId:replace(e.source.componentId)},target:{...e.target,componentId:replace(e.target.componentId)}};
  return {...document,semantic:{...document.semantic,components,scopes,interfaces,relationships,definitions:[...pins.values()],
    artifacts:{...document.semantic.artifacts,...Object.fromEntries(Object.values(s.artifacts??{}).map(a=>[a.id,remapArtifact(a,replace)]))},traceLinks:{...document.semantic.traceLinks,...Object.fromEntries(Object.values(s.traceLinks??{}).map(l=>[l.id,remapTraceLink(l,replace)]))},
    groups:{...document.semantic.groups,...s.groups},relationshipKinds:{...document.semantic.relationshipKinds,...s.relationshipKinds}},
    presentation:{...document.presentation,...(copy.presentation.engineeringLayouts&&{engineeringLayouts:{...document.presentation.engineeringLayouts,...copy.presentation.engineeringLayouts}}),
      ...(copy.presentation.engineeringViews&&{engineeringViews:{...document.presentation.engineeringViews,...copy.presentation.engineeringViews}}),views:{...document.presentation.views,...copy.presentation.views}}};
}
