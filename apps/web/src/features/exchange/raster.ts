import type { Scene } from "@systemarch/interchange/render";

const maxSide = 16_000, maxPixels = 100_000_000;

/** Draw a scene on a canvas. No image is loaded, so nothing leaves the page. */
export function drawScene(canvas: HTMLCanvasElement, scene: Scene, scale: number) {
  const width = Math.ceil(scene.width * scale), height = Math.ceil(scene.height * scale);
  if (width > maxSide || height > maxSide || width * height > maxPixels) throw new Error("This picture is too large. Choose a smaller size, or export SVG or PDF.");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot draw the picture. Export SVG instead.");
  context.fillStyle = scene.background;
  context.fillRect(0, 0, width, height);
  context.setTransform(scale, 0, 0, scale, -scene.x * scale, -scene.y * scale);
  context.lineJoin = "round";
  for (const shape of scene.shapes) {
    if (shape.kind === "text") {
      context.font = `${shape.bold ? "bold " : ""}${shape.size}px Helvetica, Arial, sans-serif`;
      context.textAlign = shape.anchor === "middle" ? "center" : "left";
      context.fillStyle = shape.fill ?? "#000000";
      context.fillText(shape.text, shape.x, shape.y);
      continue;
    }
    context.beginPath();
    if (shape.kind === "rect") context.roundRect(shape.x, shape.y, shape.width, shape.height, shape.radius);
    else if (shape.kind === "ellipse") context.ellipse(shape.x, shape.y, shape.rx, shape.ry, 0, 0, Math.PI * 2);
    else {
      for (const [index, { x, y }] of shape.points.entries()) if (index) context.lineTo(x, y); else context.moveTo(x, y);
      if (shape.closed) context.closePath();
    }
    if (shape.fill) { context.globalAlpha = shape.fillOpacity ?? 1; context.fillStyle = shape.fill; context.fill(); }
    if (shape.stroke) {
      context.globalAlpha = shape.strokeOpacity ?? 1;
      context.strokeStyle = shape.stroke;
      context.lineWidth = shape.strokeWidth ?? 1;
      context.setLineDash(shape.dash ?? []);
      context.stroke();
    }
    context.globalAlpha = 1;
  }
}

export async function scenePng(scene: Scene, scale: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  drawScene(canvas, scene, scale);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The picture could not be created. Choose a smaller size.");
  return blob;
}
