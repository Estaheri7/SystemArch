import { OrthographicCamera, PerspectiveCamera, Vector3 } from "three";
import type { Camera } from "three";

/** Where the viewer stands. Angles are in radians; a yaw of 45° looks along both tile axes. */
export interface Pose { x: number; z: number; yaw: number; pitch: number; distance: number }
export const presets = {
  corner: { yaw: Math.PI / 4, pitch: .6 },
  top: { yaw: 0, pitch: Math.PI / 2 - .0001 },
  front: { yaw: 0, pitch: .12 },
  side: { yaw: Math.PI / 2, pitch: .12 },
} as const;
export type Preset = keyof typeof presets;

const lens = 30 * Math.PI / 180, near = 2.2, full = 13;
const least = .03, steepest = Math.PI / 2 - .0001;

/** A camera that turns around a point on the ground, like in a 3D modeling tool. */
export class Viewpoint {
  pose: Pose = { x: 0, z: 0, ...presets.corner, distance: full };
  flat = false;
  width = 1;
  height = 1;
  /** Size of the drawn area. It limits how far away the viewer can go. */
  span = 10;
  private readonly perspective = new PerspectiveCamera(30);
  private readonly parallel = new OrthographicCamera();
  get camera(): Camera { return this.flat ? this.parallel : this.perspective; }
  get zoom() { return Math.round(full / this.pose.distance * 100); }
  /** Pixels that one tile takes at the middle of the picture. */
  get scale() { return this.height / (2 * Math.tan(lens / 2) * this.pose.distance); }
  clamp(distance: number) { return Math.min(Math.max(90, this.span * 4), Math.max(near, distance)); }

  update() {
    const { x, z, yaw, pitch, distance } = this.pose, aspect = this.width / this.height, far = distance * 6 + this.span * 3 + 60;
    const position = new Vector3(x + Math.sin(yaw) * Math.cos(pitch) * distance, Math.sin(pitch) * distance, z + Math.cos(yaw) * Math.cos(pitch) * distance);
    const half = Math.tan(lens / 2) * distance;
    this.perspective.aspect = aspect;
    this.perspective.near = distance / 60;
    this.perspective.far = far;
    this.parallel.left = -half * aspect; this.parallel.right = half * aspect; this.parallel.top = half; this.parallel.bottom = -half;
    this.parallel.near = -far; this.parallel.far = far;
    for (const camera of [this.perspective, this.parallel]) {
      camera.position.copy(position);
      camera.lookAt(x, 0, z);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    }
  }
  turn(yaw: number, pitch: number) { this.pose = { ...this.pose, yaw: this.pose.yaw + yaw, pitch: Math.min(steepest, Math.max(least, this.pose.pitch + pitch)) }; }
  /** Move by pixels, so that the ground follows the pointer. */
  slide(x: number, y: number) {
    const { yaw, pitch } = this.pose, unit = 1 / this.scale, across = -x * unit, along = -y * unit / Math.max(.25, Math.sin(pitch));
    this.pose = { ...this.pose, x: this.pose.x + Math.cos(yaw) * across + Math.sin(yaw) * along, z: this.pose.z - Math.sin(yaw) * across + Math.cos(yaw) * along };
  }
}
