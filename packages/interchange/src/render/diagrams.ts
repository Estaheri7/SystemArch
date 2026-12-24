import { completeViewLayout, traceRefLabel } from "@systemarch/domain";
import type { ArchitectureDocument, Artifact, Component, Relationship, View } from "@systemarch/domain";
import { InterchangeError } from "../errors.js";
import type { Report } from "../external/report.js";
import { boundaryCard, boundaryMarkers } from "./boundary.js";
import { cardFrame, cardLayout, cardSize, skinInside } from "./card.js";
import { interpolate, project, routePoints, selfLoop } from "./geometry.js";
import type { Point } from "./geometry.js";
import { relationshipStyle, routeLegend } from "./relationships.js";
import { bounds, fitText, hex, textWidth, themes } from "./scene.js";
import type { Scene, Shape, Theme } from "./scene.js";
import { skinShapes } from "./skin-art.js";
import { skinOf } from "./skins.js";
import type { SkinSource } from "./skins.js";

export interface DiagramStyle { theme: Theme; title: boolean; legend: boolean }
export type CustomVisual = NonNullable<SkinSource["visual"]> & { icon: boolean };
export type Visuals = ReadonlyMap<string, CustomVisual>;
export interface GraphItem { id: string; label: string }
export interface GraphLink { id: string; source: string; target: string; label: string }

export const relationshipName = (document: ArchitectureDocument, edge: Relationship) =>
  (edge.vocabularyId && document.semantic.relationshipKinds?.[edge.vocabularyId]?.name) || edge.kind;
export const definitionOf = (document: ArchitectureDocument, component: Component) => document.semantic.definitions?.find(({ definition }) =>
  definition.id === component.definitionRef.definitionId && definition.version === component.definitionRef.version)?.definition;

const card = cardSize;
const plate = (name: string) => { const shown = fitText(name, 12, 200, true); return { shown, width: Math.max(50, textWidth(shown, 12, true) + 16) }; };
const dashes = { solid: undefined, dash: [8, 4], dot: [2, 5], "dash-dot": [8, 9] };

interface Box { x: number; y: number; width: number; height: number }
/** The first spot on a line where its label hides nothing that is already written. */
function freeSpot(points: Point[], text: string, taken: Box[]): Point {
  const [from, to] = [points[0]!, points.at(-1)!], width = textWidth(fitText(text, 11, 230), 11) + 14, height = 21;
  const spots = points.length === 2 ? [.6, .5, .7, .4].flatMap((part) => [0, -15, 15, -28, 28].map((shift) => { const spot = interpolate(from, to, part); return { x: spot.x, y: spot.y + shift, cost: Math.abs(shift) }; })).sort((a, b) => a.cost - b.cost) : [middle(points)];
  const spot = spots.find(({ x, y }) => taken.every((box) => Math.abs(box.x - x) >= (box.width + width) / 2 || Math.abs(box.y - y) >= (box.height + height) / 2)) ?? spots[0]!;
  taken.push({ x: spot.x, y: spot.y, width, height });
  return spot;
}

function label(shapes: Shape[], text: string, at: Point, color: string, style: DiagramStyle) {
  const theme = themes[style.theme], shown = fitText(text, 11, 230), width = textWidth(shown, 11);
  if (!shown) return;
  shapes.push({ kind: "rect", x: at.x - width / 2 - 5, y: at.y - 9, width: width + 10, height: 18, radius: 4, fill: theme.background, fillOpacity: .95, stroke: color, strokeWidth: .7 });
  shapes.push({ kind: "text", x: at.x, y: at.y + 4, text: shown, size: 11, bold: false, anchor: "middle", fill: theme.text });
}

const moved = (shapes: Shape[], { x, y }: Point): Shape[] => shapes.map((shape) => shape.kind === "path" ? { ...shape, points: shape.points.map((point) => ({ x: point.x + x, y: point.y + y })) } : { ...shape, x: shape.x + x, y: shape.y + y });

/** Where a line towards `from` leaves a rectangle centered at `center`. */
export function edgeOfBox(center: Point, from: Point, width: number, height: number): Point {
  const dx = from.x - center.x, dy = from.y - center.y;
  if (!dx && !dy) return center;
  const scale = Math.min(dx ? width / 2 / Math.abs(dx) : Infinity, dy ? height / 2 / Math.abs(dy) : Infinity, 1);
  return { x: center.x + dx * scale, y: center.y + dy * scale };
}

