/**
 * The viewer rig and locomotion (SPEC-VR §5, §6). Tandem's world is Z-up with the table top at z = 0 and the floor at
 * z = -0.75; WebXR is Y-up. The "stage" frame S puts the default standing spot on the floor, Y up and -Z facing the
 * robot; the dolly (camera + hands) moves inside S for teleport, snap turn, recenter and seated mode, and panels
 * live in S so the layout is relative to the cell. The app never moves the camera except by teleport or recenter.
 */
import * as THREE from 'three';
import type { SimCore } from '../sim/SimCore';

export const FLOOR_Z = -0.75;
const SEATED_RAISE = 0.42;

export class Rig {
  readonly stage = new THREE.Group();
  readonly dolly = new THREE.Group();
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.02, 60);
  private fade: THREE.Mesh;
  private fadeT = 0;
  private fadeAction: (() => void) | null = null;
  seated = false;
  heightAdj = 0;
  /** World position of the robot base the stage faces. */
  readonly focus = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.stage.name = 'xr-stage';
    this.stage.matrixAutoUpdate = false;
    this.dolly.name = 'xr-dolly';
    this.stage.add(this.dolly);
    this.dolly.add(this.camera);
    scene.add(this.stage);
    this.fade = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), new THREE.MeshBasicMaterial({ color: '#0d2240', side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false }));
    this.fade.renderOrder = 100;
    this.fade.visible = false;
    this.camera.add(this.fade);
  }

  /** Place the stage about a meter in front of the cell table, facing the robot (SPEC-VR §5). */
  placeFor(sim: SimCore) {
    const base = sim.baseOf(sim.primary);
    this.focus.set(base[12], base[13], base[14]);
    const cam = sim.scene.camera;
    let dx = 1, dy = -0.8;
    if (cam) { dx = cam.position[0] - cam.target[0]; dy = cam.position[1] - cam.target[1]; }
    const n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n;
    // distance: the table edge along that direction plus a comfortable reach
    const table = sim.scene.fixtures.find((f) => f.mount);
    let edge = 0.45;
    if (table) {
      const hx = table.size[0] / 2000, hy = table.size[1] / 2000;
      const cx = table.center[0] / 1000 - this.focus.x, cy = table.center[1] / 1000 - this.focus.y;
      // ray from the robot base along (dx, dy) to the table's rectangle boundary
      const tx = dx !== 0 ? Math.max((cx - hx) / dx, (cx + hx) / dx) : Infinity;
      const ty = dy !== 0 ? Math.max((cy - hy) / dy, (cy + hy) / dy) : Infinity;
      edge = Math.max(0.3, Math.min(tx, ty));
    }
    const dist = Math.max(1.0, edge + 0.42);
    const stand = new THREE.Vector3(this.focus.x + dx * dist, this.focus.y + dy * dist, FLOOR_Z);
    // forward (-Z of S) must point from the stand spot to the robot: world dir (-dx, -dy)
    const yaw = Math.atan2(dx, -dy);
    const m = new THREE.Matrix4().makeTranslation(stand.x, stand.y, stand.z)
      .multiply(new THREE.Matrix4().makeRotationZ(yaw))
      .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
    this.stage.matrix.copy(m);
    this.stage.matrixWorldNeedsUpdate = true;
    this.stage.updateMatrixWorld(true);
  }

  /** The viewer's head in stage coordinates. */
  headStage(): THREE.Vector3 {
    this.camera.updateMatrixWorld(true);
    const p = new THREE.Vector3().setFromMatrixPosition(this.camera.matrixWorld);
    return this.stage.worldToLocal(p);
  }
  headWorld(): THREE.Vector3 { this.camera.updateMatrixWorld(true); return new THREE.Vector3().setFromMatrixPosition(this.camera.matrixWorld); }
  /** World → stage and back. */
  toStage(p: THREE.Vector3) { return this.stage.worldToLocal(p.clone()); }
  toWorld(p: THREE.Vector3) { return this.stage.localToWorld(p.clone()); }

  private applyHeight() { this.dolly.position.y = (this.seated ? SEATED_RAISE : 0) + this.heightAdj; }
  setSeated(on: boolean) { this.seated = on; this.applyHeight(); }
  adjustHeight(d: number) { this.heightAdj = Math.max(-0.4, Math.min(0.6, this.heightAdj + d)); this.applyHeight(); }

  /** Teleport so the head stands over `pStage` (a floor point, stage coordinates). Fades out and in. */
  teleport(pStage: THREE.Vector3) {
    this.withFade(() => {
      const h = this.headStage();
      this.dolly.position.x += pStage.x - h.x;
      this.dolly.position.z += pStage.z - h.z;
    });
  }
  /** Turn the view about the head (degrees, positive = left). */
  snapTurn(deg: number) {
    const h = this.headStage();
    const a = (deg * Math.PI) / 180;
    const p = this.dolly.position.clone().sub(new THREE.Vector3(h.x, this.dolly.position.y, h.z));
    p.applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
    this.dolly.position.set(h.x + p.x, this.dolly.position.y, h.z + p.z);
    this.dolly.rotation.y += a;
  }
  /** Back to the default spot, facing the robot. */
  recenter() {
    this.withFade(() => {
      // yaw of the head inside the dolly
      const q = this.camera.quaternion;
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
      const headYaw = Math.atan2(-fwd.x, -fwd.z);
      this.dolly.rotation.y = -headYaw;
      this.dolly.position.x = 0; this.dolly.position.z = 0;
      this.dolly.updateMatrixWorld(true);
      const h = this.headStage();
      this.dolly.position.x -= h.x; this.dolly.position.z -= h.z;
    });
  }
  private withFade(fn: () => void) { this.fadeAction = fn; this.fadeT = 0.0001; this.fade.visible = true; }
  /** Teleport/recenter fades (no camera motion without a fade). */
  tick(dt: number) {
    if (!this.fadeT) return;
    this.fadeT += dt;
    const half = 0.12;
    if (this.fadeAction && this.fadeT >= half) { this.fadeAction(); this.fadeAction = null; }
    const o = this.fadeT < half ? this.fadeT / half : Math.max(0, 1 - (this.fadeT - half) / half);
    (this.fade.material as THREE.MeshBasicMaterial).opacity = o;
    if (this.fadeT > half * 2) { this.fadeT = 0; this.fade.visible = false; }
  }
  dispose(scene: THREE.Scene) { scene.remove(this.stage); }
}
