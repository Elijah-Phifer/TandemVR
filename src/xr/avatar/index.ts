/**
 * The AI partner's embodied avatar (SPEC-VR §9.3): a stylized low-poly character built from simple shapes
 * (well under 10k triangles, two materials plus the face screen), in the Frutiger Aero palette. It stands across the
 * table facing the user, and shows states: idle (breathing, blinking), listening (leans in), thinking (looks at the
 * robot, tool pills beside it), talking (mouth driven by the TTS level), happy (passed), concerned (fault).
 * It can point at a target or object when the condition allows (`point_at`, visual only).
 *
 * Placeholder look until the author's reference image (public/avatar/reference.png) arrives: a rounded body, a
 * floating head with a glass visor showing the eyes and mouth, and two floating hands. Original design.
 */
import * as THREE from 'three';

export type AvatarState = 'idle' | 'listening' | 'thinking' | 'talking' | 'happy' | 'concerned';

function faceTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  return { c, g: c.getContext('2d')!, tex: new THREE.CanvasTexture(c) };
}

export class Avatar {
  readonly group = new THREE.Group();
  private body: THREE.Mesh;
  private head = new THREE.Group();
  private face: ReturnType<typeof faceTexture>;
  private hands: THREE.Mesh[] = [];
  private caption: { c: HTMLCanvasElement; g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; sprite: THREE.Sprite; text: string };
  private pills: { c: HTMLCanvasElement; g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; sprite: THREE.Sprite; text: string };
  state: AvatarState = 'idle';
  private stateT = 0;
  private t = 0;
  private blink = 0;
  private nextBlink = 2;
  private mouth = 0;
  private lookTarget = new THREE.Vector3();
  private pointTarget: THREE.Vector3 | null = null;
  private pointT = 0;
  private faceKey = '';

