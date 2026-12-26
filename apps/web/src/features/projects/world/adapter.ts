import type { WorldPosition } from "@systemarch/domain";
import { relationshipStyle } from "@systemarch/interchange/render";
import type { BoundaryMarker, Point, Skin } from "@systemarch/interchange/render";
import {
  Box3, BoxGeometry, BufferAttribute, BufferGeometry, Color, DirectionalLight, Fog, Group, HemisphereLight, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PCFShadowMap, PlaneGeometry, Ray, Raycaster, RingGeometry, Scene as Stage, Vector2, Vector3, WebGLRenderer,
} from "three";
import type { Object3D } from "three";
import { loadIcon } from "../../exchange/visuals.js";
import { outsideSpots } from "../../simulation/playback/model.js";
import type { ReplayFrame, Tone } from "../../simulation/playback/model.js";
import type { ReplayLayer } from "../../simulation/playback/playback.js";
import { currentTheme } from "../../../lib/theme.js";
import { worldPalette } from "./palette.js";
import type { WorldPalette } from "./palette.js";
import type { CanvasMark } from "../canvas-overlay.js";
import type { ConnectionGesture, ConnectionPoint } from "../QuickConnect.js";
import { ModelShop } from "./models.js";
import { halfway, linkGeometry, linkPath } from "./routes.js";
import type { WorldLink } from "./routes.js";
import { presets, Viewpoint } from "./view.js";
import type { Pose, Preset } from "./view.js";

export type WorldObject = { id: string; name: string; kind: string; skin: Skin; position: WorldPosition; interior: boolean; publicPorts: number; unmapped: number; iconHash?: string; mark?: CanvasMark };
export type WorldGroup = { id: string; name: string; collapsed: boolean; positions: Point[] };
export type Scene = {
  objects: WorldObject[]; selectedId: string; multi: string[]; groups: WorldGroup[]; boundary: BoundaryMarker[]; links: WorldLink[]; selectedEdge: string;
  build: boolean; editable: boolean; workingVersion: number; connection?: ConnectionGesture; snap: boolean; placement?: { name: string; skin: Skin };
};
export type Interaction = {
  select: (id: string, additive?: boolean) => void; selectArea: (ids: string[], additive: boolean) => void; selectEdge: (id: string) => void;
  move: (positions: ReadonlyMap<string, WorldPosition>) => Promise<boolean>; place: (position: Point) => void; cancel: () => void; enter: (id: string) => void;
  beginConnection: (id: string, point: ConnectionPoint) => void; pickConnectionTarget: (id: string, point: ConnectionPoint) => void;
};

type Box = { left: number; top: number; right: number; bottom: number };
type Drag = { id: number; start: Point; last: Point; action: "turn" | "pan" | "area" | "object" | "click"; button: number; moved: boolean; object?: WorldObject; ground?: Point };

const css = (color: number, alpha = 1) => `rgba(${color >> 16},${color >> 8 & 255},${color & 255},${alpha})`;
const font = '"Inter","Segoe UI",Arial,sans-serif';
const short = (text: string, length = 26) => text.length > length ? text.slice(0, length - 1) + "…" : text;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const clash = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** The point at a share of the way along a path. */
function along(path: readonly Vector3[], share: number): Vector3 {
  const lengths = path.slice(1).map((point, index) => point.distanceTo(path[index]!));
  let left = lengths.reduce((sum, length) => sum + length, 0) * share;
  for (let index = 0; index < lengths.length; index++) {
    if (left <= lengths[index]!) return path[index]!.clone().lerp(path[index + 1]!, lengths[index] ? left / lengths[index]! : 0);
    left -= lengths[index]!;
  }
  return path.at(-1)!.clone();
}
/** A moving request. The shape says what it is, so that color is never the only sign. */
function drawDot(context: CanvasRenderingContext2D, x: number, y: number, tone: Tone, colors: WorldPalette) {
  const size = 6, color = css(colors.tones[tone]);
  context.lineWidth = 3; context.strokeStyle = context.fillStyle = color;
  context.beginPath();
  if (tone === "fail") { context.moveTo(x - size, y - size); context.lineTo(x + size, y + size); context.moveTo(x + size, y - size); context.lineTo(x - size, y + size); context.stroke(); return; }
  if (tone === "reply") { context.arc(x, y, size - 1, 0, Math.PI * 2); context.fillStyle = css(colors.mark); context.fill(); context.stroke(); return; }
  if (tone === "retry") { context.moveTo(x, y - size - 1); context.lineTo(x + size + 1, y); context.lineTo(x, y + size + 1); context.lineTo(x - size - 1, y); context.closePath(); }
  else if (tone === "wait") context.rect(x - size + 1, y - size + 1, size * 2 - 2, size * 2 - 2);
  else context.arc(x, y, size, 0, Math.PI * 2);
  context.lineWidth = 1.5; context.strokeStyle = css(colors.mark); context.fill(); context.stroke();
}

/** Views stay where the user left them while the page is open. */
const remembered = new Map<string, { pose: Pose; flat: boolean }>();

/** The 3D world. It draws only when something changes, and never edits the model itself. */
export class WorldAdapter {
  private renderer?: WebGLRenderer;
  private readonly stage = new Stage();
  private readonly shop = new ModelShop();
  private readonly view = new Viewpoint();
  private goal: Pose = this.view.pose;
  private readonly overlay = document.createElement("canvas");
  /** Fixed while this world is on screen. A change of theme makes a new one. */
  private readonly colors = worldPalette(currentTheme());
  private readonly sun = new DirectionalLight(0xffffff, 2.5);
  private readonly base = new Group();
  private readonly plates = new Group();
  private readonly wires = new Group();
  private readonly frames = new Group();
  private readonly models = new Group();
  private readonly ghost = new Group();
  private readonly nodes = new Map<string, { key: string; group: Group }>();
  private readonly links = new Map<string, { key: string; mesh: Mesh; path: Vector3[] }>();
  private readonly paints = new Map<string, MeshBasicMaterial>();
  private readonly icons = new Map<string, HTMLImageElement | null>();
  private readonly frameShape = new RingGeometry(.755, .81, 4, 1, Math.PI / 4).rotateX(-Math.PI / 2);
  private readonly fillShape = new PlaneGeometry(1.08, 1.08).rotateX(-Math.PI / 2);
  private readonly ray = new Raycaster();
  private readonly motion = matchMedia("(prefers-reduced-motion: reduce)");
  private scene: Scene = { objects: [], selectedId: "", multi: [], groups: [], boundary: [], links: [], selectedEdge: "", build: false, editable: false, workingVersion: 0, snap: true };
  private labels: { id: string; box: Box }[] = [];
  private baseKey = "";
  private plateKey = "";
  private area = { left: -3.5, right: 3.5, top: -3.5, bottom: 3.5 };
  private preview?: ReadonlyMap<string, WorldPosition>;
  private pending?: { positions: ReadonlyMap<string, WorldPosition>; workingVersion: number };
  private drag?: Drag;
  private readonly fingers = new Map<number, Point>();
  private pointer?: Point;
  private ghostPoint?: Point;
  private hoverId?: string;
  private hoverEdge?: string;
  private space = false;
  private frame = 0;
  private last = 0;
  private reported = 0;
  private miniMap?: { x: number; y: number; scale: number };
  private gizmoDrag?: { id: number; last: Point; moved: boolean };
  private gizmoTips: { x: number; y: number; yaw: number; pitch: number }[] = [];
  private observer?: ResizeObserver;
  private disposed = false;
  private replay?: ReplayLayer;
  private stopReplay?: () => void;

