/**
 * Unified input (SPEC-VR §4, §7.3): two hands, each either a Quest controller or a tracked bare hand, turned into one
 * Pointer shape: a ray, a grip pose, a fingertip for poking, and select / squeeze / A-X / thumbstick with edges.
 *  - controller: trigger = select, grip = squeeze, A/X = push-to-talk, thumbstick = teleport / snap turn / scroll
 *  - bare hand: pinch = select (and grab near the tool), fist (all fingers curled) = squeeze, index tip = poke
 */
import * as THREE from 'three';
import type { InputTag } from '../hooks';
import type { PointerLike } from '../ui/panel';

export interface Btn { pressed: boolean; down: boolean; up: boolean }
const btn = (): Btn => ({ pressed: false, down: false, up: false });
function setBtn(b: Btn, v: boolean) { b.down = v && !b.pressed; b.up = !v && b.pressed; b.pressed = v; }

export class Pointer implements PointerLike {
  readonly id: string;
  readonly hand: 'left' | 'right';
  kind: 'controller' | 'hand' | 'none' = 'none';
  source: XRInputSource | null = null;
  readonly ray: THREE.Group;
  readonly grip: THREE.Group;
  readonly handObj: THREE.Group;
  readonly origin = new THREE.Vector3();
  readonly dir = new THREE.Vector3(0, 0, -1);
  readonly gripMatrix = new THREE.Matrix4();
  /** Bare hands: the palm's center and the direction out of the palm (world). */
  readonly palmPos = new THREE.Vector3();
  readonly palmNormal = new THREE.Vector3(0, 0, 1);
  /** Bare hands: wrist → fingers direction (world), for orienting what the hand shows. */
  readonly handFwd = new THREE.Vector3(0, 1, 0);
  readonly gripPos = new THREE.Vector3();
  /** Fingertip (hands) or a point just ahead of the controller, for poking panels. */
  tip: THREE.Vector3 | null = null;
  select = btn(); squeeze = btn(); a = btn(); b = btn(); stick = btn();
  stickX = 0; stickY = 0;
  private selectEvt = false;
  private squeezeEvt = false;
  /** Visuals: the ray line and the cursor dot. */
  readonly line: THREE.Line;
  readonly cursor: THREE.Mesh;
  /** What the ray currently hits (set by the frame loop), in meters. */
  hitDist = 2;
  /** Hide the ray (e.g. while grabbing or poking). */
  rayHidden = false;
  /** Laser color (pairs: the participant's color). */
  constructor(index: number, renderer: THREE.WebGLRenderer, parent: THREE.Object3D) {
    this.hand = index === 0 ? 'left' : 'right';
    this.id = `p${index}`;
    this.ray = renderer.xr.getController(index);
    this.grip = renderer.xr.getControllerGrip(index);
    this.handObj = renderer.xr.getHand(index);
    parent.add(this.ray, this.grip, this.handObj);
    // the browser decides which slot is which hand: follow `handedness`
    const ev = this.ray as unknown as { addEventListener(t: string, f: (e: { data?: XRInputSource }) => void): void };
    ev.addEventListener('connected', (e) => {
      const src = e.data!;
      this.source = src;
      this.kind = src.hand ? 'hand' : 'controller';
      (this as { hand: 'left' | 'right' }).hand = src.handedness === 'left' ? 'left' : 'right';
    });
    ev.addEventListener('disconnected', () => { this.source = null; this.kind = 'none'; });
    ev.addEventListener('selectstart', () => { this.selectEvt = true; });
    ev.addEventListener('selectend', () => { this.selectEvt = false; });
    ev.addEventListener('squeezestart', () => { this.squeezeEvt = true; });
    ev.addEventListener('squeezeend', () => { this.squeezeEvt = false; });
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
    this.line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: '#5cc8ff', transparent: true, opacity: 0.75, depthWrite: false }));
    this.line.renderOrder = 30;
    this.ray.add(this.line);
    this.cursor = new THREE.Mesh(new THREE.RingGeometry(0.006, 0.011, 24), new THREE.MeshBasicMaterial({ color: '#1a8cff', transparent: true, opacity: 0.95, depthTest: false, side: THREE.DoubleSide }));
    this.cursor.renderOrder = 31;
    this.cursor.visible = false;
  }

  get input(): InputTag { return 'pointer'; }
  get connected() { return this.kind !== 'none'; }

  haptic(strength = 0.5, ms = 40) {
    const act = (this.source?.gamepad as (Gamepad & { hapticActuators?: { pulse(v: number, ms: number): Promise<boolean> }[] }) | undefined)?.hapticActuators?.[0];
    void act?.pulse(strength, ms).catch(() => undefined);
  }

  /** Read poses and buttons for this frame (world space). Call after the rig's matrices are updated. */
  update() {
    this.ray.updateMatrixWorld(true);
    this.ray.getWorldPosition(this.origin);
    this.dir.set(0, 0, -1).transformDirection(this.ray.matrixWorld);
    this.tip = null;
    if (this.kind === 'hand') {
      const joints = (this.handObj as unknown as { joints: Record<string, THREE.Object3D | undefined> }).joints ?? {};
      const wrist = joints.wrist, index = joints['index-finger-tip'], thumb = joints['thumb-tip'];
      if (wrist) {
        wrist.updateMatrixWorld(true); this.gripMatrix.copy(wrist.matrixWorld);
        // WebXR joint frames: -Y points out of the palm; -Z points along the hand toward the fingers
        this.palmNormal.set(0, -1, 0).transformDirection(wrist.matrixWorld);
        this.handFwd.set(0, 0, -1).transformDirection(wrist.matrixWorld);
        const mid = joints['middle-finger-metacarpal'];
        if (mid) { mid.updateMatrixWorld(true); this.palmPos.setFromMatrixPosition(mid.matrixWorld); }
        else this.palmPos.setFromMatrixPosition(wrist.matrixWorld);
      }
      if (index) { index.updateMatrixWorld(true); this.tip = new THREE.Vector3().setFromMatrixPosition(index.matrixWorld); }
      // the grab point for hands is between thumb and index (where a pinch closes)
      if (index && thumb) {
        thumb.updateMatrixWorld(true);
        const t = new THREE.Vector3().setFromMatrixPosition(thumb.matrixWorld);
        const p = this.tip!.clone().add(t).multiplyScalar(0.5);
        this.gripMatrix.setPosition(p);
      }
      setBtn(this.select, this.selectEvt);
      setBtn(this.squeeze, this.squeezeEvt || this.fist(joints));
      setBtn(this.a, false); setBtn(this.b, false); setBtn(this.stick, false);
      this.stickX = this.stickY = 0;
    } else if (this.kind === 'controller') {
      this.grip.updateMatrixWorld(true);
      this.gripMatrix.copy(this.grip.matrixWorld);
      this.tip = new THREE.Vector3(0, -0.02, -0.06).applyMatrix4(this.ray.matrixWorld);
      const gp = this.source?.gamepad;
      setBtn(this.select, this.selectEvt || !!gp?.buttons[0]?.pressed);
      setBtn(this.squeeze, this.squeezeEvt || !!gp?.buttons[1]?.pressed);
      setBtn(this.stick, !!gp?.buttons[3]?.pressed);
      setBtn(this.a, !!gp?.buttons[4]?.pressed);
      setBtn(this.b, !!gp?.buttons[5]?.pressed);
      this.stickX = gp?.axes[2] ?? 0; this.stickY = gp?.axes[3] ?? 0;
    } else {
      for (const b of [this.select, this.squeeze, this.a, this.b, this.stick]) setBtn(b, false);
      this.stickX = this.stickY = 0;
    }
    this.gripPos.setFromMatrixPosition(this.gripMatrix);
    this.line.visible = this.connected && !this.rayHidden;
    this.line.scale.z = Math.max(0.02, this.hitDist);
  }

  /** A closed fist: every fingertip near the palm. */
  private fist(j: Record<string, THREE.Object3D | undefined>): boolean {
    const palm = j['middle-finger-metacarpal'] ?? j.wrist;
    if (!palm) return false;
    const pp = new THREE.Vector3().setFromMatrixPosition(palm.matrixWorld);
    let curled = 0;
    for (const f of ['index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip']) {
      const o = j[f]; if (!o) return false;
      o.updateMatrixWorld(true);
      if (new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).distanceTo(pp) < 0.065) curled++;
    }
    return curled >= 4;
  }
  /**
   * Bare hands: how the hand is turned relative to the head. +1 = palm toward the face, -1 = back of the hand toward
   * the face (a relaxed, palm-down hand held in view). Only meaningful for `kind === 'hand'`.
   */
  palmToward(head: THREE.Vector3): number {
    return this.palmNormal.dot(head.clone().sub(this.palmPos).normalize());
  }
  /** Is the inside of the wrist turned toward `head` (for the wrist menu)? */
  wristFacing(head: THREE.Vector3): boolean {
    if (!this.connected) return false;
    const n = this.kind === 'hand' ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(-1, 0, 0).multiplyScalar(this.hand === 'left' ? -1 : 1);
    n.transformDirection(this.gripMatrix);
    const to = head.clone().sub(this.gripPos).normalize();
    return n.dot(to) > 0.55;
  }
}
