import type { Pen } from "./buildings.js";
import type { Point } from "./geometry.js";

interface Paint { fill?: string; fillOpacity?: number; stroke?: string; strokeWidth?: number; strokeOpacity?: number; dash?: number[] }
export type Shape = Paint & (
  | { kind: "path"; points: Point[]; closed: boolean }
  | { kind: "rect"; x: number; y: number; width: number; height: number; radius: number }
  | { kind: "ellipse"; x: number; y: number; rx: number; ry: number }
  | { kind: "text"; x: number; y: number; text: string; size: number; bold: boolean; anchor: "start" | "middle" }
);
/** A finished drawing. Every output format is written from the same shapes. */
export interface Scene { title: string; x: number; y: number; width: number; height: number; background: string; shapes: Shape[] }

export const themes = {
  dark: { background: "#121419", panel: "#1b1f26", line: "#424a56", text: "#e8ecf2", muted: "#a9b4c2", group: "#365679" },
  light: { background: "#ffffff", panel: "#f5f7fa", line: "#8a95a5", text: "#161b22", muted: "#4b5665", group: "#9db8d8" },
} as const;
export type Theme = keyof typeof themes;

// Helvetica advance widths for the printable ASCII characters, in thousandths of the size.
const widths = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
/** A width that is never smaller than Helvetica's, so labels are not clipped. */
export function textWidth(text: string, size: number, bold = false) {
  let total = 0;
  for (const character of text) {
    const code = character.codePointAt(0)!;
    total += widths[code - 32] ?? (code < 0x1100 ? 700 : 1_000);
  }
  return total * size / 1_000 * (bold ? 1.09 : 1.02);
}
export function fitText(text: string, size: number, width: number, bold = false) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (textWidth(clean, size, bold) <= width) return clean;
  const characters = [...clean];
  while (characters.length && textWidth(`${characters.join("")}…`, size, bold) > width) characters.pop();
  return `${characters.join("").trimEnd()}…`;
}

export const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

/** Records building artwork as plain shapes at a position. */
export class Recorder implements Pen {
  private outline: Shape[] = [];
  private painted = false;
  constructor(private readonly shapes: Shape[], private readonly origin: Point) {}
  private begin(shape: Shape) {
    if (this.painted) this.outline = [];
    this.painted = false;
    this.outline.push(shape);
    return this;
  }
  private at(x: number, y: number) { return { x: x + this.origin.x, y: y + this.origin.y }; }
  poly(points: number[]) {
    return this.begin({ kind: "path", closed: true, points: Array.from({ length: Math.floor(points.length / 2) }, (_, index) => this.at(points[index * 2]!, points[index * 2 + 1]!)) });
  }
  rect(x: number, y: number, width: number, height: number) { return this.begin({ kind: "rect", ...this.at(x, y), width, height, radius: 0 }); }
  circle(x: number, y: number, radius: number) { return this.ellipse(x, y, radius, radius); }
  ellipse(x: number, y: number, rx: number, ry: number) { return this.begin({ kind: "ellipse", ...this.at(x, y), rx, ry }); }
  moveTo(x: number, y: number) { return this.begin({ kind: "path", closed: false, points: [this.at(x, y)] }); }
  lineTo(x: number, y: number) {
    const current = this.outline.at(-1);
    if (current?.kind === "path") current.points.push(this.at(x, y));
    return this;
  }
  private paint(style: Paint) {
    for (const shape of this.outline) this.shapes.push({ ...shape, ...style });
    this.painted = true;
    return this;
  }
  fill(style: number | { color: number; alpha?: number }) {
    return this.paint(typeof style === "number" ? { fill: hex(style) } : { fill: hex(style.color), fillOpacity: style.alpha ?? 1 });
  }
  stroke({ color, width = 1, alpha = 1 }: { color: number; width?: number; alpha?: number }) { return this.paint({ stroke: hex(color), strokeWidth: width, strokeOpacity: alpha }); }
}

