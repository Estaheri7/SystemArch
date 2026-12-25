import { bounds, hex } from "./scene.js";
import type { Shape } from "./scene.js";
import type { Point } from "./geometry.js";
import type { Part, Skin, Tint } from "./skins.js";

type Vector = [number, number, number];
interface Face { points: Vector[]; normal: Vector }
interface Placed { faces: Face[]; tint: Tint; low: Vector; high: Vector }

/** Same projection as the tiles: 96 by 48 pixels. Heights keep the true proportions of that angle. */
const flat = ([x, y, z]: Vector, scale: number): Point => ({ x: (x - z) * 48 * scale, y: ((x + z) * 24 - y * 58.8) * scale });
const camera: Vector = [.612, .5, .612];
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unlit = new Set<Tint>(["glow", "lamp"]);

function shade(color: number, [x, y, z]: Vector) {
  // Light from the upper left: tops are brightest and the +x side is darkest.
  const light = Math.max(.36, .62 + y * .44 + z * .2 - x * .1);
  return [16, 8, 0].reduce((mixed, shift) => mixed | Math.min(255, Math.round((color >> shift & 255) * light)) << shift, 0);
}

/** Side walls between two outlines, and both ends. */
function prism(lower: Vector[], upper: Vector[]): Face[] {
  const face = (points: Vector[]): Face => {
    const [a, b, c] = [points[0]!, points[1]!, points.at(-1)!], u = b.map((value, index) => value - a[index]!) as Vector, v = c.map((value, index) => value - a[index]!) as Vector;
    const normal: Vector = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], length = Math.hypot(...normal) || 1;
    return { points, normal: normal.map((value) => value / length) as Vector };
  };
  return [face([...lower]), face([...upper].reverse()), ...lower.map((_, index) => { const next = (index + 1) % lower.length; return face([lower[next]!, lower[index]!, upper[index]!, upper[next]!]); })];
}

function facesOf({ kind, at, size, axis = "y", taper = 1, sides, turn = 0 }: Part): Face[] {
  const [w, h, d] = size, place = (faces: Face[]) => {
    const angle = -turn * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
    const spin = ([x, y, z]: Vector): Vector => turn ? [x * cos + z * sin, y, z * cos - x * sin] : [x, y, z];
    return faces.map(({ points, normal }) => ({ normal: spin(normal), points: points.map((point): Vector => { const [x, y, z] = spin(point); return [x + at[0], y + at[1] + h / 2, z + at[2]]; }) }));
  };
  if (kind === "box") {
    const outline = (y: number): Vector[] => [[-w / 2, y, -d / 2], [w / 2, y, -d / 2], [w / 2, y, d / 2], [-w / 2, y, d / 2]];
    return place(prism(outline(-h / 2), outline(h / 2)));
  }
  // Round parts are built along y in a unit size and then turned to their axis.
  const count = sides ?? (Math.max(w, h, d) > .3 ? 24 : 14), corner = sides ? Math.PI / 2 : 0;
  const toAxis = ([x, y, z]: Vector): Vector => axis === "x" ? [y * w, z * h, x * d] : axis === "z" ? [z * w, x * h, y * d] : [x * w, y * h, z * d];
  const band = (radiusA: number, a: number, radiusB: number, b: number): Face[] => {
    const outline = (radius: number, y: number): Vector[] => Array.from({ length: count }, (_, index) => {
      const angle = corner + index / count * Math.PI * 2;
      return toAxis([Math.cos(angle) * radius, y, Math.sin(angle) * radius]);
    });
    return prism(outline(radiusA, a), outline(radiusB, b));
  };
  if (kind === "tube") {
    // A growing tube keeps its stated size at the near end, like the 3D model.
    return place(band(.5, -.5, .5 * taper, .5));
  }
  if (kind === "ring") {
    const thick = (axis === "y" ? h / w : axis === "z" ? d / w : w / h) / 2, outer = .5, inner = .5 - thick * 2, faces: Face[] = [];
    const loop = (radius: number, y: number) => Array.from({ length: count }, (_, index) => { const angle = corner + index / count * Math.PI * 2; return toAxis([Math.cos(angle) * radius, y, Math.sin(angle) * radius]); });
    const [a, b, c, e] = [loop(outer, -.5), loop(outer, .5), loop(inner, .5), loop(inner, -.5)];
    for (let index = 0; index < count; index++) {
      const next = (index + 1) % count;
      faces.push(...prism([a[index]!, b[index]!, c[index]!, e[index]!], [a[next]!, b[next]!, c[next]!, e[next]!]).slice(2));
    }
    return place(faces);
  }
  const rows = 7, faces: Face[] = [], level = (row: number) => { const angle = (row / rows - .5) * Math.PI; return [Math.cos(angle) * .5, Math.sin(angle) * .5] as const; };
  for (let row = 0; row < rows; row++) { const [r0, y0] = level(row), [r1, y1] = level(row + 1); faces.push(...band(Math.max(r0, .001), y0, Math.max(r1, .001), y1).slice(2)); }
  return place(faces);
}

