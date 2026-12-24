import { engineeringBlockers } from "./artifacts.js";
import { z } from "zod";
import { definitionKey, propertyMatches, propertyReferences, propertyValuesSchema } from "./definitions.js";
import type { DefinitionPin, PropertyValues } from "./definitions.js";
import { componentDescriptionSchema, definitionRefSchema, entityIdSchema, nameSchema, pointSchema } from "./schema.js";
import type { ArchitectureDocument } from "./schema.js";
import { instantiateComposite } from "./composites.js";
import { removeRoutes } from "./links.js";
import { completeViewLayout } from "./views.js";

export const structuralPayloads = {
  "component.create": z.strictObject({
    id: entityIdSchema, scopeId: entityIdSchema, viewId: entityIdSchema,
    definitionRef: definitionRefSchema, position: pointSchema, values:propertyValuesSchema.optional(),
  }),
  "component.update": z.strictObject({ id: entityIdSchema, name: nameSchema, values: propertyValuesSchema,
    description: componentDescriptionSchema.optional() }),
  "component.move": z.strictObject({ id: entityIdSchema, viewId: entityIdSchema, position: pointSchema }),
  "component.delete": z.strictObject({ id: entityIdSchema }),
};

type StructuralCommand = {
  [K in keyof typeof structuralPayloads]: { kind: K; payload: z.infer<typeof structuralPayloads[K]> }
}[keyof typeof structuralPayloads];

export function previewComponentDelete(document: ArchitectureDocument, id: string) {
  const { components, scopes } = document.semantic;
  const relationships = Object.values(document.semantic.relationships ?? {})
    .filter(({ source, target }) => source.componentId === id || target.componentId === id);
  const blockers = [
    ...engineeringBlockers(document, [
      { kind: "component", id },
      ...Object.values(document.semantic.interfaces ?? {}).filter(port => port.ownerComponentId === id)
        .map(port => ({ kind: "interface" as const, id: port.id })),
      ...relationships.map(edge => ({ kind: "relationship" as const, id: edge.id })),
    ]),
    ...Object.values(document.semantic.interfaces??{}).filter(port=>port.mapping&&
      document.semantic.interfaces?.[port.mapping.interfaceId]?.ownerComponentId===id && port.ownerComponentId!==id)
      .map(port=>`Public port “${port.name}” (${port.id}) maps to this component`),
    ...Object.values(scopes).filter((scope) => scope.ownerComponentId === id)
      .map((scope) => `Owns scope “${scope.name}”`),
    ...Object.values(components).filter((component) => component.id !== id &&
      Object.values(component.values ?? {}).some((value) =>
        propertyReferences(value).some((ref) => ref.kind === "component" && ref.id === id)))
      .map((component) => `Referenced by “${component.name}”`),
  ];
  return { blockers, relationships };
}

const failure = (code: string, message: string) => ({ ok: false as const, code, message });

