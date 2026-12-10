/**
 * Panel system (SPEC-VR §8.1). Each panel is a canvas drawn with Tandem's glass style and shown as a texture on a flat
 * or gently curved mesh. A panel redraws only when its state key changes (or a pointer hovers a new widget), so idle
 * panels cost one textured draw call each. Widgets register hit rectangles while painting; pointers (rays and finger
 * pokes) are routed to them by the PanelManager.
 *
 * Spike decision (M0): a small canvas-texture system instead of @pmndrs/uikit or three-mesh-ui. It needs no new
 * runtime dependency, reuses the desktop font stack and SVG icon paths, gives crisp text at ~1100 px/m, and lets
 * headless tests read panel state. See SPEC-VR.md §0.
 */
import * as THREE from 'three';
import type { InputTag } from '../hooks';
import { T, TONE, type Tone } from './theme';
import { drawIcon, type IconName } from './icons';

export interface PointerLike { id: string; hand: 'left' | 'right'; input: InputTag; haptic(strength?: number, ms?: number): void }
export interface PEvt { x: number; y: number; dx: number; dy: number; ptr: PointerLike; input: InputTag }
export interface Hit {
  id: string; x: number; y: number; w: number; h: number;
  press?(e: PEvt): void;
  release?(e: PEvt, inside: boolean): void;
  drag?(e: PEvt): void;
  /** Fires on release inside the widget (a normal click). */
  click?(e: PEvt): void;
  disabled?: boolean;
  /** Shown when the pointer rests on it. */
  tip?: string;
}

export interface PanelOpts { id: string; title?: string; w: number; h: number; ppm?: number; curved?: number; movable?: boolean; closable?: boolean }

export abstract class Panel {
  readonly id: string;
  title: string;
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  readonly W: number;
  readonly H: number;
  readonly wM: number;
  readonly hM: number;
  readonly curved: number;
  readonly movable: boolean;
  closable: boolean;
  protected canvas: HTMLCanvasElement;
  protected ctx: CanvasRenderingContext2D;
  protected tex: THREE.CanvasTexture;
  hits: Hit[] = [];
  hover = new Map<string, string>();
  pressed = new Map<string, { hit: Hit; x: number; y: number; lx: number; ly: number }>();
  scroll: Record<string, number> = {};
  private lastKey = '';
  /** Force a redraw on the next update. */
  dirty = true;
  /** Set by the manager while a pointer drags the title bar. */
  moving = false;