function arrow(shapes: Shape[], points: Point[], color: string, dash: number[] | undefined) {
  const tip = points.at(-1)!, prior = points.slice(0, -1).findLast((point) => Math.hypot(point.x - tip.x, point.y - tip.y) > 1);
  if (!prior) return;
  const angle = Math.atan2(tip.y - prior.y, tip.x - prior.x);
  shapes.push({ kind: "path", closed: false, points, stroke: color, strokeWidth: 2, ...(dash && { dash }) });
  shapes.push({ kind: "path", closed: true, fill: color, points: [tip, ...[-.45, .45].map((turn) => ({ x: tip.x - Math.cos(angle + turn) * 11, y: tip.y - Math.sin(angle + turn) * 11 }))] });
}
export const middle = (points: Point[]) => {
  const index = Math.floor((points.length - 1) / 2);
  return points.length % 2 ? points[index]! : interpolate(points[index]!, points[index + 1]!, .5);
};

function finish(name: string, subtitle: string, content: Shape[], kinds: ReadonlySet<Relationship["kind"]>, style: DiagramStyle): Scene {
  const theme = themes[style.theme], shapes = [...content];
  let area = bounds(content);
  if (style.legend && kinds.size) {
    const used = routeLegend.filter((entry) => [...kinds].some((kind) => relationshipStyle(kind) === entry));
    let x = area.left;
    const y = area.bottom + 34;
    for (const entry of used) {
      const dash = dashes[entry.pattern];
      shapes.push({ kind: "path", closed: false, points: [{ x, y: y - 4 }, { x: x + 30, y: y - 4 }], stroke: hex(entry.color), strokeWidth: 2, ...(dash && { dash }) });
      shapes.push({ kind: "text", x: x + 37, y, text: entry.label, size: 11, bold: false, anchor: "start", fill: theme.muted });
      x += 37 + textWidth(entry.label, 11) + 22;
    }
  }
  if (style.title) {
    shapes.push({ kind: "text", x: area.left, y: area.top - 42, text: fitText(name, 20, 900, true), size: 20, bold: true, anchor: "start", fill: theme.text });
    shapes.push({ kind: "text", x: area.left, y: area.top - 22, text: fitText(subtitle, 12, 900), size: 12, bold: false, anchor: "start", fill: theme.muted });
  }
  area = bounds(shapes);
  const margin = 28;
  return { title: name, x: area.left - margin, y: area.top - margin, width: area.right - area.left + margin * 2, height: area.bottom - area.top + margin * 2, background: theme.background, shapes };
}