  constructor(
    private readonly host: HTMLElement, private readonly parts: { mini: HTMLCanvasElement | null; gizmo: HTMLCanvasElement | null; viewId: string },
    private readonly actions: Interaction, private readonly fail: () => void, private readonly reportZoom?: (percent: number) => void,
  ) {}

  mount() {
    try {
      const renderer = this.renderer = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
      renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
      renderer.setClearColor(this.colors.background);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = PCFShadowMap;
      renderer.shadowMap.autoUpdate = false;
      this.stage.fog = new Fog(this.colors.background, 20, 60);
      const sky = new HemisphereLight(0xeaf2ff, this.colors.bounce, 2.1);
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(2048, 2048);
      this.sun.shadow.normalBias = .025;
      this.sun.shadow.intensity = this.colors.shadow;
      this.stage.add(sky, this.sun, this.sun.target, this.base, this.plates, this.wires, this.frames, this.models, this.ghost);
      Object.assign(this.overlay.style, { position: "absolute", inset: "0", pointerEvents: "none" });
      this.host.append(renderer.domElement, this.overlay);
      this.listen(true);
      this.observer = new ResizeObserver(() => this.resize());
      this.observer.observe(this.host);
      this.resize();
      this.sync();
      const known = remembered.get(this.parts.viewId);
      if (known) { this.view.flat = known.flat; this.goal = this.view.pose = known.pose; } else { this.fit(); this.view.pose = this.goal; }
      this.invalidate();
    } catch { if (!this.disposed) this.fail(); this.destroy(); }
  }
  private listen(on: boolean) {
    const canvas = this.renderer?.domElement, change = (target: EventTarget | null | undefined, name: string, listener: (event: never) => void, options?: AddEventListenerOptions) =>
      on ? target?.addEventListener(name, listener as EventListener, options) : target?.removeEventListener(name, listener as EventListener);
    change(canvas, "pointerdown", this.down); change(canvas, "pointermove", this.move); change(canvas, "pointerup", this.up);
    change(canvas, "pointercancel", this.stop); change(canvas, "pointerleave", this.leave); change(canvas, "dblclick", this.double);
    change(canvas, "contextmenu", this.contextMenu); change(canvas, "wheel", this.wheel, { passive: false }); change(canvas, "webglcontextlost", this.contextLost);
    change(this.host, "keydown", this.keyDown); change(this.host, "keyup", this.keyUp); change(this.host, "blur", this.blur);
    change(this.parts.mini, "click", this.miniClick);
    const { gizmo } = this.parts;
    change(gizmo, "pointerdown", this.gizmoDown); change(gizmo, "pointermove", this.gizmoMove); change(gizmo, "pointerup", this.gizmoUp); change(gizmo, "pointercancel", this.gizmoUp);
  }

  /** Shows a replay over the world, or takes it away. */
  setReplay(replay: ReplayLayer | undefined) {
    this.stopReplay?.();
    this.replay = replay;
    this.stopReplay = replay?.subscribe(() => this.invalidate());
    this.invalidate();
  }

  update(scene: Scene) {
    const before = this.scene;
    if (!scene.editable && before.editable) this.dropObject();
    // The server's answer decides. Until it arrives, a moved component stays where it was dropped.
    if (this.pending && (scene.workingVersion !== this.pending.workingVersion || ![...this.pending.positions.keys()].every((id) => scene.objects.some((object) => object.id === id)))) this.pending = undefined;
    if (!scene.placement) this.ghostPoint = undefined;
    if (scene.connection && !before.connection) this.dropObject();
    this.scene = scene;
    if (this.renderer) this.sync();
  }
  private dropObject() { this.preview = undefined; if (this.drag?.action === "object") this.drag = undefined; }

  private resize() {
    if (!this.renderer) return;
    const width = Math.max(1, this.host.clientWidth), height = Math.max(1, this.host.clientHeight), ratio = this.renderer.getPixelRatio();
    if (width === this.view.width && height === this.view.height) return;
    this.view.width = width; this.view.height = height;
    this.renderer.setSize(width, height);
    this.overlay.width = Math.round(width * ratio); this.overlay.height = Math.round(height * ratio);
    this.overlay.style.width = `${width}px`; this.overlay.style.height = `${height}px`;
    this.invalidate();
  }

  /** Objects at the place where they are drawn now, also during a move. */
  private placed() {
    const moving = this.preview ?? this.pending?.positions;
    return moving ? this.scene.objects.map((object) => { const position = moving.get(object.id); return position ? { ...object, position } : object; }) : this.scene.objects;
  }
  private paint(color: number, opacity = 1) {
    const key = `${color}/${opacity}`;
    let material = this.paints.get(key);
    if (!material) this.paints.set(key, material = new MeshBasicMaterial({ color, ...(opacity < 1 && { transparent: true, opacity, depthWrite: false }) }));
    return material;
  }

  private sync() {
    const objects = this.placed(), places = new Map(objects.map(({ id, position }) => [id, position])), { selectedId, multi, connection } = this.scene, fine = objects.length <= 150;
    for (const [id, { group }] of this.nodes) if (!places.has(id)) { group.removeFromParent(); this.nodes.delete(id); }
    this.frames.clear();
    for (const { id, skin, position, mark } of objects) {
      const key = `${skin.id}/${mark === "dimmed"}/${fine}`;
      let node = this.nodes.get(id);
      if (node?.key !== key) {
        node?.group.removeFromParent();
        node = { key, group: this.shop.build(skin, mark === "dimmed", fine) };
        this.nodes.set(id, node);
        this.models.add(node.group);
      }
      node.group.position.set(position.x, this.preview?.has(id) ? .14 : 0, position.y);
      node.group.rotation.y = -(position.rotation ?? 0) * Math.PI / 180;
      if (mark && mark !== "dimmed") this.outline(position, this.colors.marks[mark], .22, 1.12);
      if (id === selectedId || multi.includes(id) || id === connection?.originId || id === connection?.targetId) this.outline(position, this.colors.accent, .2);
      else if (id === this.hoverId) this.outline(position, this.colors.hover, .12);
    }
    this.syncBase(objects);
    this.syncPlates(places);
    this.syncLinks(places);
    this.syncGhost();
    if (this.renderer) this.renderer.shadowMap.needsUpdate = true;
    this.invalidate();
  }
  private outline({ x, y }: Point, color: number, fill: number, scale = 1) {
    const frame = new Mesh(this.frameShape, this.paint(color)), inside = new Mesh(this.fillShape, this.paint(color, fill));
    frame.position.set(x, .014, y); inside.position.set(x, .009, y); frame.scale.setScalar(scale); inside.scale.setScalar(scale);
    this.frames.add(frame, inside);
  }

