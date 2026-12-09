/**
 * Task panel (SPEC-VR §6, §8.4): brief, goals (ticked only from the latest Grade, SPEC §22), timer, run controls,
 * Grade, console, and the level picker (demo) or Next task (study).
 */
import { useApp } from '../../store';
import { TASKS } from '../../content';
import { FAULT_HELP } from '../../sim/types';
import { advanceTask } from '../../study/session';
import { logEvent } from '../../study/logger';
import { Panel, type Draw } from './panel';
import { T } from './theme';
import { plain, runKey, runKeys, runStatus, speedControl, vrDemoTasks } from './common';

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export class TaskPanel extends Panel {
  private hint = -1;
  private hintTask = '';
  /** Demo: jump to a level. Set by the VR app (it reloads the task the same way the top bar does). */
  onPickTask: (id: string) => void = () => undefined;
  constructor() { super({ id: 'task', title: 'Task', w: 0.66, h: 0.86 }); }

  key() {
    const s = useApp.getState();
    const g = s.grades[s.taskId];
    return [s.taskId, s.taskIndex, runKey(), g?.at, s.passed[s.taskId], s.timeLeftSec, s.console.length, s.console[s.console.length - 1]?.id, this.hint, s.mode, !!s.tour].join('|');
  }
  protected paint(d: Draw) {
    const s = useApp.getState();
    if (this.hintTask !== s.taskId) { this.hint = -1; this.hintTask = s.taskId; }
    const task = TASKS[s.taskId];
    d.card();
    let y = d.header(s.mode === 'study' && s.study ? (s.tour ? 'Guided tour' : `Task ${s.taskIndex + 1} of ${s.study.taskSequence.length}`) : 'Task', () => {
      if (s.mode === 'study' && s.timeLeftSec != null && !s.tour) d.chip(d.W - 190, 22, fmt(s.timeLeftSec), s.timeLeftSec < 60 ? T.rose : T.aqua, 26);
    });
    if (!task) return;
    const W = d.W, pad = 40;
    d.text(task.title, pad, y + 26, { size: 38, weight: 750, maxW: W - pad * 2 });
    y += 62;
    // brief (scrolls)
    const briefLines = d.wrapLines(plain(task.brief), W - pad * 2 - 16, 26);
    const briefH = Math.min(220, briefLines.length * 36);
    d.scrollArea('brief', pad, y, W - pad * 2, briefH, briefLines.length * 36, (top) => {
      briefLines.forEach((l, i) => d.text(l, pad, top + i * 36 + 18, { size: 26, color: T.ink2 }));
    });
    y += briefH + 18;
    // goals
    d.text('Goals', pad, y + 14, { size: 24, weight: 700, color: T.ink3 });
    y += 34;
    const grade = s.grades[s.taskId];
    const labels = s.predicates.map((p) => p.label);
    for (let i = 0; i < Math.min(labels.length, 5); i++) {
      const g = grade?.goals[i];
      const c = d.c;
      c.beginPath(); c.arc(pad + 14, y + 18, 13, 0, Math.PI * 2);
      c.fillStyle = !g ? '#ffffff' : g.pass ? T.leaf : T.rose; c.fill(); c.lineWidth = 2; c.strokeStyle = g ? 'transparent' : T.lineStrong; c.stroke();
      if (g) d.icon(g.pass ? 'check' : 'x', pad + 4, y + 8, 20, '#fff');
      d.text(g?.label ?? labels[i], pad + 40, y + 18, { size: 25, maxW: W - pad * 2 - 44 });
      y += 40;
    }
    d.text(!grade ? 'Run is for testing. Grade resets the cell and checks your program.' : `Attempt ${grade.attempt}${grade.pass ? ' passed' : `: ${grade.goals.filter((g) => g.pass).length} of ${grade.goals.length} goals`}`, pad, y + 16, { size: 22, color: T.ink3, maxW: W - pad * 2 });
    y += 40;
    // hint
    if (task.hints?.length) {
      if (this.hint >= 0) { y += d.wrap(task.hints[this.hint], pad, y, W - pad * 2, { size: 23, color: T.violet, maxLines: 3 }) + 6; }
      if (this.hint < task.hints.length - 1) {
        d.button('hint', pad, y, 230, 50, this.hint < 0 ? 'Show a hint' : 'Another hint', { icon: 'info', size: 22, click: () => { this.hint++; logEvent('help_open', { hint: this.hint }); } });
        y += 62;
      }
    }
    // status + run keys
    const st = runStatus();
    d.text(st.text, pad, y + 16, { size: 26, weight: 700, color: st.color });
    speedControl(d, 'task-', W - pad - 330, y - 6, 48, 'pointer');
    y += 52;
    runKeys(d, 'task-', pad, y, W - pad * 2, 78, 'pointer', { reset: true });
    y += 96;
    // console (last lines)
    const lines = s.console.slice(-4);
    d.rr(pad, y, W - pad * 2, 150, 18); d.c.fillStyle = 'rgba(13,34,64,0.06)'; d.c.fill();
    lines.forEach((l, i) => d.text(`${l.simTime.toFixed(1)}s  ${l.text}`, pad + 16, y + 22 + i * 34, { size: 21, mono: true, color: l.kind === 'fault' ? T.rose : l.kind === 'info' ? T.aquaDeep : T.ink2, maxW: W - pad * 2 - 32 }));
    if (!lines.length) d.text('Console: messages from your program appear here', pad + 16, y + 22, { size: 21, color: T.ink3 });
    y += 168;
    // next / levels
    if (s.mode === 'study' && s.study && !s.tour) {
      if (s.passed[s.taskId]) d.button('next-task', pad, y, W - pad * 2, 64, s.taskIndex + 1 === s.study.taskSequence.length ? 'Finish' : 'Next task', { tone: 'leaf', icon: 'go', click: () => void advanceTask('pass') });
    } else if (s.mode === 'demo') {
      const levels = vrDemoTasks();
      const i = levels.indexOf(s.taskId);
      d.iconButton('prev-task', pad, y, 64, 'left', { disabled: i <= 0, click: () => this.onPickTask(levels[i - 1]) });
      d.text(i >= 0 ? `Level ${i + 1} of ${levels.length}` : 'Practice', W / 2, y + 32, { size: 26, weight: 650, align: 'center' });
      d.iconButton('next-level', W - pad - 64, y, 64, 'right', { tone: s.passed[s.taskId] ? 'leaf' : 'ghost', disabled: i < 0 || i >= levels.length - 1, click: () => this.onPickTask(levels[i + 1]) });
    }
  }
}

