/**
 * Blockly-style block drawing for the VR editor, matching desktop Tandem's look (Blockly's "zelos" renderer with
 * Tandem's theme in blocks/definitions.ts): notched statement blocks, C-shaped loops and ifs with a mouth, a hat
 * block, the desktop's white line icons, darker dropdown pills with an arrow and white number / text ovals.
 * Pure canvas drawing, sized for VR (about 2x desktop scale).
 */
import type { Step } from '../../blocks/steps';
import { categoryOf } from '../model';
import { T } from './theme';

export const B = {
  font: 24, rowH: 66, padX: 16, gap: 10, pillH: 44, R: 12,
  notchX: 34, notchW: 56, notchD: 12, arm: 36, foot: 40, elseRow: 56, emptyMouth: 44, hat: 22, minW: 120,
};
export const SHADOW = 'rgba(13,34,64,0.18)';

// ---------------------------------------------------------------- icons (desktop ICONS, blocks/definitions.ts)
type IconPart = { d: string } | { circle: [number, number, number] };
const IC: Record<string, { parts: IconPart[]; fill?: boolean }> = {
  start: { parts: [{ d: 'M7 4.8v14.4c0 .8.9 1.3 1.6.9l11.5-7.2c.6-.4.6-1.4 0-1.8L8.6 3.9C7.9 3.5 7 4 7 4.8z' }], fill: true },
  home: { parts: [{ d: 'M3 11l9-7 9 7' }, { d: 'M5.5 9.5V20h13V9.5' }, { d: 'M10 20v-5h4v5' }] },
  move: { parts: [{ d: 'M4 12h15' }, { d: 'M13 6l6 6-6 6' }] },
  offset: { parts: [{ d: 'M5 19L18 6' }, { d: 'M10 6h8v8' }, { d: 'M4 4v4M4 4h4' }] },
  gripOpen: { parts: [{ d: 'M6 3v8' }, { d: 'M18 3v8' }, { d: 'M6 11h12' }, { d: 'M12 11v10' }] },
  gripClose: { parts: [{ d: 'M10 3v8' }, { d: 'M14 3v8' }, { d: 'M7 11h10' }, { d: 'M12 11v10' }] },
  sensor: { parts: [{ circle: [12, 12, 2.2] }, { d: 'M7.8 7.8a6 6 0 0 0 0 8.4' }, { d: 'M16.2 7.8a6 6 0 0 1 0 8.4' }, { d: 'M5 5a10 10 0 0 0 0 14' }, { d: 'M19 5a10 10 0 0 1 0 14' }] },
  output: { parts: [{ d: 'M9 3v5' }, { d: 'M15 3v5' }, { d: 'M7 8h10v3a5 5 0 0 1-10 0z' }, { d: 'M12 16v5' }] },
  wait: { parts: [{ circle: [12, 13.5, 7.5] }, { d: 'M12 9.5v4l2.8 1.8' }, { d: 'M9.5 2.5h5' }] },
  message: { parts: [{ d: 'M4 5h16v11H10l-5 4v-4H4z' }] },
  note: { parts: [{ d: 'M4 20l1.2-4.6L16 4.6l3.4 3.4L8.6 18.8z' }, { d: 'M13.8 6.8l3.4 3.4' }] },
  repeat: { parts: [{ d: 'M17 2l4 4-4 4' }, { d: 'M3 11v-1a4 4 0 0 1 4-4h14' }, { d: 'M7 22l-4-4 4-4' }, { d: 'M21 13v1a4 4 0 0 1-4 4H3' }] },
};
const paths = new Map<string, Path2D[]>();
function iconPaths(name: string): Path2D[] {
  let p = paths.get(name);
  if (!p) {
    p = (IC[name]?.parts ?? []).map((x) => { if ('d' in x) return new Path2D(x.d); const q = new Path2D(); q.arc(x.circle[0], x.circle[1], x.circle[2], 0, Math.PI * 2); return q; });
    paths.set(name, p);
  }
  return p;
}
export function blockIcon(c: CanvasRenderingContext2D, name: string, x: number, y: number, size: number, color = '#fff') {
  c.save();
  c.translate(x, y); c.scale(size / 24, size / 24);
  c.lineWidth = 2.2; c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = color; c.fillStyle = color;
  for (const p of iconPaths(name)) { if (IC[name]?.fill) c.fill(p); c.stroke(p); }
  c.restore();
}