  constructor(o: PanelOpts) {
    this.id = o.id; this.title = o.title ?? '';
    this.wM = o.w; this.hM = o.h;
    const ppm = o.ppm ?? 1100;
    this.W = Math.round(o.w * ppm); this.H = Math.round(o.h * ppm);
    this.curved = o.curved ?? 0;
    this.movable = o.movable ?? true;
    this.closable = o.closable ?? false;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.W; this.canvas.height = this.H;
    this.ctx = this.canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.tex.generateMipmaps = true;
    this.tex.minFilter = THREE.LinearMipmapLinearFilter;
    let geo: THREE.BufferGeometry;
    if (this.curved) {
      const R = this.curved, th = o.w / R;
      geo = new THREE.CylinderGeometry(R, R, o.h, 40, 1, true, Math.PI - th / 2, th);
      geo.translate(0, 0, R); // panel center at the origin, axis (the viewer) at +R
      this.tex.wrapS = THREE.RepeatWrapping; this.tex.repeat.x = -1; this.tex.offset.x = 1; // seen from inside
    } else geo = new THREE.PlaneGeometry(o.w, o.h);
    this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, side: THREE.DoubleSide, toneMapped: false, depthWrite: false }));
    this.mesh.renderOrder = 20;
    this.mesh.userData.panel = this;
    this.group.add(this.mesh);
    this.group.name = `panel:${this.id}`;
  }

  /** A cheap signature of everything the panel shows; it redraws when this changes. */
  abstract key(): string;
  protected abstract paint(d: Draw): void;
  /** Per-frame work (animations); return true to force a redraw. */
  tick(_dt: number): boolean { return false; }

  update(dt: number) {
    if (!this.group.visible) return;
    const k = this.key() + '|' + [...this.hover.values()].join(',') + '|' + [...this.pressed.values()].map((p) => p.hit.id).join(',') + '|' + JSON.stringify(this.scroll);
    // record the key only after a successful redraw, so a paint that throws is retried next frame
    if (this.tick(dt) || this.dirty || k !== this.lastKey) { this.dirty = false; this.redraw(); this.lastKey = k; }
  }
  redraw() {
    const c = this.ctx;
    this.scrollMax = {};
    c.clearRect(0, 0, this.W, this.H);
    this.hits = [];
    const d = new Draw(c, this);
    this.paint(d);
    this.tex.needsUpdate = true;
  }

  // ---------------------------------------------------------------- pointer routing
  hitAt(x: number, y: number): Hit | undefined {
    for (let i = this.hits.length - 1; i >= 0; i--) { const h = this.hits[i]; if (x >= h.x && y >= h.y && x <= h.x + h.w && y <= h.y + h.h) return h; }
    return undefined;
  }
  /** uv on the mesh → canvas pixels. */
  uvToPx(uv: THREE.Vector2): [number, number] {
    const u = this.curved ? 1 - uv.x : uv.x;
    return [u * this.W, (1 - uv.y) * this.H];
  }
  pointerMove(pid: string, x: number, y: number, ptr: PointerLike) {
    const p = this.pressed.get(pid);
    if (p) {
      const e: PEvt = { x, y, dx: x - p.lx, dy: y - p.ly, ptr, input: ptr.input };
      p.lx = x; p.ly = y;
      p.hit.drag?.(e);
      return;
    }
    const h = this.hitAt(x, y);
    const id = h && !h.disabled ? h.id : '';
    if ((this.hover.get(pid) ?? '') !== id) { if (id) this.hover.set(pid, id); else this.hover.delete(pid); if (id) ptr.haptic(0.15, 12); }
  }
  pointerDown(pid: string, x: number, y: number, ptr: PointerLike): boolean {
    const h = this.hitAt(x, y);
    if (!h || h.disabled) return false;
    this.pressed.set(pid, { hit: h, x, y, lx: x, ly: y });
    ptr.haptic(0.4, 25);
    h.press?.({ x, y, dx: 0, dy: 0, ptr, input: ptr.input });
    return true;
  }
  pointerUp(pid: string, x: number, y: number, ptr: PointerLike) {
    const p = this.pressed.get(pid);
    if (!p) return;
    this.pressed.delete(pid);
    const now = this.hitAt(x, y);
    const inside = now?.id === p.hit.id && Math.hypot(x - p.x, y - p.y) < 40;
    const e: PEvt = { x, y, dx: 0, dy: 0, ptr, input: ptr.input };
    p.hit.release?.(e, inside);
    if (inside) p.hit.click?.(e);
    this.dirty = true;
  }
  pointerLeave(pid: string, ptr: PointerLike) {
    this.hover.delete(pid);
    const p = this.pressed.get(pid);
    if (p) { this.pressed.delete(pid); p.hit.release?.({ x: p.lx, y: p.ly, dx: 0, dy: 0, ptr, input: ptr.input }, false); }
  }
  isHovered(id: string) { for (const v of this.hover.values()) if (v === id) return true; return false; }
  isPressed(id: string) { for (const v of this.pressed.values()) if (v.hit.id === id) return true; return false; }
  /** How far each scroll area can scroll (from the last redraw). */
  scrollMax: Record<string, number> = {};
  /** Does anything on this panel scroll right now (so the thumbstick scrolls instead of moving the user)? */
  canScroll() { return Object.values(this.scrollMax).some((m) => m > 0); }
  /** Thumbstick scrolling while hovering: the panel's biggest scroll area (panels with special lists override). */
  scrollBy(dy: number) {
    const id = Object.entries(this.scrollMax).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (id && this.scrollMax[id] > 0) this.scroll[id] = Math.min(this.scrollMax[id], Math.max(0, (this.scroll[id] ?? 0) + dy));
  }
  /** Hit ids for tests and the tour (stable widget ids, like data-tour on desktop). */
  hitIds() { return this.hits.map((h) => h.id); }
  dispose() { this.tex.dispose(); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

// ---------------------------------------------------------------- drawing helpers
export interface BtnOpts { tone?: Tone; icon?: IconName; disabled?: boolean; on?: boolean; size?: number; radius?: number; tip?: string; press?: Hit['press']; release?: Hit['release']; drag?: Hit['drag']; align?: 'center' | 'left'; sub?: string }
export class Draw {
  constructor(readonly c: CanvasRenderingContext2D, readonly p: Panel) {}
  get W() { return this.p.W; }
  get H() { return this.p.H; }
  rr(x: number, y: number, w: number, h: number, r: number) { const c = this.c; c.beginPath(); c.roundRect(x, y, w, h, Math.min(r, h / 2, w / 2)); }
  /** The glass card behind a panel's content. */
  card(x = 0, y = 0, w = this.W, h = this.H, r = 44) {
    const c = this.c;
    c.save();
    this.rr(x + 2, y + 2, w - 4, h - 4, r);
    const g = c.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(0.5, 'rgba(240,248,255,0.90)'); g.addColorStop(1, 'rgba(222,238,255,0.92)');
    c.fillStyle = g; c.fill();
    c.lineWidth = 4; c.strokeStyle = 'rgba(255,255,255,1)'; c.stroke();
    this.rr(x + 6, y + 6, w - 12, h - 12, r - 4); c.lineWidth = 2; c.strokeStyle = T.line; c.stroke();
    // top gloss
    this.rr(x + 10, y + 8, w - 20, Math.min(70, h * 0.25), r - 8);
    const gl = c.createLinearGradient(0, y + 8, 0, y + 78);
    gl.addColorStop(0, 'rgba(255,255,255,0.75)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = gl; c.fill();
    c.restore();
  }
  /** Title bar (also the move handle when the panel is movable). Returns the y where content starts. */
  header(title = this.p.title, right?: () => void): number {
    const h = 84;
    this.text(title, 40, h / 2 + 6, { size: 34, weight: 700, color: T.ink });
    if (this.p.movable) {
      // grip dots
      const c = this.c; c.fillStyle = this.p.moving || this.p.isHovered('__move') ? T.aqua : 'rgba(16,64,128,0.25)';
      const cx = this.W / 2;
      for (let i = -2; i <= 2; i++) { c.beginPath(); c.arc(cx + i * 16, 22, 4.5, 0, Math.PI * 2); c.fill(); }
      this.hit({ id: '__move', x: 0, y: 0, w: this.W - (this.p.closable ? 100 : 0), h: 44, tip: 'Grab to move' });
    }
    if (this.p.closable) this.iconButton('__close', this.W - 80, 14, 56, 'x', { tone: 'ghost', tip: 'Hide' });
    right?.();
    this.c.fillStyle = T.line; this.c.fillRect(30, h, this.W - 60, 2);
    return h + 16;
  }
  text(s: string, x: number, y: number, o: { size?: number; weight?: number; color?: string; align?: CanvasTextAlign; maxW?: number; mono?: boolean } = {}): number {
    const c = this.c;
    c.font = `${o.weight ?? 500} ${o.size ?? 28}px ${o.mono ? T.mono : T.font}`;
    c.fillStyle = o.color ?? T.ink; c.textAlign = o.align ?? 'left'; c.textBaseline = 'middle';
    let str = s;
    if (o.maxW && c.measureText(str).width > o.maxW) { while (str.length > 1 && c.measureText(str + '…').width > o.maxW) str = str.slice(0, -1); str += '…'; }
    c.fillText(str, x, y);
    return c.measureText(str).width;
  }
  measure(s: string, size = 28, weight = 500, mono = false) { this.c.font = `${weight} ${size}px ${mono ? T.mono : T.font}`; return this.c.measureText(s).width; }
  /** Word-wrapped text; returns lines. */
  wrapLines(s: string, w: number, size = 28, weight = 500): string[] {
    this.c.font = `${weight} ${size}px ${T.font}`;
    const out: string[] = [];
    for (const para of s.split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/)) {
        const t = line ? `${line} ${word}` : word;
        if (this.c.measureText(t).width > w && line) { out.push(line); line = word; } else line = t;
      }
      out.push(line);
    }
    return out;
  }
  wrap(s: string, x: number, y: number, w: number, o: { size?: number; weight?: number; color?: string; lh?: number; maxLines?: number } = {}): number {
    const size = o.size ?? 28, lh = o.lh ?? size * 1.38;
    let lines = this.wrapLines(s, w, size, o.weight ?? 500);
    if (o.maxLines && lines.length > o.maxLines) { lines = lines.slice(0, o.maxLines); lines[lines.length - 1] += '…'; }
    lines.forEach((l, i) => this.text(l, x, y + lh * i + lh / 2, { size, weight: o.weight, color: o.color }));
    return lines.length * lh;
  }
  icon(name: IconName, x: number, y: number, size: number, color: string) { drawIcon(this.c, name, x, y, size, color); }
  hit(h: Hit) { this.p.hits.push(h); }
  /** A glossy button. */
  button(id: string, x: number, y: number, w: number, h: number, label: string, o: BtnOpts & { click?: Hit['click'] } = {}) {
    const c = this.c;
    const hov = this.p.isHovered(id), prs = this.p.isPressed(id);
    const tone = o.tone ?? 'ghost';
    const [hi, lo] = TONE[tone];
    c.save();
    c.globalAlpha = o.disabled ? 0.45 : 1;
    this.rr(x, y + (prs ? 3 : 0), w, h, o.radius ?? h / 2);
    const g = c.createLinearGradient(0, y, 0, y + h);
    if (o.on || tone !== 'ghost') { g.addColorStop(0, o.on && tone === 'ghost' ? T.aquaHi : hi); g.addColorStop(1, o.on && tone === 'ghost' ? T.aqua : lo); }
    else { g.addColorStop(0, '#ffffff'); g.addColorStop(1, hov ? '#dcefff' : '#eaf4fd'); }
    c.fillStyle = g; c.fill();
    c.lineWidth = hov ? 5 : 2.5; c.strokeStyle = hov ? T.aqua : tone === 'ghost' && !o.on ? T.lineStrong : 'rgba(255,255,255,0.8)'; c.stroke();
    // gloss
    this.rr(x + 6, y + 4 + (prs ? 3 : 0), w - 12, h * 0.42, (o.radius ?? h / 2) - 4);
    c.fillStyle = 'rgba(255,255,255,0.35)'; c.fill();
    const fg = tone === 'ghost' && !o.on ? T.ink : '#ffffff';
    // fit the label: shrink the text (down to 65%), then drop the icon, before cutting it off
    const room = w - 36;
    let size = o.size ?? Math.min(30, h * 0.42);
    const want = (sz: number, withIcon: boolean) => (withIcon ? sz * 1.15 + (label ? 12 : 0) : 0) + (label ? this.measure(label, sz, 650) : 0);
    const min = size * 0.65;
    while (label && size > min && want(size, !!o.icon) > room) size -= 1;
    const showIcon = !!o.icon && (!label || want(size, true) <= room);
    if (label && !showIcon) while (size > min && want(size, false) > room) size -= 1;
    const iconSize = size * 1.15;
    const tw = label ? this.measure(label, size, 650) : 0;
    const total = (showIcon ? iconSize + (label ? 12 : 0) : 0) + tw;
    let cx = o.align === 'left' ? x + 24 : x + (w - total) / 2;
    const cy = y + h / 2 + (prs ? 3 : 0);
    if (showIcon) { this.icon(o.icon!, cx, cy - iconSize / 2, iconSize, fg); cx += iconSize + (label ? 12 : 0); }
    if (label) this.text(label, cx, o.sub ? cy - size * 0.45 : cy, { size, weight: 650, color: fg, maxW: w - (cx - x) - 16 });
    if (o.sub) this.text(o.sub, cx, cy + size * 0.6, { size: size * 0.72, weight: 500, color: tone === 'ghost' ? T.ink3 : 'rgba(255,255,255,0.85)', maxW: w - (cx - x) - 16 });
    c.restore();
    this.hit({ id, x, y, w, h, disabled: o.disabled, click: o.click, press: o.press, release: o.release, drag: o.drag, tip: o.tip });
  }
  iconButton(id: string, x: number, y: number, s: number, icon: IconName, o: BtnOpts & { click?: Hit['click'] } = {}) {
    this.button(id, x, y, s, s, '', { ...o, icon, size: s * 0.42 });
  }
  chip(x: number, y: number, label: string, color: string = T.aqua, size = 24): number {
    const w = this.measure(label, size, 650) + 32, h = size + 18;
    this.rr(x, y, w, h, h / 2);
    this.c.fillStyle = color + '22'; this.c.fill();
    this.c.lineWidth = 2; this.c.strokeStyle = color + '66'; this.c.stroke();
    this.text(label, x + 16, y + h / 2, { size, weight: 650, color });
    return w;
  }
  /** A vertical scroll area: clips `paint` to the box, offsets it by the panel's scroll value, and makes the box draggable. */
  scrollArea(id: string, x: number, y: number, w: number, h: number, contentH: number, paint: (top: number) => void) {
    const max = Math.max(0, contentH - h);
    const cur = Math.min(max, Math.max(0, this.p.scroll[id] ?? 0));
    this.p.scroll[id] = cur;
    this.p.scrollMax[id] = max;
    // drag anywhere in the area to scroll (registered first so widgets inside win)
    this.hit({ id: `__scroll:${id}`, x, y, w, h, drag: (e) => { this.p.scroll[id] = Math.min(max, Math.max(0, (this.p.scroll[id] ?? 0) - e.dy)); } });
    const c = this.c;
    c.save();
    c.beginPath(); c.rect(x, y, w, h); c.clip();
    const before = this.p.hits.length;
    paint(y - cur);
    // widgets painted outside the visible box can't be hit
    this.p.hits = this.p.hits.filter((hh, i) => i < before || (hh.y + hh.h > y && hh.y < y + h));
    for (let i = before; i < this.p.hits.length; i++) { const hh = this.p.hits[i]; const top = Math.max(hh.y, y), bot = Math.min(hh.y + hh.h, y + h); hh.y = top; hh.h = bot - top; }
    c.restore();
    if (max > 0) {
      const th = Math.max(40, (h * h) / contentH);
      const ty = y + (cur / max) * (h - th);
      this.rr(x + w - 10, ty, 6, th, 3); c.fillStyle = 'rgba(16,64,128,0.25)'; c.fill();
    }
    return { max, cur };
  }
}
