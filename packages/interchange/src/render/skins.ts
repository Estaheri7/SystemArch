/**
 * How every component looks. A skin is a short list of solid parts, so the 3D world, the diagram cards,
 * the catalog pictures and the exports are all drawn from the same shape.
 *
 * One tile is one unit wide. Parts stand on y = 0, and the default camera sees the +x and +z sides.
 */
export type Tint = "body" | "trim" | "accent" | "second" | "dark" | "metal" | "paper" | "glow" | "lamp" | "ghost" | "plinth";
export interface Part {
  kind: "box" | "tube" | "ball" | "ring";
  tint: Tint;
  /** Center of the lower side. */
  at: readonly [number, number, number];
  /** Full width, height and depth, before `turn`. */
  size: readonly [number, number, number];
  axis?: "x" | "y" | "z";
  /** Tubes: size of the far end compared with the near end. */
  taper?: number;
  sides?: number;
  /** Degrees around the vertical axis. */
  turn?: number;
}
export type SkinColors = Record<Tint, number>;
export interface Skin { id: string; accent: number; colors: SkinColors; parts: readonly Part[]; height: number }

const mix = (a: number, b: number, share: number) => [16, 8, 0].reduce((color, shift) => {
  const from = a >> shift & 255, to = b >> shift & 255;
  return color | Math.round(from + (to - from) * share) << shift;
}, 0);
function shades(accent: number, second = mix(accent, 0xffffff, .55)): SkinColors {
  return {
    accent, second, body: mix(0x566274, accent, .24), trim: mix(0x8e9bb0, accent, .22), dark: mix(0x161c26, accent, .07), metal: 0xa3afc0, paper: 0xe9eef5,
    glow: mix(accent, 0xffffff, .22), lamp: 0xffdc9c, ghost: mix(accent, 0xffffff, .4), plinth: 0x333b48,
  };
}

const ground = .1;
const box = (tint: Tint, width: number, height: number, depth: number, x = 0, y = 0, z = 0, turn?: number): Part =>
  ({ kind: "box", tint, at: [x, ground + y, z], size: [width, height, depth], ...(turn && { turn }) });
const tube = (tint: Tint, wide: number, height: number, x = 0, y = 0, z = 0, more: Pick<Part, "taper" | "sides"> = {}): Part =>
  ({ kind: "tube", tint, at: [x, ground + y, z], size: [wide, height, wide], ...more });
/** A lying tube. `y` is the height of its lower side. */
const pipe = (tint: Tint, axis: "x" | "z", wide: number, length: number, x = 0, y = 0, z = 0, more: Pick<Part, "taper" | "sides" | "turn"> = {}): Part =>
  ({ kind: "tube", tint, axis, at: [x, ground + y, z], size: axis === "x" ? [length, wide, wide] : [wide, wide, length], ...more });
const ball = (tint: Tint, wide: number, x = 0, y = 0, z = 0, height = wide): Part => ({ kind: "ball", tint, at: [x, ground + y, z], size: [wide, height, wide] });
const ring = (tint: Tint, axis: "x" | "y" | "z", wide: number, thick: number, x = 0, y = 0, z = 0, sides?: number): Part =>
  ({ kind: "ring", tint, axis, at: [x, ground + y, z], size: axis === "y" ? [wide, thick, wide] : axis === "z" ? [wide, wide, thick] : [thick, wide, wide], ...(sides && { sides }) });

const times = (count: number, make: (index: number) => Part | Part[]) => Array.from({ length: count }, (_, index) => make(index)).flat();
const circle = (count: number, radius: number, make: (x: number, z: number, index: number) => Part | Part[], start = 0) =>
  times(count, (index) => { const angle = (start + index / count) * Math.PI * 2; return make(Math.cos(angle) * radius, Math.sin(angle) * radius, index); });

/** An upright screen that faces +z. */
const screen = (width: number, height: number, y: number, z = 0): Part[] => [box("trim", width, height, .07, 0, y, z), box("dark", width - .06, height - .06, .012, 0, y + .03, z + .041)];
/** Stacked disks of a database. */
const drum = (wide: number, disks: number, disk: number, x = 0, z = 0): Part[] => times(disks, (index) => [
  tube("body", wide, disk - .035, x, index * disk, z), tube("glow", wide * .94, .035, x, (index + 1) * disk - .035, z)]).slice(0, -1).concat(tube("trim", wide, .035, x, disks * disk - .035, z), tube("accent", wide * .6, .014, x, disks * disk, z));
/** Slots with a status light, on the +z side. */
const slots = (count: number, width: number, z: number, y = .05, step = .14): Part[] => times(count, (index) => [
  box("dark", width, step * .62, .014, 0, y + index * step, z), box("glow", .05, .03, .02, width / 2 - .06, y + index * step + step * .2, z + .01), box("metal", width * .5, .012, .02, -width * .13, y + index * step + step * .28, z + .01)]);
/** Lit windows on both visible sides of a block. */
const windows = (width: number, depth: number, y: number, rows: number, step = .13, tint: Tint = "lamp"): Part[] => times(rows, (row) => [
  ...times(3, (index) => box(tint, width * .2, .055, .014, (index - 1) * width * .29, y + row * step, depth / 2 + .007)),
  ...times(3, (index) => box(tint, .014, .055, depth * .2, width / 2 + .007, y + row * step, (index - 1) * depth * .29))]);
const gear = (tint: Tint, wide: number, height: number, x: number, y: number, z: number): Part[] => [
  ...times(4, (index) => box(tint, wide * 1.28, height * .8, wide * .24, x, y + height * .1, z, index * 45 + 1)), tube(tint, wide, height, x, y, z), tube("dark", wide * .38, .012, x, y + height, z)];
const collar = (x: number, y: number, z = 0): Part => pipe("accent", "x", .25, .06, x, y - .025, z);
const bucket = (x: number, z: number, wide: number, height: number): Part[] => [
  tube("body", wide * .74, height, x, 0, z, { taper: 1.34 }), tube("accent", wide * .9, .04, x, height * .42, z), ring("trim", "y", wide * 1.06, .06, x, height - .02, z), tube("dark", wide * .88, .012, x, height, z)];
const slab = (tint: Tint, width: number, y: number, turn = 0): Part => box(tint, width, .13, width, 0, y, 0, turn);
const cloud = (tint: Tint, y: number): Part[] => [ball(tint, .4, -.2, y, 0, .32), ball(tint, .5, .02, y, -.02, .46), ball(tint, .38, .24, y, .02, .3), box(tint, .5, .12, .3, 0, y, 0)];
const person = (x: number, z: number): Part[] => [tube("accent", .36, .4, x, 0, z, { taper: .5 }), ball("paper", .25, x, .4, z)];