// ---------------------------------------------------------------- what a block says (the desktop wording)
export type Part = { t: 'icon'; s: string } | { t: 'text'; s: string } | { t: 'drop'; s: string } | { t: 'num'; s: string } | { t: 'str'; s: string };
const v = (x: unknown) => String(x ?? '');
const mode = (m?: string) => ({ t: 'drop' as const, s: m === 'linear' ? 'straight line' : 'joint move' });
export function blockParts(st: Step): Part[] {
  const T_ = (s: string): Part => ({ t: 'text', s }), I = (s: string): Part => ({ t: 'icon', s }), D = (s: string): Part => ({ t: 'drop', s: s || '?' }), N = (s: unknown): Part => ({ t: 'num', s: v(s) });
  if ('home' in st) return [I('home'), T_('Go home'), T_('speed'), N(st.speed ?? 50), T_('%')];
  if ('move' in st) return [I('move'), T_('Move to'), D(st.move), mode(st.mode), T_('speed'), N(st.speed ?? 50), T_('%')];
  if ('moveOffset' in st) return [I('offset'), T_('Move to'), D(st.moveOffset), T_('shifted by X'), N(st.dx ?? 0), T_('Y'), N(st.dy ?? 0), T_('Z'), N(st.dz ?? 0), T_('mm'), mode(st.mode)];
  if ('gripper' in st) return st.gripper === 'open' ? [I('gripOpen'), T_('Open gripper')] : [I('gripClose'), T_('Close gripper')];
  if ('waitInput' in st) return [I('sensor'), T_('Wait until'), D(st.waitInput), T_('is'), { t: 'str', s: v(st.value) }, ...(st.timeoutSec ? [T_('timeout'), N(st.timeoutSec), T_('s')] : [])];
  if ('setOutput' in st) return [I('output'), T_('Set'), D(st.setOutput), T_('to'), { t: 'str', s: v(st.value) }];
  if ('wait' in st) return [I('wait'), T_('Wait'), N(st.wait), T_('seconds')];
  if ('repeat' in st) return [I('repeat'), T_('repeat'), N(st.repeat), T_('times')];
  if ('forEach' in st) return [T_('count with'), D(st.forEach), T_('from'), N(st.from), T_('to'), N(st.to), T_('by'), N(1)];
  if ('ifInput' in st) return [I('sensor'), T_('If'), D(st.ifInput), T_('is'), { t: 'str', s: v(st.value) }];
  if ('ifHolding' in st) return [I('gripClose'), T_('If the gripper is holding a part')];
  if ('log' in st) return [I('message'), T_('Show message'), { t: 'str', s: st.log }];
  if ('note' in st) return [I('note'), T_('Note'), { t: 'str', s: st.note }];
  if ('raw' in st) return [T_(st.raw.replace(/_/g, ' ')), T_('(edit on desktop)')];
  return [T_('Block')];
}
export const isC = (st: Step) => 'do' in st;
export const hasElse = (st: Step) => 'ifInput' in st || 'ifHolding' in st;
export function blockColor(st: Step): string { return 'raw' in st ? T.slate : T.cat[categoryOf(st)] ?? T.slate; }
/** A darker shade of a hex color (Blockly's tertiary colour, used for outlines and dropdown pills). */
export function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (x: number) => Math.max(0, Math.min(255, Math.round(x * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

// ---------------------------------------------------------------- measuring
const MAXF = 300; // longest field text, px
function font(c: CanvasRenderingContext2D, w = 600, size = B.font) { c.font = `${w} ${size}px ${T.font}`; }
function fieldText(c: CanvasRenderingContext2D, s: string, max = MAXF): string {
  if (c.measureText(s).width <= max) return s;
  let t = s; while (t.length > 1 && c.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}
function partW(c: CanvasRenderingContext2D, p: Part): number {
  if (p.t === 'icon') return 30;
  font(c, p.t === 'text' ? 600 : 650);
  const tw = c.measureText(p.t === 'text' ? p.s : fieldText(c, p.s)).width;
  if (p.t === 'text') return tw;
  if (p.t === 'drop') return tw + 58;
  return Math.max(60, tw + 36);
}
/** Width of a block's header row. */
export function blockWidth(c: CanvasRenderingContext2D, st: Step): number {
  const parts = blockParts(st);
  let w = B.padX * 2 + parts.reduce((a, p) => a + partW(c, p), 0) + B.gap * (parts.length - 1);
  if (isC(st)) w = Math.max(w, 260);
  return Math.max(B.minW, Math.ceil(w));
}

// ---------------------------------------------------------------- shapes
type Sec = { k: 'row'; h: number } | { k: 'mouth'; h: number };
function notchDown(c: CanvasRenderingContext2D, xn: number, y: number) {
  c.lineTo(xn, y); c.lineTo(xn + 10, y + B.notchD); c.lineTo(xn + B.notchW - 10, y + B.notchD); c.lineTo(xn + B.notchW, y);
}
function tabDownBack(c: CanvasRenderingContext2D, xn: number, y: number) {
  c.lineTo(xn + B.notchW, y); c.lineTo(xn + B.notchW - 10, y + B.notchD); c.lineTo(xn + 10, y + B.notchD); c.lineTo(xn, y);
}
/** Trace a block outline: rows of the block and mouths (for C-blocks) from top to bottom. */
export function outline(c: CanvasRenderingContext2D, x: number, y: number, w: number, secs: Sec[], o: { hat?: boolean } = {}) {
  const R = B.R;
  c.beginPath();
  if (o.hat) { c.moveTo(x, y + R); c.bezierCurveTo(x, y - B.hat, x + 140, y - B.hat * 1.4, x + 180, y); c.lineTo(x + w - R, y); }
  else { c.moveTo(x, y + R); c.arcTo(x, y, x + R, y, R); notchDown(c, x + B.notchX, y); c.lineTo(x + w - R, y); }
  c.arcTo(x + w, y, x + w, y + R, R);
  let cy = y;
  secs.forEach((s, i) => {
    const bottom = cy + s.h;
    if (s.k === 'row') {
      c.lineTo(x + w, bottom - R); c.arcTo(x + w, bottom, x + w - R, bottom, R);
      if (i === secs.length - 1) { tabDownBack(c, x + B.notchX, bottom); c.lineTo(x + R, bottom); c.arcTo(x, bottom, x, bottom - R, R); }
      else { tabDownBack(c, x + B.arm + B.notchX, bottom); c.lineTo(x + B.arm, bottom); }
    } else {
      c.lineTo(x + B.arm, bottom); notchDown(c, x + B.arm + B.notchX, bottom); c.lineTo(x + w - R, bottom); c.arcTo(x + w, bottom, x + w, bottom + R, R);
    }
    cy = bottom;
  });
  c.closePath();
}

export interface Look { selected?: boolean; running?: boolean; fault?: boolean; ghost?: boolean; hover?: boolean; disabled?: boolean }
/**
 * Draw one block. For a C-block pass the mouth heights (children are drawn by the caller on top, at x + B.arm).
 * Returns the block's total height and width.
 */
export function drawBlock(c: CanvasRenderingContext2D, x: number, y: number, st: Step, look: Look = {}, mouths: number[] = [], w = blockWidth(c, st)): { w: number; h: number } {
  const color = blockColor(st);
  const secs: Sec[] = [{ k: 'row', h: B.rowH }];
  if (isC(st)) {
    secs.push({ k: 'mouth', h: mouths[0] ?? B.emptyMouth });
    if (hasElse(st)) { secs.push({ k: 'row', h: B.elseRow }, { k: 'mouth', h: mouths[1] ?? B.emptyMouth }); }
    secs.push({ k: 'row', h: B.foot });
  }
  const h = secs.reduce((a, s) => a + s.h, 0);
  c.save();
  if (look.ghost) c.globalAlpha *= 0.55;
  // soft drop shadow, then the body
  outline(c, x + 2, y + 4, w, secs); c.fillStyle = SHADOW; c.fill();
  outline(c, x, y, w, secs);
  if (look.running || look.fault) { c.shadowColor = look.fault ? T.rose : '#fff200'; c.shadowBlur = 28; }
  c.fillStyle = color; c.fill();
  c.shadowBlur = 0;
  c.lineWidth = 2; c.strokeStyle = shade(color.startsWith('#') ? color : '#64748b', 0.72); c.stroke();
  if (look.ghost) { c.setLineDash([12, 8]); c.lineWidth = 4; c.strokeStyle = T.violet; c.stroke(); c.setLineDash([]); }
  if (look.hover && !look.selected) { c.lineWidth = 4; c.strokeStyle = 'rgba(255,255,255,0.9)'; c.stroke(); }
  if (look.selected) { c.lineWidth = 6; c.strokeStyle = '#fc3'; c.stroke(); }
  if (look.running) { c.lineWidth = 6; c.strokeStyle = '#fff200'; c.stroke(); }
  if (look.fault) { c.lineWidth = 6; c.strokeStyle = T.rose; c.stroke(); }
  if (look.disabled) { c.fillStyle = 'rgba(255,255,255,0.35)'; c.fill(); }
  drawRow(c, blockParts(st), x, y, B.rowH, color);
  if (hasElse(st)) { font(c, 600); c.fillStyle = '#fff'; c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillText('otherwise', x + B.padX, y + B.rowH + (mouths[0] ?? B.emptyMouth) + B.elseRow / 2 + 2); }
  c.restore();
  return { w, h };
}
/** The hat block that starts the program ("When Run is pressed"). */
export function drawHat(c: CanvasRenderingContext2D, x: number, y: number): { w: number; h: number } {
  const parts: Part[] = [{ t: 'icon', s: 'start' }, { t: 'text', s: 'When Run is pressed' }];
  font(c, 600);
  const w = Math.ceil(B.padX * 2 + 30 + B.gap + c.measureText('When Run is pressed').width + 20);
  c.save();
  outline(c, x + 2, y + 4, w, [{ k: 'row', h: B.rowH }], { hat: true }); c.fillStyle = SHADOW; c.fill();
  outline(c, x, y, w, [{ k: 'row', h: B.rowH }], { hat: true });
  c.fillStyle = T.cat.start; c.fill(); c.lineWidth = 2; c.strokeStyle = shade(T.cat.start, 0.72); c.stroke();
  drawRow(c, parts, x, y, B.rowH, T.cat.start);
  c.restore();
  return { w, h: B.rowH };
}
/** Header content: icons and words in white, dropdowns as darker pills with an arrow, numbers and text as white ovals. */
function drawRow(c: CanvasRenderingContext2D, parts: Part[], x: number, y: number, h: number, color: string) {
  let cx = x + B.padX;
  const cy = y + h / 2 + 2;
  c.textBaseline = 'middle'; c.textAlign = 'left';
  for (const p of parts) {
    const w = partW(c, p);
    if (p.t === 'icon') blockIcon(c, p.s, cx, cy - 15, 30);
    else if (p.t === 'text') { font(c, 600); c.fillStyle = '#fff'; c.fillText(p.s, cx, cy); }
    else {
      const ph = B.pillH, py = cy - ph / 2;
      c.beginPath(); c.roundRect(cx, py, w, ph, ph / 2);
      if (p.t === 'drop') {
        c.fillStyle = shade(color.startsWith('#') ? color : '#64748b', 0.8); c.fill();
        c.lineWidth = 1.5; c.strokeStyle = 'rgba(0,0,0,0.15)'; c.stroke();
        font(c, 650); c.fillStyle = '#fff'; c.fillText(fieldText(c, p.s), cx + 16, cy);
        // arrow
        const ax = cx + w - 30; c.beginPath(); c.moveTo(ax, cy - 5); c.lineTo(ax + 14, cy - 5); c.lineTo(ax + 7, cy + 4); c.closePath(); c.fill();
      } else {
        c.fillStyle = '#ffffff'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = 'rgba(0,0,0,0.12)'; c.stroke();
        font(c, 650); c.fillStyle = '#3a3f55'; c.textAlign = 'center'; c.fillText(fieldText(c, p.s), cx + w / 2, cy); c.textAlign = 'left';
      }
    }
    cx += w + B.gap;
  }
}
