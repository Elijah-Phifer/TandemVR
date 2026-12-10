/**
 * VR block editor (SPEC-VR §8.2). Edits the program as steps (the agent's format) through the tree model in
 * `../model.ts`, and writes every change into the shared workspace, so the desktop Blockly view, generated JS,
 * snapshots and logging stay in sync. Blocks are drawn like desktop Blockly (`blockShapes.ts`), with a toolbox by category,
 * drag-and-drop with a drop indicator (or a gap menu), field editors, undo/redo, a trash zone, run highlighting
 * through the block ids, and the AI partner's proposals as ghost blocks with Accept / Reject.
 */
import { laneTargets, useApp, type ChatMsg } from '../../store';
import { host } from '../../simHost';
import { validateSteps, workspaceJsonToSteps, type Step } from '../../blocks/steps';
import { Panel, type Draw, type PEvt } from './panel';
import { B, blockWidth, drawBlock, drawHat, hasElse, isC } from './blockShapes';
import { T } from './theme';
import type { IconName } from './icons';
import { act } from '../actions';
import { cloneNode, flatten, fromWorkspace, insertAt, labelOf, makeNode, moveNode, nodeAt, removeAt, replaceAt, toSteps, toWorkspace, type Category, type Path, type VNode, type VProgram } from '../model';
import type { InputTag } from '../hooks';

const CATS: { id: Category; label: string; icon: IconName }[] = [
  { id: 'motion', label: 'Motion', icon: 'go' }, { id: 'gripper', label: 'Gripper', icon: 'grip' }, { id: 'signals', label: 'I/O', icon: 'signal' },
  { id: 'flow', label: 'Flow', icon: 'repeat' }, { id: 'data', label: 'Data', icon: 'note' },
];
function palette(cat: Category, targets: string[], inputs: string[], outputs: string[]): Step[] {
  const t = targets[0] ?? '';
  switch (cat) {
    case 'motion': return [{ home: true, speed: 50 }, { move: t, mode: 'joint', speed: 50 }, { move: t, mode: 'linear', speed: 50 }, { moveOffset: t, dx: 0, dy: 0, dz: 100, mode: 'linear', speed: 50 }];
    case 'gripper': return [{ gripper: 'open' }, { gripper: 'close' }, { ifHolding: true, do: [] }];
    case 'signals': return [{ waitInput: inputs[0] ?? '', value: true }, { ifInput: inputs[0] ?? '', value: true, do: [] }, { setOutput: outputs[0] ?? '', value: true }];
    case 'flow': return [{ repeat: 3, do: [] }, { forEach: 'i', from: 0, to: 2, do: [] }, { wait: 1 }];
    case 'data': return [{ log: 'hello' }, { note: 'note' }];
  }
}
const pathStr = (p: Path) => 'steps' + p.map((x) => (typeof x === 'number' ? `[${x}]` : `.${x}`)).join('');
const samePath = (a: Path | null, b: Path | null) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);

interface Gap { path: Path; x: number; y: number; w: number }
type Drag = { kind: 'new'; step: Step; x: number; y: number } | { kind: 'move'; path: Path; node: VNode; x: number; y: number; started: boolean; sx: number; sy: number };
type Menu = { kind: 'gap'; path: Path } | { kind: 'field'; title: string; options: { label: string; value: string }[]; pick: (v: string) => void };

export class BlocksPanel extends Panel {
  private cat: Category = 'motion';
  private wsRef: unknown = null;
  private prog: VProgram = { nodes: [], extraTop: [], variables: [] };
  private past: VNode[][] = [];
  private future: VNode[][] = [];
  private selected: Path | null = null;
  private drag: Drag | null = null;
  private menu: Menu | null = null;
  private gaps: Gap[] = [];
  private showProposal = true;
  private ver = 0;
  /** Free-text fields open the virtual keyboard (set by the VR app). */
  onText: (title: string, value: string, done: (v: string) => void) => void = () => undefined;
  onToggleCode: () => void = () => undefined;
  /** Shared-mode block locks (pairs): who holds a block, and taking/releasing one. */
  lockOf: (id: string) => { color: string; mine: boolean } | null = () => null;
  setEditLock: (id: string | null) => void = () => undefined;
  /** Navigator highlight marks on blocks: id → color. */
  marks: () => Record<string, string> = () => ({});

