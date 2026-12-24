import type { Route } from "@systemarch/domain";

export type Point = { x: number; y: number };
export const TILE_W = 96;
export const TILE_H = 48;
export function project(p: Point, height = 0): Point {
  return { x: (p.x - p.y) * TILE_W / 2, y: (p.x + p.y) * TILE_H / 2 - height };
}
export function interpolate(a: Point, b: Point, t: number): Point { return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; }

/** Vertices of a saved route. `place` turns model coordinates into drawing coordinates. */
export function routePoints(a: Point, b: Point, route?: Route, place: (point: Point) => Point = project): Point[] {
  const anchors = [a, ...(route?.waypoints ?? []), b], points: Point[] = [place(a)];
  for (let i = 1; i < anchors.length; i++) {
    const start = anchors[i - 1]!, end = anchors[i]!;
    if (route?.style === "orthogonal") points.push(place({ x: end.x, y: start.y }));
    if (route?.style === "curved") {
      const p = place(start), q = place(end), bend = Math.min(80, Math.max(20, Math.abs(p.x - q.x) * .22));
      for (let j = 1; j < 17; j++) {
        const t = j / 16, m = interpolate(p, q, t);
        points.push({ x: m.x, y: m.y - Math.sin(Math.PI * t) * bend });
      }
    } else points.push(place(end));
  }
  // Equal neighbors have no direction, so an arrow could not be placed on them.
  const distinct = points.filter((point, index) => !index || point.x !== points[index - 1]!.x || point.y !== points[index - 1]!.y);
  return distinct.length > 1 ? distinct : [distinct[0]!, distinct[0]!];
}

export const selfLoop = (p: Point): Point[] => [p, { x: p.x + 72, y: p.y - 15 }, { x: p.x + 72, y: p.y + 35 }, { x: p.x + 10, y: p.y + 35 }, p];
