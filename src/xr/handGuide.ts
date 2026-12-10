/**
 * Grab-and-hand-guide lead-through (SPEC-VR §7.1). When jogging is allowed, the tool flange shows a soft ring when a
 * hand or controller comes within ~10 cm. Grab (grip button, or a pinch / fist near the tool) and the hand pose, with
 * the offset captured at grab time, becomes the TCP target; IK is solved each frame from the current joints (30
 * iterations, as the desktop hand guide). If IK fails or the pose would collide, the robot keeps its last valid pose,
 * the ring turns red, a ghost shows where the user is pulling, and controllers pulse. A rotation lock guides position
 * only. Hand guiding must be switched on (pendant Jog screen or Settings: off / position only / position and
 * rotation), as on a real cobot; while it is off the tool shows no ring and a grab only explains how to turn it on.
 * The other hand's trigger (or the pendant's Teach key) teaches a target at the current pose.
 */
import * as THREE from 'three';
import { host } from '../simHost';
import { useApp } from '../store';
import { act } from './actions';
import { toast } from '../store';
import { vrPrefs } from './prefs';
import type { Pointer } from './input';

const NEAR = 0.1;
export class HandGuide {
  readonly ring: THREE.Mesh;
  private ghost: THREE.Mesh;
  private holder: Pointer | null = null;
  private offset = new THREE.Matrix4();
  private grabRot = new THREE.Quaternion();
  private failPulse = 0;
  private offHintAt = 0;
  blocked = false;
  /** Pairs: may this viewer guide now (role/lock check)? */
  allowed: () => boolean = () => true;

  constructor(scene: THREE.Scene) {
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.006, 10, 48), new THREE.MeshBasicMaterial({ color: '#2fb84a', transparent: true, opacity: 0, depthTest: false }));
    this.ring.renderOrder = 15;
    this.ghost = new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 12), new THREE.MeshBasicMaterial({ color: '#ef4b5f', transparent: true, opacity: 0.35, depthTest: false }));
    this.ghost.visible = false;
    scene.add(this.ring, this.ghost);
  }
  get active() { return !!this.holder; }
  /** May the arm be jogged now (not running or grading)? */
  private jogAllowed() { const s = useApp.getState(); return s.runState === 'idle' && !s.grading && this.allowed(); }
  private tcpWorld(): THREE.Matrix4 { return new THREE.Matrix4().fromArray(host.sim.tcpWorld(host.arm())); }

  /** Per frame. Returns true if a pointer is using the tool (so it shouldn't drive panels). */
  update(dt: number, pointers: Pointer[]): Set<Pointer> {
    const busy = new Set<Pointer>();
    if (!host.sim) return busy;
    const T = this.tcpWorld();
    const tcp = new THREE.Vector3().setFromMatrixPosition(T);
    this.ring.position.copy(tcp);
    this.ring.quaternion.setFromRotationMatrix(T);
    // proximity glow
    let near = Infinity;
    for (const p of pointers) if (p.connected) near = Math.min(near, p.gripPos.distanceTo(tcp));
    const on = vrPrefs.guide !== 'off';
    const ok = this.jogAllowed() && on;
    // hand guiding off: a grab near the tool only says how to turn it on
    if (!on && !this.holder) {
      for (const p of pointers) {
        if (!p.connected || p.gripPos.distanceTo(tcp) > NEAR || !(p.squeeze.down || (p.kind === 'hand' && p.select.down))) continue;
        if (performance.now() > this.offHintAt) { toast('Hand guiding is off. Turn it on from the pendant\'s Jog screen.'); this.offHintAt = performance.now() + 4000; }
        p.haptic(0.2, 30);
      }
    }
    const mat = this.ring.material as THREE.MeshBasicMaterial;
    const glow = this.holder ? 1 : !on ? 0 : ok && near < NEAR * 2 ? Math.max(0, 1 - (near - NEAR) / NEAR) : 0;
    mat.opacity += ((this.holder || (on && near < NEAR) ? 0.9 : glow * 0.5) - mat.opacity) * Math.min(1, dt * 10);
    mat.color.set(this.blocked ? '#ef4b5f' : this.holder ? '#2fb84a' : '#5cc8ff');
    this.ring.scale.setScalar(this.holder ? 1.15 : 1 + 0.08 * Math.sin(performance.now() / 300) * glow);

    // start a grab
    if (!this.holder && ok) {
      for (const p of pointers) {
        if (!p.connected || p.gripPos.distanceTo(tcp) > NEAR) continue;
        const grab = p.squeeze.down || (p.kind === 'hand' && p.select.down);
        if (!grab) continue;
        this.holder = p;
        this.offset.copy(p.gripMatrix).invert().multiply(T);
        this.grabRot.setFromRotationMatrix(T);
        act({ k: 'guideStart' }, 'grab');
        p.haptic(0.6, 50);
        break;
      }
    }
    if (this.holder) {
      const p = this.holder;
      busy.add(p);
      const released = !p.connected || (p.kind === 'hand' ? !p.select.pressed && !p.squeeze.pressed : !p.squeeze.pressed);
      if (released || !this.jogAllowed() || !on) { this.release(); return busy; }
      const target = p.gripMatrix.clone().multiply(this.offset);
      if (vrPrefs.guide === 'position') {
        const pos = new THREE.Vector3().setFromMatrixPosition(target);
        target.makeRotationFromQuaternion(this.grabRot).setPosition(pos);
      }
      const before = host.sim.rs(host.arm()).q.join(',');
      act({ k: 'guide', m: target.toArray() }, 'grab');
      const moved = host.sim.rs(host.arm()).q.join(',') !== before;
      const want = new THREE.Vector3().setFromMatrixPosition(target);
      const now = new THREE.Vector3().setFromMatrixPosition(this.tcpWorld());
      // blocked if the robot didn't follow (IK failure, joint limit, collision)
      this.blocked = useApp.getState().handGuideBlocked || (!moved && want.distanceTo(now) > 0.01);
      this.ghost.visible = this.blocked;
      this.ghost.position.copy(want);
      this.failPulse -= dt;
      if (this.blocked && this.failPulse <= 0) { p.haptic(0.8, 60); this.failPulse = 0.35; }
      // teach while holding: the other hand's trigger
      for (const o of pointers) if (o !== p && o.connected && o.kind === 'controller' && o.select.down) { act({ k: 'teach' }, 'grab'); o.haptic(0.5, 40); busy.add(o); }
    }
    return busy;
  }
  release() {
    if (!this.holder) return;
    this.holder = null;
    this.blocked = false;
    this.ghost.visible = false;
    act({ k: 'guideEnd' }, 'grab');
  }
  dispose(scene: THREE.Scene) { this.release(); scene.remove(this.ring, this.ghost); }
}
