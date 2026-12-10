/**
 * The handheld VR teach pendant (SPEC-VR §7.2): the desktop pendant's screens (home, task, program, jog, positions,
 * io, log, settings) rebuilt as a canvas panel that calls the same store actions, with the hardware keys underneath.
 * It rides on the non-dominant hand (or lies on the table) and is pressed by poking or pointing with the other hand.
 */
import { laneTargets, useApp, type JogMode, type PendantScreen } from '../../store';
import { TASKS } from '../../content';
import { host } from '../../simHost';
import { go } from '../../pendant/screens';
import { posesMatch } from '../../sim/kinematics/arm';
import { workspaceJsonToSteps } from '../../blocks/steps';
import { Panel, type Draw, type PEvt } from './panel';
import { T, type Tone } from './theme';
import type { IconName } from './icons';
import { plain, runKey, runKeys, runStatus, speedControl } from './common';
import { act } from '../actions';
import { labelOf } from '../model';
import { vrPrefs, saveVrPrefs } from '../prefs';

const TITLES: Record<PendantScreen, string> = { home: 'Home', task: 'Task', program: 'Program', jog: 'Jog', positions: 'Positions', io: 'Inputs & outputs', log: 'Log', settings: 'Settings' };
const APPS: { id: PendantScreen; label: string; icon: IconName; tone: Tone }[] = [
  { id: 'program', label: 'Program', icon: 'blocks', tone: 'aqua' }, { id: 'jog', label: 'Jog', icon: 'joystick', tone: 'leaf' },
  { id: 'positions', label: 'Positions', icon: 'target', tone: 'violet' }, { id: 'io', label: 'I/O', icon: 'plug', tone: 'amber' },
  { id: 'log', label: 'Log', icon: 'terminal', tone: 'slate' }, { id: 'settings', label: 'Settings', icon: 'gear', tone: 'slate' },
];
const MODES: { id: JogMode; label: string }[] = [{ id: 'axes13', label: 'Axes 1-3' }, { id: 'axes46', label: 'Axes 4-6' }, { id: 'linear', label: 'Linear' }, { id: 'reorient', label: 'Reorient' }];
const STEPS = [0.1, 1, 10];

export class PendantPanel extends Panel {
  /** Continuous jog while a key is held (SPEC-VR §7.2). */
  private holding: { axis: number; dir: 1 | -1; t: number; acc: number } | null = null;
  private liveKey = '';
  onRename: (name: string) => void = () => undefined;
  onOpenBlocks: () => void = () => undefined;
  onPlacementChange: () => void = () => undefined;
  constructor() { super({ id: 'pendant', title: 'Pendant', w: 0.42, h: 0.46, ppm: 2400, movable: false }); }

  key() {
    const s = useApp.getState();
    const ws = s.workspaces[s.taskId];
    return [s.pendantScreen, runKey(), s.taskId, JSON.stringify(s.jog), s.showFrames, s.grades[s.taskId]?.at, s.console.length, Object.keys(ws?.targets ?? {}).join(','), ws?.blocks ? JSON.stringify(ws.blocks).length : 0, JSON.stringify(vrPrefs), this.liveKey, s.highlight.blockId].join('|');
  }
  /** Live readouts (joints, TCP, I/O) refresh a few times a second while the screen shows them. */
  private since = 0;
  tick(dt: number): boolean {
    if (this.holding) {
      const h = this.holding;
      h.t += dt;
      if (h.t > 0.35) {
        const s = useApp.getState();
        const isJoint = s.jog.mode === 'axes13' || s.jog.mode === 'axes46';
        const rate = s.jog.mode === 'linear' ? 120 : 35; // mm/s or deg/s
        h.acc += rate * dt;
        if (h.acc >= (isJoint ? 0.5 : 1)) { this.jog(h.axis, h.dir * h.acc, true); h.acc = 0; }
      }
    }
    this.since += dt;
    const scr = useApp.getState().pendantScreen;
    if (this.since > 0.2 && (scr === 'jog' || scr === 'io' || scr === 'positions')) {
      this.since = 0;
      const sim = host.sim;
      const k = sim ? JSON.stringify([sim.rs(host.arm()).q.map((v) => v.toFixed(3)), sim.rs(host.arm()).gripperOpen, sim.s.inputs, sim.s.outputs]) : '';
      if (k !== this.liveKey) { this.liveKey = k; return true; }
    }
    return false;
  }
  private jog(axis: number, delta: number, quiet: boolean) {
    const s = useApp.getState();
    const isJoint = s.jog.mode === 'axes13' || s.jog.mode === 'axes46';
    if (isJoint) act({ k: 'jogJoint', i: (s.jog.mode === 'axes46' ? 3 : 0) + axis, delta, quiet }, 'pendant');
    else act({ k: 'jogCart', axis: ((s.jog.mode === 'reorient' ? 3 : 0) + axis) as 0 | 1 | 2 | 3 | 4 | 5, delta, frame: s.jog.frame, quiet }, 'pendant');
  }

