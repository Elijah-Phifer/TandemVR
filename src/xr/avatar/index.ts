/**
 * The AI partner's embodied avatar (SPEC-VR §9.3): a sleek floating robot, from the author's reference style
 * (reference/): a glossy white egg-shaped body hovering over a soft shadow, a separate floating head with a black
 * glass visor and glowing blue eyes, and paddle-shaped arms that float beside the body. An original design, with
 * Tandem's blue seam and chest light. It always turns to face the user; the eyes glance at what it is thinking about.
 * States: idle (hover, blink), listening (leans in), thinking (eyes on the robot, tool pills above), talking (chest
 * light and voice bar follow the TTS level), happy (passed: arms up), concerned (fault). It can point an arm at a
 * target or object when the condition allows (`point_at`, visual only). Well under 10k triangles.
 */
import * as THREE from 'three';

export type AvatarState = 'idle' | 'listening' | 'thinking' | 'talking' | 'happy' | 'concerned';

function faceTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 192;
  return { c, g: c.getContext('2d')!, tex: new THREE.CanvasTexture(c) };
}
const HEAD_Y = 1.36, SHOULDER_Y = 1.1;

export class Avatar {
  readonly group = new THREE.Group();
  private inner = new THREE.Group();
  private head = new THREE.Group();
  private faceTex: ReturnType<typeof faceTexture>;
  private arms: THREE.Group[] = [];
  private chest: THREE.Mesh;
  private shadow: THREE.Mesh;
  private caption: { c: HTMLCanvasElement; g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; sprite: THREE.Sprite; text: string };
  private pills: { c: HTMLCanvasElement; g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; sprite: THREE.Sprite; text: string };
  state: AvatarState = 'idle';
  private stateT = 0;
  private t = 0;
  private blink = 0;
  private nextBlink = 2;
  private mouth = 0;
  private glance = 0;
  private lookTarget = new THREE.Vector3();
  private faceTarget: THREE.Vector3 | null = null;
  private pointTarget: THREE.Vector3 | null = null;
  private pointT = 0;
  private faceKey = '';

