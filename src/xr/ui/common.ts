/** Pieces shared by several VR panels: run keys, status, the VR task list. */
import { useApp } from '../../store';
import { DEMO_TASKS, TASKS, isMultiArm } from '../../content';
import { act } from '../actions';
import type { Draw } from './panel';
import type { InputTag } from '../hooks';
import { T } from './theme';

/** VR demo levels: single-arm blocks tasks only; code-editor and multi-arm tasks are hidden (SPEC-VR §2, §8.3). */
export const vrDemoTasks = () => DEMO_TASKS.filter((id) => TASKS[id] && TASKS[id].editor === 'blocks' && !isMultiArm(TASKS[id]));
export const vrTaskOk = (id: string) => !!TASKS[id] && TASKS[id].editor === 'blocks' && !isMultiArm(TASKS[id]);

export function runStatus(): { text: string; color: string } {
  const s = useApp.getState();
  const rs = s.runState;
  if (s.grading) return { text: rs === 'paused' ? 'Grading (paused)' : 'Grading', color: T.aqua };
  if (rs === 'running' || rs === 'stepping') return { text: 'Running', color: T.leaf };
  if (rs === 'paused') return { text: 'Paused', color: T.amber };
  if (s.fault) return { text: 'Protective stop', color: T.rose };
  return { text: 'Ready', color: T.ink2 };
}
export const runKey = () => { const s = useApp.getState(); return `${s.runState}|${s.grading}|${!!s.fault}|${s.speed}`; };

/** Run / Pause / Step / Grade / Stop keys (the pendant's hardware keys), laid out in a row. */
export function runKeys(d: Draw, prefix: string, x: number, y: number, w: number, h: number, input: InputTag, opts: { reset?: boolean } = {}) {
  const s = useApp.getState();
  const idle = s.runState === 'idle';
  const n = opts.reset ? 5 : 4;
  const gap = 14;
  const stopW = h * 1.5;
  const bw = (w - stopW - gap * n) / (n);
  let cx = x;
  if (idle) d.button(`${prefix}run`, cx, y, bw, h, 'Run', { tone: 'leaf', icon: 'play', click: () => act({ k: 'run' }, input) });
  else if (s.runState === 'paused') d.button(`${prefix}resume`, cx, y, bw, h, 'Resume', { tone: 'leaf', icon: 'play', click: () => act({ k: 'resume' }, input) });
  else d.button(`${prefix}pause`, cx, y, bw, h, 'Pause', { icon: 'pause', click: () => act({ k: 'pause' }, input) });
  cx += bw + gap;
  d.button(`${prefix}step`, cx, y, bw, h, 'Step', { icon: 'step', disabled: s.runState !== 'paused', click: () => act({ k: 'step' }, input) });
  cx += bw + gap;
  if (opts.reset) { d.button(`${prefix}reset`, cx, y, bw, h, 'Reset', { icon: 'reset', disabled: !idle, click: () => act({ k: 'reset' }, input) }); cx += bw + gap; }
  d.button(`${prefix}grade`, cx, y, bw, h, s.grading ? 'Grading' : 'Grade', { tone: 'aqua', icon: 'grade', disabled: !idle, click: () => act({ k: 'grade' }, input) });
  // the e-stop: a red round key
  const c = d.c;
  const r = h * 0.62;
  const ex = x + w - stopW / 2, ey = y + h / 2;
  const hov = d.p.isHovered(`${prefix}stop`);
  c.save();
  c.beginPath(); c.arc(ex, ey, r + 6, 0, Math.PI * 2); c.fillStyle = '#f8c630'; c.fill();
  c.beginPath(); c.arc(ex, ey, r, 0, Math.PI * 2);
  const g = c.createRadialGradient(ex - r / 3, ey - r / 3, 4, ex, ey, r);
  g.addColorStop(0, '#ff8a98'); g.addColorStop(1, '#c81e36'); c.fillStyle = g; c.fill();
  if (hov) { c.lineWidth = 5; c.strokeStyle = '#fff'; c.stroke(); }
  c.restore();
  d.text('STOP', ex, ey, { size: h * 0.3, weight: 800, color: '#fff', align: 'center' });
  d.hit({ id: `${prefix}stop`, x: ex - r, y: ey - r, w: r * 2, h: r * 2, click: () => { if (useApp.getState().runState !== 'idle') act({ k: 'stop' }, input); } });
}

const SPEEDS = [0.25, 0.5, 1, 2, 5, 10];
export function speedControl(d: Draw, prefix: string, x: number, y: number, h: number, input: InputTag): number {
  const sp = useApp.getState().speed;
  const i = Math.max(0, SPEEDS.indexOf(sp));
  d.text('Sim speed', x, y + h / 2, { size: 24, weight: 600, color: T.ink2 });
  const lx = x + d.measure('Sim speed', 24, 600) + 16;
  d.iconButton(`${prefix}slower`, lx, y, h, 'minus', { disabled: i === 0, click: () => act({ k: 'speed', v: SPEEDS[Math.max(0, i - 1)] }, input) });
  d.text(`${sp}x`, lx + h + 44, y + h / 2, { size: 28, weight: 700, align: 'center' });
  d.iconButton(`${prefix}faster`, lx + h + 88, y, h, 'plus', { disabled: i === SPEEDS.length - 1, click: () => act({ k: 'speed', v: SPEEDS[Math.min(SPEEDS.length - 1, i + 1)] }, input) });
  return lx + h * 2 + 88 - x;
}

/** Strip markdown for canvas text. */
export const plain = (md: string) => md.replace(/```[\s\S]*?```/g, '').replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1').replace(/^#+\s*/gm, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