  protected paint(d: Draw) {
    const s = useApp.getState();
    const W = d.W, H = d.H;
    // device body
    const c = d.c;
    d.rr(4, 4, W - 8, H - 8, 60);
    const body = c.createLinearGradient(0, 0, 0, H); body.addColorStop(0, '#f4f8fc'); body.addColorStop(1, '#d6e2ee');
    c.fillStyle = body; c.fill(); c.lineWidth = 6; c.strokeStyle = '#ffffff'; c.stroke();
    // screen
    const sx = 30, sy = 30, sw = W - 60, sh = H - 300;
    d.rr(sx, sy, sw, sh, 36); c.fillStyle = '#f7fbff'; c.fill(); c.lineWidth = 3; c.strokeStyle = T.lineStrong; c.stroke();
    // status bar
    const scr = s.pendantScreen;
    if (scr !== 'home') d.button('pd-back', sx + 16, sy + 14, 150, 56, 'Home', { icon: 'back', size: 24, click: () => go('home') });
    else d.text('Tandem', sx + 28, sy + 42, { size: 30, weight: 800, color: T.aquaDeep });
    d.text(TITLES[scr], sx + sw / 2, sy + 42, { size: 30, weight: 700, align: 'center' });
    const st = runStatus();
    d.chip(sx + sw - d.measure(st.text, 22, 650) - 52, sy + 20, st.text, st.color, 22);
    c.fillStyle = T.line; c.fillRect(sx + 16, sy + 84, sw - 32, 2);
    const body2 = { x: sx + 24, y: sy + 100, w: sw - 48, h: sh - 200 };
    switch (scr) {
      case 'home': this.home(d, body2); break;
      case 'task': this.task(d, body2); break;
      case 'program': this.program(d, body2); break;
      case 'jog': this.jogScreen(d, body2); break;
      case 'positions': this.positions(d, body2); break;
      case 'io': this.io(d, body2); break;
      case 'log': this.log(d, body2); break;
      case 'settings': this.settings(d, body2); break;
    }
    // dock
    const dock: { id: PendantScreen; label: string; icon: IconName }[] = [{ id: 'home', label: 'Home', icon: 'home' }, { id: 'program', label: 'Program', icon: 'blocks' }, { id: 'jog', label: 'Jog', icon: 'joystick' }, { id: 'positions', label: 'Positions', icon: 'target' }];
    const dw = (sw - 32) / dock.length;
    dock.forEach((x, i) => d.button(`dock-${x.id}`, sx + 16 + i * dw + 6, sy + sh - 92, dw - 12, 78, x.label, { icon: x.icon, on: scr === x.id, size: 22, radius: 22, click: () => go(x.id) }));
    // hardware keys
    runKeys(d, 'pd-', 34, H - 250, W - 68, 96, 'pendant', { reset: true });
    speedControl(d, 'pd-', 40, H - 132, 70, 'pendant');
  }

