import { z } from "zod";
import { entityIdSchema, maxViews, nameSchema, maxComponents, worldPositionSchema, routeSchema } from "./schema.js";
import type { ArchitectureDocument, StructuralView, View } from "./schema.js";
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
  const occupied = new Set(Object.values(layout).map(({ x, y }) => `${x},${y}`));
  let index = 0;
  return () => {
    for (;;) {
      const point = { x: (index % 4) * 210, y: Math.floor(index / 4) * 95 };
      const key = `${point.x},${point.y}`;
      index += 1;
      if (!occupied.has(key)) {
        occupied.add(key);
        return point;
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

function revealComponents(document: ArchitectureDocument, view: View): View {
  const layout = { ...view.layoutByEntityId };
  const next = view.kind === "world" ? worldSlots(layout) : placementSlots(layout);
  for (const id of Object.keys(document.semantic.components).sort()) {
    if (document.semantic.components[id]?.scopeId === view.scopeId && !layout[id]) layout[id] = next();
  }
  return { ...view, layoutByEntityId: layout };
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
    views[id] = revealComponents(document, { id, scopeId, kind, name: opening ? "Structure" : command.payload.name, layoutByEntityId: {} });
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
      views[newId] = { ...view, id: newId, name };
      return save("Duplicate view");
    }
    case "view.delete":
      delete views[id];
      return save("Remove view");
    case "view.layout": {
      if (view.kind !== "world") return editFailure("invalid_view", "Tile layout belongs to a world view.");
      const layout = { ...view.layoutByEntityId };
      for (const { componentId, position } of command.payload.placements) {
        if (document.semantic.components[componentId]?.scopeId !== view.scopeId)
          return editFailure("invalid_placement", "Placement must reference a component in this scope.");
        layout[componentId] = { ...layout[componentId], ...position };
      }
      views[id] = { ...view, layoutByEntityId: layout };
      return save("Update world placement");
    }
    case "view.route": {
      const { relationshipId, route } = command.payload;
      const edge = document.semantic.relationships?.[relationshipId];
      if (view.kind !== "world" || !edge || document.semantic.components[edge.source.componentId]?.scopeId !== view.scopeId)
        return editFailure("invalid_route", "Route must reference a relationship in this world scope.");
      const routes = { ...view.routeByRelationshipId };
      if (route) routes[relationshipId] = route; else delete routes[relationshipId];
      views[id] = { ...view, routeByRelationshipId: routes };
      return save("Update world route");
    }
    case "view.reveal":
      views[id] = revealComponents(document, view);
      return save("Place unplaced components");
  }
}
