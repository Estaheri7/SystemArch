import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import type { PDFFont } from "pdf-lib";
import type { Scene, Shape } from "./scene.js";

const pointsPerPixel = .75, maxPage = 14_400;
const color = (value: string) => rgb(...[1, 3, 5].map((index) => Number.parseInt(value.slice(index, index + 2), 16) / 255) as [number, number, number]);

function path(shape: Exclude<Shape, { kind: "text" }>, scene: Scene) {
  const at = (x: number, y: number) => `${(x - scene.x).toFixed(2)} ${(y - scene.y).toFixed(2)}`;
  switch (shape.kind) {
    case "path": return shape.points.map(({ x, y }, index) => `${index ? "L" : "M"} ${at(x, y)}`).join(" ") + (shape.closed ? " Z" : "");
    case "ellipse": return `M ${at(shape.x - shape.rx, shape.y)} A ${shape.rx} ${shape.ry} 0 1 0 ${at(shape.x + shape.rx, shape.y)} A ${shape.rx} ${shape.ry} 0 1 0 ${at(shape.x - shape.rx, shape.y)} Z`;
    case "rect": {
      const { x, y, width: w, height: h } = shape, r = Math.min(shape.radius, w / 2, h / 2);
      if (!r) return `M ${at(x, y)} L ${at(x + w, y)} L ${at(x + w, y + h)} L ${at(x, y + h)} Z`;
      return `M ${at(x + r, y)} L ${at(x + w - r, y)} Q ${at(x + w, y)} ${at(x + w, y + r)} L ${at(x + w, y + h - r)} Q ${at(x + w, y + h)} ${at(x + w - r, y + h)} L ${at(x + r, y + h)} Q ${at(x, y + h)} ${at(x, y + h - r)} L ${at(x, y + r)} Q ${at(x, y)} ${at(x + r, y)} Z`;
    }
  }
}
function encodable(font: PDFFont, text: string) {
  try { font.encodeText(text); return true; } catch { return false; }
}

export interface PdfResult { bytes: Uint8Array<ArrayBuffer>; notices: string[] }
/**
 * One PDF page per scene, using the fonts built into every PDF reader. Those cover Western European text.
 * A page with other characters is embedded as an image when `raster` is given, so no text is lost.
 */
export async function scenesPdf(title: string, scenes: Scene[], raster?: (scene: Scene) => Promise<Uint8Array>): Promise<PdfResult> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setTitle(title);
  pdf.setProducer("SystemArch");
  const regular = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let images = 0, replaced = 0;
  for (const scene of scenes) {
    const scale = Math.min(pointsPerPixel, maxPage / scene.width, maxPage / scene.height), height = scene.height * scale;
    const page = pdf.addPage([scene.width * scale, height]);
    const plain = scene.shapes.every((shape) => shape.kind !== "text" || encodable(shape.bold ? bold : regular, shape.text));
    if (!plain && raster) {
      page.drawImage(await pdf.embedPng(await raster(scene)), { x: 0, y: 0, width: scene.width * scale, height });
      images += 1;
      continue;
    }
    page.drawRectangle({ x: 0, y: 0, width: scene.width * scale, height, color: color(scene.background) });
    for (const shape of scene.shapes) {
      if (shape.kind !== "text") {
        page.drawSvgPath(path(shape, scene), {
          x: 0, y: height, scale,
          ...(shape.fill && { color: color(shape.fill), opacity: shape.fillOpacity ?? 1 }),
          ...(shape.stroke && { borderColor: color(shape.stroke), borderWidth: shape.strokeWidth ?? 1, borderOpacity: shape.strokeOpacity ?? 1, ...(shape.dash && { borderDashArray: shape.dash }) }),
        });
        continue;
      }
      const font = shape.bold ? bold : regular, size = shape.size * scale;
      const text = plain ? shape.text : [...shape.text].map((character) => { if (encodable(font, character)) return character; replaced += 1; return "?"; }).join("");
      const left = (shape.x - scene.x) * scale - (shape.anchor === "middle" ? font.widthOfTextAtSize(text, size) / 2 : 0);
      page.drawText(text, { x: left, y: height - (shape.y - scene.y) * scale, size, font, color: color(shape.fill ?? "#000000") });
    }
  }
  const notices = [
    ...(images ? [`${images} pages contain characters outside the built-in PDF fonts. They are included as images, so their text cannot be selected.`] : []),
    ...(replaced ? [`${replaced} characters are not in the built-in PDF fonts and appear as “?”. SVG and Markdown keep them.`] : []),
  ];
  return { bytes: new Uint8Array(await pdf.save()), notices };
}
