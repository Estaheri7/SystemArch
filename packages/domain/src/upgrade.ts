import { engineeringBlockers } from "./artifacts.js";
import { planReplacement, replacementSchema } from "./replacement.js";
import { z } from "zod";
import { definitionRefSchema, entityIdSchema } from "./identity.js";
import { definitionKey,propertyMatches,propertyValuesSchema } from "./definitions.js";
import type { DefinitionPin,PropertyValues } from "./definitions.js";
import type { ArchitectureDocument } from "./schema.js";
import { editFailure,editSuccess } from "./edit-result.js";

export const upgradePayload=z.strictObject({id:entityIdSchema,target:definitionRefSchema,previewVersion:z.int().nonnegative(),
  values:propertyValuesSchema,removeRelationshipIds:z.array(entityIdSchema).max(10000),confirm:z.literal(true),
  /** Required when the target has a reusable interior. */
  replacement:replacementSchema.optional()});

export function previewUpgrade(document:ArchitectureDocument,id:string,target:DefinitionPin){
  const c=document.semantic.components[id];if(!c)return;
  const def=target.definition,values:PropertyValues={},removed:PropertyValues={};
  for(const p of def.properties){
    const value=c.values?.[p.key];
    if(value!==undefined&&propertyMatches(p,value))values[p.key]=value;
    else if(p.default!==undefined)values[p.key]=p.default;
  }
  for(const [key,value] of Object.entries(c.values??{})){
    const p=def.properties.find(p=>p.key===key);
    if(!p||!propertyMatches(p,value))removed[key]=value;
  }
  const ports=Object.values(document.semantic.interfaces??{}).filter(p=>p.ownerComponentId===id);
  const removedPorts=ports.filter(p=>p.templateKey&&!def.defaultInterfaces.some(t=>t.key===p.templateKey));
  const portIds=new Set(removedPorts.map(p=>p.id));
  const removedEdges=Object.values(document.semantic.relationships??{}).filter(e=>portIds.has(e.source.interfaceId??"")||portIds.has(e.target.interfaceId??""));
  const mappings=Object.values(document.semantic.interfaces??{}).filter(p=>p.mapping&&(portIds.has(p.mapping.interfaceId)||portIds.has(p.id)));
  const added=def.defaultInterfaces.filter(t=>!ports.some(p=>p.templateKey===t.key));
  return {values,removed,missing:def.properties.filter(p=>p.required&&!Object.hasOwn(values,p.key)).map(p=>p.key),
    engineeringReferences:engineeringBlockers(document,[...removedPorts.map(p=>({kind:"interface" as const,id:p.id})),...removedEdges.map(e=>({kind:"relationship" as const,id:e.id}))]),
    removedPorts,removedEdges,mappings,added,retained:ports.filter(p=>!portIds.has(p.id))};
}

export function reduceUpgrade(document:ArchitectureDocument,payload:z.infer<typeof upgradePayload>,resolve:(ref:z.infer<typeof definitionRefSchema>)=>DefinitionPin|undefined,newId:()=>string,now:number){
  const c=document.semantic.components[payload.id];const pin=resolve(payload.target);
  if(!c||!pin)return editFailure("upgrade_missing","Component or target version is unavailable.");
  const old=document.semantic.definitions?.find(p=>p.definition.id===c.definitionRef.definitionId&&p.definition.version===c.definitionRef.version);
  if(pin.definition.composite){
    if(!payload.replacement)return editFailure("composite_upgrade","Preview how the interior will be replaced first.");
    const plan=planReplacement(document,c.id,pin,payload.values,payload.replacement,resolve,newId,now);
    return plan.document?editSuccess(plan.document,"Replace composite interior"):editFailure("replacement_blocked",plan.blockers.join(" "));
  }
  if(old?.definition.kind==="composite"||pin.definition.kind==="composite")return editFailure("composite_upgrade","A component with an interior can only change to a definition that brings its own interior.");
  const plan=previewUpgrade(document,c.id,pin)!;
  const approved=new Set(payload.removeRelationshipIds);
  if(approved.size!==plan.removedEdges.length||plan.removedEdges.some(e=>!approved.has(e.id)))return editFailure("upgrade_dependencies","Review and approve the exact relationships to remove.");
  if(plan.engineeringReferences.length)return editFailure("engineering_reference","Repair affected engineering references before upgrading.");
  if(plan.mappings.length)return editFailure("upgrade_mapping","Clear affected public mappings before upgrading.");
  const values={...plan.values,...payload.values};
  for(const [key,value] of Object.entries(values)){
    const prop=pin.definition.properties.find(p=>p.key===key);
    if(!prop||!propertyMatches(prop,value))return editFailure("invalid_property","Invalid upgrade value: "+key);
  }
  for(const p of pin.definition.properties)if(p.required&&!Object.hasOwn(values,p.key))return editFailure("invalid_property","Missing required value: "+p.key);
  const interfaces={...document.semantic.interfaces},relationships={...document.semantic.relationships};
  for(const port of plan.removedPorts)delete interfaces[port.id];
  for(const edge of plan.removedEdges)delete relationships[edge.id];
  for(const t of pin.definition.defaultInterfaces){
    const previous=plan.retained.find(p=>p.templateKey===t.key),id=previous?.id??newId();
    interfaces[id]={...previous,id,ownerComponentId:c.id,templateKey:t.key,name:t.label,direction:t.direction,protocol:t.protocol,...(t.interaction&&{interaction:t.interaction})};
  }
  const pins=document.semantic.definitions??[],existing=pins.find(p=>definitionKey(p.definition.id,p.definition.version)===definitionKey(pin.definition.id,pin.definition.version));
  if(existing&&existing.hash!==pin.hash)return editFailure("definition_conflict","Pinned version hash conflicts with the registry.");
  const views=Object.fromEntries(Object.values(document.presentation.views??{}).map(v=>[v.id,{...v,...(v.routeByRelationshipId&&{routeByRelationshipId:Object.fromEntries(Object.entries(v.routeByRelationshipId).filter(([id])=>!approved.has(id)))})}]));
  return editSuccess({...document,semantic:{...document.semantic,interfaces,relationships,definitions:existing?pins:[...pins,pin],
    components:{...document.semantic.components,[c.id]:{...c,definitionRef:payload.target,values}}},
    presentation:{...document.presentation,views}},"Upgrade component definition");
}