  constructor() { super({ id: 'blocks', title: 'Program', w: 1.5, h: 0.9, curved: 1.35 }); }

  private input(e?: PEvt): InputTag { return e?.input ?? 'pointer'; }
  private sync() {
    const s = useApp.getState();
    const b = s.workspaces[s.taskId]?.blocks ?? null;
    if (b !== this.wsRef) {
      this.wsRef = b;
      this.ver++;
      this.prog = b ? fromWorkspace(b, workspaceJsonToSteps) : { nodes: [], extraTop: [], variables: [] };
      if (this.selected && !nodeAt(this.prog.nodes, this.selected)) this.selected = null;
    }
  }
  private pendingProposal(): ChatMsg | undefined {
    const s = useApp.getState();
    return [...(s.chats[s.taskId] ?? [])].reverse().find((m) => m.role === 'proposal' && m.proposal?.status === 'pending' && m.proposal.kind === 'blocks');
  }
  private locked() { const s = useApp.getState(); return s.runState !== 'idle' || s.grading; }
  private env() {
    const sim = host.sim;
    const s = useApp.getState();
    const targets = sim ? Object.keys({ ...sim.allTargets(host.arm()), ...laneTargets(s.workspaces[s.taskId], host.arm()) }) : [];
    return { targets, inputs: sim?.scene.io.inputs.map((i) => i.name) ?? [], outputs: sim?.scene.io.outputs.map((o) => o.name) ?? [] };
  }
  /** Write the new program into the shared workspace (one undo step). */
  private commit(nodes: VNode[], input: InputTag, blockId?: string) {
    if (this.locked()) return;
    this.past.push(this.prog.nodes); if (this.past.length > 60) this.past.shift();
    this.future = [];
    this.apply(nodes, input, blockId);
  }
  private apply(nodes: VNode[], input: InputTag, blockId?: string) {
    this.prog = { ...this.prog, nodes };
    const json = toWorkspace(this.prog);
    act({ k: 'setBlocks', blocks: json, blockId }, input);
  }
  undo(input: InputTag = 'pointer') { const p = this.past.pop(); if (!p || this.locked()) return; this.future.push(this.prog.nodes); this.apply(p, input); }
  redo(input: InputTag = 'pointer') { const f = this.future.pop(); if (!f || this.locked()) return; this.past.push(this.prog.nodes); this.apply(f, input); }
  select(path: Path | null) {
    const prev = this.selected ? nodeAt(this.prog.nodes, this.selected)?.id ?? null : null;
    this.selected = path;
    const id = path ? nodeAt(this.prog.nodes, path)?.id ?? null : null;
    if (id !== prev) this.setEditLock(id);
  }
  /** Highlight a block by id (fault card "Highlight block"). */
  focusBlock(id: string) {
    this.sync();
    const f = flatten(this.prog.nodes).find((x) => x.node.id === id);
    if (f) { this.selected = f.path; this.dirty = true; }
  }

  key() {
    const s = useApp.getState();
    this.sync();
    const prop = this.pendingProposal();
    return [this.ver, JSON.stringify(this.selected), this.cat, s.highlight.blockId, s.fault?.blockId, s.runState, s.grading, this.drag ? `${Math.round(this.drag.x)},${Math.round(this.drag.y)}` : '', JSON.stringify(this.menu && this.menu.kind), prop?.id, this.showProposal, this.past.length, this.future.length, JSON.stringify(this.marks()), Object.keys(s.workspaces[s.taskId]?.targets ?? {}).join(',')].join('|');
  }

