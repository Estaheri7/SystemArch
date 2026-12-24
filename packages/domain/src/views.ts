import { z } from "zod";
import { entityIdSchema, maxViews, nameSchema, maxComponents, worldPositionSchema, routeSchema } from "./schema.js";
import type { ArchitectureDocument, StructuralView, View, WorldPosition } from "./schema.js";
import { editFailure, editSuccess } from "./edit-result.js";

export const viewPayloads = {
  "view.open": z.strictObject({ id: entityIdSchema }),
  "view.create": z.strictObject({
    id: entityIdSchema, scopeId: entityIdSchema, name: nameSchema, kind: z.enum(["structural", "world"]),
  }),
  "view.rename": z.strictObject({ id: entityIdSchema, name: nameSchema }),
  "view.duplicate": z.strictObject({ id: entityIdSchema, newId: entityIdSchema, name: nameSchema }),
  "view.delete": z.strictObject({ id: entityIdSchema }),
  "view.layout": z.strictObject({ id: entityIdSchema, placements: z.array(z.strictObject({
    componentId: entityIdSchema, position: worldPositionSchema,
  })).min(1).max(maxComponents).refine(items => new Set(items.map(item => item.componentId)).size === items.length, "Duplicate placement IDs.") }),
  "view.route": z.strictObject({ id: entityIdSchema, relationshipId: entityIdSchema, route: routeSchema.nullable() }),
  "view.reveal": z.strictObject({ id: entityIdSchema }),
};

type ViewCommand = {
  [K in keyof typeof viewPayloads]: { kind: K; payload: z.infer<typeof viewPayloads[K]> }
}[keyof typeof viewPayloads];

function placementSlots(layout: StructuralView["layoutByEntityId"]) {
  // Reserve grid slots whose 184×70 diagram cards would overlap saved positions.
  // Existing manually positioned nodes are never moved by automatic placement.
  const occupied = new Set<string>();
  const stepX=210, stepY=95;
  for (const {x,y} of Object.values(layout)) {
    for(let row=Math.max(0,Math.ceil((y-76)/stepY));row<=Math.floor((y+76)/stepY);row++){
      for(let col=Math.max(0,Math.ceil((x-190)/stepX));col<=Math.min(3,Math.floor((x+190)/stepX));col++){
        occupied.add(`${col},${row}`);
      }
    }
  }
  let index=0;
  return () => {
    for (;;) {
      const col=index%4,row=Math.floor(index/4),key=`${col},${row}`;
      index+=1;
      if(!occupied.has(key)){
        occupied.add(key);
        return {x:col*stepX,y:row*stepY};
      }
    }
  };
}

export function nextStructuralPosition(layout: StructuralView["layoutByEntityId"]) {
  return placementSlots(layout)();
}

// Deterministic expanding square, spaced two tiles apart for labels and buildings.
function worldSlots(layout: View["layoutByEntityId"]) {
  const occupied = new Set(Object.values(layout).map(({ x, y }) => `${x},${y}`));
  let x = 0, y = 0, dx = 0, dy = -1;
  return () => {
    for (;;) {
      const point = { x: x * 2, y: y * 2 };
      if (x === y || (x < 0 && x === -y) || (x > 0 && x === 1 - y)) [dx, dy] = [-dy, dx];
      x += dx; y += dy;
      const key = `${point.x},${point.y}`;
      if (!occupied.has(key)) { occupied.add(key); return point; }
    }
  };
}

export function nextWorldPosition(layout: View["layoutByEntityId"]) { return worldSlots(layout)(); }

// Both representations read the same components. Missing legacy placements can be
// derived without writing: opening or exploring a view never mutates the branch.
export function completeViewLayout<T extends View>(document: ArchitectureDocument, view: T): T {
  const layout = { ...view.layoutByEntityId };
  const next = view.kind === "world" ? worldSlots(layout) : placementSlots(layout);
  let changed=false;
  for (const id of Object.keys(document.semantic.components).sort()) {
    if (document.semantic.components[id]?.scopeId === view.scopeId && !layout[id]) {
      layout[id] = next(); changed=true;
    }
  }
  return changed ? { ...view, layoutByEntityId: layout } : view;
}

export function emptyStructuralView(id: string, scopeId: string, name = "Structure"): StructuralView {
  return { id, scopeId, kind: "structural", name, layoutByEntityId: {} };
}

export function reduceView(document: ArchitectureDocument, command: ViewCommand) {
  const views = { ...document.presentation.views };
  const { id } = command.payload;
  const rootScopeId = document.semantic.rootScopeId;
  const save = (summary: string) => editSuccess({
    ...document, presentation: { ...document.presentation, views },
  }, summary);

  function cannotAdd(id: string) {
    if (views[id]) return editFailure("duplicate_view", "This view ID is already in use.");
    if (Object.keys(views).length >= maxViews) return editFailure("view_limit", `A branch supports up to ${maxViews} saved views.`);
  }

  if (command.kind === "view.open" || command.kind === "view.create") {
    const opening = command.kind === "view.open";
    const scopeId = opening ? rootScopeId : command.payload.scopeId;
    if (opening && Object.values(views).some((view) => view.scopeId === scopeId && view.kind === "structural")) {
      return editSuccess(document, "Open structural view");
    }
    const blocked = cannotAdd(id);
    if (blocked) return blocked;
    if (!document.semantic.scopes[scopeId]) return editFailure("scope_not_found", "This scope no longer exists.");
    const kind = opening ? "structural" : command.payload.kind;
    views[id] = completeViewLayout(document, { id, scopeId, kind, name: opening ? "Structure" : command.payload.name, layoutByEntityId: {} });
    return save(kind === "world" ? "Create world view" : "Create structural view");
  }

  const view = views[id];
  if (!view) return editFailure("view_not_found", "This view no longer exists.");
  switch (command.kind) {
    case "view.rename":
      views[id] = { ...view, name: command.payload.name };
      return save("Rename view");
    case "view.duplicate": {
      const { newId, name } = command.payload;
      const blocked = cannotAdd(newId);
      if (blocked) return blocked;
      views[newId] = completeViewLayout(document, { ...view, id: newId, name });
      return save("Duplicate view");
    }
    case "view.delete":
      delete views[id];
      return save("Remove view");
    case "view.layout": {
      const layout: Record<string, WorldPosition> = { ...completeViewLayout(document,view).layoutByEntityId };
      for (const { componentId, position } of command.payload.placements) {
        if (document.semantic.components[componentId]?.scopeId !== view.scopeId)
          return editFailure("invalid_placement", "Placement must reference a component in this scope.");
        // Only world views have a rotation.
        layout[componentId] = view.kind === "world" ? { ...layout[componentId], ...position } : { x: position.x, y: position.y };
      }
      views[id] = { ...view, layoutByEntityId: layout };
      return save(command.payload.placements.length === 1 ? "Move component" : `Move ${command.payload.placements.length} components`);
    }
    case "view.route": {
      const { relationshipId, route } = command.payload;
      const edge = document.semantic.relationships?.[relationshipId];
      if (!edge || document.semantic.components[edge.source.componentId]?.scopeId !== view.scopeId)
        return editFailure("invalid_route", "Route must reference a relationship in the scope of this view.");
      const routes = { ...view.routeByRelationshipId };
      if (route) routes[relationshipId] = route; else delete routes[relationshipId];
      views[id] = { ...view, routeByRelationshipId: routes };
      return save("Update route");
    }
    case "view.reveal":
      views[id] = completeViewLayout(document, view);
      return save("Place unplaced components");
  }
}