function box(shape: Shape): [number, number, number, number] {
  const pad = (shape.strokeWidth ?? 0) / 2;
  switch (shape.kind) {
    case "path": return [Math.min(...shape.points.map(({ x }) => x)) - pad, Math.min(...shape.points.map(({ y }) => y)) - pad, Math.max(...shape.points.map(({ x }) => x)) + pad, Math.max(...shape.points.map(({ y }) => y)) + pad];
    case "rect": return [shape.x - pad, shape.y - pad, shape.x + shape.width + pad, shape.y + shape.height + pad];
    case "ellipse": return [shape.x - shape.rx - pad, shape.y - shape.ry - pad, shape.x + shape.rx + pad, shape.y + shape.ry + pad];
    case "text": {
      const width = textWidth(shape.text, shape.size, shape.bold), left = shape.anchor === "middle" ? shape.x - width / 2 : shape.x;
      return [left, shape.y - shape.size, left + width, shape.y + shape.size * .3];
    }
  }
}
export function bounds(shapes: Shape[]) {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const shape of shapes) {
    const [a, b, c, d] = box(shape);
    left = Math.min(left, a); top = Math.min(top, b); right = Math.max(right, c); bottom = Math.max(bottom, d);
  }
  return Number.isFinite(left) ? { left, top, right, bottom } : { left: 0, top: 0, right: 0, bottom: 0 };
}

const xml = (text: string) => text.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "\ufffd").replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
const round = (value: number) => String(Math.round(value * 100) / 100);

/** Plain SVG without scripts, links, images or web fonts. */
export function sceneSvg(scene: Scene): string {
  const paint = (shape: Paint) => [
    `fill="${shape.fill ?? "none"}"`, shape.fillOpacity !== undefined && shape.fillOpacity !== 1 && `fill-opacity="${shape.fillOpacity}"`,
    shape.stroke && `stroke="${shape.stroke}" stroke-width="${round(shape.strokeWidth ?? 1)}" stroke-linejoin="round"`,
    shape.stroke && shape.strokeOpacity !== undefined && shape.strokeOpacity !== 1 && `stroke-opacity="${shape.strokeOpacity}"`, shape.dash && `stroke-dasharray="${shape.dash.join(" ")}"`,
  ].filter(Boolean).join(" ");
  const lines = scene.shapes.map((shape) => {
    switch (shape.kind) {
      case "path": return `<path d="${shape.points.map(({ x, y }, index) => `${index ? "L" : "M"}${round(x)} ${round(y)}`).join("")}${shape.closed ? "Z" : ""}" ${paint(shape)}/>`;
      case "rect": return `<rect x="${round(shape.x)}" y="${round(shape.y)}" width="${round(shape.width)}" height="${round(shape.height)}"${shape.radius ? ` rx="${shape.radius}"` : ""} ${paint(shape)}/>`;
      case "ellipse": return `<ellipse cx="${round(shape.x)}" cy="${round(shape.y)}" rx="${round(shape.rx)}" ry="${round(shape.ry)}" ${paint(shape)}/>`;
      case "text": return `<text x="${round(shape.x)}" y="${round(shape.y)}" font-size="${shape.size}"${shape.bold ? ' font-weight="bold"' : ""}${shape.anchor === "middle" ? ' text-anchor="middle"' : ""} ${paint(shape)}>${xml(shape.text)}</text>`;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${round(scene.width)}" height="${round(scene.height)}" viewBox="${[scene.x, scene.y, scene.width, scene.height].map(round).join(" ")}" role="img" font-family="Helvetica, Arial, sans-serif">
<title>${xml(scene.title)}</title>
<rect x="${round(scene.x)}" y="${round(scene.y)}" width="${round(scene.width)}" height="${round(scene.height)}" fill="${scene.background}"/>
${lines.join("\n")}
</svg>
`;
}