/** Draw a saved world or structural view. `only` limits it to some components. */
export function viewScene(document: ArchitectureDocument, savedView: View, style: DiagramStyle, report: Report, options: { projectName: string; only?: ReadonlySet<string>; visuals?: Visuals }): Scene {
  const view = completeViewLayout(document, savedView), { semantic } = document, theme = themes[style.theme], { only, visuals } = options;
  const world = view.kind === "world";
  const components = Object.values(semantic.components).filter((component) => component.scopeId === view.scopeId && (!only || only.has(component.id)));
  if (!components.length) throw new InterchangeError("There are no components to draw.", "nothing_to_export");
  const ids = new Set(components.map(({ id }) => id)), position = (id: string) => view.layoutByEntityId[id]!;
  const place = (point: Point) => world ? project(point) : point;
  // Structural positions are the top left corner of a card.
  const center = (id: string) => { const at = position(id); return world ? at : { x: at.x + card.width / 2, y: at.y + card.height / 2 }; };
  const shapes: Shape[] = [], labels: Shape[] = [], kinds = new Set<Relationship["kind"]>();

  const groups = Object.values(semantic.groups ?? {}).filter((group) => group.scopeId === view.scopeId).sort((a, b) => a.id < b.id ? -1 : 1);
  for (const group of groups) {
    const points = group.memberIds.filter((id) => ids.has(id)).map((id) => place(center(id)));
    if (!points.length) continue;
    const [padX, above, below] = world ? [62, 86, 52] : [112, 73, 54];
    const x = Math.min(...points.map((point) => point.x)) - padX, y = Math.min(...points.map((point) => point.y)) - above;
    shapes.push({ kind: "rect", x, y, width: Math.max(...points.map((point) => point.x)) + padX - x, height: Math.max(...points.map((point) => point.y)) + below - y, radius: 6, fill: theme.group, fillOpacity: .12, stroke: theme.group, strokeWidth: 1.5 });
    labels.push({ kind: "text", x: x + 8, y: y + 17, text: group.name, size: 12, bold: true, anchor: "start", fill: theme.muted });
  }
  if (groups.some((group) => view.groupStateById?.[group.id]?.collapsed)) report.info(view.name, "Collapsed groups", "Exports show every component.", "Drawn open.");

  const edges = Object.values(semantic.relationships ?? {}).filter(({ source, target }) => ids.has(source.componentId) && ids.has(target.componentId)).sort((a, b) => a.id < b.id ? -1 : 1);
  const pairs = new Map<string, number>(), total = new Map<string, number>(), pairOf = (edge: Relationship) => [edge.source.componentId, edge.target.componentId].sort().join();
  for (const edge of edges) total.set(pairOf(edge), (total.get(pairOf(edge)) ?? 0) + 1);
  const taken = world ? components.map((component): Box => { const at = place(position(component.id)); return { x: at.x, y: at.y + 41, width: plate(component.name).width, height: 38 }; }) : [];
  for (const edge of edges) {
    const appearance = relationshipStyle(edge.kind), color = hex(appearance.color), key = pairOf(edge), index = pairs.get(key) ?? 0;
    pairs.set(key, index + 1);
    kinds.add(edge.kind);
    const from = center(edge.source.componentId), to = center(edge.target.componentId), route = view.routeByRelationshipId?.[edge.id];
    const spread = index - (total.get(key)! - 1) / 2;
    let points: Point[];
    const loop = edge.source.componentId === edge.target.componentId;
    if (loop && !route?.waypoints.length) {
      points = world ? selfLoop(place(from)).slice(0, -1) : [{ x: from.x + 40, y: from.y - 35 }, { x: from.x + 40, y: from.y - 62 - index * 22 }, { x: from.x - 40, y: from.y - 62 - index * 22 }, { x: from.x - 40, y: from.y - 35 }];
    } else {
      points = routePoints(from, to, route, place);
      if (!route && total.get(key)! > 1) {
        // Keep parallel relationships apart, on the same side whichever way they point.
        const [first, last] = [points[0]!, points.at(-1)!], length = Math.hypot(last.x - first.x, last.y - first.y) || 1;
        const sign = edge.source.componentId < edge.target.componentId ? 1 : -1, shift = spread * 44 * sign, half = interpolate(first, last, .5);
        points.splice(1, points.length - 2, { x: half.x - (last.y - first.y) / length * shift, y: half.y + (last.x - first.x) / length * shift });
      }
      if (world) {
        const tip = points.at(-1)!, prior = points.slice(0, -1).findLast((point) => Math.hypot(point.x - tip.x, point.y - tip.y) > 1);
        if (prior) { const length = Math.hypot(tip.x - prior.x, tip.y - prior.y); points[points.length - 1] = interpolate(tip, prior, Math.min(50, length * .45) / length); }
      } else {
        points[0] = edgeOfBox(points[0]!, points[1]!, card.width, card.height);
        points[points.length - 1] = edgeOfBox(points.at(-1)!, points.at(-2)!, card.width + 4, card.height + 4);
      }
    }
    arrow(shapes, points, color, dashes[appearance.pattern]);
    const name = edge.label || relationshipName(document, edge);
    label(labels, name, world ? freeSpot(points, name, taken) : middle(points), color, style);
  }

  for (const marker of boundaryMarkers(document, view, ids)) {
    // An export of a selected part shows only the ports that lead to it.
    if (only && !marker.target) continue;
    const at = place(marker.position), { width, height } = boundaryCard;
    if (marker.target) {
      const inner = place(center(marker.target)), near = edgeOfBox(at, inner, width, height), far = world ? interpolate(inner, at, Math.min(.45, 50 / (Math.hypot(at.x - inner.x, at.y - inner.y) || 1))) : edgeOfBox(inner, at, card.width + 4, card.height + 4);
      arrow(shapes, marker.inbound ? [near, far] : [far, edgeOfBox(at, inner, width + 4, height + 4)], theme.muted, [5, 4]);
    }
    labels.push({ kind: "rect", x: at.x - width / 2, y: at.y - height / 2, width, height, radius: 18, fill: theme.panel, stroke: theme.muted, strokeWidth: 1.4, dash: [5, 4] });
    labels.push({ kind: "text", x: at.x, y: at.y - 2, text: fitText(marker.name, 12, width - 24, true), size: 12, bold: true, anchor: "middle", fill: theme.text });
    labels.push({ kind: "text", x: at.x, y: at.y + 12, text: fitText(marker.detail, 9, width - 18), size: 9, bold: false, anchor: "middle", fill: theme.muted });
  }

  const interiors = new Map(Object.values(semantic.scopes).map((scope) => [scope.ownerComponentId, scope.name]));
  let icons = 0;
  const ordered = [...components].sort((a, b) => world ? position(a.id).x + position(a.id).y - position(b.id).x - position(b.id).y || (a.id < b.id ? -1 : 1) : a.id < b.id ? -1 : 1);
  for (const component of ordered) {
    const definition = definitionOf(document, component), at = place(position(component.id));
    const visual = definition && visuals?.get(`${definition.visualRef.id}@${definition.visualRef.version}`), category = definition?.category ?? "Structure";
    const skin = skinOf({ category, definitionId: definition?.id, derivedFrom: definition?.provenance.derivedFrom?.definitionId, visual });
    if (visual?.icon) icons += 1;
    const inside = interiors.has(component.id) ? " · contains a scope" : "";
    if (world) {
      const saved = position(component.id);
      shapes.push(...skinShapes(skin, at, 1, "rotation" in saved ? saved.rotation : 0));
      const { shown, width } = plate(component.name);
      labels.push({ kind: "rect", x: at.x - width / 2, y: at.y + 24, width, height: 21, radius: 5, fill: theme.panel, fillOpacity: .96, stroke: theme.line, strokeWidth: .75 });
      labels.push({ kind: "text", x: at.x, y: at.y + 39, text: shown, size: 12, bold: true, anchor: "middle", fill: theme.text });
      labels.push({ kind: "text", x: at.x, y: at.y + 57, text: category + inside, size: 10, bold: false, anchor: "middle", fill: theme.muted });
    } else {
      const { art, text, textWidth: room } = cardLayout;
      shapes.push(...moved([...cardFrame(visual?.silhouette ?? category, skin.accent, style.theme), ...skinInside(skin, art)], at));
      shapes.push({ kind: "text", x: at.x + text, y: at.y + 33, text: fitText(component.name, 13, room, true), size: 13, bold: true, anchor: "start", fill: theme.text });
      shapes.push({ kind: "text", x: at.x + text, y: at.y + 48, text: fitText((definition?.name ?? component.definitionRef.definitionId) + inside, 10, room), size: 10, bold: false, anchor: "start", fill: theme.muted });
    }
  }
  if (icons) report.warn(view.name, "Custom icons", `${icons} components use an icon image.`, "Their shape and colors are drawn without the icon.");
  const scope = semantic.scopes[view.scopeId]?.name ?? "";
  return finish(view.name, [options.projectName, scope, only ? "selected part" : ""].filter(Boolean).join(" · "), [...shapes, ...labels], kinds, style);
}