  protected paint(d: Draw) {
    const s = useApp.getState();
    d.card();
    const locked = this.locked();
    const prop = this.pendingProposal();
    let y = d.header('Program', () => {
      const bx = d.W - 470;
      d.iconButton('blk-undo', bx, 16, 60, 'undo', { disabled: !this.past.length || locked, tip: 'Undo', click: (e) => this.undo(this.input(e)) });
      d.iconButton('blk-redo', bx + 72, 16, 60, 'redo', { disabled: !this.future.length || locked, tip: 'Redo', click: (e) => this.redo(this.input(e)) });
      d.button('blk-code', bx + 150, 16, 150, 60, 'Code', { icon: 'code', size: 24, click: () => this.onToggleCode() });
      if (locked) d.chip(bx - 250, 26, s.grading ? 'Grading: locked' : 'Running: locked', T.amber, 22);
    });
    // proposal banner (ghost blocks)
    if (prop?.proposal) {
      const p = prop.proposal;
      d.rr(30, y, d.W - 60, 92, 24); d.c.fillStyle = 'rgba(139,92,246,0.10)'; d.c.fill(); d.c.lineWidth = 2; d.c.strokeStyle = 'rgba(139,92,246,0.45)'; d.c.stroke();
      d.icon('sparkle', 50, y + 30, 32, T.violet);
      d.text('AI partner suggests a change', 96, y + 30, { size: 26, weight: 700, color: T.violet });
      d.text(p.explanation, 96, y + 64, { size: 21, color: T.ink2, maxW: d.W - 760 });
      d.button('prop-toggle', d.W - 650, y + 16, 200, 60, this.showProposal ? 'Show mine' : 'Show theirs', { size: 22, click: () => { this.showProposal = !this.showProposal; } });
      d.button('prop-reject', d.W - 436, y + 16, 180, 60, 'Reject', { icon: 'x', size: 22, click: (e) => act({ k: 'decide', msgId: prop.id, decision: 'rejected' }, this.input(e)) });
      d.button('prop-accept', d.W - 244, y + 16, 200, 60, 'Accept', { tone: 'leaf', icon: 'check', size: 22, disabled: locked, click: (e) => act({ k: 'decide', msgId: prop.id, decision: 'accepted' }, this.input(e)) });
      y += 108;
    }
    const ghost = !!(prop?.proposal?.blocksJson && this.showProposal);
    // toolbox (categories) + flyout (blocks), as in desktop Blockly
    const env = this.env();
    const tx = 30, tw = 200, fx = tx + tw + 10, fw = 460, top = y, sh = d.H - y - 30;
    const c = d.c;
    d.rr(tx, top, tw, sh, 20); c.fillStyle = '#f3f9ff'; c.fill(); c.lineWidth = 2; c.strokeStyle = T.line; c.stroke();
    CATS.forEach((ct, i) => {
      const ry = top + 12 + i * 70, on = this.cat === ct.id, col = T.cat[ct.id];
      if (on) { d.rr(tx + 8, ry, tw - 16, 60, 14); c.fillStyle = col + '2e'; c.fill(); }
      c.beginPath(); c.arc(tx + 34, ry + 30, 14, 0, Math.PI * 2); c.fillStyle = col; c.fill();
      d.text(ct.label, tx + 60, ry + 31, { size: 24, weight: on ? 750 : 600, color: on ? T.ink : T.ink2 });
      d.hit({ id: `cat-${ct.id}`, x: tx + 8, y: ry, w: tw - 16, h: 60, click: () => { this.cat = ct.id; } });
    });
    d.rr(fx, top, fw, sh, 20); c.fillStyle = '#eef6ff'; c.fill(); c.lineWidth = 2; c.strokeStyle = T.line; c.stroke();
    d.text('Drag a block into your program', fx + 20, top + 28, { size: 20, color: T.ink3 });
    let py = top + 60;
    c.save(); c.beginPath(); c.rect(fx, top, fw, sh); c.clip();
    palette(this.cat, env.targets, env.inputs, env.outputs).forEach((st, i) => {
      const bw = blockWidth(c, st), sc = Math.max(0.72, Math.min(1, (fw - 40) / bw));
      const bh = isC(st) ? B.rowH + B.emptyMouth + (hasElse(st) ? B.elseRow + B.emptyMouth : 0) + B.foot : B.rowH;
      c.save(); c.translate(fx + 20, py); c.scale(sc, sc);
      drawBlock(c, 0, 0, st, { hover: this.isHovered(`pal-${this.cat}-${i}`), disabled: locked || ghost });
      c.restore();
      this.blockHit(d, `pal-${this.cat}-${i}`, { x: fx + 20, y: py, w: Math.min(bw * sc, fw - 20), h: B.rowH * sc }, st, { palette: true, disabled: locked || ghost });
      py += (bh + B.notchD) * sc + 20;
    });
    c.restore();
    // workspace: Blockly's dotted grid, the hat block, then the program
    const sx = fx + fw + 20, sw = d.W - sx - 30;
    const nodes = ghost ? fromWorkspace(prop!.proposal!.blocksJson, workspaceJsonToSteps).nodes : this.prog.nodes;
    const errs = ghost ? [] : validateSteps(toSteps(nodes), env);
    const errAt = new Map<string, string>();
    for (const e of errs) { const m = e.match(/^(steps(?:\[\d+\]|\.do|\.else)*)/); if (m) errAt.set(m[1], e); }
    const nodeH = (n: VNode): number => (n.do ? B.rowH + listH(n.do) + (hasElse(n.step) ? B.elseRow + listH(n.else ?? []) : 0) + B.foot : B.rowH);
    const listH = (l: VNode[]): number => Math.max(B.emptyMouth, l.reduce((a, n) => a + nodeH(n), 0));
    const contentH = 60 + B.rowH + listH(nodes) + 320;
    this.gaps = [];
    d.rr(sx, top, sw, sh, 20); c.fillStyle = '#f6fbff'; c.fill(); c.lineWidth = 2; c.strokeStyle = T.line; c.stroke();
    d.scrollArea('stack', sx, top, sw, sh, contentH, (t) => {
      c.fillStyle = '#dbe8f5';
      const off = ((t - top) % 40 + 40) % 40;
      for (let gy = top + off; gy < top + sh; gy += 40) for (let gx = sx + 20; gx < sx + sw; gx += 40) { c.beginPath(); c.arc(gx, gy, 2.4, 0, Math.PI * 2); c.fill(); }
      const x0 = sx + 70;
      let cy = t + 44;
      drawHat(c, x0, cy);
      cy += B.rowH;
      const highlight = s.highlight.blockId, faultId = s.fault?.blockId;
      const marks = this.marks();
      const addGap = (path: Path, x: number) => { this.gaps.push({ path, x, y: cy, w: Math.min(360, sx + sw - x - 20) }); };
      const drawList = (list: VNode[], base: Path, x: number) => {
        list.forEach((n, i) => {
          const path = [...base, i];
          addGap(path, x);
          const id = `node:${pathStr(path)}`;
          const lock = this.lockOf(n.id);
          const look = { selected: samePath(this.selected, path) && !ghost, running: n.id === highlight, fault: n.id === faultId, ghost, hover: this.isHovered(id) };
          const mouths = n.do ? [listH(n.do), listH(n.else ?? [])] : [];
          const top0 = cy;
          const { w, h } = drawBlock(c, x, cy, n.step, look, mouths);
          const disabled = locked || ghost || (!!lock && !lock.mine);
          this.blockHit(d, id, { x, y: top0, w, h: B.rowH }, n.step, { disabled, path });
          if (n.do) this.blockHit(d, `${id}:foot`, { x, y: top0 + h - B.foot, w, h: B.foot }, n.step, { disabled, path });
          const err = errAt.get(pathStr(path));
          if (err) { c.beginPath(); c.arc(x + w - 18, top0 + 16, 10, 0, Math.PI * 2); c.fillStyle = T.rose; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 3; c.stroke(); }
          if (lock && !lock.mine) { d.rr(x - 12, top0, 7, h, 3); c.fillStyle = lock.color; c.fill(); }
          if (marks[n.id]) { d.rr(x - 10, top0 - 8, w + 20, B.rowH + 16, 22); c.lineWidth = 5; c.strokeStyle = marks[n.id]; c.setLineDash([14, 8]); c.stroke(); c.setLineDash([]); }
          if (n.do) {
            cy = top0 + B.rowH;
            if (n.do.length) drawList(n.do, [...path, 'do'], x + B.arm);
            else addGap([...path, 'do', 0], x + B.arm);
            if (hasElse(n.step)) {
              cy = top0 + B.rowH + mouths[0] + B.elseRow;
              if ((n.else ?? []).length) drawList(n.else!, [...path, 'else'], x + B.arm);
              else addGap([...path, 'else', 0], x + B.arm);
            }
          }
          cy = top0 + h;
        });
        if (list.length) addGap([...base, list.length], x);
      };
      if (nodes.length) drawList(nodes, [], x0);
      else { addGap([0], x0); d.text('Drag blocks from the left and snap them under "When Run is pressed".', x0, cy + 60, { size: 23, color: T.ink3 }); }
      // drop indicator / + buttons on the joints
      const g = this.drag && this.drag.kind === 'move' && !this.drag.started ? null : this.nearestGap();
      if (this.drag && g) { d.rr(g.x, g.y - 5, g.w, 10, 5); c.fillStyle = T.aqua; c.fill(); }
      if (!this.drag && !locked && !ghost && this.selected === null) {
        for (const gp of this.gaps) d.iconButton(`gap:${pathStr(gp.path)}`, gp.x - 46, gp.y - 16, 32, 'plus', { tone: 'ghost', tip: 'Add a block here', click: () => { this.menu = { kind: 'gap', path: gp.path }; } });
      }
    });
    // field editor for the selected block
    if (this.selected && !ghost) this.fieldEditor(d, sx, d.H - 150, sw);
    // trash zone while dragging an existing block
    if (this.drag?.kind === 'move' && this.drag.started) {
      const tx = sx + sw - 200, ty = d.H - 130;
      d.rr(tx, ty, 180, 100, 24); d.c.fillStyle = this.overTrash() ? 'rgba(239,75,95,0.25)' : 'rgba(239,75,95,0.10)'; d.c.fill();
      d.icon('trash', tx + 66, ty + 26, 48, T.rose);
    }
    if (errs.length && !ghost) d.text(`${errs.length} problem${errs.length > 1 ? 's' : ''}: ${errs[0]}`, sx + 10, d.H - 14, { size: 19, color: T.rose, maxW: sw - 20 });
    // the dragged card follows the pointer
    if (this.drag && (this.drag.kind === 'new' || this.drag.started)) {
      const st = this.drag.kind === 'new' ? this.drag.step : this.drag.node.step;
      d.c.save(); d.c.globalAlpha = 0.85;
      drawBlock(d.c, this.drag.x - 60, this.drag.y - 30, st);
      d.c.restore();
    }
    if (this.menu) this.paintMenu(d);
  }

