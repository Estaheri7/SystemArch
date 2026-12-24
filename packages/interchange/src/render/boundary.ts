import type { ArchitectureDocument, View } from "@systemarch/domain";
import type { Point } from "./geometry.js";

export const boundaryCard = { width: 150, height: 40 };
export interface BoundaryMarker {
  /** The public port on the component that owns this interior. */
  id: string; name: string; detail: string;
  /** Inputs and two-way ports stand before the components, outputs after them. */
  inbound: boolean;
  /** Center of the marker, in tiles for a world view and in diagram units otherwise. */
  position: Point;
  /** The component inside that the port leads to, if it is drawn. */
  target?: string;
}

const details = { in: "Public input", out: "Public output", bidirectional: "Public input and output" };

/** Markers for the public ports of an interior. They are derived from the model and never saved. */
export function boundaryMarkers(document: ArchitectureDocument, view: View, shown: ReadonlySet<string>): BoundaryMarker[] {
  const { semantic } = document, owner = semantic.scopes[view.scopeId]?.ownerComponentId, world = view.kind === "world";
  const placed = Object.entries(view.layoutByEntityId).filter(([id]) => shown.has(id)).map(([, { x, y }]) => world ? { x, y } : { x: x + 92, y: y + 35 });
  if (!owner || !placed.length) return [];
  const left = Math.min(...placed.map(({ x }) => x)), right = Math.max(...placed.map(({ x }) => x)), center = (Math.min(...placed.map(({ y }) => y)) + Math.max(...placed.map(({ y }) => y))) / 2;
  const [gap, step] = world ? [3, 1.5] : [260, 60];
  const ports = Object.values(semantic.interfaces ?? {}).filter(({ ownerComponentId }) => ownerComponentId === owner).map((port) => {
    const inner = port.mapping && semantic.interfaces?.[port.mapping.interfaceId], target = inner && shown.has(inner.ownerComponentId) ? inner.ownerComponentId : undefined;
    return { port, inner, target, height: target ? view.layoutByEntityId[target]?.y ?? Infinity : Infinity };
  }).sort((a, b) => a.height === b.height ? a.port.name.localeCompare(b.port.name, "en") || (a.port.id < b.port.id ? -1 : 1) : a.height - b.height);
  return [true, false].flatMap((inbound) => {
    const side = ports.filter(({ port }) => (port.direction !== "out") === inbound);
    return side.map(({ port, inner, target }, index) => ({
      id: port.id, name: port.name, inbound, detail: details[port.direction] + (!inner ? " · not mapped" : target ? "" : " · target hidden"),
      position: { x: inbound ? left - gap : right + gap, y: center + (index - (side.length - 1) / 2) * step }, ...(target && { target }),
    }));
  });
}