  /** The ground slab follows the content. It is decoration, not a limit for placement. */
  private syncBase(objects: WorldObject[]) {
    const points: Point[] = [...objects.map(({ position }) => position), ...this.scene.groups.flatMap(({ positions }) => positions),
      ...this.scene.links.flatMap(({ route }) => route?.waypoints ?? []), ...this.scene.boundary.map(({ position }) => position)];
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const { x, y } of points) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
    const side = (low: number, high: number) => {
      if (low > high) return [-3.5, 3.5] as const;
      const center = (low + high) / 2, half = Math.max(2.5, (high - low) / 2 + 1.5);
      return [Math.floor(center - half) + .5, Math.ceil(center + half) - .5] as const;
    };
    const [x0, x1] = side(left, right), [z0, z1] = side(top, bottom), key = [x0, x1, z0, z1].join();
    if (key === this.baseKey) return;
    this.baseKey = key;
    this.area = { left: x0, right: x1, top: z0, bottom: z1 };
    clear(this.base);
    const width = x1 - x0, depth = z1 - z0, span = this.view.span = Math.max(width, depth), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const slab = new Mesh(new BoxGeometry(width, .3, depth), new MeshStandardMaterial({ color: this.colors.slab, roughness: .95 }));
    slab.position.set(cx, -.16, cz);
    slab.receiveShadow = true;
    const lines = (from: number[], to: number[], step: number, y: number, color: number, opacity: number) => {
      const list: number[] = [], [ax, az] = from as [number, number], [bx, bz] = to as [number, number];
      for (let x = ax; x <= bx + .001; x += step) list.push(x, y, az, x, y, bz);
      for (let z = az; z <= bz + .001; z += step) list.push(ax, y, z, bx, y, z);
      const geometry = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(list), 3));
      return new LineSegments(geometry, new LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    };
    // Very large areas get wider steps, so the number of lines stays small.
    const step = Math.max(1, Math.ceil(span / 160)), far = Math.ceil((span * 1.5 + 30) / step) * step;
    this.base.add(slab, lines([x0, z0], [x1, z1], step, -.004, this.colors.grid, this.colors.gridOpacity), lines([x0 - far, z0 - far], [x1 + far, z1 + far], step * 2, -.312, this.colors.farGrid, this.colors.farGridOpacity));
    const reach = span / 2 + 2, camera = this.sun.shadow.camera;
    this.sun.position.set(cx - reach * .55, reach * 1.7 + 4, cz + reach * .85);
    this.sun.target.position.set(cx, 0, cz);
    Object.assign(camera, { left: -reach * 1.45, right: reach * 1.45, top: reach * 1.45, bottom: -reach * 1.45, near: .1, far: reach * 5 + 12 });
    camera.updateProjectionMatrix();
    // Shadows over a very wide area would be too coarse to help.
    this.sun.castShadow = span <= 70;
  }

  /** Group areas and the public ports of an open interior. */
  private syncPlates(places: ReadonlyMap<string, Point>) {
    const { groups, boundary } = this.scene, key = JSON.stringify([groups, boundary.map((marker) => [marker, marker.target && places.get(marker.target)])]);
    if (key === this.plateKey) return;
    this.plateKey = key;
    for (const child of this.plates.children) if (child.userData.own) (child as Mesh).geometry.dispose();
    this.plates.clear();
    const add = (geometry: BufferGeometry, color: number, opacity: number, x: number, y: number, z: number) => {
      const mesh = new Mesh(geometry, this.paint(color, opacity));
      mesh.userData.own = true;
      mesh.position.set(x, y, z);
      this.plates.add(mesh);
    };
    for (const group of groups) {
      const area = groupArea(group);
      if (!area) continue;
      const { left, right, top, bottom } = area, width = right - left, depth = bottom - top, x = (left + right) / 2, z = (top + bottom) / 2;
      add(new BoxGeometry(width, .008, depth), this.colors.groupFill, group.collapsed ? .34 : .13, x, .002, z);
      for (const [w, d, dx, dz] of [[width, .035, 0, -depth / 2], [width, .035, 0, depth / 2], [.035, depth, -width / 2, 0], [.035, depth, width / 2, 0]] as const) add(new BoxGeometry(w, .012, d), this.colors.groupLine, .8, x + dx, .004, z + dz);
    }
    for (const { position, target, inbound } of boundary) {
      const inner = target && places.get(target);
      if (!inner) continue;
      const path = linkPath(inbound ? position : inner, inbound ? inner : position, undefined, 0);
      add(linkGeometry(path, "dash", .02), this.colors.boundary, .95, path[0]!.x, path[0]!.y, path[0]!.z);
    }
  }

  private syncLinks(places: ReadonlyMap<string, Point>) {
    const seen = new Map<string, number>(), kept = new Set<string>();
    for (const link of this.scene.links) {
      const from = places.get(link.source), to = places.get(link.target);
      if (!from || !to) continue;
      kept.add(link.id);
      const forward = link.source < link.target, pair = forward ? `${link.source} ${link.target}` : `${link.target} ${link.source}`, count = seen.get(pair) ?? 0;
      seen.set(pair, count + 1);
      const lane = Math.ceil(count / 2) * (count % 2 ? 1 : -1) * (forward ? 1 : -1);
      const strong = link.id === this.scene.selectedEdge || link.id === this.hoverEdge, { color: shared, pattern } = relationshipStyle(link.kind), color = this.colors.links[shared] ?? shared;
      const key = JSON.stringify([from.x, from.y, to.x, to.y, link.route, lane, link.kind, strong]);
      let drawn = this.links.get(link.id);
      if (drawn?.key !== key) {
        this.removeLink(link.id);
        const path = linkPath(from, to, link.route, lane), mesh = new Mesh(linkGeometry(path, pattern, strong ? .042 : .024), this.paint(strong ? new Color(color).lerp(new Color(this.colors.emphasis), .45).getHex() : color));
        mesh.position.copy(path[0]!);
        drawn = { key, mesh, path };
        this.links.set(link.id, drawn);
        this.wires.add(mesh);
      }
    }
    for (const id of this.links.keys()) if (!kept.has(id)) this.removeLink(id);
  }
  private removeLink(id: string) {
    const link = this.links.get(id);
    link?.mesh.removeFromParent();
    link?.mesh.geometry.dispose();
    this.links.delete(id);
  }
  private syncGhost() {
    this.ghost.clear();
    const { placement } = this.scene, at = this.ghostPoint;
    if (!placement || !at) return;
    const model = this.shop.build(placement.skin, false, true);
    model.position.set(at.x, .14, at.y);
    this.ghost.add(model);
    this.outline(at, this.colors.accent, .25);
  }

  // --- Camera -----------------------------------------------------------------------------------------------------

  /** Move the camera so that everything, or the given components, fill the picture. */
  fit(ids?: string[]) {
    const wanted = ids && new Set(ids), points: Vector3[] = [], corner = (x: number, z: number, half: number, height: number) => {
      for (const dx of [-half, half]) for (const dz of [-half, half]) points.push(new Vector3(x + dx, 0, z + dz), new Vector3(x + dx, height, z + dz));
    };
    for (const { id, position, skin } of this.placed()) if (!wanted || wanted.has(id)) corner(position.x, position.y, wanted ? 1.2 : .9, skin.height);
    if (!wanted) {
      for (const { positions } of this.scene.groups) for (const { x, y } of positions) corner(x, y, .7, .2);
      for (const { position } of this.scene.boundary) corner(position.x, position.y, 1.6, .2);
      const away = this.replay?.frame().outside.length ?? 0;
      for (const { x, y } of this.replayOutside(away)) corner(x, y, 1.4, .2);
    }
    if (!points.length) { if (wanted) return; corner(0, 0, 2.6, .5); }
    this.goal = this.frameAll(points, this.goal);
    this.invalidate();
  }
  private frameAll(points: Vector3[], { yaw, pitch }: Pose): Pose {
    const right = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), toViewer = new Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)), up = new Vector3().crossVectors(toViewer, right);
    const half = Math.tan(Math.PI / 12), { width, height } = this.view, tallest = Math.max(.35, (height - 150) / height) * half, widest = Math.max(.35, (width - 150) / width) * half * width / height;
    const center = new Vector3();
    for (const point of points) center.add(point);
    center.divideScalar(points.length).setY(0);
    let far = 0;
    for (let round = 0; round < 4; round++) {
      far = 0;
      const spots = points.map((point) => { const local = point.clone().sub(center); return { x: local.dot(right), y: local.dot(up), near: this.view.flat ? 0 : local.dot(toViewer) }; });
      for (const { x, y, near } of spots) far = Math.max(far, Math.abs(x) / widest + near, Math.abs(y) / tallest + near);
      const spread = (pick: (spot: { x: number; y: number; near: number }) => number) => { const all = spots.map((spot) => pick(spot) / Math.max(.1, far - spot.near)); return (Math.min(...all) + Math.max(...all)) / 2 * far; };
      const dx = spread(({ x }) => x), dy = spread(({ y }) => y) / Math.max(.3, Math.sin(pitch));
      center.x += right.x * dx - Math.sin(yaw) * dy; center.z += right.z * dx - Math.cos(yaw) * dy;
    }
    return { yaw, pitch, x: center.x, z: center.z, distance: this.view.clamp(Math.max(5.5, far)) };
  }
  zoom(factor: number, origin?: Point) {
    const spot = origin && this.ground(origin), distance = this.view.clamp(this.goal.distance / factor), share = distance / this.goal.distance;
    const hold = spot && Math.hypot(spot.x - this.goal.x, spot.y - this.goal.z) < this.goal.distance * 3 ? spot : { x: this.goal.x, y: this.goal.z };
    this.goal = { ...this.goal, distance, x: hold.x + (this.goal.x - hold.x) * share, z: hold.y + (this.goal.z - hold.y) * share };
    this.invalidate();
  }
  pan(x: number, y: number) { this.steer(() => this.view.slide(x, y)); }
  turn(yaw: number, pitch = 0) { this.steer(() => this.view.turn(yaw, pitch)); }
  look(preset: Preset) { this.face(presets[preset].yaw, presets[preset].pitch); this.fit(); }
  setFlat(flat: boolean) { this.view.flat = flat; this.invalidate(); }
  /** Turns the shorter way. */
  private face(yaw: number, pitch: number) {
    const from = this.goal.yaw, full = Math.PI * 2, way = ((yaw - from) % full + full * 1.5) % full - Math.PI;
    this.goal = { ...this.goal, yaw: from + way, pitch };
    this.invalidate();
  }
  /** Applies a change to the final position of the camera, and moves there smoothly. */
  private steer(change: () => void, now = false) {
    const pose = this.view.pose;
    this.view.pose = this.goal;
    change();
    this.goal = this.view.pose;
    if (!now) this.view.pose = pose;
    this.invalidate();
  }

  private invalidate() {
    if (!this.renderer || this.disposed || this.frame) return;
    this.frame = requestAnimationFrame((time) => {
      this.frame = 0;
      if (this.disposed) return;
      try { this.step(time); this.draw(); } catch { this.fail(); this.destroy(); }
    });
  }
  private step(time: number) {
    const { pose } = this.view, { goal } = this, passed = Math.min(50, Math.max(8, time - this.last)), share = 1 - Math.exp(-passed / 70);
    this.last = time;
    if (pose === goal) return;
    const mix = (key: keyof Pose) => pose[key] + (goal[key] - pose[key]) * share;
    const next = { x: mix("x"), z: mix("z"), yaw: mix("yaw"), pitch: mix("pitch"), distance: mix("distance") };
    const left = Math.max(Math.abs(goal.yaw - next.yaw), Math.abs(goal.pitch - next.pitch), Math.hypot(goal.x - next.x, goal.z - next.z) / goal.distance, Math.abs(goal.distance / next.distance - 1));
    this.view.pose = this.motion.matches || left < .0015 ? goal : next;
    if (this.view.pose !== goal) this.invalidate();
  }

  private draw() {
    const renderer = this.renderer!, { view } = this;
    view.update();
    const fog = this.stage.fog as Fog;
    fog.near = view.pose.distance + view.span * .9 + 4;
    fog.far = fog.near + view.span + 34;
    if (view.zoom !== this.reported) { this.reported = view.zoom; this.reportZoom?.(view.zoom); }
    renderer.render(this.stage, view.camera);
    this.drawOverlay();
    this.drawGizmo();
    this.drawMinimap();
  }

  // --- Labels and other flat drawing ------------------------------------------------------------------------------

  private screen(x: number, y: number, z: number) {
    const spot = new Vector3(x, y, z).project(this.view.camera);
    return { x: (spot.x + 1) / 2 * this.view.width, y: (1 - spot.y) / 2 * this.view.height, depth: spot.z };
  }
  private drawOverlay() {
    const context = this.overlay.getContext("2d");
    if (!context) return;
    const { width, height, pose, scale } = this.view, { selectedId, multi, connection, selectedEdge } = this.scene, ratio = this.overlay.width / width;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const taken: Box[] = [], front = { x: Math.sin(pose.yaw) * .66, z: Math.cos(pose.yaw) * .66 };
    const outside = (x: number, y: number, depth: number) => depth > 1 || depth < -1 || x < -120 || x > width + 120 || y < -60 || y > height + 60;
    this.labels = [];
    const spots = this.placed().map((object) => {
      const { x, y } = object.position, strong = object.id === selectedId || multi.includes(object.id) || object.id === this.hoverId || object.id === connection?.originId || object.id === connection?.targetId;
      return { object, strong, at: this.screen(x + front.x, 0, y + front.z) };
    }).filter(({ at }) => !outside(at.x, at.y, at.depth)).sort((a, b) => Number(b.strong) - Number(a.strong) || a.at.depth - b.at.depth);
    context.textAlign = "center";
    context.textBaseline = "middle";
    for (const { object, strong, at } of spots) {
      if (object.iconHash && scale > 34) this.drawIcon(context, object);
      // Names show at every distance. Where they would overlap, the selected and the nearest ones win.
      const detail = object.kind !== object.name && (scale >= 86 || strong) ? short(object.kind, 32) : "", inside = object.interior && (scale >= 56 || strong) ? `Opens · ${object.publicPorts} public${object.unmapped ? ` · ${object.unmapped} unmapped` : ""}` : "";
      const lines = [detail, inside].filter(Boolean), name = short(object.name);
      context.font = `600 12px ${font}`;
      let wide = context.measureText(name).width;
      context.font = `10px ${font}`;
      for (const line of lines) wide = Math.max(wide, context.measureText(line).width);
      const box = { left: at.x - wide / 2 - 8, right: at.x + wide / 2 + 8, top: at.y + 2, bottom: at.y + 22 + lines.length * 13 };
      if (!strong && taken.some((other) => clash(box, other))) continue;
      taken.push(box);
      this.labels.push({ id: object.id, box });
      context.globalAlpha = object.mark === "dimmed" && !strong ? .45 : 1;
      pill(context, box, 6, css(this.colors.label, .92), css(strong ? this.colors.accent : this.colors.labelLine, strong ? 1 : .8));
      context.fillStyle = css(this.colors.text); context.font = `600 12px ${font}`;
      context.fillText(name, at.x, box.top + 10.5);
      context.font = `10px ${font}`;
      lines.forEach((line, index) => { context.fillStyle = css(line === inside ? this.colors.boundary : this.colors.muted); context.fillText(line, at.x, box.top + 24 + index * 13); });
      context.globalAlpha = 1;
    }
    for (const marker of this.scene.boundary) {
      const at = this.screen(marker.position.x, .05, marker.position.y), color = css(marker.target ? this.colors.boundary : this.colors.idle), name = short(marker.name);
      if (outside(at.x, at.y, at.depth)) continue;
      context.font = `600 12px ${font}`;
      const wide = Math.max(context.measureText(name).width, 108);
      pill(context, { left: at.x - wide / 2 - 12, right: at.x + wide / 2 + 12, top: at.y - 17, bottom: at.y + 17 }, 17, css(this.colors.label, .95), color);
      context.fillStyle = color; context.fillText(name, at.x, at.y - 5);
      context.fillStyle = css(this.colors.muted); context.font = `9px ${font}`; context.fillText(marker.detail, at.x, at.y + 8);
    }
    for (const group of this.scene.groups) {
      const area = groupArea(group);
      if (!area) continue;
      const corners = [[area.left, area.top], [area.right, area.top], [area.right, area.bottom], [area.left, area.bottom]].map(([x, z]) => this.screen(x!, 0, z!)), at = corners.reduce((high, corner) => corner.y < high.y ? corner : high);
      if (outside(at.x, at.y, at.depth)) continue;
      context.font = `600 11px ${font}`;
      const text = short(group.name + (group.collapsed ? " · collapsed" : ""), 40), wide = context.measureText(text).width;
      pill(context, { left: at.x - wide / 2 - 8, right: at.x + wide / 2 + 8, top: at.y - 22, bottom: at.y - 4 }, 5, css(this.colors.groupLabel, .95), css(this.colors.groupLine, .8));
      context.fillStyle = css(this.colors.groupText); context.fillText(text, at.x, at.y - 12.5);
    }
    for (const link of this.scene.links) {
      const drawn = this.links.get(link.id), strong = link.id === selectedEdge || link.id === this.hoverEdge;
      if (!drawn || !link.label || scale < 62 && !strong) continue;
      const middle = halfway(drawn.path), at = this.screen(middle.x, middle.y + .04, middle.z), text = short(link.label, 30);
      if (outside(at.x, at.y, at.depth)) continue;
      context.font = `${strong ? 600 : 500} 10.5px ${font}`;
      const wide = context.measureText(text).width, box = { left: at.x - wide / 2 - 6, right: at.x + wide / 2 + 6, top: at.y - 9, bottom: at.y + 9 };
      if (!strong && taken.some((other) => clash(box, other))) continue;
      taken.push(box);
      const shared = relationshipStyle(link.kind).color, color = this.colors.links[shared] ?? shared;
      pill(context, box, 9, css(this.colors.label, .9), css(color, strong ? 1 : .55));
      context.fillStyle = css(new Color(color).lerp(new Color(this.colors.emphasis), .4).getHex()); context.fillText(text, at.x, at.y + .5);
    }
    if (this.replay) this.drawReplay(context, this.replay.frame());
    this.drawWire(context);
    const area = this.drag?.action === "area" && this.drag.moved ? this.drag : undefined;
    if (area) {
      const { start, last } = area;
      context.beginPath(); context.rect(Math.min(start.x, last.x), Math.min(start.y, last.y), Math.abs(last.x - start.x), Math.abs(last.y - start.y));
      context.fillStyle = css(this.colors.accent, .12); context.strokeStyle = css(this.colors.accent); context.lineWidth = 1.2; context.fill(); context.stroke();
    }
  }
  private replayOutside(count: number) {
    return outsideSpots([...this.placed().map(({ position }) => position), ...this.scene.boundary.map(({ position }) => position)], count, 3, 1.8);
  }
  private drawReplay(context: CanvasRenderingContext2D, frame: ReplayFrame) {
    const places = new Map<string, Point>(this.placed().map(({ id, position }) => [id, position]));
    const spots = this.replayOutside(frame.outside.length);
    frame.outside.forEach(({ id }, index) => places.set(id, spots[index]!));
    // A dot follows the drawn line. Where the model has no line between two components, it takes a straight way.
    const ways = new Map<string, Vector3[] | undefined>();
    const way = (from: string, to: string) => {
      const key = `${from} ${to}`;
      if (!ways.has(key)) {
        const link = this.scene.links.find(({ source, target }) => source === from && target === to) ?? this.scene.links.find(({ source, target }) => source === to && target === from);
        const drawn = link && this.links.get(link.id)?.path, a = places.get(from), b = places.get(to);
        ways.set(key, drawn ? (link.source === from ? drawn : [...drawn].reverse()) : a && b ? linkPath(a, b, undefined, 0) : undefined);
      }
      return ways.get(key);
    };
    const stroke = (path: Vector3[], color: string, width: number, dash: number[] = []) => {
      context.strokeStyle = color; context.lineWidth = width; context.setLineDash(dash); context.beginPath();
      path.forEach(({ x, y, z }, index) => { const at = this.screen(x, y, z); if (index) context.lineTo(at.x, at.y); else context.moveTo(at.x, at.y); });
      context.stroke(); context.setLineDash([]);
    };
    // The way to a marker outside has no line of its own.
    for (const { id } of frame.outside) for (const move of [...frame.dots, ...frame.lines]) {
      const path = (move.from === id || move.to === id) && way(move.from, move.to);
      if (path) stroke(path, css(this.colors.hover, .4), 1.5, [4, 4]);
    }
    for (const { from, to, tone } of frame.lines) {
      const path = way(from, to);
      if (!path) continue;
      stroke(path, css(this.colors.tones[tone]), 4);
      // A head shows the direction, as no dot moves.
      const end = path.at(-1)!, before = path.at(-2)!, a = this.screen(end.x, end.y, end.z), b = this.screen(before.x, before.y, before.z), angle = Math.atan2(a.y - b.y, a.x - b.x);
      context.fillStyle = css(this.colors.tones[tone]); context.beginPath(); context.moveTo(a.x, a.y);
      for (const side of [-.45, .45]) context.lineTo(a.x - Math.cos(angle + side) * 14, a.y - Math.sin(angle + side) * 14);
      context.fill();
    }
    context.textAlign = "center"; context.textBaseline = "middle";
    frame.outside.forEach(({ name }, index) => {
      const spot = spots[index]!, at = this.screen(spot.x, .05, spot.y);
      context.font = `600 12px ${font}`;
      const text = short(name), wide = Math.max(context.measureText(text).width, 96);
      pill(context, { left: at.x - wide / 2 - 10, right: at.x + wide / 2 + 10, top: at.y - 17, bottom: at.y + 17 }, 8, css(this.colors.label, .96), css(this.colors.hover, .8));
      context.fillStyle = css(this.colors.text); context.fillText(text, at.x, at.y - 5);
      context.fillStyle = css(this.colors.muted); context.font = `9px ${font}`; context.fillText("On another level", at.x, at.y + 8);
    });
    for (const { from, to, share, tone } of frame.dots) {
      const path = way(from, to);
      if (!path) continue;
      const spot = along(path, share), at = this.screen(spot.x, spot.y + .12, spot.z);
      drawDot(context, at.x, at.y, tone, this.colors);
    }
    for (const { id, tone, text } of frame.states) {
      const object = this.placed().find((entry) => entry.id === id), spot = object?.position ?? places.get(id);
      if (!spot) continue;
      const at = this.screen(spot.x, (object?.skin.height ?? .2) + .3, spot.y);
      context.font = `700 11px ${font}`;
      const wide = context.measureText(text).width;
      pill(context, { left: at.x - wide / 2 - 8, right: at.x + wide / 2 + 8, top: at.y - 20, bottom: at.y - 2 }, 9, css(this.colors.mark, .95), css(this.colors.tones[tone]));
      context.fillStyle = css(this.colors.tones[tone]); context.fillText(text, at.x, at.y - 10.5);
    }
  }
  private drawIcon(context: CanvasRenderingContext2D, { iconHash, position, skin }: WorldObject) {
    const hash = iconHash!, image = this.icons.get(hash);
    if (image === undefined) {
      this.icons.set(hash, null);
      void loadIcon(hash).then((loaded) => { this.icons.set(hash, loaded); this.invalidate(); }).catch(() => undefined);
    }
    if (!image) return;
    const at = this.screen(position.x, skin.height + .08, position.y);
    context.drawImage(image, at.x - 12, at.y - 24, 24, 24);
  }
  private drawWire(context: CanvasRenderingContext2D) {
    const { connection, objects } = this.scene;
    if (!connection || connection.phase === "source") return;
    const spot = (id: string | undefined) => { const object = objects.find((entry) => entry.id === id); return object && this.screen(object.position.x, object.skin.height * .6, object.position.y); };
    const origin = spot(connection.originId), other = connection.phase === "target" ? spot(connection.targetId) : this.pointer;
    if (!origin || !other) return;
    const [from, to] = connection.direction === "out" ? [origin, other] : [other, origin], angle = Math.atan2(to.y - from.y, to.x - from.x);
    if (distance(from, to) < 2) return;
    context.strokeStyle = context.fillStyle = css(this.colors.wire); context.lineWidth = 2.5;
    context.setLineDash([9, 5]); context.beginPath(); context.moveTo(from.x, from.y); context.lineTo(to.x, to.y); context.stroke(); context.setLineDash([]);
    context.beginPath(); context.moveTo(to.x, to.y);
    for (const side of [-.42, .42]) context.lineTo(to.x - Math.cos(angle + side) * 13, to.y - Math.sin(angle + side) * 13);
    context.fill();
  }

  /** The axis ball: drag it to turn, or press an end to look along that axis. */
  private drawGizmo() {
    const canvas = this.parts.gizmo, context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const size = canvas.clientWidth || 84, ratio = Math.min(devicePixelRatio || 1, 2), { yaw, pitch } = this.view.pose, middle = size / 2, reach = middle - 13;
    if (canvas.width !== Math.round(size * ratio)) canvas.width = canvas.height = Math.round(size * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size, size);
    context.beginPath(); context.arc(middle, middle, middle - 1, 0, Math.PI * 2); context.fillStyle = css(this.colors.gizmo, .82); context.fill();
    const ends = [
      { axis: [1, 0, 0], name: "X", color: this.colors.x, yaw: Math.PI / 2, pitch: .12 }, { axis: [-1, 0, 0], name: "", color: this.colors.x, yaw: -Math.PI / 2, pitch: .12 },
      { axis: [0, 0, 1], name: "Y", color: this.colors.y, yaw: 0, pitch: .12 }, { axis: [0, 0, -1], name: "", color: this.colors.y, yaw: Math.PI, pitch: .12 },
      { axis: [0, 1, 0], name: "Z", color: this.colors.z, yaw: presets.top.yaw, pitch: presets.top.pitch },
    ].map(({ axis: [x, y, z], ...end }) => ({
      ...end, x: middle + (x! * Math.cos(yaw) - z! * Math.sin(yaw)) * reach,
      y: middle - (y! * Math.cos(pitch) - (x! * Math.sin(yaw) + z! * Math.cos(yaw)) * Math.sin(pitch)) * reach, near: y! * Math.sin(pitch) + (x! * Math.sin(yaw) + z! * Math.cos(yaw)) * Math.cos(pitch),
    })).sort((a, b) => a.near - b.near);
    context.textAlign = "center"; context.textBaseline = "middle"; context.font = `700 10px ${font}`; context.lineWidth = 2;
    for (const { x, y, name, color, near } of ends) {
      context.globalAlpha = .62 + (near + 1) * .19;
      if (name) { context.beginPath(); context.moveTo(middle, middle); context.lineTo(x, y); context.strokeStyle = css(color); context.stroke(); }
      context.beginPath(); context.arc(x, y, name ? 8.5 : 6, 0, Math.PI * 2);
      context.fillStyle = css(name ? color : this.colors.gizmoEnd); context.fill();
      if (name) { context.fillStyle = css(this.colors.gizmoText); context.fillText(name, x, y + .5); } else { context.strokeStyle = css(color, .8); context.stroke(); }
    }
    context.globalAlpha = 1;
    this.gizmoTips = ends.reverse();
  }
  private gizmoPoint(event: PointerEvent) { const box = this.parts.gizmo!.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; }
  private readonly gizmoDown = (event: PointerEvent) => {
    if (event.button) return;
    event.preventDefault();
    this.gizmoDrag = { id: event.pointerId, last: this.gizmoPoint(event), moved: false };
    this.parts.gizmo!.setPointerCapture(event.pointerId);
  };
  private readonly gizmoMove = (event: PointerEvent) => {
    const drag = this.gizmoDrag, at = this.gizmoPoint(event);
    if (!drag || drag.id !== event.pointerId || !drag.moved && distance(at, drag.last) < 3) return;
    drag.moved = true;
    this.steer(() => this.view.turn((drag.last.x - at.x) * .022, (at.y - drag.last.y) * .018), true);
    drag.last = at;
  };
  private readonly gizmoUp = (event: PointerEvent) => {
    const drag = this.gizmoDrag;
    this.gizmoDrag = undefined;
    if (!drag || drag.moved || event.type === "pointercancel") return;
    const tip = this.gizmoTips.find((end) => distance(end, drag.last) < 11);
    if (tip) { this.face(tip.yaw, tip.pitch); this.fit(); }
  };

  /** The overview looks straight down, and turns with the camera. */
  private drawMinimap() {
    const canvas = this.parts.mini, context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const { yaw } = this.view.pose, cos = Math.cos(yaw), sin = Math.sin(yaw), flat = (x: number, z: number) => ({ x: x * cos - z * sin, y: x * sin + z * cos });
    const { left, right, top, bottom } = this.area, slab = [flat(left, top), flat(right, top), flat(right, bottom), flat(left, bottom)];
    const xs = slab.map(({ x }) => x), ys = slab.map(({ y }) => y), low = { x: Math.min(...xs), y: Math.min(...ys) }, high = { x: Math.max(...xs), y: Math.max(...ys) };
    const scale = Math.min((canvas.width - 16) / (high.x - low.x), (canvas.height - 16) / (high.y - low.y)), x = canvas.width / 2 - (low.x + high.x) / 2 * scale, y = canvas.height / 2 - (low.y + high.y) / 2 * scale;
    this.miniMap = { x, y, scale };
    const trace = (points: Point[]) => { context.beginPath(); points.forEach((point, index) => index ? context.lineTo(x + point.x * scale, y + point.y * scale) : context.moveTo(x + point.x * scale, y + point.y * scale)); };
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = css(this.colors.mapBack); context.fillRect(0, 0, canvas.width, canvas.height);
    trace(slab); context.closePath(); context.fillStyle = css(this.colors.mapSlab); context.fill();
    context.strokeStyle = css(this.colors.mapLine); context.lineWidth = 1;
    for (const { path } of this.links.values()) { trace(path.map((point) => flat(point.x, point.z))); context.stroke(); }
    for (const { id, position, skin } of this.placed()) {
      const at = flat(position.x, position.y), strong = id === this.scene.selectedId || this.scene.multi.includes(id), size = strong ? 4 : 3;
      context.fillStyle = css(strong ? this.colors.mapStrong : skin.accent);
      context.fillRect(x + at.x * scale - size, y + at.y * scale - size, size * 2, size * 2);
    }
    const { width, height, pose } = this.view, reach = pose.distance * 2.5;
    const seen = [[0, height], [0, 0], [width, 0], [width, height]].map(([px, py]) => {
      const spot = this.ground({ x: px!, y: py! }), far = spot && Math.hypot(spot.x - pose.x, spot.y - pose.z);
      if (spot && far! < reach) return flat(spot.x, spot.y);
      // A look over the horizon has no end, so the shape stops at a fixed distance.
      const ray = this.sight({ x: px!, y: py! }).direction, length = Math.hypot(ray.x, ray.z) || 1;
      return flat(pose.x + ray.x / length * reach, pose.z + ray.z / length * reach);
    });
    trace(seen); context.closePath(); context.fillStyle = css(this.colors.mapView, .09); context.fill(); context.strokeStyle = css(this.colors.mapViewLine); context.lineWidth = 1.5; context.stroke();
  }
  private readonly miniClick = (event: MouseEvent) => {
    const canvas = this.parts.mini, map = this.miniMap;
    if (!canvas || !map) return;
    const box = canvas.getBoundingClientRect(), u = ((event.clientX - box.left) * canvas.width / box.width - map.x) / map.scale, v = ((event.clientY - box.top) * canvas.height / box.height - map.y) / map.scale;
    const cos = Math.cos(this.view.pose.yaw), sin = Math.sin(this.view.pose.yaw);
    this.goal = { ...this.goal, x: u * cos + v * sin, z: v * cos - u * sin };
    this.invalidate();
  };

  // --- Finding things under the pointer ---------------------------------------------------------------------------

  private sight({ x, y }: Point): Ray {
    this.ray.setFromCamera(new Vector2(x / this.view.width * 2 - 1, 1 - y / this.view.height * 2), this.view.camera);
    const { ray } = this.ray;
    // A parallel camera also shows what stands beside or behind it.
    if (this.view.flat) ray.origin.addScaledVector(ray.direction, -(this.view.pose.distance * 6 + this.view.span * 3));
    return ray;
  }
  private ground(point: Point): Point | undefined {
    const { origin, direction } = this.sight(point);
    if (direction.y > -.004) return undefined;
    const length = -origin.y / direction.y;
    return { x: origin.x + direction.x * length, y: origin.z + direction.z * length };
  }
  private tile(point: Point) {
    const spot = this.ground(point);
    return spot && (this.scene.snap ? { x: Math.round(spot.x), y: Math.round(spot.y) } : spot);
  }
  private hit(point: Point): WorldObject | undefined {
    const ray = this.sight(point), box = new Box3(), spot = new Vector3();
    let found: WorldObject | undefined, near = Infinity;
    for (const object of this.placed()) {
      const { x, y } = object.position;
      box.min.set(x - .48, 0, y - .48); box.max.set(x + .48, object.skin.height, y + .48);
      const far = ray.intersectBox(box, spot) ? spot.distanceTo(ray.origin) : Infinity;
      if (far < near) { near = far; found = object; }
    }
    if (found) return found;
    const label = this.labels.find(({ box: { left, right, top, bottom } }) => point.x >= left && point.x <= right && point.y >= top && point.y <= bottom);
    return label && this.placed().find(({ id }) => id === label.id);
  }
  private hitLink(point: Point) {
    let found: string | undefined, near = 8;
    for (const [id, { path }] of this.links) {
      const spots = path.map(({ x, y, z }) => this.screen(x, y, z));
      for (let index = 1; index < spots.length; index++) {
        const a = spots[index - 1]!, b = spots[index]!;
        if (Math.abs(a.depth) > 1 || Math.abs(b.depth) > 1) continue;
        const dx = b.x - a.x, dy = b.y - a.y, share = Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
        const far = distance(point, { x: a.x + dx * share, y: a.y + dy * share });
        if (far < near) { near = far; found = id; }
      }
    }
    return found;
  }
  private hover(id?: string, edge?: string) {
    if (id === this.hoverId && edge === this.hoverEdge) return;
    this.hoverId = id; this.hoverEdge = edge;
    this.sync();
  }

  // --- Pointer and keyboard ---------------------------------------------------------------------------------------

  private point(event: MouseEvent): Point { const box = this.renderer!.domElement.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; }
  private cursor(value = "") { if (this.renderer) this.renderer.domElement.style.cursor = value; }

  private readonly down = (event: PointerEvent) => {
    if (event.button > 2) return;
    event.preventDefault();
    this.host.focus({ preventScroll: true });
    const start = this.point(event), { button } = event, many = event.shiftKey || event.ctrlKey || event.metaKey, { scene } = this;
    this.renderer!.domElement.setPointerCapture(event.pointerId);
    if (event.pointerType === "touch") {
      this.fingers.set(event.pointerId, start);
      if (this.fingers.size > 1) { this.stop(); return; }
    }
    if (this.drag) return;
    const object = button === 1 || this.space || scene.placement ? undefined : this.hit(start);
    let action: Drag["action"] = "turn";
    if (button === 2 || button === 0 && this.space || button === 1 && event.shiftKey) action = "pan";
    else if (button === 0 && scene.placement) action = "turn";
    else if (button === 0 && object) action = scene.connection ? "click" : scene.editable && !this.pending ? "object" : "turn";
    else if (button === 0 && many && !scene.connection) action = "area";
    this.drag = { id: event.pointerId, start, last: start, action, button, moved: false, ...(object && { object }), ground: this.ground(start) };
    if (button === 0 && object && !scene.connection) this.actions.select(object.id, many);
  };
  private readonly move = (event: PointerEvent) => {
    const at = this.point(event), { drag, scene } = this;
    if (this.fingers.has(event.pointerId) && this.fingers.size > 1) { this.pinch(event.pointerId, at); return; }
    this.pointer = at;
    if (scene.connection?.phase === "pick") this.invalidate();
    if (scene.placement && scene.editable && !this.pending && !drag?.moved) {
      const spot = this.tile(at);
      if (spot?.x !== this.ghostPoint?.x || spot?.y !== this.ghostPoint?.y) { this.ghostPoint = spot; this.sync(); }
    }
    if (!drag) {
      const object = scene.placement ? undefined : this.hit(at), link = object || scene.placement || scene.connection ? undefined : this.hitLink(at);
      this.hover(object?.id, link);
      this.cursor(object || link ? "pointer" : scene.placement ? "copy" : "");
      return;
    }
    if (drag.id !== event.pointerId || !drag.moved && distance(at, drag.start) < 4) return;
    drag.moved = true;
    const { last } = drag;
    drag.last = at;
    if (drag.action === "turn") { this.cursor("grabbing"); this.steer(() => this.view.turn((last.x - at.x) * .0075, (at.y - last.y) * .006), true); }
    else if (drag.action === "pan") { this.cursor("move"); this.steer(() => this.view.slide(at.x - last.x, at.y - last.y), true); }
    else if (drag.action === "area") this.invalidate();
    else if (drag.action === "object" && drag.object) this.carry(drag.object, drag.ground, at);
  };
  private carry({ id, position: from }: WorldObject, start: Point | undefined, at: Point) {
    const { scene } = this, spot = this.ground(at);
    if (!scene.editable || this.pending || !start || !spot || Math.hypot(spot.x - this.view.pose.x, spot.y - this.view.pose.z) > this.view.pose.distance * 4) return;
    const free = { x: from.x + spot.x - start.x, y: from.y + spot.y - start.y }, to = scene.snap ? { x: Math.round(free.x), y: Math.round(free.y) } : free;
    // Dragging one of several selected components moves all of them by the same offset.
    const moving = scene.objects.filter((object) => object.id === id || scene.multi.includes(id) && scene.multi.includes(object.id));
    this.preview = new Map(moving.map(({ id: key, position }) => [key, { ...position, x: position.x + to.x - from.x, y: position.y + to.y - from.y }]));
    this.sync();
  }
  private readonly up = (event: PointerEvent) => {
    this.fingers.delete(event.pointerId);
    const { drag, scene, preview } = this, at = this.point(event);
    if (!drag || drag.id !== event.pointerId) return;
    this.drag = undefined;
    this.cursor();
    this.invalidate();
    const many = event.shiftKey || event.ctrlKey || event.metaKey, page = { x: event.clientX, y: event.clientY };
    if (drag.moved) {
      if (drag.action === "area") {
        const inside = this.inside(drag.start, at);
        if (inside.length || !many) this.actions.selectArea(inside, many);
      }
      this.preview = undefined;
      if (drag.action === "object" && preview && drag.object) this.commit(preview, drag.object);
      return;
    }
    if (drag.button === 2) {
      if (drag.object && scene.editable && !this.pending) this.actions.beginConnection(drag.object.id, page);
      return;
    }
    if (drag.button) return;
    if (scene.placement) { const spot = this.tile(at); if (spot && scene.editable && !this.pending) this.actions.place(spot); return; }
    if (scene.connection) {
      if (scene.editable && !this.pending && scene.connection.phase === "pick" && drag.object && drag.object.id !== scene.connection.originId) this.actions.pickConnectionTarget(drag.object.id, page);
      return;
    }
    if (drag.object || many) return;
    const link = this.hitLink(at);
    if (link) this.actions.selectEdge(link); else this.actions.selectArea([], false);
  };
  private commit(positions: ReadonlyMap<string, WorldPosition>, { id, position }: WorldObject) {
    const next = positions.get(id);
    if (!this.scene.editable || this.pending || !next || next.x === position.x && next.y === position.y && next.rotation === position.rotation) { this.sync(); return; }
    const pending = this.pending = { positions, workingVersion: this.scene.workingVersion };
    this.sync();
    const undo = () => { if (this.pending === pending) { this.pending = undefined; if (!this.disposed) this.sync(); } };
    void this.actions.move(positions).then((done) => { if (!done) undo(); }, undo);
  }
  private inside(a: Point, b: Point) {
    const box = { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) };
    return this.placed().filter(({ position, skin }) => {
      const at = this.screen(position.x, skin.height / 3, position.y);
      return Math.abs(at.depth) <= 1 && at.x >= box.left && at.x <= box.right && at.y >= box.top && at.y <= box.bottom;
    }).map(({ id }) => id);
  }
  /** Two fingers move and zoom. */
  private pinch(id: number, at: Point) {
    const other = [...this.fingers].find(([key]) => key !== id)![1], before = this.fingers.get(id)!;
    this.fingers.set(id, at);
    const middle = { x: (at.x + other.x) / 2, y: (at.y + other.y) / 2 };
    this.steer(() => this.view.slide((at.x - before.x) / 2, (at.y - before.y) / 2), true);
    this.zoom(distance(at, other) / Math.max(1, distance(before, other)), middle);
  }
  private readonly stop = () => { this.drag = undefined; this.preview = undefined; this.cursor(); this.sync(); };
  private readonly leave = (event: PointerEvent) => { if (event.pointerType === "touch") this.fingers.delete(event.pointerId); this.pointer = undefined; if (!this.drag) this.hover(); this.invalidate(); };
  private readonly double = (event: MouseEvent) => {
    if (this.scene.placement || this.scene.connection) return;
    const object = this.hit(this.point(event));
    if (object?.interior) this.actions.enter(object.id); else if (object) this.fit([object.id]);
  };
  /** The menu key and a long press have no button of their own. A right click is handled when the button goes up. */
  private readonly contextMenu = (event: MouseEvent) => {
    event.preventDefault();
    const { pointerType, button } = event as PointerEvent;
    if (pointerType === "mouse" && button === 2 || !this.scene.editable || this.pending) return;
    const object = this.hit(this.point(event));
    if (object) { this.stop(); this.actions.beginConnection(object.id, { x: event.clientX, y: event.clientY }); }
  };
  private readonly wheel = (event: WheelEvent) => {
    event.preventDefault();
    const lines = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? 300 : 1;
    this.zoom(Math.exp(-Math.max(-240, Math.min(240, event.deltaY * lines)) * .0016), this.point(event));
  };
  /** Turns the selection a quarter on its own tile. */
  private spin() {
    const { scene } = this, ids = scene.multi.length ? scene.multi : [scene.selectedId], chosen = scene.objects.filter(({ id }) => ids.includes(id));
    if (!scene.editable || this.pending || scene.placement || scene.connection || !chosen[0]) return;
    this.commit(new Map(chosen.map(({ id, position }) => [id, { ...position, rotation: ((position.rotation ?? 0) + 90) % 360 as 0 | 90 | 180 | 270 }])), chosen[0]);
  }
  private readonly keyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const { scene } = this, chosen = scene.multi.length ? scene.multi : scene.selectedId ? [scene.selectedId] : undefined, eighth = Math.PI / 4, step = event.shiftKey;
    const keys: Record<string, () => void> = {
      Enter: () => { const object = scene.objects.find(({ id }) => id === scene.selectedId); if (object?.interior && !scene.placement && !scene.connection) this.actions.enter(object.id); },
      Escape: () => { this.stop(); this.actions.cancel(); },
      " ": () => { this.space = true; },
      ArrowLeft: () => step ? this.turn(-.2) : this.pan(60, 0), ArrowRight: () => step ? this.turn(.2) : this.pan(-60, 0),
      ArrowUp: () => step ? this.turn(0, .12) : this.pan(0, 60), ArrowDown: () => step ? this.turn(0, -.12) : this.pan(0, -60),
      "+": () => this.zoom(1.25), "=": () => this.zoom(1.25), "-": () => this.zoom(.8),
      "1": () => this.look("front"), "3": () => this.look("side"), "7": () => this.look("top"), "0": () => this.look("corner"), Home: () => this.look("corner"),
      f: () => this.fit(chosen), q: () => this.turn(-eighth), e: () => this.turn(eighth), r: () => this.spin(),
    };
    const run = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (run) { event.preventDefault(); run(); }
  };
  private readonly keyUp = (event: KeyboardEvent) => { if (event.key === " ") this.space = false; };
  private readonly blur = () => { this.space = false; };
  private readonly contextLost = (event: Event) => { event.preventDefault(); if (!this.disposed) { this.fail(); this.destroy(); } };

  destroy() {
    if (this.disposed) return;
    this.disposed = true;
    this.stopReplay?.();
    if (this.frame) cancelAnimationFrame(this.frame);
    this.observer?.disconnect();
    if (!this.renderer) return;
    remembered.set(this.parts.viewId, { pose: this.goal, flat: this.view.flat });
    this.listen(false);
    for (const id of [...this.links.keys()]) this.removeLink(id);
    for (const child of this.plates.children) (child as Mesh).geometry.dispose();
    clear(this.base);
    this.frameShape.dispose(); this.fillShape.dispose();
    for (const material of this.paints.values()) material.dispose();
    this.shop.dispose();
    this.sun.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.overlay.remove();
  }
}

function groupArea({ positions }: WorldGroup): Box | undefined {
  if (!positions.length) return undefined;
  const xs = positions.map(({ x }) => x), ys = positions.map(({ y }) => y), room = .78;
  return { left: Math.min(...xs) - room, right: Math.max(...xs) + room, top: Math.min(...ys) - room, bottom: Math.max(...ys) + room };
}
function pill(context: CanvasRenderingContext2D, { left, top, right, bottom }: Box, radius: number, fill: string, stroke: string) {
  context.beginPath(); context.roundRect(left, top, right - left, bottom - top, radius);
  context.fillStyle = fill; context.fill(); context.strokeStyle = stroke; context.lineWidth = 1; context.stroke();
}
/** Removes children that own their geometry and material. */
function clear(group: Group) {
  for (const child of group.children as (Object3D & Partial<Mesh>)[]) { child.geometry?.dispose(); for (const material of [child.material ?? []].flat()) material.dispose(); }
  group.clear();
}