  private nearestGap(): Gap | null {
    if (!this.drag) return null;
    let best: Gap | null = null, bd = Infinity;
    for (const g of this.gaps) {
      if (this.drag.kind === 'move') {
        const from = this.drag.path;
        if (g.path.length > from.length && from.every((x, i) => g.path[i] === x)) continue; // not into itself
      }
      const dy = Math.abs(g.y - this.drag.y), dx = Math.max(0, g.x - this.drag.x + 60) * 0.5;
      if (dy + dx < bd) { bd = dy + dx; best = g; }
    }
    return bd < 90 ? best : null;
  }
  private overTrash() { return !!this.drag && this.drag.x > this.W - 230 && this.drag.y > this.H - 140; }

  /** Make a block grabbable: palette blocks start a new drag; program blocks select (tap) or move (drag). */
  private blockHit(d: Draw, id: string, r: { x: number; y: number; w: number; h: number }, st: Step, o: { palette?: boolean; disabled?: boolean; path?: Path }) {
    if (o.palette) {
      d.hit({ id, ...r, disabled: o.disabled,
        press: (e) => { this.drag = { kind: 'new', step: structuredClone(st), x: e.x, y: e.y }; },
        drag: (e) => { if (this.drag) { this.drag.x = e.x; this.drag.y = e.y; } },
        release: (e) => this.drop(e) });
    } else if (o.path) {
      const path = o.path;
      d.hit({ id, ...r, disabled: o.disabled,
        press: (e) => { const n = nodeAt(this.prog.nodes, path); if (n) this.drag = { kind: 'move', path, node: n, x: e.x, y: e.y, started: false, sx: e.x, sy: e.y }; },
        drag: (e) => { const dr = this.drag; if (dr?.kind === 'move') { dr.x = e.x; dr.y = e.y; if (!dr.started && Math.hypot(e.x - dr.sx, e.y - dr.sy) > 24) dr.started = true; } },
        release: (e, inside) => {
          const dr = this.drag;
          if (dr?.kind === 'move' && !dr.started) { this.drag = null; if (inside) this.select(samePath(this.selected, path) ? null : path); return; }
          this.drop(e);
        } });
    }
  }
  private drop(e: PEvt) {
    const dr = this.drag;
    if (!dr) return;
    dr.x = e.x; dr.y = e.y;
    const gap = this.nearestGap();
    const trash = this.overTrash();
    this.drag = null;
    if (dr.kind === 'new') { if (gap) this.commit(insertAt(this.prog.nodes, gap.path, makeNode(dr.step)), e.input); return; }
    if (trash) { this.select(null); this.commit(removeAt(this.prog.nodes, dr.path), e.input, dr.node.id); return; }
    if (gap) { this.select(null); this.commit(moveNode(this.prog.nodes, dr.path, gap.path), e.input, dr.node.id); }
  }