  constructor() {
    this.group.name = 'xr-avatar';
    // Z-up world: build in Y-up then rotate
    const inner = new THREE.Group();
    inner.rotation.x = Math.PI / 2;
    this.group.add(inner);
    const shell = new THREE.MeshStandardMaterial({ color: '#f4f9ff', roughness: 0.25, metalness: 0.05, flatShading: true });
    const accent = new THREE.MeshStandardMaterial({ color: '#1a8cff', roughness: 0.3, metalness: 0.1, flatShading: true, emissive: '#0b5fc4', emissiveIntensity: 0.15 });
    // body: a soft lathe (bell) shape
    const pts = [[0, 0], [0.16, 0.02], [0.2, 0.12], [0.19, 0.38], [0.15, 0.56], [0.08, 0.64], [0, 0.66]].map(([x, y]) => new THREE.Vector2(x, y));
    this.body = new THREE.Mesh(new THREE.LatheGeometry(pts, 14), shell);
    this.body.position.y = 0.55;
    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.195, 0.018, 6, 20), accent);
    belt.rotation.x = Math.PI / 2; belt.position.y = 0.55 + 0.2;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.17, 0.08, 14), accent);
    base.position.y = 0.04;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.48, 8), shell);
    stem.position.y = 0.32;
    inner.add(this.body, belt, base, stem);
    // head
    this.head.position.y = 1.36;
    const skull = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 1), shell);
    skull.scale.set(1.15, 0.95, 1);
    this.face = faceTexture();
    this.face.tex.colorSpace = THREE.SRGBColorSpace;
    const visor = new THREE.Mesh(new THREE.SphereGeometry(0.152, 20, 12, -0.9, 1.8, 0.95, 1.2), new THREE.MeshBasicMaterial({ map: this.face.tex, toneMapped: false }));
    visor.scale.set(1.17, 0.97, 1.03);
    visor.rotation.y = Math.PI / 2 - Math.PI / 2; // visor faces +Z (toward the user after placement)
    const ear = (s: number) => { const e = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.03, 10), accent); e.rotation.z = Math.PI / 2; e.position.x = s * 0.185; return e; };
    const antenna = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), accent);
    antenna.position.y = 0.2;
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.06, 6), accent);
    stalk.position.y = 0.165;
    this.head.add(skull, visor, ear(-1), ear(1), antenna, stalk);
    inner.add(this.head);
    // floating hands
    for (const s of [-1, 1]) {
      const h = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), shell);
      h.scale.set(1, 0.8, 1.1);
      h.position.set(s * 0.3, 0.95, 0.05);
      h.userData.rest = h.position.clone();
      inner.add(h);
      this.hands.push(h);
    }
    // caption under the avatar, tool pills beside it
    const mk = (w: number, h: number) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, toneMapped: false }));
      sprite.renderOrder = 25;
      return { c, g: c.getContext('2d')!, tex, sprite, text: '\u0000' };
    };
    this.caption = mk(1024, 192);
    this.caption.sprite.scale.set(0.9, 0.169, 1);
    this.caption.sprite.position.set(0, 0, 0.42);
    this.pills = mk(512, 96);
    this.pills.sprite.scale.set(0.42, 0.079, 1);
    this.pills.sprite.position.set(0, 0, 1.72);
    this.group.add(this.caption.sprite, this.pills.sprite);
    this.drawFace();
    this.setCaption('');
    this.setPill('');
  }

  /** Stand at `pos` (world, on the floor) facing `toward`. */
  place(pos: THREE.Vector3, toward: THREE.Vector3) {
    this.group.position.copy(pos);
    this.group.rotation.set(0, 0, Math.atan2(toward.y - pos.y, toward.x - pos.x) - Math.PI / 2 + Math.PI);
    this.group.rotation.z = Math.atan2(-(toward.x - pos.x), toward.y - pos.y) + Math.PI;
    this.lookTarget.copy(toward);
  }
  setState(s: AvatarState) { if (s !== this.state) { this.state = s; this.stateT = 0; } }
  lookAt(p: THREE.Vector3) { this.lookTarget.copy(p); }
  /** Point at a world position for a few seconds (visual only). */
  pointAt(p: THREE.Vector3) { this.pointTarget = p.clone(); this.pointT = 3.5; }

  setCaption(text: string) {
    if (text === this.caption.text) return;
    this.caption.text = text;
    const { c, g, tex, sprite } = this.caption;
    g.clearRect(0, 0, c.width, c.height);
    sprite.visible = !!text;
    if (text) {
      g.font = '600 40px Inter, system-ui, sans-serif';
      const words = text.split(/\s+/); const lines: string[] = []; let line = '';
      for (const w of words) { const t = line ? `${line} ${w}` : w; if (g.measureText(t).width > c.width - 80 && line) { lines.push(line); line = w; } else line = t; }
      lines.push(line);
      const show = lines.slice(-3);
      const h = show.length * 52 + 30;
      g.fillStyle = 'rgba(13,34,64,0.78)'; g.beginPath(); g.roundRect(10, c.height - h - 6, c.width - 20, h, 28); g.fill();
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
      show.forEach((l, i) => g.fillText(l, c.width / 2, c.height - h - 6 + 15 + 26 + i * 52));
    }
    tex.needsUpdate = true;
  }
  setPill(text: string) {
    if (text === this.pills.text) return;
    this.pills.text = text;
    const { c, g, tex, sprite } = this.pills;
    g.clearRect(0, 0, c.width, c.height);
    sprite.visible = !!text;
    if (text) {
      g.font = '650 38px Inter, system-ui, sans-serif';
      const w = Math.min(c.width - 10, g.measureText(text).width + 60);
      g.fillStyle = 'rgba(139,92,246,0.92)'; g.beginPath(); g.roundRect((c.width - w) / 2, 10, w, 76, 38); g.fill();
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, c.width / 2, 49);
    }
    tex.needsUpdate = true;
  }

  private drawFace() {
    const open = this.blink > 0 ? 0.12 : 1;
    const key = `${this.state}|${open}|${Math.round(this.mouth * 8)}`;
    if (key === this.faceKey) return;
    this.faceKey = key;
    const { c, g, tex } = this.face;
    const grd = g.createLinearGradient(0, 0, 0, c.height); grd.addColorStop(0, '#0f2a4d'); grd.addColorStop(1, '#0b1d36');
    g.fillStyle = grd; g.fillRect(0, 0, c.width, c.height);
    const eyeCol = this.state === 'concerned' ? '#ffb4bd' : this.state === 'happy' ? '#9ff0b0' : '#7fd8ff';
    g.fillStyle = eyeCol; g.strokeStyle = eyeCol; g.lineWidth = 9; g.lineCap = 'round';
    const ey = 52;
    for (const ex of [90, 166]) {
      if (this.state === 'happy') { g.beginPath(); g.arc(ex, ey + 6, 16, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); continue; }
      g.beginPath(); g.ellipse(ex, ey, 12, 20 * open, 0, 0, Math.PI * 2); g.fill();
      if (this.state === 'concerned') { g.beginPath(); g.moveTo(ex - 18, ey - 30 + (ex < 128 ? 6 : 0)); g.lineTo(ex + 18, ey - 30 + (ex < 128 ? 0 : 6)); g.stroke(); }
    }
    // mouth
    const m = this.mouth;
    g.beginPath();
    if (m > 0.05) { g.ellipse(128, 96, 18 + m * 8, 3 + m * 14, 0, 0, Math.PI * 2); g.fill(); }
    else if (this.state === 'concerned') { g.arc(128, 108, 14, Math.PI * 1.15, Math.PI * 1.85); g.stroke(); }
    else { g.arc(128, 86, 16, Math.PI * 0.15, Math.PI * 0.85); g.stroke(); }
    tex.needsUpdate = true;
  }

  /** Animate. `mouth` is the speech level (0..1). */
  update(dt: number, mouth: number) {
    this.t += dt; this.stateT += dt;
    this.mouth = mouth;
    // blink
    this.nextBlink -= dt;
    if (this.nextBlink <= 0) { this.blink = 0.13; this.nextBlink = 2.5 + ((this.t * 7.13) % 3); }
    if (this.blink > 0) this.blink -= dt;
    // breathing / bob, listening lean, happy bounce
    const inner = this.group.children[0];
    const bob = Math.sin(this.t * 1.6) * 0.008 + (this.state === 'happy' && this.stateT < 2 ? Math.abs(Math.sin(this.stateT * 9)) * 0.05 * (1 - this.stateT / 2) : 0);
    inner.position.z = bob;
    const lean = this.state === 'listening' ? 0.14 : this.state === 'concerned' ? -0.05 : 0;
    inner.rotation.x = THREE.MathUtils.lerp(inner.rotation.x, Math.PI / 2 + lean, Math.min(1, dt * 6));
    // head look-at (yaw/pitch toward the target, in the group's frame)
    const local = this.group.worldToLocal(this.lookTarget.clone());
    const headPos = new THREE.Vector3(0, 0, 1.36);
    const v = local.sub(headPos);
    const yaw = THREE.MathUtils.clamp(Math.atan2(-v.x, -v.y) , -1.1, 1.1);
    const pitch = THREE.MathUtils.clamp(Math.atan2(v.z, Math.hypot(v.x, v.y)), -0.6, 0.5);
    this.head.rotation.y = THREE.MathUtils.lerp(this.head.rotation.y, -yaw, Math.min(1, dt * 5));
    this.head.rotation.x = THREE.MathUtils.lerp(this.head.rotation.x, -pitch, Math.min(1, dt * 5));
    if (this.state === 'thinking') this.head.rotation.z = Math.sin(this.t * 2) * 0.06; else this.head.rotation.z *= 0.9;
    // hands: idle sway, talking gestures, pointing
    this.hands.forEach((h, i) => {
      const rest = h.userData.rest as THREE.Vector3;
      const s = i === 0 ? -1 : 1;
      const target = rest.clone();
      target.y += Math.sin(this.t * 1.3 + i) * 0.015;
      if (this.state === 'talking') { target.y += 0.08 + Math.sin(this.t * 5 + i * 2) * 0.03; target.z += 0.08; }
      if (this.state === 'happy' && this.stateT < 2.5) { target.y += 0.35; target.x += s * 0.08; }
      if (this.pointTarget && i === 1) {
        const p = this.group.worldToLocal(this.pointTarget.clone());
        // inner frame is Y-up: map Z-up local (x, y, z) → (x, z, -y)
        const dir = new THREE.Vector3(p.x, p.z - 0.95, -p.y).normalize();
        target.copy(new THREE.Vector3(0.18, 1.0, 0.05).add(dir.multiplyScalar(0.32)));
      }
      h.position.lerp(target, Math.min(1, dt * 6));
    });
    if (this.pointT > 0) { this.pointT -= dt; if (this.pointT <= 0) this.pointTarget = null; }
    this.drawFace();
  }
  dispose() {
    this.group.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) { (o as THREE.Mesh).geometry?.dispose(); const m = o.material as THREE.MeshBasicMaterial; m.map?.dispose(); m.dispose(); } });
  }
}