type Shape = "square" | "round" | "hex";
interface Look { accent: number; plinth: Shape; fallback: string }
/** The color and the ground plate tell the category, also from far away. */
export const looks: Record<string, Look> = {
  Clients: { accent: 0x6cc4ff, plinth: "square", fallback: "web-client" },
  Routing: { accent: 0xb59bff, plinth: "hex", fallback: "reverse-proxy" },
  Compute: { accent: 0x4fe0c8, plinth: "square", fallback: "service" },
  Data: { accent: 0x5a98ff, plinth: "round", fallback: "relational-db" },
  Messaging: { accent: 0xffb35c, plinth: "square", fallback: "queue" },
  Storage: { accent: 0x9be07d, plinth: "round", fallback: "object-store" },
  Platform: { accent: 0x8fb8e6, plinth: "square", fallback: "deployment-node" },
  Security: { accent: 0xff8a8a, plinth: "hex", fallback: "vault" },
  Delivery: { accent: 0xf59ac8, plinth: "square", fallback: "ci-pipeline" },
  "Data & AI": { accent: 0xcb8cff, plinth: "hex", fallback: "model-inference" },
  Observability: { accent: 0xffe066, plinth: "round", fallback: "monitor" },
  Structure: { accent: 0xa9b8d0, plinth: "square", fallback: "external-system" },
};