  // ---------------------------------------------------------------- field editors
  private fieldEditor(d: Draw, x: number, y: number, w: number) {
    const path = this.selected!;
    const n = nodeAt(this.prog.nodes, path);
    if (!n) return;
    const c = d.c;
    d.rr(x, y - 10, w, 140, 24); c.fillStyle = 'rgba(255,255,255,0.97)'; c.fill(); c.lineWidth = 3; c.strokeStyle = T.aqua; c.stroke();
    const st = n.step as Record<string, unknown>;
    const set = (patch: Record<string, unknown>, input: InputTag) => this.commit(replaceAt(this.prog.nodes, path, { ...n, step: { ...n.step, ...patch } as Step }), input, n.id);
    const env = this.env();
    let fx = x + 20;
    const fy = y + 6, fh = 56;
    const stepper = (key: string, label: string, step: number, min: number, max: number) => {
      const v = Number(st[key] ?? 0);
      const isNum = typeof st[key] === 'number' || st[key] === undefined;
      d.text(label, fx, fy + fh / 2, { size: 21, weight: 600, color: T.ink2 });
      fx += d.measure(label, 21, 600) + 10;
      if (!isNum) { d.button(`f-${key}`, fx, fy, 200, fh, String(st[key]), { size: 21, click: () => this.onText(label, String(st[key]), (t) => set({ [key]: isNaN(Number(t)) ? t : Number(t) }, 'keyboard')) }); fx += 214; return; }
      d.iconButton(`f-${key}-dn`, fx, fy, fh, 'minus', { disabled: v - step < min, click: (e) => set({ [key]: Math.round((v - step) * 100) / 100 }, this.input(e)) });
      d.button(`f-${key}-val`, fx + fh + 4, fy, 100, fh, String(v), { size: 23, click: () => this.onText(label, String(v), (t) => { const num = Number(t); if (!isNaN(num)) set({ [key]: Math.min(max, Math.max(min, num)) }, 'keyboard'); }) });
      d.iconButton(`f-${key}-up`, fx + fh + 108, fy, fh, 'plus', { disabled: v + step > max, click: (e) => set({ [key]: Math.round((v + step) * 100) / 100 }, this.input(e)) });
      fx += fh * 2 + 124;
    };
    const dropdown = (key: string, label: string, options: string[], teach = false) => {
      const v = String(st[key] ?? '');
      d.button(`f-${key}`, fx, fy, 260, fh, v || `(${label})`, { size: 22, align: 'left', icon: 'down', click: () => {
        const opts = options.map((o) => ({ label: o, value: o }));
        if (teach) opts.push({ label: 'Teach here (current pose)', value: '__teach__' });
        this.menu = { kind: 'field', title: label, options: opts, pick: (val) => {
          if (val === '__teach__') {
            if (useApp.getState().runState !== 'idle') return;
            // same as desktop "Teach current pose…": teach and select in one step (the name is chosen here so a
            // pair guest can select it before the host's reply arrives)
            let k = 1; while (env.targets.includes(`P${k}`)) k++;
            act({ k: 'teach', name: `P${k}` }, 'pointer');
            set({ [key]: `P${k}` }, 'pointer');
          } else set({ [key]: val }, 'pointer');
        } };
      } });
      fx += 274;
    };
    const toggle = (key: string, a: [string, unknown], b: [string, unknown]) => {
      const on = st[key] === b[1] || (b[1] === 'linear' && st[key] === 'linear');
      d.button(`f-${key}-a`, fx, fy, 150, fh, a[0], { on: !on, size: 22, click: (e) => set({ [key]: a[1] }, this.input(e)) });
      d.button(`f-${key}-b`, fx + 156, fy, 150, fh, b[0], { on, size: 22, click: (e) => set({ [key]: b[1] }, this.input(e)) });
      fx += 320;
    };
    const textField = (key: string, label: string) => {
      d.button(`f-${key}`, fx, fy, 420, fh, String(st[key] ?? ''), { size: 22, align: 'left', icon: 'keyboard', click: () => this.onText(label, String(st[key] ?? ''), (t) => set({ [key]: t }, 'keyboard')) });
      fx += 434;
    };
    const valueField = (key: string) => {
      const v = st[key];
      if (typeof v === 'boolean' || v === undefined) toggle(key, ['true', true], ['false', false]);
      else textField(key, 'Value');
    };
    if ('home' in st) stepper('speed', 'Speed', 10, 1, 100);
    else if ('move' in st) { dropdown('move', 'Position', env.targets, true); toggle('mode', ['Joint', 'joint'], ['Straight', 'linear']); stepper('speed', 'Speed', 10, 1, 100); }
    else if ('moveOffset' in st) { dropdown('moveOffset', 'Position', env.targets, true); stepper('dx', 'dx', 10, -2000, 2000); stepper('dy', 'dy', 10, -2000, 2000); stepper('dz', 'dz', 10, -2000, 2000); }
    else if ('gripper' in st) toggle('gripper', ['Open', 'open'], ['Close', 'close']);
    else if ('waitInput' in st) { dropdown('waitInput', 'Input', env.inputs); valueField('value'); stepper('timeoutSec', 'Timeout s', 1, 0, 600); }
    else if ('setOutput' in st) { dropdown('setOutput', 'Output', env.outputs); valueField('value'); }
    else if ('wait' in st) stepper('wait', 'Seconds', 0.5, 0, 600);
    else if ('repeat' in st) stepper('repeat', 'Times', 1, 1, 100);
    else if ('forEach' in st) { textField('forEach', 'Counter name'); stepper('from', 'From', 1, -100, 100); stepper('to', 'To', 1, -100, 100); }
    else if ('ifInput' in st) { dropdown('ifInput', 'Input', env.inputs); valueField('value'); }
    else if ('log' in st) textField('log', 'Log text');
    else if ('note' in st) textField('note', 'Note');
    else if ('raw' in st) d.text('This block can only be edited on the desktop editor. You can still move or delete it.', fx, fy + fh / 2, { size: 21, color: T.ink3, maxW: w - 40 });
    // block actions
    const ay = y + 72;
    d.button('blk-dup', x + 20, ay, 190, 50, 'Duplicate', { icon: 'copy', size: 21, click: (e) => { const at = [...path.slice(0, -1), (path[path.length - 1] as number) + 1]; this.commit(insertAt(this.prog.nodes, at, cloneNode(n)), this.input(e), n.id); } });
    d.button('blk-up', x + 220, ay, 150, 50, 'Up', { icon: 'up', size: 21, disabled: path[path.length - 1] === 0, click: (e) => { const i = path[path.length - 1] as number; const to = [...path.slice(0, -1), i - 1]; this.commit(moveNode(this.prog.nodes, path, to), this.input(e), n.id); this.selected = to; } });
    d.button('blk-down', x + 380, ay, 150, 50, 'Down', { icon: 'down', size: 21, click: (e) => { const i = path[path.length - 1] as number; const to = [...path.slice(0, -1), i + 2]; const next = moveNode(this.prog.nodes, path, to); if (next !== this.prog.nodes) { this.commit(next, this.input(e), n.id); this.selected = [...path.slice(0, -1), i + 1]; } } });
    d.button('blk-del', x + 540, ay, 170, 50, 'Delete', { icon: 'trash', size: 21, click: (e) => { this.select(null); this.commit(removeAt(this.prog.nodes, path), this.input(e), n.id); } });
    d.button('blk-done', x + w - 170, ay, 150, 50, 'Done', { tone: 'aqua', icon: 'check', size: 21, click: () => this.select(null) });
  }

