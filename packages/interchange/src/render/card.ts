import type { Point } from "./geometry.js";
import { hex, themes } from "./scene.js";
import type { Scene, Shape, Theme } from "./scene.js";
import { skinBounds, skinShapes } from "./skin-art.js";
import type { Skin } from "./skins.js";

/** Every diagram card has the same outer size, so lines and saved positions do not depend on its look. */
export const cardSize = { width: 184, height: 70 };
/** Where the picture and the text of a card go. */
export const cardLayout = { art: { x: 9, y: 6, width: 56, height: 58 }, text: 72, textWidth: 100 };

const { width: W, height: H } = cardSize;
const arc = (x: number, y: number, rx: number, ry: number, from: number, to: number, steps = 12): Point[] =>
  Array.from({ length: steps + 1 }, (_, index) => { const angle = (from + (to - from) * index / steps) * Math.PI / 180; return { x: x + Math.cos(angle) * rx, y: y + Math.sin(angle) * ry }; });
const round = (x: number, y: number, width: number, height: number, r: number): Point[] => [
  ...arc(x + r, y + r, r, r, 180, 270, 5), ...arc(x + width - r, y + r, r, r, 270, 360, 5), ...arc(x + width - r, y + height - r, r, r, 0, 90, 5), ...arc(x + r, y + height - r, r, r, 90, 180, 5)];
const at = (...points: [number, number][]): Point[] => points.map(([x, y]) => ({ x, y }));

/** The outline of a card tells the kind of component before any text is read. */
export function cardFrame(category: string, color: number, theme: Theme): Shape[] {
  const { panel } = themes[theme], accent = hex(color);
  const body = (points: Point[]): Shape[] => [{ kind: "path", closed: true, points, fill: panel }, { kind: "path", closed: true, points, fill: accent, fillOpacity: .09, stroke: accent, strokeWidth: 1.5 }];
  const line = (points: Point[], strokeWidth = 1.2, strokeOpacity = .75): Shape => ({ kind: "path", closed: false, points, stroke: accent, strokeWidth, strokeOpacity });
  const tint = (points: Point[], fillOpacity: number): Shape => ({ kind: "path", closed: true, points, fill: accent, fillOpacity });
  const dot = (x: number, y: number, r = 2, fillOpacity = .9): Shape => ({ kind: "ellipse", x, y, rx: r, ry: r, fill: accent, fillOpacity });
  const plain = round(.8, .8, W - 1.6, H - 1.6, 9);
  switch (category) {
    // A browser window.
    case "Clients": return [...body(plain), tint([...arc(9.8, 9.8, 9, 9, 180, 270, 5), ...arc(W - 9.8, 9.8, 9, 9, 270, 360, 5), ...at([W - .8, 11], [.8, 11])], .28), ...[W - 26, W - 18, W - 10].map((x) => dot(x, 6, 1.9))];
    // A server with a light bar.
    case "Compute": return [...body(plain), tint(round(W - 11, 12, 4, 46, 2), .22), ...[17, 27, 37].map((y, index) => tint(round(W - 11, y, 4, 6, 2), index ? .55 : 1))];
    // A sign that points both ways.
    case "Routing": return body(at([12, .8], [W - 12, .8], [W - .8, H / 2], [W - 12, H - .8], [12, H - .8], [.8, H / 2]));
    // A cylinder.
    case "Data": return [...body([...arc(W / 2, 8, W / 2 - .8, 7.2, 180, 360, 24), ...arc(W / 2, H - 8, W / 2 - .8, 7.2, 0, 180, 24)]), line(arc(W / 2, 8, W / 2 - .8, 7.2, 180, 0, 24))];
    // A pipe that carries messages.
    case "Messaging": return [...body([...arc(12, H / 2, 11.2, H / 2 - .8, 90, 270, 16), ...arc(W - 12, H / 2, 11.2, H / 2 - .8, -90, 90, 16)]), line(arc(W - 12, H / 2, 11.2, H / 2 - .8, 90, 270, 16)), ...[22, H / 2, H - 22].map((y) => dot(W - 13, y, 2.1))];
    // A folder.
    case "Storage": return [...body([...arc(8, 8.8, 7.2, 8, 180, 270, 5), ...at([56, .8], [64, 9]), ...arc(W - 9.8, 18, 9, 9, 270, 360, 5), ...arc(W - 9.8, H - 9.8, 9, 9, 0, 90, 5), ...arc(9.8, H - 9.8, 9, 9, 90, 180, 5)]), line(at([64, 9], [W - 12, 9]), 1.2, .4)];
    // A platform that other things stand on.
    case "Platform": return [...body(round(.8, .8, W - 1.6, H - 8, 7)), tint(round(8, H - 6.4, W - 16, 5.4, 2.4), .55), tint(round(.8, .8, W - 1.6, 5, 2.4), .3)];
    // Cut corners, like a badge.
    case "Security": return [...body(at([13, .8], [W - 13, .8], [W - .8, 13], [W - .8, H - 13], [W - 13, H - .8], [13, H - .8], [.8, H - 13], [.8, 13])), line(at([15.5, 4.6], [W - 15.5, 4.6]), 1, .4), line(at([15.5, H - 4.6], [W - 15.5, H - 4.6]), 1, .4)];
    // A stage that hands over to the next one.
    case "Delivery": return [...body(at([.8, .8], [W - 13, .8], [W - .8, H / 2], [W - 13, H - .8], [.8, H - .8])), line(at([W - 20, 8], [W - 10.5, H / 2], [W - 20, H - 8]), 1.6, .5)];
    // A chip.
    case "Data & AI": return [...[17, 29, 41, 53].flatMap((y) => [line(at([.6, y], [5, y]), 2.4, .8), line(at([W - 5, y], [W - .6, y]), 2.4, .8)]), ...body(round(4.6, .8, W - 9.2, H - 1.6, 5))];
    // A chart runs along the lower edge.
    case "Observability": { const wave = at([72, 59], [84, 59], [91, 52], [99, 63], [108, 55], [118, 59], [134, 59], [141, 50], [149, 62], [156, 59], [172, 59]); return [...body(plain), line(wave, 1.5, .7)]; }
    // A dashed inner line, because the inside is not described here.
    default: return [...body(plain), { ...line([...round(4.4, 4.4, W - 8.8, H - 8.8, 6.5), { x: 4.4, y: 10.9 }], 1, .5), dash: [5, 4] }];
  }
}

/** Shapes of a component picture that fits in a box. */
export function skinInside(skin: Skin, box: { x: number; y: number; width: number; height: number }, rotation = 0): Shape[] {
  const size = skinBounds(skin), width = size.right - size.left, height = size.bottom - size.top, scale = Math.min(box.width / width, box.height / height);
  return skinShapes(skin, { x: box.x + box.width / 2 - (size.left + size.right) / 2 * scale, y: box.y + box.height / 2 - (size.top + size.bottom) / 2 * scale }, scale, rotation);
}
/** A component picture on its own, without a background. */
export const skinScene = (skin: Skin, size: number): Scene => ({ title: "", x: 0, y: 0, width: size, height: size, background: "none", shapes: skinInside(skin, { x: 1, y: 1, width: size - 2, height: size - 2 }) });
export const cardScene = (category: string, color: number, theme: Theme): Scene => ({ title: "", x: 0, y: 0, width: W, height: H, background: "none", shapes: cardFrame(category, color, theme) });
