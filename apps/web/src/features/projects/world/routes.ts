import type { Relationship, Route } from "@systemarch/domain";
import { relationshipStyle, routePoints } from "@systemarch/interchange/render";
import type { Point } from "@systemarch/interchange/render";
import { BufferAttribute, BufferGeometry, Vector3 } from "three";

export type WorldLink = { id: string; source: string; target: string; kind: Relationship["kind"]; label: string; route?: Route };
type Pattern = ReturnType<typeof relationshipStyle>["pattern"];

const height = .055, edge = .52;
const at = ({ x, y }: Point, up = height) => new Vector3(x, up, y);
/** The place where a straight line leaves the ground plate. */
function leave(from: Point, to: Point): Point {
  const x = to.x - from.x, y = to.y - from.y, far = Math.max(Math.abs(x), Math.abs(y));
  const share = far ? Math.min(.45, edge / far) : 0;
  return { x: from.x + x * share, y: from.y + y * share };
}

/** The way of a link over the ground. `lane` keeps several links between the same components apart. */
export function linkPath(source: Point, target: Point, route: Route | undefined, lane: number): Vector3[] {
  if (source.x === target.x && source.y === target.y && !route?.waypoints.length) {
    const { x, y } = source, out = .9 + Math.abs(lane) * .2;
    return [[edge, -.25], [out, -.25], [out, .25], [edge, .25]].map(([dx, dy]) => at({ x: x + dx!, y: y + dy! }));
  }
  const curved = route?.style === "curved";
  const corners = routePoints(source, target, route && { ...route, style: curved ? "straight" : route.style }, (point) => point);
  if (!route && lane) {
    const length = Math.hypot(target.x - source.x, target.y - source.y) || 1;
    corners.splice(1, 0, { x: (source.x + target.x) / 2 - (target.y - source.y) / length * lane * .42, y: (source.y + target.y) / 2 + (target.x - source.x) / length * lane * .42 });
  }
  corners[0] = leave(corners[0]!, corners[1]!);
  corners[corners.length - 1] = leave(corners.at(-1)!, corners.at(-2)!);
  if (!curved) return corners.map((corner) => at(corner));
  return corners.slice(1).flatMap((to, index) => {
    const from = corners[index]!, rise = Math.min(1.1, .25 + Math.hypot(to.x - from.x, to.y - from.y) * .14);
    return Array.from({ length: index ? 16 : 17 }, (_, step) => {
      const share = (step + (index ? 1 : 0)) / 16;
      return at({ x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share }, height + Math.sin(Math.PI * share) * rise);
    });
  });
}

const steps: Record<Pattern, [on: number, off: number]> = { solid: [1, 0], dash: [.17, .1], dot: [.045, .085], "dash-dot": [.22, .07] };

/** One mesh for the line and its arrow head. Coordinates are relative to the first point. */
export function linkGeometry(path: readonly Vector3[], pattern: Pattern, radius: number, arrow = true): BufferGeometry {
  const origin = path[0]!, positions: number[] = [], indices: number[] = [], sides = 6;
  const ringAt = (center: Vector3, along: Vector3, wide: number) => {
    const first = positions.length / 3, side = new Vector3(-along.z, 0, along.x);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();
    const up = new Vector3().crossVectors(side, along).normalize();
    for (let index = 0; index < sides; index++) {
      const angle = index / sides * Math.PI * 2, cos = Math.cos(angle) * wide, sin = Math.sin(angle) * wide;
      positions.push(center.x + side.x * cos + up.x * sin, center.y + side.y * cos + up.y * sin, center.z + side.z * cos + up.z * sin);
    }
    return first;
  };
  const piece = (from: Vector3, to: Vector3, start: number, end: number) => {
    const along = new Vector3().subVectors(to, from).normalize(), a = ringAt(from, along, start), b = ringAt(to, along, end);
    for (let index = 0; index < sides; index++) {
      const next = (index + 1) % sides;
      indices.push(a + index, b + index, a + next, a + next, b + index, b + next);
    }
    for (let index = 1; index < sides - 1; index++) indices.push(a, a + index, a + index + 1, b, b + index + 1, b + index);
  };
  const points = path.map((point) => point.clone().sub(origin));
  if (arrow) {
    const tip = points.at(-1)!, prior = points.at(-2)!, length = tip.distanceTo(prior), head = Math.min(.24, length * .6), neck = tip.clone().lerp(prior, length ? head / length : 0);
    piece(neck, tip, .035 + radius * 2.4, .001);
    points[points.length - 1] = neck;
  }
  const total = points.slice(1).reduce((sum, point, index) => sum + point.distanceTo(points[index]!), 0);
  let [on, off] = steps[pattern];
  // Long links get longer dashes, so one link never needs more than some dozen pieces.
  const stretch = Math.max(1, total / (on + off) / 60);
  on *= stretch; off *= stretch;
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1]!, to = points[index]!, length = from.distanceTo(to);
    if (length < 1e-4) continue;
    if (pattern === "solid") { piece(from, to, radius, radius); continue; }
    for (let distance = 0; distance < length; distance += on + off) piece(from.clone().lerp(to, distance / length), from.clone().lerp(to, Math.min(1, (distance + on) / length)), radius, radius);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(indices);
  return geometry;
}

/** The point halfway along a path. */
export function halfway(path: readonly Vector3[]): Vector3 {
  const total = path.slice(1).reduce((sum, point, index) => sum + point.distanceTo(path[index]!), 0);
  let left = total / 2;
  for (let index = 1; index < path.length; index++) {
    const from = path[index - 1]!, to = path[index]!, length = from.distanceTo(to);
    if (left <= length) return from.clone().lerp(to, length ? left / length : 0);
    left -= length;
  }
  return path[0]!.clone();
}