type Graph = Extract<Artifact, { kind: "data-model" | "flow" | "deployment" }>;
/** The boxes and arrows of an engineering diagram, as shown in the editor. */
export function engineeringGraph(document: ArchitectureDocument, artifact: Graph, environmentId?: string): { items: GraphItem[]; links: GraphLink[] } {
  if (artifact.kind === "data-model") return {
    items: artifact.body.entities.map((entity) => ({ id: entity.id, label: [entity.name, ...entity.attributes.map((attribute) => `${entity.primaryKeyIds.includes(attribute.id) ? "PK · " : ""}${attribute.name} : ${attribute.type}${attribute.nullable ? "?" : ""}`)].join("\n") })),
    links: artifact.body.relations.map((relation) => ({ id: relation.id, source: relation.fromId, target: relation.toId, label: `${relation.from.min}..${relation.from.max}  ${relation.name}  ${relation.to.min}..${relation.to.max}` })),
  };
  if (artifact.kind === "flow") return {
    items: artifact.body.steps.map((step) => ({ id: step.id, label: `${step.kind.toUpperCase()}\n${step.name}${step.target ? `\n${traceRefLabel(document, step.target)}` : ""}` })),
    links: artifact.body.edges.map((edge) => ({ id: edge.id, source: edge.fromId, target: edge.toId, label: [edge.kind, edge.choice, edge.label, edge.loopMax ? `max ${edge.loopMax}` : ""].filter(Boolean).join(" · ") })),
  };
  const environment = artifact.body.environments.find(({ id }) => id === environmentId) ?? artifact.body.environments[0];
  if (!environment) return { items: [], links: [] };
  return {
    items: [
      ...environment.resources.map((resource) => ({ id: resource.id, label: [resource.name, resource.kind, environment.zones.find(({ id }) => id === resource.zoneId)?.name, ...resource.capacity.map(({ name, quantity }) => `${name}: ${quantity.value} ${quantity.unit}`)].filter(Boolean).join("\n") })),
      ...environment.instances.map((instance) => ({ id: instance.id, label: [instance.name, document.semantic.components[instance.componentId]?.name, `${instance.replicas} replicas`].filter(Boolean).join("\n") })),
    ],
    links: [
      ...environment.routes.map((route) => ({ id: route.id, source: route.fromId, target: route.toId, label: `${route.name} ${route.protocol}`.trim() })),
      ...environment.instances.flatMap((instance) => instance.resourceId ? [{ id: `placement-${instance.id}`, source: instance.id, target: instance.resourceId, label: "deployed on" }] : []),
    ],
  };
}