/** Built-in components: category, parts, and a color of their own where that helps to tell them apart. */
const designs: Record<string, [category: string, parts: () => Part[], accent?: number, second?: number]> = {
  // Clients
  actor: ["Clients", () => [tube("body", .56, .05), ...person(0, 0).map((part) => ({ ...part, at: [part.at[0], part.at[1] + .05, part.at[2]] as const })), ring("glow", "y", .62, .03, 0, .02)]],
  "web-client": ["Clients", () => [box("trim", .3, .03, .24, 0, 0, -.12), box("metal", .06, .16, .06, 0, .03, -.12), ...screen(.76, .52, .17, -.1), box("accent", .7, .06, .014, 0, .6, -.052),
    ...times(3, (index) => box("paper", .025, .025, .016, -.31 + index * .05, .617, -.044)), box("glow", .28, .24, .014, -.17, .28, -.052), ...times(3, (index) => box("paper", .28, .03, .014, .17, .3 + index * .09, -.052)), box("body", .52, .03, .17, 0, 0, .24)]],
  "mobile-client": ["Clients", () => [box("trim", .34, .04, .28), box("body", .42, .8, .08, 0, .04, 0), box("dark", .37, .72, .012, 0, .08, .046), ...times(9, (index) => box(index % 4 ? "accent" : "lamp", .08, .08, .014, (index % 3 - 1) * .115, .3 + Math.floor(index / 3) * .125, .052)), box("paper", .14, .02, .014, 0, .12, .052), box("glow", .33, .05, .014, 0, .71, .052)]],
  "cli-client": ["Clients", () => [box("body", .76, .5, .34, 0, .06, -.06), box("trim", .5, .06, .3, 0, 0, -.06), box("dark", .66, .4, .014, 0, .11, .117), box("glow", .05, .05, .014, -.26, .38, .128), box("glow", .05, .05, .014, -.21, .34, .128), box("glow", .05, .05, .014, -.26, .3, .128),
    box("paper", .2, .035, .014, -.02, .3, .128), box("accent", .32, .025, .014, -.12, .21, .128), box("accent", .22, .025, .014, -.17, .16, .128), box("trim", .62, .04, .18, 0, 0, .28)]],
  // Routing
  "api-gateway": ["Routing", () => [box("body", .17, .62, .32, -.29), box("body", .17, .62, .32, .29), box("trim", .82, .14, .38, 0, .62), box("ghost", .4, .6, .05), box("glow", .5, .035, .02, 0, .67, .2), box("accent", .1, .12, .02, -.29, .3, .17), box("accent", .1, .12, .02, .29, .3, .17), ball("lamp", .1, -.29, .76, 0), ball("lamp", .1, .29, .76, 0)]],
  "reverse-proxy": ["Routing", () => [pipe("metal", "x", .2, .86, 0, .2), box("body", .42, .54, .46), box("trim", .46, .05, .5, 0, .54), collar(-.3, .2), collar(.3, .2), box("glow", .26, .05, .014, -.03, .25, .237), box("glow", .05, .15, .014, .08, .2, .237)]],
  "load-balancer": ["Routing", () => [box("body", .3, .52, .24, 0, 0, -.22), box("trim", .34, .05, .28, 0, .52, -.22), ...slots(3, .22, -.093), ...[-.29, 0, .29].flatMap((x) => [box("glow", .035, .02, .24, x, 0, .02), box("body", .21, .26, .21, x, 0, .24), box("accent", .21, .035, .21, x, .26, .24), box("lamp", .1, .03, .014, x, .12, .352)]), box("glow", .61, .02, .035, 0, 0, -.08)]],
  nginx: ["Routing", () => [tube("body", .66, .34, 0, 0, 0, { sides: 6 }), tube("glow", .6, .04, 0, .34, 0, { sides: 6 }), tube("body", .56, .22, 0, .38, 0, { sides: 6 }), tube("trim", .6, .04, 0, .6, 0, { sides: 6 }), box("paper", .06, .2, .06, -.12, .64), box("paper", .06, .2, .06, .12, .64), box("paper", .3, .05, .06, 0, .71, 0, 28)], 0x5fd17f],
  haproxy: ["Routing", () => [...[-.24, 0, .24].flatMap((z) => [pipe("metal", "x", .13, .4, -.24, .14, z), pipe("accent", "x", .17, .05, -.4, .12, z)]), box("body", .3, .44, .7, .04), box("trim", .34, .05, .74, .04, .44), pipe("metal", "x", .22, .24, .3, .1), collar(.38, .1), ...[-.24, 0, .24].map((z) => ball("glow", .09, .04, .49, z))], 0x6fa8ff],
  envoy: ["Routing", () => [pipe("metal", "x", .13, .86, 0, .24), pipe("metal", "z", .13, .86, 0, .24), tube("body", .36, .14), ball("accent", .46, 0, .1), ring("paper", "y", .54, .05, 0, .3), ...[[-.38, 0], [.38, 0], [0, -.38], [0, .38]].map(([x, z]) => box("trim", .16, .22, .16, x, .19, z))], 0xe08bff],
  traefik: ["Routing", () => [ring("body", "y", .8, .1), ring("glow", "y", .8, .03, 0, .09), tube("trim", .3, .18), tube("accent", .22, .32, 0, .18, 0, { taper: .5 }), ball("lamp", .16, 0, .48), ...circle(4, .4, (x, z, index) => box(index % 2 ? "accent" : "second", .14, .1, .1, x, .1, z, index * 90))], 0x4cc9e8, 0xffb35c],
  kong: ["Routing", () => [box("body", .82, .18, .7), box("body", .62, .2, .54, 0, .18), box("body", .42, .2, .38, 0, .38), box("accent", .82, .025, .7, 0, .18), box("accent", .62, .025, .54, 0, .38), box("trim", .46, .05, .42, 0, .58), box("dark", .2, .26, .014, 0, 0, .358), box("glow", .14, .2, .014, 0, 0, .368), ball("lamp", .12, 0, .63)], 0x7fd4a8],
  dns: ["Routing", () => [tube("body", .4, .12), tube("metal", .08, .1, 0, .12), ball("accent", .52, 0, .2), ring("paper", "y", .55, .025, 0, .45), ring("paper", "z", .55, .025, 0, .19), ring("paper", "x", .55, .025, 0, .19), box("trim", .3, .1, .05, .27, .06, .3), box("trim", .3, .1, .05, -.27, .06, .3), box("glow", .2, .02, .014, .27, .1, .33), box("glow", .2, .02, .014, -.27, .1, .33)]],
  cdn: ["Routing", () => [ball("second", .42, 0, .08), ring("glow", "y", .58, .03, 0, .27), ...[[-.3, -.3], [.3, -.3], [-.3, .3], [.3, .3]].flatMap(([x, z]) => [box("trim", .16, .24, .16, x, 0, z), box("accent", .16, .04, .16, x, .24, z), box("glow", .02, .02, .4, x! * .55, .02, z! * .55, x! * z! > 0 ? 45 : -45)]), ball("lamp", .1, 0, .5)], 0xff9f5f],
  // Compute
  service: ["Compute", () => [box("body", .5, .82, .5), ...slots(5, .4, .257, .05, .15), box("dark", .014, .6, .3, .257, .11), ...times(4, (index) => box("accent", .02, .02, .22, .262, .2 + index * .13)), box("trim", .54, .05, .54, 0, .82), box("metal", .2, .05, .2, -.08, .87, -.06)]],
  worker: ["Compute", () => [box("body", .72, .32, .56), box("trim", .76, .05, .6, 0, .32), ...windows(.72, .56, .13, 1, .1, "glow"), ...gear("accent", .3, .12, -.1, .37, 0), ...gear("metal", .19, .09, .21, .37, .1), pipe("dark", "z", .1, .12, .27, .06, .3)]],
  "batch-job": ["Compute", () => [...[-.32, .32].flatMap((x) => [-.24, .24].map((z) => box("metal", .04, .7, .04, x, 0, z))), ...times(3, (index) => [box("body", .7, .05, .54, 0, .08 + index * .22), box(index === 2 ? "glow" : "paper", .26, .08, .34, -.15, .13 + index * .22), box("accent", .22, .08, .34, .15, .13 + index * .22)])]],
  function: ["Compute", () => [tube("body", .7, .16, 0, 0, 0, { sides: 6 }), tube("trim", .6, .04, 0, .16, 0, { sides: 6 }), box("glow", .15, .26, .09, .06, .5, 0), box("glow", .32, .09, .09, 0, .43, 0), box("glow", .15, .24, .09, -.07, .2, 0), ring("ghost", "y", .52, .03, 0, .44)], 0xffd45e],
  "node-service": ["Compute", () => times(3, (index) => [tube(index === 1 ? "accent" : "body", .62 - index * .08, .2, 0, index * .24, 0, { sides: 6 }), tube("glow", .54 - index * .08, .04, 0, .2 + index * .24, 0, { sides: 6 })]).concat(tube("trim", .4, .05, 0, .72, 0, { sides: 6 })), 0x86d46b],
  "python-service": ["Compute", () => [box("accent", .36, .52, .36, -.17, 0, -.12), box("accent", .4, .2, .3, .13, .32, -.15), box("second", .36, .5, .36, .17, 0, .12), box("second", .4, .2, .3, -.13, 0, .2), box("paper", .06, .06, .014, -.27, .42, .067), box("dark", .06, .06, .014, .28, .38, .307), box("trim", .3, .04, .3, -.17, .52, -.12)], 0x5b9bd8, 0xffd45e],
  "jvm-service": ["Compute", () => [tube("trim", .66, .05), tube("body", .44, .44, 0, .05, 0, { taper: 1.14 }), tube("accent", .485, .06, 0, .3), ring("body", "z", .28, .06, .29, .14, 0), tube("dark", .44, .012, 0, .49), ...[[-.08, .56], [.02, .66], [-.05, .77]].map(([x, y], index) => ball("paper", .1 - index * .015, x, y, 0))], 0xff9364],
  "container-workload": ["Compute", () => [box("body", .84, .32, .42), ...times(7, (index) => box("accent", .035, .25, .02, -.36 + index * .12, .035, .217)), box("trim", .014, .26, .16, .427, .03, .1), box("trim", .014, .26, .16, .427, .03, -.1), box("second", .56, .28, .42, -.12, .33), ...times(4, (index) => box("body", .035, .21, .02, -.3 + index * .12, .365, .217)), box("metal", .02, .2, .02, .167, .37, .07)], 0x5fb8f5, 0xffb35c],
  "scheduled-function": ["Compute", () => [tube("body", .6, .1, 0, 0, 0, { sides: 6 }), pipe("body", "z", .62, .16, 0, .12), pipe("accent", "z", .56, .02, 0, .15, .085), pipe("paper", "z", .5, .02, 0, .18, .1), box("dark", .03, .19, .014, 0, .43, .12), box("dark", .15, .03, .014, .07, .42, .12), ...[[0, .22], [0, .62], [-.21, .42], [.21, .42]].map(([x, y]) => box("accent", .03, .03, .014, x, y, .115)), ball("lamp", .08, -.18, .72), ball("lamp", .08, .18, .72)]],
  "celery-worker": ["Compute", () => [box("body", .86, .1, .34, 0, .08, .1), box("dark", .82, .02, .28, 0, .18, .1), ...[-.3, 0, .3].map((x, index) => box(index === 1 ? "glow" : "accent", .16, .14, .16, x, .2, .1)), box("trim", .1, .52, .12, -.3, 0, -.24), box("trim", .1, .52, .12, .3, 0, -.24), box("body", .72, .16, .22, 0, .5, -.2), ...gear("metal", .22, .09, 0, .66, -.2), ...[-.34, .34].map((x) => box("metal", .06, .08, .3, x, 0, .1))], 0x9ed36a],
  // Data
  "relational-db": ["Data", () => drum(.62, 3, .24)],
  "nosql-db": ["Data", () => [...drum(.38, 3, .17, 0, -.2), ...drum(.38, 2, .17, -.23, .17), ...drum(.38, 2, .17, .23, .17)]],
  cache: ["Data", () => [...[-.22, 0, .22].flatMap((at) => [box("metal", .8, .05, .07, 0, .06, at), box("metal", .07, .05, .8, at, .06, 0)]), box("dark", .66, .16, .66, 0, .04), box("accent", .4, .06, .4, 0, .2), box("glow", .26, .05, .26, 0, .26), box("lamp", .1, .04, .1, 0, .31)], 0x4fd6ff],
  search: ["Data", () => [tube("body", .62, .16), ...times(3, (index) => box("paper", .34, .02, .05, 0, .16, -.12 + index * .1)), box("accent", .42, .06, .09, .27, .3, .27, 45), ring("accent", "y", .46, .07, -.05, .3, -.05), tube("ghost", .38, .03, -.05, .32, -.05)], 0x6ce0d2],
  postgresql: ["Data", () => [...drum(.58, 4, .18), box("trim", .16, .4, .2, -.31, .08), box("trim", .16, .4, .2, .31, .08), pipe("paper", "z", .07, .2, -.1, .1, .34), pipe("paper", "z", .07, .2, .1, .1, .34)], 0x6f9fdc],
  mysql: ["Data", () => [...drum(.6, 3, .19), ring("second", "z", .36, .07, 0, .57)], 0x4aa3c7, 0xffab4d],
  mariadb: ["Data", () => [...drum(.6, 2, .22), tube("accent", .5, .3, 0, .46, 0, { taper: .15 }), ring("paper", "y", .34, .03, 0, .58)], 0xc79a6b],
  sqlite: ["Data", () => [box("paper", .5, .74, .08, -.1, 0, -.1), box("accent", .5, .1, .014, -.1, .56, -.053), ...times(4, (index) => box("body", .36, .03, .014, -.1, .12 + index * .1, -.053)), ...drum(.32, 2, .16, .2, .2)], 0x63b4e8],
  mongodb: ["Data", () => [tube("trim", .5, .06), tube("body", .1, .14, 0, .06), tube("accent", .16, .34, 0, .18, 0, { taper: 3 }), tube("accent", .48, .36, 0, .52, 0, { taper: .02 }), box("glow", .02, .56, .02, .17, .24, .17)], 0x5fcb6b],
  cassandra: ["Data", () => [ring("glow", "y", .66, .03, 0, .04), ...circle(6, .3, (x, z) => [tube("body", .2, .22, x, 0, z), tube("accent", .2, .04, x, .22, z)]), ball("lamp", .14, 0, .04)], 0x7cc6d9],
  neo4j: ["Data", () => [...[[-.26, .16, .2, .24], [.28, .34, .02, .2], [-.02, .54, -.18, .26], [.12, .08, .28, .18]].flatMap(([x, y, z, wide], index) => [tube("metal", .035, y!, x, 0, z), ball(index === 2 ? "glow" : index ? "accent" : "second", wide!, x, y, z)]), box("trim", .56, .03, .03, 0, .33, .1, 18), box("trim", .44, .03, .03, .12, .52, -.06, 34), box("trim", .5, .03, .03, -.14, .5, .02, -58)], 0x5fd0a5, 0x6fa8ff],
  clickhouse: ["Data", () => [.44, .72, .56, .84, .34].flatMap((height, index) => [box(index === 4 ? "second" : "accent", .11, height, .5, -.32 + index * .16), box("paper", .11, .02, .5, -.32 + index * .16, height)]), 0xffd84d, 0xff7a6b],
  influxdb: ["Data", () => [box("body", .84, .12, .6), ...[.2, .34, .26, .5, .4, .62].flatMap((height, index) => [box("accent", .08, height, .12, -.34 + index * .135, .12, -.06), ball("glow", .1, -.34 + index * .135, .12 + height, -.06)]), box("dark", .7, .03, .014, 0, .04, .307)], 0x9f8cff],
  opensearch: ["Data", () => [...drum(.56, 2, .18), box("second", .34, .06, .08, .22, .52, .22, 45), ring("second", "y", .42, .07, -.04, .52, -.04), tube("ghost", .34, .03, -.04, .54, -.04), tube("metal", .06, .14, -.04, .37, -.04)], 0x4f8fd6, 0x7fe3ff],
  elasticsearch: ["Data", () => [pipe("accent", "x", .24, .72, 0, .02, .02), pipe("second", "x", .24, .8, 0, .28, .02), pipe("glow", "x", .24, .64, 0, .54, .02), ball("dark", .2, -.32, .3, .02)], 0xffc94d, 0x4fc9b8],
  qdrant: ["Data", () => [tube("ghost", .74, .74, 0, .04, 0, { sides: 6 }), tube("accent", .34, .5, 0, .04, 0, { sides: 6 }), ...circle(6, .37, (x, z) => [ball("glow", .09, x, .74, z), ball("trim", .09, x, 0, z)])], 0xff6f91],
  milvus: ["Data", () => [tube("body", .72, .1), ring("accent", "y", .7, .1, 0, .12), ball("paper", .4, 0, .12, 0, .3), ball("accent", .22, 0, .3, 0, .16), ...circle(8, .35, (x, z) => ball("glow", .07, x, .2, z))], 0x4fb4ff],
  chroma: ["Data", () => [tube("body", .74, .08), pipe("accent", "z", .44, .1, -.14, .08, -.12), pipe("second", "z", .44, .1, .12, .08, .04), pipe("lamp", "z", .3, .1, -.06, .08, .2)], 0xff7f6b, 0x5b9dff],
  redis: ["Data", () => [slab("accent", .64, 0), slab("body", .58, .13), slab("accent", .64, .19), slab("body", .58, .32), slab("accent", .64, .38), tube("paper", .16, .025, -.12, .51, .06), box("paper", .14, .025, .14, .13, .51, -.1, 45), box("glow", .24, .025, .05, .1, .51, .16)], 0xf0615c],
  memcached: ["Data", () => [...[-.26, 0, .26].flatMap((z) => [box("accent", .78, .42, .06, 0, .06, z), box("lamp", .7, .05, .064, 0, .02, z), ...times(4, (index) => box("dark", .13, .2, .014, -.27 + index * .18, .18, z + .037))]), box("body", .84, .05, .72)], 0x58c79a],
  // Messaging
  queue: ["Messaging", () => [box("body", .88, .06, .42), box("trim", .88, .22, .04, 0, .06, -.2), box("trim", .88, .12, .04, 0, .06, .2), ...times(4, (index) => [box(index === 3 ? "glow" : "accent", .15, .22, .28, -.31 + index * .205, .06), box("paper", .09, .02, .2, -.31 + index * .205, .28)])]],
  "event-stream": ["Messaging", () => times(5, (index) => [box(index % 2 ? "body" : "accent", .16, .16 + index * .11, .46, -.34 + index * .17), box("glow", .16, .025, .46, -.34 + index * .17, .16 + index * .11)])],
  rabbitmq: ["Messaging", () => [box("accent", .66, .42, .52), box("accent", .15, .34, .2, -.2, .42, -.08), box("accent", .15, .34, .2, .06, .42, -.08), box("paper", .07, .2, .014, -.2, .5, .027), box("paper", .07, .2, .014, .06, .5, .027), box("dark", .2, .14, .014, .18, .08, .267), box("lamp", .1, .08, .014, .18, .11, .278)], 0xff9142],
  kafka: ["Messaging", () => [tube("metal", .06, .72), ...[0, .26, .54].map((y) => ball("accent", .24, 0, y)), box("metal", .3, .035, .035, .15, .36, 0), box("metal", .035, .035, .3, 0, .36, .15), box("metal", .3, .035, .035, .15, .62, 0), ball("second", .18, .3, .29), ball("second", .18, 0, .29, .3), ball("glow", .18, .3, .55), ball("glow", .16, 0, .1, .3), box("metal", .035, .035, .3, 0, .16, .15)], 0xdfe7f2, 0xffb35c],
  nats: ["Messaging", () => [tube("body", .72, .12), box("accent", .4, .3, .4, 0, .12), tube("glow", .5, .05, 0, .42, 0, { sides: 4 }), ...[[-.36, 0, "x"], [.36, 0, "x"], [0, -.36, "z"], [0, .36, "z"]].flatMap(([x, z, axis]) => pipe("second", axis as "x" | "z", .14, .2, x as number, .2, z as number)), ball("lamp", .16, 0, .47)], 0x5cc27a, 0x5b9dff],
  pulsar: ["Messaging", () => [tube("glow", .05, .94, 0, 0), ball("accent", .4, 0, .27), ring("paper", "y", .66, .035, 0, .45), ring("second", "y", .82, .025, 0, .46), tube("body", .34, .08)], 0x7d9bff, 0xffb35c],
  "redis-streams": ["Messaging", () => [slab("accent", .5, 0), slab("body", .44, .13), slab("accent", .5, .19), pipe("metal", "x", .17, .88, 0, .38), ...[-.3, -.1, .1, .3].map((x) => pipe("glow", "x", .2, .05, x, .365)), box("trim", .1, .1, .2, 0, .32)], 0xf0615c],
  "event-bus": ["Messaging", () => [pipe("accent", "x", .2, .9, 0, .26), ...[-.3, 0, .3].flatMap((x, index) => { const z = index % 2 ? -.24 : .24; return [pipe("metal", "z", .09, .26, x, .32, z / 1.8), box("body", .2, .4, .2, x, 0, z * 1.2), box("glow", .2, .03, .2, x, .4, z * 1.2)]; }), pipe("trim", "x", .25, .05, -.42, .235), pipe("trim", "x", .25, .05, .42, .235)]],
  // Storage
  "object-store": ["Storage", () => [...bucket(0, 0, .64, .5), ball("accent", .22, -.12, .44, .05), box("glow", .18, .18, .18, .13, .44, -.05, 24), ball("lamp", .16, .02, .46, .17)]],
  minio: ["Storage", () => [...bucket(-.18, -.14, .42, .34), ...bucket(.2, -.1, .42, .34), ...bucket(0, .22, .42, .34), ball("lamp", .16, -.18, .34, -.14), ball("lamp", .16, .2, .34, -.1), ball("lamp", .16, 0, .34, .22)], 0xff7b8b],
  "s3-compatible": ["Storage", () => [...bucket(0, 0, .6, .4), ...times(3, (index) => box(index % 2 ? "glow" : "accent", .2, .2, .2, [-.12, .13, 0][index], [.36, .36, .56][index], [.05, -.03, .02][index], index * 20))], 0xc3e06b],
  filesystem: ["Storage", () => [box("body", .54, .84, .5), ...times(3, (index) => [box("trim", .46, .23, .02, 0, .04 + index * .27, .257), box("accent", .18, .035, .03, 0, .13 + index * .27, .275), box("paper", .14, .06, .014, 0, .19 + index * .27, .268)]), box("paper", .3, .1, .02, -.05, .84, -.1), box("accent", .26, .08, .02, .03, .84, .02)]],
  "blob-store": ["Storage", () => [tube("body", .8, .1), ring("trim", "y", .8, .06, 0, .08), ball("accent", .42, -.12, .1, -.06, .36), ball("second", .32, .2, .1, .04, .3), ball("glow", .26, -.04, .1, .24, .22)], 0x7fd9c0],
  volume: ["Storage", () => [box("body", .8, .16, .66), tube("metal", .56, .05, -.08, .16), tube("trim", .5, .02, -.08, .21), tube("accent", .16, .04, -.08, .23), box("glow", .34, .035, .05, .16, .24, .12, 40), tube("dark", .12, .1, .3, .16, .22), box("lamp", .08, .03, .014, .28, .06, .337)]],
  backup: ["Storage", () => [box("body", .84, .5, .24, 0, 0, -.04), ...[-.2, .2].flatMap((x) => [pipe("accent", "z", .32, .03, x, .12, .093), pipe("dark", "z", .1, .02, x, .23, .115), pipe("paper", "z", .2, .02, x, .18, .108)]), box("trim", .88, .05, .28, 0, .5, -.04), box("glow", .3, .03, .014, 0, .05, .088), ring("lamp", "y", .22, .035, 0, .55, -.04)]],
  // Platform
  "deployment-node": ["Platform", () => [box("body", .8, .1, .66), ...[-.2, .2].flatMap((x) => [box("body", .34, .6, .46, x, .1), box("trim", .37, .04, .5, x, .7), ...times(4, (index) => [box("dark", .28, .08, .014, x, .17 + index * .13, .237), box("glow", .04, .03, .02, x + .1, .195 + index * .13, .245)])])]],
  "linux-host": ["Platform", () => [...times(3, (index) => [box("body", .78, .17, .56, 0, index * .21), box("dark", .7, .1, .014, 0, .035 + index * .21, .287), box("glow", .05, .04, .02, .28, .065 + index * .21, .295), ...times(4, (hole) => box("metal", .06, .05, .016, -.27 + hole * .1, .06 + index * .21, .293)), box("trim", .7, .04, .5, 0, .17 + index * .21)]), box("dark", .22, .05, .3, -.12, .63), box("lamp", .12, .012, .05, -.12, .68)], 0xffc85c],
  "kubernetes-cluster": ["Platform", () => [tube("body", .84, .1, 0, 0, 0, { sides: 7 }), ring("accent", "y", .72, .09, 0, .16), ...times(7, (index) => box("trim", .3, .05, .045, Math.cos(index / 7 * Math.PI * 2) * .19, .18, Math.sin(index / 7 * Math.PI * 2) * .19, -index * 360 / 7)), tube("glow", .2, .16, 0, .12), ...circle(7, .36, (x, z) => box("paper", .1, .14, .1, x, .22, z))], 0x6b93ff],
  "kubernetes-pod": ["Platform", () => [tube("ghost", .82, .56, 0, .04, 0, { sides: 7 }), tube("body", .84, .06, 0, 0, 0, { sides: 7 }), box("accent", .24, .3, .24, -.15, .06, .04), box("second", .2, .24, .2, .15, .06, .1), box("trim", .2, .36, .2, .06, .06, -.18)], 0x6b93ff, 0xffb35c],
  "kubernetes-service": ["Platform", () => [tube("body", .44, .3, 0, 0, 0, { sides: 7 }), tube("glow", .4, .05, 0, .3, 0, { sides: 7 }), tube("trim", .3, .08, 0, .35, 0, { sides: 7 }), ...circle(3, .34, (x, z, index) => [box("metal", .24, .05, .05, x * .7, .1, z * .7, -index * 120 - 30), ball("accent", .2, x, .04, z)], 1 / 12)], 0x6b93ff],
  "serverless-runtime": ["Platform", () => [tube("body", .5, .06), ...cloud("paper", .34), box("glow", .09, .16, .07, .03, .2), box("glow", .18, .05, .07, 0, .18), box("glow", .09, .13, .07, -.04, .06)], 0xffd45e],
  "network-segment": ["Platform", () => [box("body", .86, .05, .86), ...[-.38, .38].flatMap((at) => [box("ghost", .8, .2, .03, 0, .05, at), box("ghost", .03, .2, .8, at, .05, 0)]), ...[[-.2, -.18], [.22, -.1], [0, .2]].map(([x, z]) => box("accent", .16, .16, .16, x, .05, z)), box("glow", .44, .02, .025, 0, .1, -.14, -11), box("glow", .4, .02, .025, .11, .1, .05, 53), box("glow", .42, .02, .025, -.1, .1, .01, -62)]],
  // Security
  "identity-provider": ["Security", () => [box("trim", .5, .06, .3), box("paper", .54, .74, .07, 0, .06), box("accent", .54, .14, .074, 0, .66), box("dark", .14, .03, .014, 0, .72, .04), ball("body", .15, -.11, .42, .035), tube("body", .22, .13, -.11, .28, .035, { taper: .6 }), ...times(3, (index) => box("body", [.16, .16, .1][index]!, .03, .014, [.14, .14, .11][index], .52 - index * .08, .042)), box("accent", .42, .05, .014, 0, .14, .042)]],
  "oidc-gateway": ["Security", () => [box("body", .16, .56, .28, -.3), box("body", .16, .56, .28, .3), box("trim", .8, .12, .34, 0, .56), box("ghost", .44, .54, .04), ring("lamp", "z", .2, .05, -.04, .28, .1), box("lamp", .2, .045, .045, .13, .355, .1), box("lamp", .04, .07, .045, .2, .3, .1), ball("glow", .1, 0, .68)]],
  vault: ["Security", () => [box("body", .72, .72, .56, 0, .05), ...[-.27, .27].flatMap((x) => [-.2, .2].map((z) => box("dark", .1, .05, .1, x, 0, z))), box("trim", .6, .6, .03, 0, .11, .29), pipe("metal", "z", .36, .04, 0, .23, .32), pipe("accent", "z", .12, .05, 0, .35, .35), box("paper", .28, .03, .02, 0, .395, .36), box("paper", .03, .28, .02, 0, .27, .36), box("glow", .06, .06, .014, .24, .6, .312)]],
  firewall: ["Security", () => [...times(5, (row) => times(3, (index) => box(row % 2 === index % 2 ? "accent" : "body", .27, .12, .24, -.28 + index * .28 + (row % 2 ? .06 : -.03), row * .13))), tube("lamp", .2, .26, -.15, .65, 0, { taper: .05 }), tube("glow", .26, .34, .08, .65, 0, { taper: .05 })], 0xff7a59],
  "trust-boundary": ["Security", () => [...[-.36, .36].flatMap((x) => [-.36, .36].map((z) => [tube("trim", .1, .46, x, 0, z), ball("glow", .13, x, .44, z)])).flat(), ...[.14, .3].flatMap((y) => [-.36, .36].flatMap((at) => [box("accent", .64, .03, .025, 0, y, at), box("accent", .025, .03, .64, at, y, 0)])), box("body", .3, .2, .3), box("trim", .34, .04, .34, 0, .2)]],
  "key-management": ["Security", () => [tube("body", .56, .12, 0, 0, 0, { sides: 6 }), ring("lamp", "z", .34, .08, 0, .54), box("lamp", .075, .46, .075, 0, .12), box("lamp", .16, .06, .07, .1, .16), box("lamp", .12, .06, .07, .08, .27), tube("glow", .42, .03, 0, .12, 0, { sides: 6 })]],
  // Observability
  monitor: ["Observability", () => [box("trim", .34, .03, .24, 0, 0, -.06), box("metal", .06, .13, .06, 0, .03, -.06), ...screen(.8, .54, .15, -.04), ...[.12, .24, .17, .32, .26].map((height, index) => box(index === 3 ? "lamp" : "accent", .08, height, .014, -.26 + index * .13, .22, .008))]],
  prometheus: ["Observability", () => [tube("body", .5, .1), tube("trim", .16, .36, 0, .1, 0, { taper: 1.8 }), tube("metal", .36, .06, 0, .46), tube("accent", .3, .4, 0, .52, 0, { taper: .04 }), tube("lamp", .17, .26, .06, .52, .08, { taper: .04 })], 0xff8052],
  grafana: ["Observability", () => [box("body", .84, .56, .1, 0, .1, -.08), box("dark", .78, .5, .014, 0, .13, -.022), ring("accent", "z", .28, .05, -.2, .24, -.005), pipe("glow", "z", .1, .02, -.2, .33, -.005), ...[.1, .2, .14, .28].map((height, index) => box("second", .06, height, .014, .06 + index * .085, .18, -.01)), box("lamp", .3, .03, .014, .19, .53, -.01), box("trim", .1, .1, .3, -.28, 0, -.08), box("trim", .1, .1, .3, .28, 0, -.08)], 0xff9f45, 0x6cc4ff],
  opentelemetry: ["Observability", () => [...[[-.16, .16], [.16, .16], [0, -.2]].map(([x, z]) => tube("metal", .05, .4, x, 0, z)), box("trim", .3, .06, .3, 0, .38), pipe("body", "x", .24, .5, -.08, .46), pipe("accent", "x", .3, .22, .26, .43), pipe("glow", "x", .24, .02, .38, .46), pipe("trim", "x", .14, .12, -.38, .51)], 0x8f9bff],
  jaeger: ["Observability", () => [box("body", .86, .7, .08, 0, .04, -.08), box("dark", .8, .64, .014, 0, .07, -.032), ...[[0, .72], [-.14, .4], [.1, .44], [.02, .24], [.24, .2]].map(([x, width], index) => box((["accent", "second", "glow", "lamp", "second"] as const)[index]!, width!, .07, .03, x, .58 - index * .115, -.018)), box("trim", .6, .05, .3, 0, 0, -.06)], 0x5fd0e0, 0xb59bff],
  "log-store": ["Observability", () => [...[-.25, 0, .25].map((z) => [pipe("body", "x", .24, .74, 0, 0, z), pipe("lamp", "x", .16, .015, .375, .04, z)]).flat(), ...[-.125, .125].map((z) => [pipe("body", "x", .24, .74, 0, .21, z), pipe("lamp", "x", .16, .015, .375, .25, z)]).flat(), pipe("accent", "x", .24, .74, 0, .42), pipe("lamp", "x", .16, .015, .375, .46)], 0xe0b070],
  "log-agent": ["Observability", () => [box("body", .44, .36, .34, 0, .08), box("trim", .36, .24, .3, 0, .46), box("dark", .28, .13, .014, 0, .52, .157), box("glow", .06, .06, .014, -.07, .555, .167), box("glow", .06, .06, .014, .07, .555, .167), tube("metal", .025, .12, 0, .7), ball("lamp", .08, 0, .8), box("paper", .24, .28, .03, .1, .1, .21), ...times(3, (index) => box("accent", .16, .025, .012, .1, .17 + index * .06, .231)), box("dark", .14, .08, .3, -.14), box("dark", .14, .08, .3, .14)]],
  // Delivery
  "git-repository": ["Delivery", () => [box("body", .74, .1, .5), tube("metal", .06, .62, -.18, .1), ...[.1, .36, .62].map((y) => ball("accent", .19, -.18, y)), box("metal", .36, .045, .045, 0, .43), tube("metal", .05, .2, .2, .43), ball("second", .19, .2, .58)], 0xff8264, 0x7fe3a8],
  "ci-runner": ["Delivery", () => [box("body", .74, .12, .52), pipe("trim", "z", .62, .12, 0, .12), pipe("dark", "z", .54, .02, 0, .16, .068), pipe("glow", "z", .32, .04, -.02, .27, .085, { sides: 3 })]],
  "ci-pipeline": ["Delivery", () => [pipe("metal", "x", .1, .8, 0, .14), ...[-.31, 0, .31].flatMap((x, index) => [box(index === 2 ? "accent" : "body", .22, .3 + index * .13, .36, x), box("trim", .25, .04, .39, x, .3 + index * .13), box(index === 2 ? "paper" : "glow", .1, .1, .014, x, .13, .187)]), ball("lamp", .12, .31, .6)]],
  "container-registry": ["Delivery", () => [box("trim", .86, .05, .42), box("trim", .86, .05, .42, 0, .38), box("trim", .86, .05, .42, 0, .76), box("metal", .04, .76, .4, -.41), box("metal", .04, .76, .4, .41), ...([[-.21, .05, "accent"], [.2, .05, "second"], [-.2, .43, "second"], [.21, .43, "accent"]] as const).flatMap(([x, y, tint]) => [box(tint, .32, .24, .32, x, y), ...times(3, (index) => box("body", .025, .18, .014, x - .09 + index * .09, y + .03, .167))])], 0xf59ac8, 0x6cc4ff],
  "artifact-store": ["Delivery", () => ([[-.2, 0, 0, .38], [.21, 0, .06, .38], [0, .38, .02, .38]] as const).flatMap(([x, y, z, size], index) => [box(index === 2 ? "accent" : "body", size, size, size, x, y, z), box("trim", .06, size + .01, size + .02, x, y, z), box("lamp", .1, .06, .014, x + .1, y + .08, z + size / 2 + .007)])],
  // Data & AI
  airflow: ["Data & AI", () => [tube("body", .4, .12), tube("metal", .07, .36, 0, .12), ...times(4, (index) => box(index % 2 ? "second" : "accent", .36, .05, .17, Math.cos(index * Math.PI / 2 + .35) * .24, .48, Math.sin(index * Math.PI / 2 + .35) * .24, -index * 90 - 20)), tube("paper", .16, .1, 0, .46)], 0x4fc9d6, 0xff8a8a],
  spark: ["Data & AI", () => [tube("body", .56, .12, 0, 0, 0, { sides: 6 }), ...times(4, (index) => box("accent", .72, .09, .11, 0, .34, 0, index * 45 + 12)), ball("lamp", .3, 0, .24), tube("glow", .1, .26, 0, .5, 0, { taper: .05 }), tube("metal", .1, .24, 0, .12)], 0xff9142],
  flink: ["Data & AI", () => [...[-.26, 0, .26].flatMap((z, index) => [pipe("body", "x", .15, .86, 0, .06 + index % 2 * .16, z), ...times(3, (dot) => pipe(index === 1 ? "accent" : "glow", "x", .18, .07, -.28 + dot * .28 + index * .04, .045 + index % 2 * .16, z))]), ball("lamp", .22, .3, .36), box("trim", .1, .24, .74, -.36)], 0xff7fb0],
  "etl-stage": ["Data & AI", () => [box("body", .5, .12, .5), box("glow", .2, .16, .2, 0, .12), tube("metal", .13, .1, 0, .3), tube("accent", .13, .28, 0, .38, 0, { taper: 4.4 }), ring("trim", "y", .6, .05, 0, .64), box("lamp", .13, .13, .13, -.1, .66, .04, 20), box("second", .12, .12, .12, .1, .67, -.06, 50)]],
  "model-inference": ["Data & AI", () => [box("dark", .84, .08, .7), ...[-.28, 0, .28].flatMap((x, column) => { const count = column === 1 ? 3 : 2; return times(count, (index) => [ball(column === 1 ? "glow" : "accent", .17, x, .14 + (index + (3 - count) / 2) * .24, 0)]); }), ...[[-.14, .3], [.14, .3], [-.14, .54], [.14, .54]].map(([x, y]) => box("metal", .26, .02, .02, x, y, 0)), box("ghost", .8, .82, .3, 0, .08)]],
  "vector-search": ["Data & AI", () => [box("body", .8, .06, .8), ...[[-.26, .1, -.2], [.05, .3, -.26], [.27, .16, -.08], [-.14, .34, .1], [.08, .16, .14], [-.28, .2, .27], [.28, .4, .26]].map(([x, y, z], index) => [tube("metal", .018, y!, x, .06, z), ball(index === 3 || index === 4 ? "lamp" : "accent", .13, x, y! + .04, z)]).flat(), ring("glow", "y", .46, .03, -.03, .3, .12)]],
  "external-llm": ["Data & AI", () => [box("accent", .78, .46, .26, 0, .26), box("accent", .14, .14, .16, -.22, .13), box("dark", .68, .36, .014, 0, .31, .137), ...[-.16, 0, .16].map((x) => pipe("paper", "z", .1, .03, x, .44, .16)), tube("body", .5, .08), tube("metal", .08, .2, .1, .08), ball("lamp", .12, .34, .7)]],
  "modeled-agent": ["Data & AI", () => [box("trim", .4, .22, .3), box("body", .6, .44, .44, 0, .24), box("dark", .48, .24, .014, 0, .36, .227), box("glow", .09, .1, .014, -.11, .43, .238), box("glow", .09, .1, .014, .11, .43, .238), pipe("accent", "x", .16, .08, -.33, .38), pipe("accent", "x", .16, .08, .33, .38), tube("metal", .03, .12, 0, .68), ball("lamp", .1, 0, .79)]],
  // Structure
  "external-system": ["Structure", () => [box("body", .34, .84, .38, -.18, 0, -.08), ...windows(.34, .38, .12, 5, .14).map((part) => ({ ...part, at: [part.at[0] - .18, part.at[1], part.at[2] - .08] as const })), box("trim", .38, .04, .42, -.18, .84, -.08), box("body", .36, .48, .42, .2, 0, .08), ...windows(.36, .42, .1, 2, .16, "glow").map((part) => ({ ...part, at: [part.at[0] + .2, part.at[1], part.at[2] + .08] as const })), box("trim", .4, .04, .46, .2, .48, .08), tube("metal", .025, .12, -.18, .88, -.08)]],
  composite: ["Structure", () => [box("ghost", .8, .74, .8, 0, .04), box("body", .84, .05, .84), box("accent", .28, .4, .28, -.18, .05, -.16), box("second", .28, .24, .28, .18, .05, -.12), box("trim", .28, .3, .28, -.12, .05, .2), box("glow", .2, .16, .2, .2, .05, .22), ...[-.4, .4].flatMap((x) => [-.4, .4].map((z) => box("trim", .035, .78, .035, x, 0, z)))], 0x9fc2ff],
  boundary: ["Structure", () => [box("body", .86, .03, .86), ...[-.38, .38].flatMap((x) => [-.38, .38].map((z) => [box("trim", .1, .3, .1, x, .03, z), box("accent", .1, .03, .1, x, .33, z)])).flat(), ...[-.38, .38].flatMap((at) => [...times(3, (index) => box("glow", .12, .04, .03, -.2 + index * .2, .16, at)), ...times(3, (index) => box("glow", .03, .04, .12, at, .16, -.2 + index * .2))])]],
  "third-party-api": ["Structure", () => [pipe("accent", "x", .18, .12, -.4, .21), box("dark", .3, .08, .3, -.14), box("body", .4, .44, .46, -.14, .08), box("trim", .05, .5, .52, .085, .05), pipe("metal", "x", .09, .28, .25, .26, -.12), pipe("metal", "x", .09, .28, .25, .26, .12), box("glow", .2, .05, .014, -.14, .28, .237)], 0xffa9d0],
};

