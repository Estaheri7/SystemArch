import { TILE_H, TILE_W } from "@systemarch/interchange/render";
import type { Point } from "@systemarch/interchange/render";
export { project, TILE_H, TILE_W } from "@systemarch/interchange/render";
export type { Point } from "@systemarch/interchange/render";
export type Camera = Point & { zoom: number };
export const clampZoom = (zoom: number) => Math.min(3, Math.max(.25, zoom));
export function inverse(p: Point): Point {
  return { x: p.x / TILE_W + p.y / TILE_H, y: p.y / TILE_H - p.x / TILE_W };
}
export const toScene = (p: Point, camera: Camera): Point => ({
  x: (p.x - camera.x) / camera.zoom, y: (p.y - camera.y) / camera.zoom,
});
export const toTile = (p: Point, camera: Camera) => inverse(toScene(p, camera));
