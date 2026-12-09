/**
 * VR block editor (SPEC-VR §8.2). Edits the program as steps (the agent's format) through the tree model in
 * `../model.ts`, and writes every change into the shared workspace, so the desktop Blockly view, generated JS,
 * snapshots and logging stay in sync. Large block cards in the Wizard vocabulary, a palette by category,
 * drag-and-drop with a drop indicator (or a gap menu), field editors, undo/redo, a trash zone, run highlighting
 * through the block ids, and the AI partner's proposals as ghost blocks with Accept / Reject.
 */
import { laneTargets, useApp, type ChatMsg } from '../../store';
import { host } from '../../simHost';
import { validateSteps, workspaceJsonToSteps, type Step } from '../../blocks/steps';
import { Panel, type Draw, type PEvt } from './panel';
import { T } from './theme';
import type { IconName } from './icons';
import { act } from '../actions';
import { categoryOf, cloneNode, flatten, fromWorkspace, insertAt, labelOf, makeNode, moveNode, nodeAt, removeAt, replaceAt, toSteps, toWorkspace, type Category, type Path, type VNode, type VProgram } from '../model';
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

  constructor() { super({ id: 'blocks', title: 'Program', w: 1.3, h: 0.9, curved: 1.35 }); }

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
    // palette
    const env = this.env();
    const px = 30, pw = 330;
    CATS.forEach((c, i) => d.button(`cat-${c.id}`, px, y + i * 70, pw, 60, c.label, { icon: c.icon, on: this.cat === c.id, align: 'left', size: 24, radius: 20, click: () => { this.cat = c.id; } }));
    let py = y + CATS.length * 70 + 16;
    d.text('Drag a block into your program', px, py + 10, { size: 20, color: T.ink3 });
    py += 30;
    palette(this.cat, env.targets, env.inputs, env.outputs).forEach((st, i) => {
      this.blockCard(d, `pal-${this.cat}-${i}`, px, py, pw, 62, st, { palette: true, disabled: locked || ghost });
      py += 74;
    });
    // program stack
    const sx = px + pw + 30, sw = d.W - sx - 30, top = y, sh = d.H - y - 30;
    d.rr(sx, top, sw, sh, 24); d.c.fillStyle = 'rgba(26,140,255,0.04)'; d.c.fill(); d.c.lineWidth = 2; d.c.strokeStyle = T.line; d.c.stroke();
    const nodes = ghost ? fromWorkspace(prop!.proposal!.blocksJson, workspaceJsonToSteps).nodes : this.prog.nodes;
    const rows = flatten(nodes);
    const errs = ghost ? [] : validateSteps(toSteps(nodes), env);
    const errAt = new Map<string, string>();
    for (const e of errs) { const m = e.match(/^(steps(?:\[\d+\]|\.do|\.else)*)/); if (m) errAt.set(m[1], e); }
    const CARD = 68, GAPH = 14, IND = 46;
    const contentH = 80 + rows.length * (CARD + GAPH) + nodes.length * 0 + 200;
    this.gaps = [];
    d.scrollArea('stack', sx, top, sw, sh, contentH, (t) => {
      let cy = t + 16;
      // hat
      d.rr(sx + 20, cy, 360, 60, 22);
      d.c.fillStyle = T.cat.start; d.c.fill();
      d.icon('play', sx + 36, cy + 16, 28, '#fff');
      d.text('When Run is pressed', sx + 76, cy + 30, { size: 25, weight: 700, color: '#fff' });
      cy += 72;
      const highlight = s.highlight.blockId, faultId = s.fault?.blockId;
      const marks = this.marks();
      const addGap = (path: Path, depth: number) => { this.gaps.push({ path, x: sx + 20 + depth * IND, y: cy - GAPH / 2, w: sw - 60 - depth * IND }); };
      const drawList = (list: VNode[], base: Path, depth: number) => {
        list.forEach((n, i) => {
          const path = [...base, i];
          addGap(path, depth);
          const id = `node:${pathStr(path)}`;
          const lock = this.lockOf(n.id);
          this.blockCard(d, id, sx + 20 + depth * IND, cy, Math.min(sw - 60 - depth * IND, 760), CARD - 6, n.step, {
            selected: samePath(this.selected, path) && !ghost, running: n.id === highlight, fault: n.id === faultId, ghost,
            error: errAt.get(pathStr(path)), lock, mark: marks[n.id], disabled: locked || ghost || (!!lock && !lock.mine), path,
          });
          cy += CARD + GAPH - 6;
          if (n.do) {
            drawList(n.do, [...path, 'do'], depth + 1);
            if (!n.do.length) { addGap([...path, 'do', 0], depth + 1); d.text('(drop blocks here)', sx + 40 + (depth + 1) * IND, cy + 14, { size: 20, color: T.ink3 }); cy += 34; }
            if ('ifInput' in n.step || 'ifHolding' in n.step) {
              d.text('Otherwise', sx + 30 + depth * IND, cy + 16, { size: 22, weight: 700, color: T.cat[categoryOf(n.step)] });
              cy += 36;
              drawList(n.else ?? [], [...path, 'else'], depth + 1);
              if (!(n.else ?? []).length) { addGap([...path, 'else', 0], depth + 1); cy += 26; }
            }
            // C-block foot
            d.rr(sx + 20 + depth * IND, cy - 4, 120, 14, 7); d.c.fillStyle = T.cat[categoryOf(n.step)]; d.c.fill();
            cy += 18;
          }
        });
        addGap([...base, list.length], depth);
      };
      drawList(nodes, [], 0);
      if (!nodes.length) d.text('Drag blocks here from the palette, or point at the + to add one.', sx + 30, cy + 30, { size: 23, color: T.ink3 });
      // drop indicator / + buttons on gaps
      const g = this.drag && this.drag.kind === 'move' && !this.drag.started ? null : this.nearestGap();
      if (this.drag && g) { d.rr(g.x, g.y - 4, g.w, 8, 4); d.c.fillStyle = T.aqua; d.c.fill(); }
      if (!this.drag && !locked && !ghost && this.selected === null) {
        for (const gp of this.gaps) d.iconButton(`gap:${pathStr(gp.path)}`, gp.x - 4, gp.y - 16, 32, 'plus', { tone: 'ghost', tip: 'Add a block here', click: () => { this.menu = { kind: 'gap', path: gp.path }; } });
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
      this.blockCard(d, '__dragging', this.drag.x - 150, this.drag.y - 30, 520, 62, st, { noHit: true });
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

  private blockCard(d: Draw, id: string, x: number, y: number, w: number, h: number, st: Step, o: { palette?: boolean; selected?: boolean; running?: boolean; fault?: boolean; ghost?: boolean; error?: string; disabled?: boolean; noHit?: boolean; path?: Path; lock?: { color: string; mine: boolean } | null; mark?: string }) {
    const c = d.c;
    const color = 'raw' in st ? T.slate : T.cat[categoryOf(st)];
    c.save();
    if (o.ghost) c.globalAlpha = 0.55;
    if (o.running || o.fault) {
      c.shadowColor = o.fault ? T.rose : '#ffe066'; c.shadowBlur = 30;
    }
    d.rr(x, y, w, h, 18);
    const g = c.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, color); g.addColorStop(1, color + 'cc');
    c.fillStyle = g; c.fill();
    c.shadowBlur = 0;
    c.lineWidth = o.selected || o.running || o.fault ? 6 : d.p.isHovered(id) ? 5 : 2;
    c.strokeStyle = o.fault ? T.rose : o.running ? '#ffe066' : o.selected ? T.ink : d.p.isHovered(id) ? '#ffffff' : 'rgba(0,0,0,0.12)';
    if (o.ghost) { c.setLineDash([10, 8]); c.strokeStyle = T.violet; c.lineWidth = 4; }
    c.stroke();
    c.setLineDash([]);
    d.rr(x + 4, y + 3, w - 8, h * 0.4, 14); c.fillStyle = 'rgba(255,255,255,0.18)'; c.fill();
    c.restore();
    d.text(labelOf(st), x + 22, y + h / 2, { size: 25, weight: 650, color: '#ffffff', maxW: w - 44 });
    if (o.error) { c.beginPath(); c.arc(x + w - 20, y + 18, 9, 0, Math.PI * 2); c.fillStyle = T.rose; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 3; c.stroke(); }
    if (o.lock && !o.lock.mine) { d.rr(x - 8, y - 4, 6, h + 8, 3); c.fillStyle = o.lock.color; c.fill(); }
    if (o.mark) { d.rr(x - 10, y - 8, w + 20, h + 16, 24); c.lineWidth = 5; c.strokeStyle = o.mark; c.setLineDash([14, 8]); c.stroke(); c.setLineDash([]); }
    if (o.noHit) return;
    if (o.palette) {
      d.hit({ id, x, y, w, h, disabled: o.disabled,
        press: (e) => { this.drag = { kind: 'new', step: structuredClone(st), x: e.x, y: e.y }; },
        drag: (e) => { if (this.drag) { this.drag.x = e.x; this.drag.y = e.y; } },
        release: (e) => this.drop(e) });
    } else if (o.path) {
      const path = o.path;
      d.hit({ id, x, y, w, h, disabled: o.disabled,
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
