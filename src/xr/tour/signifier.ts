/**
 * Where to look during the VR tour: a pulsing golden halo around the target (a whole panel, one button on a panel,
 * or the robot's tool), a bobbing 3D arrow pointing at it, and, when the target is out of view, a chevron at the
 * edge of the user's view pointing the way. All drawn on top (no depth test) so nothing hides them.
 */
import * as THREE from 'three';
import type { Panel } from '../ui/panel';

const GOLD = '#ffcf33';
/** A resolved target in world space: center, the way it faces, its size (m) and, for panels, its orientation. */
export interface TourTarget { pos: THREE.Vector3; normal: THREE.Vector3; w: number; h: number; quat?: THREE.Quaternion; round?: boolean }

function frameGeometry(w: number, h: number, t: number, r: number): THREE.ShapeGeometry {
  const rr = (s: THREE.Path, x: number, y: number, ww: number, hh: number, rad: number) => {
    s.moveTo(x + rad, y); s.lineTo(x + ww - rad, y); s.quadraticCurveTo(x + ww, y, x + ww, y + rad);
    s.lineTo(x + ww, y + hh - rad); s.quadraticCurveTo(x + ww, y + hh, x + ww - rad, y + hh);
    s.lineTo(x + rad, y + hh); s.quadraticCurveTo(x, y + hh, x, y + hh - rad); s.lineTo(x, y + rad); s.quadraticCurveTo(x, y, x + rad, y);
  };
  const shape = new THREE.Shape(); rr(shape, -w / 2 - t, -h / 2 - t, w + 2 * t, h + 2 * t, r + t);
  const hole = new THREE.Path(); rr(hole, -w / 2, -h / 2, w, h, r);
  shape.holes.push(hole);
  return new THREE.ShapeGeometry(shape, 6);
}
const onTop = (m: THREE.Material, order: number, o: THREE.Object3D) => { m.depthTest = false; m.transparent = true; o.renderOrder = order; };

