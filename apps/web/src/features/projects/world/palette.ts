import type { Theme } from "../../../lib/theme.js";
import type { Tone } from "../../simulation/playback/model.js";
import type { CanvasMark } from "../canvas-overlay.js";

/** The colors of the 3D world. A canvas cannot read the page's color tokens, so they are repeated here. */
const dark = {
  accent: 0x5eead4, hover: 0x9fd8ff, boundary: 0xffe6a1, background: 0x121419,
  /** Light from below, and how strong the shadows are. */
  bounce: 0x39404e, shadow: .7,
  slab: 0x272d37, grid: 0x7c8899, gridOpacity: .34, farGrid: 0x5a6473, farGridOpacity: .22, groupFill: 0x6fa3dc, groupLine: 0x8fbdf0,
  /** Toward what a selected line is brightened, and a line's name is tinted. */
  emphasis: 0xffffff,
  label: 0x171b22, labelLine: 0x4a5462, text: 0xeef2f7, muted: 0xa9b4c2, idle: 0x9aa5b5,
  groupLabel: 0x22364f, groupText: 0xd5e7fb, wire: 0x9fffe9, mark: 0x12151b,
  gizmo: 0x1a1e26, gizmoEnd: 0x262c36, gizmoText: 0x12151b, x: 0xff7a85, y: 0x8ddb6e, z: 0x6fa8ff,
  mapBack: 0x101318, mapSlab: 0x222833, mapLine: 0x56657a, mapStrong: 0xffffff, mapView: 0x5eead4, mapViewLine: 0x7fd8ca,
  links: {} as Record<number, number>,
  tones: { call: 0x5eead4, reply: 0x93c5fd, retry: 0xfbbf77, wait: 0xfbbf77, fail: 0xfca5a5, done: 0x62d99b } as Record<Tone, number>,
  marks: { error: 0xfca5a5, warning: 0xfbbf77, info: 0x93c5fd, focus: 0x5eead4 } as Record<Exclude<CanvasMark, "dimmed">, number>,
};
export type WorldPalette = typeof dark;

const light: WorldPalette = {
  accent: 0x0f766e, hover: 0x1b6598, boundary: 0x7d5a00, background: 0xf4f6f9,
  bounce: 0x9aa3b2, shadow: .35,
  slab: 0xc4ccd8, grid: 0x6d7a8e, gridOpacity: .35, farGrid: 0x9aa6b8, farGridOpacity: .35, groupFill: 0x3b78c2, groupLine: 0x3b78c2,
  emphasis: 0x000000,
  label: 0xffffff, labelLine: 0xbac2ce, text: 0x171b22, muted: 0x545e6d, idle: 0x687182,
  groupLabel: 0xe4eefb, groupText: 0x1c3a5e, wire: 0x0d8c7c, mark: 0xffffff,
  gizmo: 0xffffff, gizmoEnd: 0xffffff, gizmoText: 0xffffff, x: 0xc9303f, y: 0x33801c, z: 0x2563c9,
  mapBack: 0xeef0f4, mapSlab: 0xd8dee7, mapLine: 0x7c899c, mapStrong: 0x111827, mapView: 0x0f766e, mapViewLine: 0x0f766e,
  // The shared colors of connections are made for a dark page.
  links: { 0x60a5fa: 0x2563c9, 0xb6a3ff: 0x6d48c9, 0x5eead4: 0x0f766e, 0xfbbf77: 0x9c510a },
  tones: { call: 0x0f766e, reply: 0x1d5fc4, retry: 0x9c510a, wait: 0x9c510a, fail: 0xbd2c2c, done: 0x157347 },
  marks: { error: 0xbd2c2c, warning: 0x9c510a, info: 0x1d5fc4, focus: 0x0f766e },
};

export const worldPalette = (theme: Theme): WorldPalette => theme === "light" ? light : dark;
