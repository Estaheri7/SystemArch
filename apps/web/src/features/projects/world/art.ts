import { drawBuilding } from "@systemarch/interchange/render";
import { Graphics } from "pixi.js";

export function building(...style: Parameters<typeof drawBuilding> extends [unknown, ...infer Rest] ? Rest : never) {
  const graphics = new Graphics();
  drawBuilding(graphics, ...style);
  return graphics;
}