  private home(d: Draw, b: Box) {
    const s = useApp.getState();
    const task = TASKS[s.taskId];
    const g = s.grades[s.taskId];
    d.button('pd-taskcard', b.x, b.y, b.w, 120, task?.title ?? 'Task', { align: 'left', icon: 'flag', size: 28, radius: 26, sub: !g ? 'Not graded yet: tap for the brief and goals' : g.pass ? 'Graded: all goals met' : `Last grade: ${g.goals.filter((x) => x.pass).length} of ${g.goals.length} goals`, click: () => go('task') });
    const cols = 3, gap = 18, tw = (b.w - gap * (cols - 1)) / cols, th = 170;
    APPS.forEach((a, i) => {
      const x = b.x + (i % cols) * (tw + gap), y = b.y + 150 + Math.floor(i / cols) * (th + gap);
      d.button(`tile-${a.id}`, x, y, tw, th, a.label, { tone: a.tone, icon: a.icon, size: 28, radius: 30, click: () => go(a.id) });
    });
  }
  private task(d: Draw, b: Box) {
    const s = useApp.getState();
    const task = TASKS[s.taskId]; if (!task) return;
    let y = b.y;
    d.text(task.title, b.x, y + 20, { size: 32, weight: 750, maxW: b.w });
    y += 50;
    const lines = d.wrapLines(plain(task.brief), b.w - 16, 25);
    const h = Math.min(b.h - 320, lines.length * 34);
    d.scrollArea('pd-brief', b.x, y, b.w, h, lines.length * 34, (top) => lines.forEach((l, i) => d.text(l, b.x, top + i * 34 + 17, { size: 25, color: T.ink2 })));
    y += h + 20;
    const g = s.grades[s.taskId];
    s.predicates.slice(0, 6).forEach((p, i) => {
      const gg = g?.goals[i];
      d.text(`${gg ? (gg.pass ? 'Pass' : 'Fail') : '-'}`, b.x, y + 18, { size: 22, weight: 700, color: gg ? (gg.pass ? T.leaf : T.rose) : T.ink3 });
      d.text(gg?.label ?? p.label, b.x + 70, y + 18, { size: 24, maxW: b.w - 70 });
      y += 40;
    });
  }
  private program(d: Draw, b: Box) {
    const s = useApp.getState();
    const ws = s.workspaces[s.taskId];
    const steps = ws?.blocks ? workspaceJsonToSteps(ws.blocks) : [];
    d.button('pd-open-blocks', b.x, b.y, b.w, 80, 'Open the block editor', { tone: 'aqua', icon: 'blocks', size: 26, click: () => this.onOpenBlocks() });
    const rows: { t: string; depth: number }[] = [];
    const walk = (l: typeof steps, depth: number) => l.forEach((st) => { rows.push({ t: labelOf(st), depth }); if ('do' in st) walk(st.do, depth + 1); if ('else' in st && st.else?.length) { rows.push({ t: 'Otherwise', depth }); walk(st.else, depth + 1); } });
    walk(steps, 0);
    d.text('When Run is pressed', b.x, b.y + 116, { size: 24, weight: 700, color: T.aquaDeep });
    d.scrollArea('pd-prog', b.x, b.y + 140, b.w, b.h - 150, rows.length * 42 + 10, (top) => rows.forEach((r, i) => d.text(r.t, b.x + 20 + r.depth * 30, top + i * 42 + 21, { size: 24, maxW: b.w - 30 - r.depth * 30 })));
    if (!rows.length) d.text('No blocks yet', b.x + 20, b.y + 180, { size: 24, color: T.ink3 });
  }
  private jogScreen(d: Draw, b: Box) {
    const s = useApp.getState();
    const sim = host.sim; if (!sim) return;
    const set = useApp.getState().set;
    const mw = (b.w - 30) / 4;
    MODES.forEach((m, i) => d.button(`jog-mode-${m.id}`, b.x + i * (mw + 10), b.y, mw, 60, m.label, { on: s.jog.mode === m.id, size: 21, radius: 18, click: () => set({ jog: { ...s.jog, mode: m.id } }) }));
    let y = b.y + 76;
    const isJoint = s.jog.mode === 'axes13' || s.jog.mode === 'axes46';
    if (!isJoint) {
      d.button('jog-frame-base', b.x, y, 150, 52, 'Base', { on: s.jog.frame === 'base', size: 22, click: () => set({ jog: { ...s.jog, frame: 'base' } }) });
      d.button('jog-frame-tool', b.x + 160, y, 150, 52, 'Tool', { on: s.jog.frame === 'tool', size: 22, click: () => set({ jog: { ...s.jog, frame: 'tool' } }) });
    }
    STEPS.forEach((st, i) => d.button(`jog-step-${st}`, b.x + b.w - (3 - i) * 110, y, 100, 52, `${st}`, { on: s.jog.step === st, size: 22, click: () => set({ jog: { ...s.jog, step: st } }) }));
    y += 70;
    const arm = sim.armOf(host.arm());
    const r = sim.rs(host.arm());
    const p = sim.tcpPose(host.arm());
    const labels = isJoint ? [0, 1, 2].map((k) => (s.jog.mode === 'axes46' ? 3 : 0) + k).filter((i) => i < arm.dof).map((i) => `J${i + 1}`) : s.jog.mode === 'linear' ? ['X', 'Y', 'Z'] : ['Rx', 'Ry', 'Rz'];
    const scara = arm.kind === 'scara4';
    labels.forEach((lab, k) => {
      const disabled = s.jog.mode === 'reorient' && scara && k < 2;
      const val = isJoint ? sim.jointsDisplay(host.arm())[(s.jog.mode === 'axes46' ? 3 : 0) + k] : s.jog.mode === 'linear' ? [p.x, p.y, p.z][k] : [p.rx, p.ry, p.rz][k];
      d.text(lab, b.x + 10, y + 40, { size: 30, weight: 750 });
      d.text(`${val?.toFixed(1) ?? '-'}${isJoint ? '' : s.jog.mode === 'linear' ? ' mm' : ' deg'}`, b.x + 90, y + 40, { size: 26, mono: true, color: T.ink2 });
      const press = (dir: 1 | -1) => (e: PEvt) => { void e; this.jog(k, dir * s.jog.step, false); this.holding = { axis: k, dir, t: 0, acc: 0 }; };
      const release = () => { this.holding = null; };
      d.button(`jog-${lab}-minus`, b.x + b.w - 250, y, 115, 80, '', { icon: 'minus', disabled, press: press(-1), release });
      d.button(`jog-${lab}-plus`, b.x + b.w - 120, y, 115, 80, '', { icon: 'plus', disabled, press: press(1), release });
      y += 94;
    });
    y += 6;
    const bw = (b.w - 20) / 3;
    d.button('jog-teach', b.x, y, bw, 76, 'Teach', { tone: 'violet', icon: 'target', size: 24, click: () => act({ k: 'teach' }, 'pendant') });
    d.button('jog-grip', b.x + bw + 10, y, bw, 76, r.gripperOpen ? 'Close grip' : 'Open grip', { icon: 'grip', size: 24, click: () => act({ k: 'gripper', action: r.gripperOpen ? 'close' : 'open' }, 'pendant') });
    d.button('jog-home', b.x + (bw + 10) * 2, y, bw, 76, 'Home', { icon: 'home', size: 24, click: () => act({ k: 'home' }, 'pendant') });
    y += 90;
    // hand guiding: off (as on a real cobot until enabled), position only, or position and rotation
    d.text('Hand guide', b.x, y + 32, { size: 22, weight: 700, color: T.ink3 });
    const gx = b.x + 150, gw = (b.w - 150 - 16) / 3;
    const modes: [typeof vrPrefs.guide, string][] = [['off', 'Off'], ['position', 'Position'], ['full', 'Pos + rotation']];
    modes.forEach(([m, label], i) => d.button(`jog-guide-${m}`, gx + i * (gw + 8), y, gw, 64, label, { on: vrPrefs.guide === m, tone: vrPrefs.guide === m ? (m === 'off' ? 'slate' : 'leaf') : undefined, size: 22, click: () => { vrPrefs.guide = m; saveVrPrefs(); } }));
  }
  private positions(d: Draw, b: Box) {
    const s = useApp.getState();
    const sim = host.sim; if (!sim) return;
    const robot = host.arm();
    const mine = laneTargets(s.workspaces[s.taskId], robot);
    const all = { ...sim.allTargets(robot), ...mine };
    const here = sim.tcpPose(robot);
    d.button('pos-frames', b.x, b.y, b.w / 2 - 6, 56, s.showFrames ? 'Frames shown' : 'Frames hidden', { icon: 'eye', on: s.showFrames, size: 22, click: () => s.set({ showFrames: !s.showFrames }) });
    d.button('pos-teach', b.x + b.w / 2 + 6, b.y, b.w / 2 - 6, 56, 'Teach new', { tone: 'violet', icon: 'plus', size: 22, click: () => act({ k: 'teach' }, 'pendant') });
    const names = Object.keys(all);
    const rowH = 132;
    d.scrollArea('pd-pos', b.x, b.y + 72, b.w, b.h - 72, names.length * rowH, (top) => names.forEach((n, i) => {
      const t = all[n];
      const y = top + i * rowH;
      const taught = !!mine[n] && t.source === 'taught';
      d.rr(b.x, y + 4, b.w - 16, rowH - 12, 20); d.c.fillStyle = 'rgba(26,140,255,0.06)'; d.c.fill();
      d.text(n, b.x + 18, y + 34, { size: 27, weight: 700, maxW: b.w * 0.45 });
      d.text(t.source === 'taught' ? 'taught' : t.source === 'preset' ? 'preset' : 'cell', b.x + 18, y + 70, { size: 20, color: T.ink3 });
      if (posesMatch(here, t.pose)) d.chip(b.x + 120, y + 52, 'Here', T.leaf, 20);
      const bx = b.x + b.w - 16 - 4 * 92;
      d.iconButton(`pos-go-${n}`, bx, y + 26, 80, 'go', { tip: 'Go to', click: () => act({ k: 'gotoTarget', name: n }, 'pendant') });
      d.iconButton(`pos-reteach-${n}`, bx + 92, y + 26, 80, 'target', { disabled: !taught, tip: 'Re-teach here', click: () => act({ k: 'teach', name: n }, 'pendant') });
      d.iconButton(`pos-rename-${n}`, bx + 184, y + 26, 80, 'edit', { disabled: !taught, tip: 'Rename', click: () => this.onRename(n) });
      d.iconButton(`pos-del-${n}`, bx + 276, y + 26, 80, 'trash', { disabled: !taught, tone: taught ? 'ghost' : 'ghost', tip: 'Delete', click: () => act({ k: 'deleteTarget', name: n }, 'pendant') });
    }));
  }
  private io(d: Draw, b: Box) {
    const sim = host.sim; if (!sim) return;
    let y = b.y;
    const row = (name: string, v: unknown) => {
      d.text(name, b.x + 10, y + 24, { size: 25, maxW: b.w - 160 });
      const on = v === true;
      d.chip(b.x + b.w - 140, y + 4, typeof v === 'boolean' ? (on ? 'ON' : 'off') : String(v), on ? T.leaf : T.ink3, 22);
      y += 54;
    };
    d.text('Inputs', b.x, y + 16, { size: 22, weight: 700, color: T.ink3 }); y += 36;
    for (const i of sim.scene.io.inputs) row(i.name, sim.s.inputs[i.name]);
    d.text('Outputs', b.x, y + 16, { size: 22, weight: 700, color: T.ink3 }); y += 36;
    for (const o of sim.scene.io.outputs) row(o.name, sim.s.outputs[o.name]);
    d.wrap('This app only shows signals; programs change outputs.', b.x, y + 10, b.w, { size: 20, color: T.ink3 });
  }
  private log(d: Draw, b: Box) {
    const lines = useApp.getState().console;
    const lh = 38;
    d.scrollArea('pd-log', b.x, b.y, b.w, b.h, lines.length * lh, (top) => lines.forEach((l, i) => d.text(`${l.simTime.toFixed(1)}s ${l.text}`, b.x, top + i * lh + lh / 2, { size: 21, mono: true, color: l.kind === 'fault' ? T.rose : l.kind === 'info' ? T.aquaDeep : T.ink2, maxW: b.w - 20 })));
    if (lines.length && this.scroll['pd-log'] === undefined) this.scroll['pd-log'] = 1e6;
  }
  private settings(d: Draw, b: Box) {
    let y = b.y;
    const toggle = (id: string, label: string, on: boolean, fn: () => void) => { d.button(id, b.x, y, b.w, 66, label, { on, align: 'left', size: 24, click: () => { fn(); saveVrPrefs(); } }); y += 80; };
    toggle('set-hand', `Dominant hand: ${vrPrefs.dominant}`, false, () => { vrPrefs.dominant = vrPrefs.dominant === 'right' ? 'left' : 'right'; this.onPlacementChange(); });
    toggle('set-mount', vrPrefs.pendantOnTable ? 'Pendant: on the table' : 'Pendant: in my hand', vrPrefs.pendantOnTable, () => { vrPrefs.pendantOnTable = !vrPrefs.pendantOnTable; this.onPlacementChange(); });
    toggle('set-guide', `Hand guide: ${vrPrefs.guide === 'off' ? 'off' : vrPrefs.guide === 'position' ? 'position only' : 'position and rotation'}`, vrPrefs.guide !== 'off', () => { vrPrefs.guide = vrPrefs.guide === 'off' ? 'position' : vrPrefs.guide === 'position' ? 'full' : 'off'; });
    toggle('set-snap', `Snap turn: ${vrPrefs.snapDeg} deg`, false, () => { vrPrefs.snapDeg = vrPrefs.snapDeg === 30 ? 45 : vrPrefs.snapDeg === 45 ? 15 : 30; });
    toggle('set-seated', 'Seated mode', vrPrefs.seated, () => { vrPrefs.seated = !vrPrefs.seated; this.onPlacementChange(); });
  }
}
interface Box { x: number; y: number; w: number; h: number }
