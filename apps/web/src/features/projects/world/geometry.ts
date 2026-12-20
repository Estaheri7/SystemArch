export type Point = { x: number; y: number };
export type Camera = Point & { zoom: number };
export const TILE_W = 96;
export const TILE_H = 48;
export const clampZoom = (zoom: number) => Math.min(3, Math.max(.25, zoom));
export function project(p: Point, height = 0): Point {
  return { x: (p.x - p.y) * TILE_W / 2, y: (p.x + p.y) * TILE_H / 2 - height };
}
export function inverse(p: Point): Point {
  return { x: p.x / TILE_W + p.y / TILE_H, y: p.y / TILE_H - p.x / TILE_W };
}
export const toScene = (p: Point, camera: Camera): Point => ({
  x: (p.x - camera.x) / camera.zoom, y: (p.y - camera.y) / camera.zoom,
});
export const toTile = (p: Point, camera: Camera) => inverse(toScene(p, camera));