export class TourSignifier {
  private halo = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: GOLD, side: THREE.DoubleSide, toneMapped: false }));
  private glow = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: GOLD, side: THREE.DoubleSide, toneMapped: false, opacity: 0.25 }));
  private ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.08, 10, 48), new THREE.MeshBasicMaterial({ color: GOLD, toneMapped: false }));
  private arrow = new THREE.Group();
  private edge = new THREE.Group();
  private size = '';
  private t = 0;

  constructor(private scene: THREE.Scene, private camera: THREE.Camera) {
    onTop(this.halo.material, 40, this.halo); onTop(this.glow.material, 39, this.glow); onTop(this.ring.material, 40, this.ring);
    // arrow: shaft + head, built pointing down -Y (tip at the origin)
    const mat = new THREE.MeshBasicMaterial({ color: GOLD, toneMapped: false });
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.07, 20), mat); head.rotation.x = Math.PI; head.position.y = 0.035;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.09, 12), mat); shaft.position.y = 0.115;
    const edgeMat = new THREE.MeshBasicMaterial({ color: GOLD, toneMapped: false, side: THREE.DoubleSide });
    onTop(mat, 41, head); onTop(mat, 41, shaft);
    this.arrow.add(head, shaft);
    // edge chevron (camera space): a flat "›" pointing +X
    const chev = new THREE.Shape(); chev.moveTo(-0.02, 0.035); chev.lineTo(0.025, 0); chev.lineTo(-0.02, -0.035); chev.lineTo(-0.008, 0); chev.closePath();
    const c1 = new THREE.Mesh(new THREE.ShapeGeometry(chev), edgeMat), c2 = c1.clone(); c2.position.x = -0.03;
    onTop(edgeMat, 42, c1); c2.renderOrder = 42;
    this.edge.add(c1, c2);
    for (const o of [this.halo, this.glow, this.ring, this.arrow]) { o.visible = false; scene.add(o); }
    this.edge.visible = false;
    camera.add(this.edge);
  }

  /** Per frame. `target` null hides everything. */
  update(dt: number, target: TourTarget | null) {
    this.t += dt;
    const show = !!target;
    this.halo.visible = this.glow.visible = show && !target!.round;
    this.ring.visible = show && !!target!.round;
    this.arrow.visible = show;
    this.edge.visible = false;
    if (!target) return;
    const pulse = 0.5 + 0.5 * Math.sin(this.t * 4);
    // halo
    if (target.round) {
      this.ring.position.copy(target.pos);
      this.ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), target.normal);
      this.ring.scale.setScalar(target.w / 2 * (1 + 0.12 * pulse));
      (this.ring.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.4 * pulse;
    } else {
      const key = `${target.w.toFixed(3)}x${target.h.toFixed(3)}`;
      if (key !== this.size) {
        this.size = key;
        const r = Math.min(target.w, target.h) * 0.12;
        this.halo.geometry.dispose(); this.halo.geometry = frameGeometry(target.w + 0.02, target.h + 0.02, 0.008, r);
        this.glow.geometry.dispose(); this.glow.geometry = frameGeometry(target.w + 0.04, target.h + 0.04, 0.02, r + 0.01);
      }
      for (const m of [this.halo, this.glow]) {
        m.position.copy(target.pos).addScaledVector(target.normal, 0.004);
        if (target.quat) m.quaternion.copy(target.quat); else m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), target.normal);
      }
      this.glow.scale.setScalar(1 + 0.02 * pulse);
      (this.halo.material as THREE.MeshBasicMaterial).opacity = 0.65 + 0.35 * pulse;
      (this.glow.material as THREE.MeshBasicMaterial).opacity = 0.12 + 0.2 * pulse;
    }
    // arrow: hovering above/in front of the target, tip toward it, bobbing
    const camPos = this.camera.getWorldPosition(new THREE.Vector3());
    // above the tool (world up: Tandem is Z-up), or just above a panel target's top edge (the panel's own up)
    const away = target.round || !target.quat ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0).applyQuaternion(target.quat);
    const tip = target.pos.clone().addScaledVector(away, (target.round ? target.w : target.h) / 2 + 0.02).addScaledVector(target.normal, target.round ? 0 : 0.01);
    const bob = 0.03 * (0.5 + 0.5 * Math.sin(this.t * 3.2));
    this.arrow.position.copy(tip).addScaledVector(away, bob);
    this.arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), away);
    this.arrow.scale.setScalar(Math.max(1, camPos.distanceTo(tip) / 1.2));
    // off-screen: a chevron at the edge of view, pointing the way
    this.camera.updateMatrixWorld();
    const local = this.camera.worldToLocal(target.pos.clone());
    const ang = Math.acos(THREE.MathUtils.clamp(-local.z / Math.max(1e-6, local.length()), -1, 1));
    if (ang > 0.6) {
      const dir = new THREE.Vector2(local.x, local.y);
      if (dir.lengthSq() < 1e-6) dir.set(1, 0); // straight behind: turn right
      dir.normalize();
      this.edge.visible = true;
      this.edge.position.set(dir.x * 0.22, dir.y * 0.14, -0.6);
      this.edge.rotation.set(0, 0, Math.atan2(dir.y, dir.x));
      this.edge.scale.setScalar(1 + 0.15 * pulse);
    }
  }

  /** A panel (or one button on it) as a target, using the panel's flat or curved surface. */
  static panelTarget(p: Panel, hit?: { x: number; y: number; w: number; h: number }): TourTarget {
    p.group.updateMatrixWorld(true);
    const r = hit ?? { x: 0, y: 0, w: p.W, h: p.H };
    const u = (r.x + r.w / 2) / p.W, v = (r.y + r.h / 2) / p.H;
    let local: THREE.Vector3, yaw = 0;
    if (p.curved) {
      const R = p.curved, th = p.wM / R;
      if (hit) {
        const theta = Math.PI - th / 2 + (1 - u) * th;
        local = new THREE.Vector3(R * Math.sin(theta), (0.5 - v) * p.hM, R * Math.cos(theta) + R);
        yaw = Math.PI - theta;
      } else local = new THREE.Vector3(0, 0, R * (1 - Math.cos(th / 2))); // the chord through the panel's edges
    } else local = new THREE.Vector3((u - 0.5) * p.wM, (0.5 - v) * p.hM, 0);
    const w = p.curved && !hit ? 2 * p.curved * Math.sin(p.wM / p.curved / 2) : (r.w / p.W) * p.wM;
    const m = new THREE.Matrix4().multiplyMatrices(p.mesh.matrixWorld, new THREE.Matrix4().compose(local, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw), new THREE.Vector3(1, 1, 1)));
    const pos = new THREE.Vector3(), quat = new THREE.Quaternion();
    m.decompose(pos, quat, new THREE.Vector3());
    return { pos, quat, normal: new THREE.Vector3(0, 0, 1).applyQuaternion(quat), w, h: (r.h / p.H) * p.hM };
  }
  dispose() {
    for (const o of [this.halo, this.glow, this.ring, this.arrow]) this.scene.remove(o);
    this.camera.remove(this.edge);
    this.halo.geometry.dispose(); this.glow.geometry.dispose();
  }
}