export function graphScene(document: ArchitectureDocument, artifact: Graph, style: DiagramStyle, projectName: string, environmentId?: string, viewId?: string): Scene {
  const { items, links } = engineeringGraph(document, artifact, environmentId), theme = themes[style.theme];
  if (!items.length) throw new InterchangeError("There is nothing to draw in this artifact.", "nothing_to_export");
  const view = viewId === undefined ? undefined : document.presentation.engineeringViews?.[viewId];
  if (viewId !== undefined && view?.artifactId !== artifact.id) throw new InterchangeError("This diagram layout no longer exists.", "nothing_to_export");
  const saved = view ? view.layoutByNodeId : document.presentation.engineeringLayouts?.[artifact.id], width = 230, shapes: Shape[] = [], labels: Shape[] = [];
  const heightOf = (item: GraphItem) => 34 + (item.label.split("\n").length - 1) * 16 + (item.label.includes("\n") ? 12 : 4);
  // Items without a saved place use the same three columns as the editor, with rows tall enough for their content.
  const boxes = new Map<string, Point & { height: number }>();
  let top = 0;
  for (let row = 0; row < items.length; row += 3) {
    const members = items.slice(row, row + 3);
    for (const [column, item] of members.entries()) boxes.set(item.id, { ...(saved?.[item.id] ?? { x: column * 270, y: saved ? row / 3 * 180 : top }), height: heightOf(item) });
    top += Math.max(180, ...members.map((item) => heightOf(item) + 60));
  }
  const center = (id: string) => { const at = boxes.get(id)!; return { x: at.x + width / 2, y: at.y + at.height / 2 }; };
  const pairs = new Map<string, number>(), accent = style.theme === "dark" ? "#5eead4" : "#0f766e";
  for (const link of links) {
    const from = boxes.get(link.source), to = boxes.get(link.target);
    if (!from || !to) continue;
    const key = [link.source, link.target].sort().join(), index = pairs.get(key) ?? 0, start = center(link.source), end = center(link.target);
    pairs.set(key, index + 1);
    let points: Point[];
    if (link.source === link.target) points = [{ x: start.x + 50, y: from.y }, { x: start.x + 50, y: from.y - 26 - index * 22 }, { x: start.x - 50, y: from.y - 26 - index * 22 }, { x: start.x - 50, y: from.y }];
    else {
      const length = Math.hypot(end.x - start.x, end.y - start.y) || 1, sign = link.source < link.target ? 1 : -1, shift = (index % 2 ? -1 : 1) * Math.ceil(index / 2) * 44 * sign, half = interpolate(start, end, .5);
      const bend = { x: half.x - (end.y - start.y) / length * shift, y: half.y + (end.x - start.x) / length * shift };
      points = [edgeOfBox(start, index ? bend : end, width, from.height), ...(index ? [bend] : []), edgeOfBox(end, index ? bend : start, width + 4, to.height + 4)];
    }
    arrow(shapes, points, accent, undefined);
    label(labels, link.label, middle(points), accent, style);
  }
  for (const item of items) {
    const at = boxes.get(item.id)!, [heading = "", ...rest] = item.label.split("\n");
    shapes.push({ kind: "rect", x: at.x, y: at.y, width, height: at.height, radius: 7, fill: theme.panel, stroke: theme.line, strokeWidth: 1.2 });
    shapes.push({ kind: "text", x: at.x + 12, y: at.y + 22, text: fitText(heading, 13, width - 24, true), size: 13, bold: true, anchor: "start", fill: theme.text });
    if (rest.length) shapes.push({ kind: "path", closed: false, points: [{ x: at.x, y: at.y + 33 }, { x: at.x + width, y: at.y + 33 }], stroke: theme.line, strokeWidth: .7 });
    for (const [index, line] of rest.entries()) shapes.push({ kind: "text", x: at.x + 12, y: at.y + 49 + index * 16, text: fitText(line, 11, width - 24), size: 11, bold: false, anchor: "start", fill: theme.muted });
  }
  const environment = artifact.kind === "deployment" ? artifact.body.environments.find(({ id }) => id === environmentId) ?? artifact.body.environments[0] : undefined;
  return finish(artifact.title, [projectName, environment?.name, view?.name].filter(Boolean).join(" · "), [...shapes, ...labels], new Set(), style);
}