/** Fault card (SPEC-VR §8.4): floats above the task panel with the code, a plain explanation, and two actions. */
export class FaultCard extends Panel {
  onHighlight: () => void = () => undefined;
  onAsk: (() => void) | null = null;
  constructor() { super({ id: 'fault', title: 'Protective stop', w: 0.66, h: 0.3, movable: false, closable: true }); }
  key() { const f = useApp.getState().fault; return f ? `${f.code}|${f.message}|${f.line}|${!!this.onAsk}` : ''; }
  protected paint(d: Draw) {
    const f = useApp.getState().fault;
    if (!f) return;
    d.card(0, 0, d.W, d.H, 36);
    d.rr(14, 14, d.W - 28, 10, 5); d.c.fillStyle = T.rose; d.c.fill();
    d.text(`Protective stop: ${f.code}`, 40, 66, { size: 32, weight: 750, color: T.rose, maxW: d.W - 150 });
    if (this.closable) d.iconButton('__close', d.W - 80, 32, 56, 'x', { tone: 'ghost' });
    const help = (FAULT_HELP as Record<string, string | undefined>)[f.code];
    let y = 100;
    y += d.wrap(f.message, 40, y, d.W - 80, { size: 25, weight: 600, maxLines: 2 });
    if (help) d.wrap(help, 40, y + 4, d.W - 80, { size: 22, color: T.ink2, maxLines: 2 });
    const by = d.H - 84;
    d.button('fault-highlight', 40, by, 270, 60, 'Highlight block', { icon: 'target', size: 24, disabled: !f.blockId, click: () => this.onHighlight() });
    if (this.onAsk) d.button('fault-ask', 330, by, d.W - 370, 60, 'Ask AI partner about this', { tone: 'violet', icon: 'sparkle', size: 24, click: () => this.onAsk?.() });
  }
}