export function reduceStructural(
  document: ArchitectureDocument, command: StructuralCommand,
  resolve: (ref: z.infer<typeof definitionRefSchema>) => DefinitionPin | undefined,
  newId: () => string,
) {
  const { semantic, presentation } = document;
  const { components } = semantic;
  const { payload } = command;
  const views = presentation.views ?? {};
  const success = (next: ArchitectureDocument, summary: string) => ({ ok: true as const, document: next, summary });

  if (command.kind === "component.create") {
    const { id, scopeId, viewId, definitionRef, position } = command.payload;
    const view = views[viewId];
    if (!view || view.scopeId !== scopeId || !semantic.scopes[scopeId]) {
      return failure("view_not_found", "Open the saved view before adding a component.");
    }
    if (components[id]) return failure("duplicate_component", "A component already uses this ID.");
    const definitions = semantic.definitions ?? [];
    const key = definitionKey(definitionRef.definitionId, definitionRef.version);
    const existing = definitions.find(({ definition }) => definitionKey(definition.id, definition.version) === key);
    const pin = existing ?? resolve(definitionRef);
    if (!pin) return failure("definition_not_found", "This definition version is unavailable.");
    const definition = pin.definition;
    const values: PropertyValues = {};
    for (const property of definition.properties) {
      if (property.default !== undefined) values[property.key] = property.default;
    }
    for(const [key,value] of Object.entries(command.payload.values??{})){
      const property=definition.properties.find(p=>p.key===key);
      if(!property||!propertyMatches(property,value))return failure("invalid_property","Invalid initial value for "+key);
      values[key]=value;
    }
    for(const property of definition.properties)if(property.required&&!Object.hasOwn(values,property.key))
      return failure("invalid_property","Supply required property: "+property.label);
    const interfaces = { ...semantic.interfaces };
    for (const template of definition.composite?[]:definition.defaultInterfaces) {
      const interfaceId = newId();
      if (interfaces[interfaceId]) return failure("duplicate_interface", "An interface already uses this ID.");
      interfaces[interfaceId] = {
        id: interfaceId, ownerComponentId: id, templateKey: template.key,
        name: template.label, direction: template.direction, protocol: template.protocol,
        ...(template.interaction&&{interaction:template.interaction}),
      };
    }
    const nextDocument: ArchitectureDocument = {
      ...document,
      semantic: { ...semantic, definitions: existing ? definitions : [...definitions, pin], interfaces,
        components: { ...components, [id]: { id, scopeId, name: definition.name, definitionRef, values } } },
    };
    // Persist the chosen placement only in the active view. Give each other
    // existing representation its own deterministic position in the same edit.
    const nextViews = { ...views };
    for(const entry of Object.values(views)){
      if(entry.scopeId!==scopeId)continue;
      const complete=completeViewLayout(document,entry);
      nextViews[entry.id]=entry.id===viewId
        ? {...complete,layoutByEntityId:{...complete.layoutByEntityId,[id]:position}}
        : completeViewLayout(nextDocument,complete);
    }
    const placed={...nextDocument,presentation:{...presentation,views:nextViews}};
    if(definition.composite){
      try{return success(instantiateComposite(placed,id,definition,values,resolve,newId),"Instantiate composite");}
      catch(e){return failure("invalid_composite",e instanceof Error?e.message:"Composite instantiation failed.");}
    }
    return success(placed,"Add component");
  }

  const component = components[payload.id];
  if (!component) return failure("component_not_found", "This component no longer exists.");
  if (command.kind === "component.update") {
    const { name, values } = command.payload;
    const definition = semantic.definitions?.find(({ definition }) =>
      definition.id === component.definitionRef.definitionId && definition.version === component.definitionRef.version)?.definition;
    const properties = new Map(definition?.properties.map((property) => [property.key, property]));
    for (const [key, value] of Object.entries(values)) {
      const property = properties.get(key);
      if (!property || !propertyMatches(property, value)) {
        return failure("invalid_property", `Invalid value for ${property?.label ?? key}.`);
      }
    }
    for (const property of properties.values()) {
      if (property.required && !Object.hasOwn(values, property.key)) {
        return failure("invalid_property", `${property.label} is required.`);
      }
    }
    // An edit without a description keeps the saved one; an empty text clears it.
    const { description: saved, ...rest } = component, description = (command.payload.description ?? saved)?.trim();
    return success({ ...document, semantic: {
      ...semantic, components: { ...components, [component.id]: { ...rest, name, ...(description && { description }), ...(definition && { values }) } },
    } }, "Update component");
  }
  if (command.kind === "component.move") {
    const { viewId, position } = command.payload;
    const view = views[viewId];
    if (!view || view.kind !== "structural" || view.scopeId !== component.scopeId) {
      return failure("view_not_found", "This component is outside the structural view.");
    }
    return success({ ...document, presentation: { ...presentation, views: { ...views,
      [view.id]: { ...view, layoutByEntityId: { ...completeViewLayout(document,view).layoutByEntityId, [component.id]: position } },
    } } }, "Move component");
  }

  const { blockers, relationships } = previewComponentDelete(document, component.id);
  if (blockers.length) return failure("component_referenced", "This component is still referenced. Review its delete preview.");
  const remaining = { ...components };
  delete remaining[component.id];
  const interfaces = Object.fromEntries(Object.entries(semantic.interfaces ?? {})
    .filter(([, entry]) => entry.ownerComponentId !== component.id));
  const removedIds = new Set(relationships.map(edge => edge.id));
  const remainingRelationships = Object.fromEntries(Object.entries(semantic.relationships ?? {})
    .filter(([id]) => !removedIds.has(id)));
  const nextPresentation = removeRoutes(document, removedIds);
  const nextViews = { ...nextPresentation.views };
  for (const view of Object.values(nextViews)) {
    if (!Object.hasOwn(view.layoutByEntityId, component.id)) continue;
    const layout = { ...view.layoutByEntityId };
    delete layout[component.id];
    nextViews[view.id] = { ...view, layoutByEntityId: layout };
  }
  return success({ ...document, semantic: { ...semantic, components: remaining, interfaces,
      ...(semantic.relationships && { relationships: remainingRelationships }),
      ...(semantic.groups&&{groups:Object.fromEntries(Object.values(semantic.groups).map(g=>[g.id,{...g,memberIds:g.memberIds.filter(id=>id!==component.id)}]))}) },
    presentation: nextPresentation.views ? { ...nextPresentation, views: nextViews } : nextPresentation,
  }, "Delete component");
}