const plate = (shape: Shape): Part[] => {
  const layer = (tint: Tint, wide: number, height: number, y: number): Part => shape === "square"
    ? { kind: "box", tint, at: [0, y, 0], size: [wide, height, wide] }
    : { kind: "tube", tint, at: [0, y, 0], size: [wide * 1.06, height, wide * 1.06], sides: shape === "hex" ? 6 : 36 };
  return [layer("plinth", .96, .06, 0), layer("accent", .93, .012, .06), layer("plinth", .9, .028, .072)];
};

const skins = new Map<string, Skin>();
function skin(id: string): Skin {
  const known = skins.get(id);
  if (known) return known;
  const [category, parts, accent = looks[category]!.accent, second] = designs[id]!;
  const all = [...plate(looks[category]!.plinth), ...parts()];
  const made: Skin = { id, accent, colors: shades(accent, second), parts: all, height: Math.max(...all.map(({ at, size }) => at[1] + size[1])) };
  skins.set(id, made);
  return made;
}

export interface SkinSource {
  category: string;
  definitionId?: string | undefined;
  /** The definition that a custom one was forked from. */
  derivedFrom?: string | undefined;
  /** An installed visual replaces the shape and the colors. */
  visual?: { silhouette: string; colors: { top: number; left: number; right: number; accent: number } } | undefined;
}
const builtin = "systemarch.core/";
const painted = new Map<string, Skin>();

/** The look of a component. Unknown definitions get the look of their category. */
export function skinOf({ category, definitionId, derivedFrom, visual }: SkinSource): Skin {
  if (visual) {
    const { silhouette, colors } = visual, base = skin((looks[silhouette] ?? looks.Structure!).fallback);
    const key = [base.id, colors.top, colors.left, colors.right, colors.accent].join();
    let made = painted.get(key);
    if (!made) painted.set(key, made = { ...base, id: key, accent: colors.accent, colors: { ...shades(colors.accent, colors.top), body: colors.left, trim: colors.top, dark: colors.right } });
    return made;
  }
  const own = [definitionId, derivedFrom].map((id) => id?.startsWith(builtin) ? id.slice(builtin.length) : "").find((id) => Object.hasOwn(designs, id));
  return skin(own ?? (looks[category] ?? looks.Structure!).fallback);
}