/** Paint order: a part comes later when it lies in front of, right of or above another one. */
function ordered(parts: Placed[]) {
  const slack = .006, before = (a: Placed, b: Placed) => a.high[0] <= b.low[0] + slack || a.high[1] <= b.low[1] + slack || a.high[2] <= b.low[2] + slack;
  const result: Placed[] = [], left = new Set(parts);
  while (left.size) {
    // Parts that overlap in space have no order of their own and keep the order of the design.
    const next = [...left].find((part) => [...left].every((other) => other === part || !before(other, part) || before(part, other))) ?? [...left][0]!;
    result.push(next);
    left.delete(next);
  }
  return result;
}

const cache = new WeakMap<Skin, Map<number, { fill: string; opacity: number; points: Vector[] }[]>>();
/** Visible faces from back to front. */
function painted(skin: Skin, rotation: number) {
  let turns = cache.get(skin);
  if (!turns) cache.set(skin, turns = new Map());
  const known = turns.get(rotation);
  if (known) return known;
  const angle = rotation * Math.PI / 180, cos = Math.round(Math.cos(angle)), sin = Math.round(Math.sin(angle));
  const spin = ([x, y, z]: Vector): Vector => [x * cos - z * sin, y, x * sin + z * cos];
  const parts = skin.parts.map((part): Placed => {
    const faces = facesOf(part).map(({ points, normal }) => ({ points: points.map(spin), normal: spin(normal) })), all = faces.flatMap(({ points }) => points);
    const edge = (pick: (...values: number[]) => number) => [0, 1, 2].map((index) => all.reduce((found, point) => pick(found, point[index]!), all[0]![index]!)) as Vector;
    return { faces, tint: part.tint, low: edge(Math.min), high: edge(Math.max) };
  });
  const result = ordered(parts).flatMap(({ faces, tint }) => faces.filter(({ normal }) => dot(normal, camera) > .001)
    .sort((a, b) => dot(a.points[0]!, camera) - dot(b.points[0]!, camera))
    .map(({ points, normal }) => ({ points, opacity: tint === "ghost" ? .26 : 1, fill: hex(unlit.has(tint) ? skin.colors[tint] : shade(skin.colors[tint], normal)) })));
  turns.set(rotation, result);
  return result;
}

/** A component as plain shapes. The middle of its tile is at `origin`. */
export function skinShapes(skin: Skin, origin: Point = { x: 0, y: 0 }, scale = 1, rotation = 0): Shape[] {
  return painted(skin, rotation).map(({ points, fill, opacity }) => ({
    kind: "path", closed: true, fill, points: points.map((point) => { const { x, y } = flat(point, scale); return { x: x + origin.x, y: y + origin.y }; }),
    // A thin line in the same color hides the seams between neighboring faces.
    ...(opacity === 1 ? { stroke: fill, strokeWidth: .5 * scale } : { fillOpacity: opacity }),
  }));
}
export const skinBounds = (skin: Skin, scale = 1) => bounds(skinShapes(skin, undefined, scale));