  private paintMenu(d: Draw) {
    const m = this.menu!;
    const c = d.c;
    c.fillStyle = 'rgba(13,34,64,0.25)'; c.fillRect(0, 0, d.W, d.H);
    d.hit({ id: '__menu-bg', x: 0, y: 0, w: d.W, h: d.H, click: () => { this.menu = null; } });
    const mw = 640;
    const items: { label: string; color?: string; pick: (e: PEvt) => void }[] = m.kind === 'gap'
      ? CATS.flatMap((cat) => { const env = this.env(); return palette(cat.id, env.targets, env.inputs, env.outputs).map((st) => ({ label: labelOf(st), color: T.cat[cat.id], pick: (e: PEvt) => this.commit(insertAt(this.prog.nodes, m.path, makeNode(structuredClone(st))), e.input) })); })
      : m.options.map((o) => ({ label: o.label, pick: () => m.pick(o.value) }));
    const ih = 62;
    const mh = Math.min(d.H - 120, 110 + items.length * (ih + 8));
    const mx = (d.W - mw) / 2, my = (d.H - mh) / 2;
    d.card(mx, my, mw, mh, 36);
    d.text(m.kind === 'gap' ? 'Add a block' : m.title, mx + 36, my + 50, { size: 30, weight: 750 });
    d.iconButton('menu-close', mx + mw - 86, my + 20, 60, 'x', { click: () => { this.menu = null; } });
    d.scrollArea('menu', mx + 24, my + 96, mw - 48, mh - 116, items.length * (ih + 8), (t) => items.forEach((it, i) => {
      const iy = t + i * (ih + 8);
      if (it.color) { d.rr(mx + 30, iy + 8, 10, ih - 16, 5); c.fillStyle = it.color; c.fill(); }
      d.button(`menu-${i}`, mx + 50, iy, mw - 100, ih, it.label, { align: 'left', size: 24, radius: 18, click: (e) => { this.menu = null; it.pick(e); } });
    }));
  }
  scrollBy(dy: number) { this.scroll.stack = (this.scroll.stack ?? 0) + dy; }
}