  constructor() {
    this.group.name = 'xr-avatar';
    // Z-up world: build in Y-up (front = +Z) then rotate
    this.inner.rotation.x = Math.PI / 2;
    this.group.add(this.inner);
    const shell = new THREE.MeshPhysicalMaterial({ color: '#f7faff', roughness: 0.18, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08 });
    const glow = new THREE.MeshStandardMaterial({ color: '#5cc8ff', emissive: '#1a8cff', emissiveIntensity: 1.2, roughness: 0.4 });
    // body: an egg, widest near the shoulders, tapering to a rounded point
    const pts = [[0, 0], [0.05, 0.015], [0.11, 0.07], [0.165, 0.17], [0.2, 0.3], [0.214, 0.42], [0.208, 0.5], [0.185, 0.555], [0.12, 0.58], [0, 0.585]].map(([x, y]) => new THREE.Vector2(x, y));
    const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 40), shell);
    body.position.y = 0.6;
    const seam = new THREE.Mesh(new THREE.TorusGeometry(0.209, 0.005, 6, 48), glow);
    seam.rotation.x = Math.PI / 2; seam.position.y = 0.6 + 0.47;
    this.chest = new THREE.Mesh(new THREE.SphereGeometry(0.022, 14, 10), glow.clone());
    this.chest.position.set(0, 0.6 + 0.36, 0.205); this.chest.scale.set(1, 1, 0.4);
    this.inner.add(body, seam, this.chest);
    // head: a floating, slightly flattened dome with a black visor across the front
    this.head.position.y = HEAD_Y;
    this.head.rotation.order = 'YXZ';
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.15, 32, 20), shell);
    skull.scale.set(1.22, 0.86, 1.08);
    this.faceTex = faceTexture();
    this.faceTex.tex.colorSpace = THREE.SRGBColorSpace;
    const visor = new THREE.Mesh(new THREE.SphereGeometry(0.152, 32, 12, Math.PI / 2 - 0.98, 1.96, 1.0, 1.02), new THREE.MeshBasicMaterial({ map: this.faceTex.tex, toneMapped: false }));
    visor.scale.copy(skull.scale);
    this.head.add(skull, visor);
    this.inner.add(this.head);
    // arms: teardrop paddles hanging from an invisible shoulder pivot
    const armPts = [[0, 0], [0.03, 0.02], [0.046, 0.09], [0.044, 0.2], [0.032, 0.32], [0.014, 0.4], [0, 0.42]].map(([x, y]) => new THREE.Vector2(x, y));
    const armGeo = new THREE.LatheGeometry(armPts, 20);
    for (const sgn of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(sgn * 0.255, SHOULDER_Y, 0);
      const paddle = new THREE.Mesh(armGeo, shell);
      paddle.rotation.z = Math.PI; // hang down from the pivot
      paddle.scale.set(1, 1, 0.62);
      pivot.add(paddle);
      pivot.userData.side = sgn;
      this.inner.add(pivot);
      this.arms.push(pivot);
    }
    // soft shadow on the floor under the hovering robot
    const sc = document.createElement('canvas'); sc.width = sc.height = 128;
    const sg = sc.getContext('2d')!;
    const rg = sg.createRadialGradient(64, 64, 0, 64, 64, 64); rg.addColorStop(0, 'rgba(13,34,64,0.45)'); rg.addColorStop(1, 'rgba(13,34,64,0)');
    sg.fillStyle = rg; sg.fillRect(0, 0, 128, 128);
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(0.28, 24), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
    this.shadow.position.z = 0.004;
    this.group.add(this.shadow);
    // caption under the avatar, tool pills above it
    const mk = (w: number, h: number) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, toneMapped: false }));
      sprite.renderOrder = 25;
      return { c, g: c.getContext('2d')!, tex, sprite, text: '\u0000' };
    };
    this.caption = mk(1024, 192);
    this.caption.sprite.scale.set(0.9, 0.169, 1);
    this.caption.sprite.position.set(0, 0, 0.36);
    this.pills = mk(512, 96);
    this.pills.sprite.scale.set(0.42, 0.079, 1);
    this.pills.sprite.position.set(0, 0, 1.68);
    this.group.add(this.caption.sprite, this.pills.sprite);
    this.drawFace();
    this.setCaption('');
    this.setPill('');
  }

  /** Stand at `pos` (world, on the floor) facing `toward`. */
  place(pos: THREE.Vector3, toward: THREE.Vector3) {
    this.group.position.copy(pos);
    this.group.rotation.set(0, 0, Math.atan2(toward.x - pos.x, -(toward.y - pos.y)));
    this.lookTarget.copy(toward);
  }
  setState(s: AvatarState) { if (s !== this.state) { this.state = s; this.stateT = 0; } }
  /** What the eyes glance at (the robot while thinking, otherwise whoever is talking). */
  lookAt(p: THREE.Vector3) { this.lookTarget.copy(p); }
  /** Who the avatar turns its body and head to face (the user), every frame. */
  face(p: THREE.Vector3) { (this.faceTarget ??= new THREE.Vector3()).copy(p); }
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
    const open = this.blink > 0 ? 0.1 : 1;
    const key = `${this.state}|${open}|${Math.round(this.mouth * 8)}|${Math.round(this.glance * 6)}`;
    if (key === this.faceKey) return;
    this.faceKey = key;
    const { c, g, tex } = this.faceTex;
    const grd = g.createLinearGradient(0, 0, 0, c.height); grd.addColorStop(0, '#0c1424'); grd.addColorStop(1, '#03060c');
    g.fillStyle = grd; g.fillRect(0, 0, c.width, c.height);
    // glass highlight
    g.fillStyle = 'rgba(255,255,255,0.06)'; g.beginPath(); g.ellipse(200, 34, 170, 18, -0.05, 0, Math.PI * 2); g.fill();
    const col = this.state === 'concerned' ? '#ff8a98' : this.state === 'happy' ? '#8ee8ff' : '#38b6ff';
    g.save();
    g.shadowColor = col; g.shadowBlur = 26; g.fillStyle = col; g.strokeStyle = col; g.lineCap = 'round';
    const ey = 92, gx = this.glance * 26;
    for (const [i, ex] of [[0, 196], [1, 316]] as const) {
      const x = ex + gx;
      if (this.state === 'happy') { g.lineWidth = 16; g.beginPath(); g.arc(x, ey + 18, 34, Math.PI * 1.15, Math.PI * 1.85); g.stroke(); continue; }
      const tilt = this.state === 'concerned' ? (i === 0 ? 0.32 : -0.32) : 0;
      const ry = (this.state === 'concerned' ? 20 : this.state === 'listening' ? 32 : 27) * open;
      g.beginPath(); g.ellipse(x, ey, 44, Math.max(3, ry), tilt, 0, Math.PI * 2); g.fill();
    }
    // a soft voice bar while talking
    if (this.mouth > 0.05) { g.globalAlpha = 0.85; g.lineWidth = 8; const w = 20 + this.mouth * 70; g.beginPath(); g.moveTo(256 - w, 158); g.lineTo(256 + w, 158); g.stroke(); }
    g.restore();
    tex.needsUpdate = true;
  }

  /** Animate. `mouth` is the speech level (0..1). */
  update(dt: number, mouth: number) {
    this.t += dt; this.stateT += dt;
    this.mouth = mouth;
    const k = (r: number) => Math.min(1, dt * r);
    // blink
    this.nextBlink -= dt;
    if (this.nextBlink <= 0) { this.blink = 0.13; this.nextBlink = 2.5 + ((this.t * 7.13) % 3); }
    if (this.blink > 0) this.blink -= dt;
    // always turn to face the user (smoothly, about the vertical axis)
    if (this.faceTarget) {
      const want = Math.atan2(this.faceTarget.x - this.group.position.x, -(this.faceTarget.y - this.group.position.y));
      let d = want - this.group.rotation.z; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.group.rotation.z += d * k(4);
    }
    // hover, listening lean, happy bounce
    const inner = this.inner;
    const hover = Math.sin(this.t * 1.4) * 0.025 + (this.state === 'happy' && this.stateT < 2 ? Math.abs(Math.sin(this.stateT * 8)) * 0.06 * (1 - this.stateT / 2) : 0);
    inner.position.z = hover;
    this.shadow.scale.setScalar(1 - hover * 2.5);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.9 - hover * 4;
    const lean = this.state === 'listening' ? 0.12 : this.state === 'concerned' ? -0.05 : 0;
    inner.rotation.x = THREE.MathUtils.lerp(inner.rotation.x, Math.PI / 2 + lean, k(6));
    // head: faces the user (bobs a touch behind the body)
    const target = this.faceTarget ?? this.lookTarget;
    const v = this.group.worldToLocal(target.clone()).sub(new THREE.Vector3(0, 0, HEAD_Y + hover));
    const yaw = THREE.MathUtils.clamp(Math.atan2(v.x, -v.y), -1.0, 1.0);
    const pitch = THREE.MathUtils.clamp(Math.atan2(v.z, Math.hypot(v.x, v.y)), -0.5, 0.45);
    this.head.rotation.y = THREE.MathUtils.lerp(this.head.rotation.y, yaw, k(5));
    this.head.rotation.x = THREE.MathUtils.lerp(this.head.rotation.x, -pitch, k(5));
    this.head.position.y = HEAD_Y + Math.sin(this.t * 1.4 - 0.6) * 0.008;
    this.head.rotation.z = this.state === 'thinking' ? Math.sin(this.t * 2) * 0.07 : this.head.rotation.z * 0.9;
    // eyes glance toward the look target (e.g. the robot while thinking)
    const lv = this.group.worldToLocal(this.lookTarget.clone());
    const glance = THREE.MathUtils.clamp((Math.atan2(lv.x, -lv.y) - this.head.rotation.y) / 0.8, -1, 1);
    this.glance = THREE.MathUtils.lerp(this.glance, glance, k(6));
    // chest light follows the voice
    (this.chest.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.9 + mouth * 3 + (this.state === 'thinking' ? Math.sin(this.t * 6) * 0.5 + 0.5 : 0);
    // arms: rest slightly out, gesture while talking, up when happy, one points
    this.arms.forEach((arm, i) => {
      const sgn = arm.userData.side as number;
      let want: THREE.Quaternion;
      if (this.pointTarget && i === 1) {
        const p = this.group.worldToLocal(this.pointTarget.clone());
        // inner frame is Y-up: Z-up local (x, y, z) → (x, z, -y)
        const dir = new THREE.Vector3(p.x - arm.position.x, p.z - hover - arm.position.y, -p.y - arm.position.z).normalize();
        want = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
      } else {
        let rz = sgn * (0.14 + Math.sin(this.t * 1.3 + i) * 0.03), rx = 0;
        if (this.state === 'talking') { rx = -0.45 - Math.sin(this.t * 4.5 + i * 2.1) * 0.25; rz += sgn * 0.12; }
        if (this.state === 'listening') rx = -0.2;
        if (this.state === 'concerned') { rz = sgn * 0.05; rx = -0.15; }
        if (this.state === 'happy' && this.stateT < 2.5) { rz = sgn * 2.5; rx = -0.2; }
        want = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz));
      }
      arm.quaternion.slerp(want, k(6));
    });
    if (this.pointT > 0) { this.pointT -= dt; if (this.pointT <= 0) this.pointTarget = null; }
    this.drawFace();
  }
  dispose() {
    this.group.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) { (o as THREE.Mesh).geometry?.dispose(); const m = o.material as THREE.MeshBasicMaterial; m.map?.dispose(); m.dispose(); } });
  }
}
