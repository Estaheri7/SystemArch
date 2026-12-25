import type { Part, Skin } from "@systemarch/interchange/render";
import {
  BoxGeometry, BufferAttribute, Color, CylinderGeometry, DoubleSide, Group, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, SphereGeometry, TorusGeometry, Vector3,
} from "three";
import type { BufferGeometry, Material } from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const toX = new Matrix4().makeBasis(new Vector3(0, 0, 1), new Vector3(1, 0, 0), new Vector3(0, 1, 0));
const toZ = new Matrix4().makeBasis(new Vector3(0, 1, 0), new Vector3(0, 0, 1), new Vector3(1, 0, 0));

function shapeOf({ kind, size: [w, h, d], axis = "y", taper = 1, sides }: Part, fine: boolean): BufferGeometry {
  if (kind === "box") {
    const least = Math.min(w, h, d);
    return least < .1 || !fine ? new BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, 2, Math.min(.024, least * .18));
  }
  if (kind === "ring") {
    const wide = axis === "x" ? h : w, thick = axis === "x" ? w : axis === "y" ? h : d;
    const ring = new TorusGeometry((wide - thick) / 2, thick / 2, fine ? 10 : 5, sides ?? (fine ? 40 : 18));
    return axis === "y" ? ring.rotateX(Math.PI / 2) : axis === "x" ? ring.rotateY(Math.PI / 2) : ring;
  }
  const shape = kind === "ball" ? new SphereGeometry(.5, fine ? 22 : 12, fine ? 14 : 8) : new CylinderGeometry(.5 * taper, .5, 1, sides ?? (fine ? 28 : 14));
  if (axis === "x") shape.applyMatrix4(toX);
  if (axis === "z") shape.applyMatrix4(toZ);
  return shape.scale(w, h, d);
}

function geometryOf(part: Part, color: Color, fine: boolean): BufferGeometry {
  let shape = shapeOf(part, fine);
  if (shape.index) { const flat = shape.toNonIndexed(); shape.dispose(); shape = flat; }
  shape.deleteAttribute("uv");
  // Few sides mean real edges, so they must not be shaded as one round surface.
  if (part.sides) shape.computeVertexNormals();
  shape.clearGroups();
  if (part.turn) shape.rotateY(-part.turn * Math.PI / 180);
  shape.translate(part.at[0], part.at[1] + part.size[1] / 2, part.at[2]);
  const count = shape.getAttribute("position").count, colors = new Float32Array(count * 3);
  for (let index = 0; index < count; index++) color.toArray(colors, index * 3);
  return shape.setAttribute("color", new BufferAttribute(colors, 3));
}

interface Model { solid: BufferGeometry; ghost?: BufferGeometry }

/** Builds the 3D models. `fine` is off in crowded worlds, where round edges would only cost time. Components with the same look share their geometry. */
export class ModelShop {
  private readonly models = new Map<string, Model>();
  private readonly materials: Record<"plain" | "dim", { solid: Material[]; ghost: Material }>;
  constructor() {
    const set = (opacity: number) => {
      const fade = opacity < 1 && { transparent: true, opacity };
      return {
        solid: [new MeshStandardMaterial({ vertexColors: true, roughness: .58, metalness: .06, ...fade }), new MeshBasicMaterial({ vertexColors: true, ...fade })],
        ghost: new MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: .2 * opacity, depthWrite: false, side: DoubleSide, roughness: .2 }),
      };
    };
    this.materials = { plain: set(1), dim: set(.2) };
  }
  private model(skin: Skin, fine: boolean): Model {
    const key = `${skin.id}/${fine}`, known = this.models.get(key);
    if (known) return known;
    const lit: BufferGeometry[] = [], glow: BufferGeometry[] = [], ghost: BufferGeometry[] = [];
    for (const part of skin.parts) {
      (part.tint === "ghost" ? ghost : part.tint === "glow" || part.tint === "lamp" ? glow : lit).push(geometryOf(part, new Color(skin.colors[part.tint]), fine));
    }
    const sum = (list: BufferGeometry[]) => list.reduce((total, entry) => total + entry.getAttribute("position").count, 0), litCount = sum(lit);
    const solid = mergeGeometries([...lit, ...glow]);
    solid.addGroup(0, litCount, 0);
    if (glow.length) solid.addGroup(litCount, sum(glow), 1);
    const model: Model = { solid, ...(ghost.length && { ghost: mergeGeometries(ghost) }) };
    for (const part of [...lit, ...glow, ...ghost]) part.dispose();
    this.models.set(key, model);
    return model;
  }
  /** The geometry stays with the shop, so a finished mesh needs no cleanup of its own. */
  build(skin: Skin, dim: boolean, fine: boolean): Group {
    const { solid, ghost } = this.model(skin, fine), materials = this.materials[dim ? "dim" : "plain"], group = new Group();
    const body = new Mesh(solid, materials.solid);
    body.castShadow = !dim;
    body.receiveShadow = true;
    group.add(body);
    if (ghost) group.add(new Mesh(ghost, materials.ghost));
    return group;
  }
  dispose() {
    for (const { solid, ghost } of this.models.values()) { solid.dispose(); ghost?.dispose(); }
    for (const { solid, ghost } of Object.values(this.materials)) for (const material of [...solid, ghost]) material.dispose();
    this.models.clear();
  }
}
