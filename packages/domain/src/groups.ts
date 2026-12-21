import { engineeringBlockers } from "./artifacts.js";
import { z } from "zod";
import { entityIdSchema, nameSchema, maxComponents, memberIdsSchema, tagsSchema } from "./schema.js";
import type { ArchitectureDocument } from "./schema.js";
import { editFailure, editSuccess } from "./edit-result.js";

const fields={name:nameSchema,memberIds:memberIdsSchema};
export const groupPayloads={
  "group.create":z.strictObject({id:entityIdSchema,scopeId:entityIdSchema,...fields}),
  "group.update":z.strictObject({id:entityIdSchema,...fields}),
  "group.delete":z.strictObject({id:entityIdSchema}),
  "group.collapse":z.strictObject({id:entityIdSchema,viewId:entityIdSchema,collapsed:z.boolean()}),
  "component.tags":z.strictObject({id:entityIdSchema,tags:tagsSchema}),
};
type GroupCommand={ [K in keyof typeof groupPayloads]:{kind:K;payload:z.infer<typeof groupPayloads[K]>} }[keyof typeof groupPayloads];
export function reduceGroup(document:ArchitectureDocument,command:GroupCommand){
  const {semantic,presentation}=document,groups={...semantic.groups},views={...presentation.views};
  const {id}=command.payload;
  const group=groups[id];
  switch(command.kind){
    case "component.tags":{
      const component=semantic.components[id];
      if(!component)return editFailure("component_not_found","Component no longer exists.");
      return editSuccess({...document,semantic:{...semantic,components:{...semantic.components,[id]:{...component,tags:command.payload.tags}}}},"Update component tags");
    }
    case "group.create":
    case "group.update":{
      const creating=command.kind==="group.create";
      if(creating&&(group||Object.keys(groups).length>=maxComponents))return editFailure("group_limit","Group ID is already in use or the group limit was reached.");
      if(!creating&&!group)return editFailure("group_not_found","Group no longer exists.");
      const scopeId=command.kind==="group.create"?command.payload.scopeId:group!.scopeId;
      if(!semantic.scopes[scopeId]||command.payload.memberIds.some(id=>semantic.components[id]?.scopeId!==scopeId))
        return editFailure("invalid_group","All group members must be components in the group scope.");
      groups[id]={id,scopeId,name:command.payload.name,memberIds:command.payload.memberIds};
      return editSuccess({...document,semantic:{...semantic,groups}},creating?"Create group":"Update group");
    }
    case "group.delete":{
      if(!group)return editFailure("group_not_found","Group no longer exists.");
      if(engineeringBlockers(document,[{kind:"group",id}]).length)return editFailure("group_referenced","Remove engineering references before deleting this group.");
      delete groups[id];
      for(const view of Object.values(views))if(view.groupStateById?.[id]){
        const states={...view.groupStateById};delete states[id];views[view.id]={...view,groupStateById:states};
      }
      return editSuccess({...document,semantic:{...semantic,groups},presentation:{...presentation,views}},"Remove group annotation");
    }
    case "group.collapse":{
      const view=views[command.payload.viewId];
      if(!group||!view||view.scopeId!==group.scopeId)return editFailure("invalid_group_view","Group and view must share a scope.");
      views[view.id]={...view,groupStateById:{...view.groupStateById,[id]:{collapsed:command.payload.collapsed}}};
      return editSuccess({...document,presentation:{...presentation,views}},"Update group visibility");
    }
  }
}
