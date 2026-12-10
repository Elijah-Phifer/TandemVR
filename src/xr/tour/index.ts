/**
 * The VR version of the required study tour (SPEC-VR §11.3): same practice task, same planned failed grade.
 * Look around, grab the tool, teach a position, add two blocks, Run, Grade (fail), fix, Grade (pass), and (if the AI
 * partner is on) one push-to-talk question. Steps point at VR panel ids the way desktop steps use data-tour.
 * Uses upstream's practice-task snapshot and endTour() so the participant's real task is restored the same way.
 */
import { useApp } from '../../store';
import { workspaceJsonToSteps, type Step } from '../../blocks/steps';
import { beginPractice, endTour } from '../../tour/Tour';
import { TOUR_BUILD, TOUR_TASK_ID, hasSequence } from '../../tour/steps';
import { logEvent } from '../../study/logger';
import { Panel, type Draw } from '../ui/panel';
import { T } from '../ui/theme';
import { act } from '../actions';
import { toWorkspace, fromWorkspace, insertAt, makeNode } from '../model';
import { vrPrefs, saveVrPrefs } from '../prefs';

export interface VrTourCtx { grabbing: boolean; agentOn: boolean; voiceOn: boolean }
interface Counters { grabs: number; teaches: number; runsDone: number; fails: number; passes: number; voiceAsks: number }
/**
 * A step's target: 'robot' (the tool), a panel id ('task'), or one widget on a panel ('task:task-run'). Widgets that
 * aren't drawn right now fall back to their panel. A function picks the target from the current program.
 */
type Target = string | ((prog: string[]) => string);
interface VrStep { id: string; title: string; body: string; target?: Target; enter?: () => void; waitFor?: (c: Counters, base: Counters, prog: string[]) => boolean; when?: (x: VrTourCtx) => boolean; helper?: { label: string; run: () => void } }

const B = TOUR_BUILD;
const SEQ = ['home', `move:${B.approach}`, `move:${B.grasp}`, 'grip:close', `move:${B.approach}`, 'home'];
function tokens(steps: Step[]): string[] {
  return steps.flatMap((st): string[] => 'home' in st ? ['home'] : 'move' in st ? [`move:${st.move}`] : 'gripper' in st ? [`grip:${st.gripper}`] : 'do' in st ? tokens([...st.do, ...('else' in st && st.else ? st.else : [])]) : []);
}
function program(): string[] { const s = useApp.getState(); const b = s.workspaces[s.taskId]?.blocks; return b ? tokens(workspaceJsonToSteps(b)) : []; }

export const VR_TOUR: VrStep[] = [
  { id: 'welcome', title: 'Welcome to Tandem VR', body: 'This short tour shows you how to work in the robot cell. It takes about four minutes and is not timed.' },
  { id: 'look', title: 'Look around', body: 'The robot is in front of you. Your task is on the panel to the left, the block editor is on the right, and the teach pendant is in your other hand. Your AI partner (if you have one) stands across the table.', target: 'task' },
  {
    id: 'guide-on', title: 'Turn on hand guiding', body: 'On a real cobot, hand guiding has to be switched on before you can move the arm by hand. Turn your palm toward you (or look at your other controller) to see the pendant, then choose "Pos + rotation" under Hand guide.',
    target: 'pendant:jog-guide-full', enter: () => useApp.getState().set({ pendantScreen: 'jog' }), waitFor: () => vrPrefs.guide !== 'off',
    helper: { label: 'Turn it on for me', run: () => { vrPrefs.guide = 'full'; saveVrPrefs(); } },
  },
  { id: 'grab', title: 'Grab the tool', body: 'Reach for the gripper at the end of the arm. When the ring glows, squeeze the grip button (or pinch with your fingers) and move your hand. The robot follows.', target: 'robot', waitFor: (c, b) => c.grabs > b.grabs },
  { id: 'teach', title: 'Teach a position', body: 'Move the gripper somewhere and keep holding it. Press the trigger on your other hand, or press Teach on the pendant\'s Jog screen. The pose is saved as a position.', target: 'pendant:jog-teach', enter: () => useApp.getState().set({ pendantScreen: 'jog' }), waitFor: (c, b) => c.teaches > b.teaches },
  { id: 'blocks', title: 'Add two blocks', body: `In the block editor, drag "Go home" from Motion into your program, then "Move to" and set it to ${B.approach}.`, target: (p) => (p.includes('home') ? 'blocks:pal-motion-1' : 'blocks:pal-motion-0'), waitFor: (_c, _b, p) => hasSequence(p, ['home', `move:${B.approach}`]) },
  { id: 'run', title: 'Run it', body: 'Press Run (on the pendant or the task panel). Run is for testing: watch the robot do what your blocks say.', target: 'task:task-run', waitFor: (c, b) => c.runsDone > b.runsDone },
  { id: 'grade-fail', title: 'Grade it', body: 'Press Grade. The cell resets and your program is checked against the goals. It will fail this time, because the program isn\'t finished.', target: 'task:task-grade', waitFor: (c, b) => c.fails > b.fails },
  {
    id: 'fix', title: 'Finish the program', body: `Add: Move to ${B.grasp}, Close gripper, Move to ${B.approach}, Go home. Your program should pick the part up and bring it back.`, target: 'blocks',
    waitFor: (_c, _b, p) => hasSequence(p, SEQ),
    helper: { label: 'Add them for me', run: () => {
      const s = useApp.getState();
      const prog = fromWorkspace(s.workspaces[s.taskId]?.blocks, workspaceJsonToSteps);
      let nodes = prog.nodes;
      for (const st of [{ move: B.grasp, mode: 'linear' }, { gripper: 'close' }, { move: B.approach, mode: 'linear' }, { home: true }] as Step[]) nodes = insertAt(nodes, [nodes.length], makeNode(st));
      act({ k: 'setBlocks', blocks: toWorkspace({ ...prog, nodes }) }, 'pointer');
    } },
  },
  { id: 'grade-pass', title: 'Grade again', body: 'Press Grade once more. When every goal turns green, the task is passed.', target: 'task:task-grade', waitFor: (c, b) => c.passes > b.passes },
  { id: 'ask', title: 'Ask your AI partner', body: 'Hold A or X on a controller (or hold the mic button on the chat panel) and ask a question out loud, then let go. The answer is spoken and shown in the chat.', target: 'chat', when: (x) => x.agentOn && x.voiceOn, waitFor: (c, b) => c.voiceAsks > b.voiceAsks },
  { id: 'done', title: 'You are ready', body: 'That is everything. Press Finish to start your first task.' },
];

export class VrTour {
  readonly panel: TourPanel;
  private steps: VrStep[] = [];
  index = 0;
  private c: Counters = { grabs: 0, teaches: 0, runsDone: 0, fails: 0, passes: 0, voiceAsks: 0 };
  private base: Counters = { ...this.c };
  private unsub: (() => void) | null = null;
  private wasGrabbing = false;
  private testRun = false;
  private advanceAt = 0;
  active = false;
  /** Called when a step starts (the VR app speaks its line). */
  onStep: (id: string, next: string | undefined) => void = () => undefined;
  /** Called when the tour ends (finished, skipped or left). */
  onEnd: () => void = () => undefined;
  constructor() { this.panel = new TourPanel(this); }
  get count() { return this.steps.length; }
  /** What the current step points at (see `Target`), or null. */
  target(): string | null { const t = this.step?.target; return !this.active || !t ? null : typeof t === 'function' ? t(program()) : t; }

  /** Start if the store asks for the VR tour (study) and we are not already on the practice task. */
  start(ctx: VrTourCtx) {
    const t = useApp.getState().tour;
    if (!t?.vr || this.active) return;
    this.active = true;
    this.steps = VR_TOUR.filter((s) => !s.when || s.when(ctx));
    if (useApp.getState().taskId !== TOUR_TASK_ID) beginPractice(t.required);
    this.unsub = useApp.subscribe((s, p) => {
      if (s.runState !== 'idle' && p.runState === 'idle') this.testRun = !s.grading;
      if (s.runState === 'idle' && p.runState !== 'idle' && this.testRun) { this.testRun = false; this.c.runsDone++; }
      const g = s.grades[TOUR_TASK_ID];
      if (g && g !== p.grades[TOUR_TASK_ID]) { if (g.pass) this.c.passes++; else this.c.fails++; }
      const n = Object.keys(s.workspaces[TOUR_TASK_ID]?.targets ?? {}).length, pn = Object.keys(p.workspaces[TOUR_TASK_ID]?.targets ?? {}).length;
      if (n > pn) this.c.teaches++;
    });
    this.go(0);
  }
  /** The VR app reports a voice question to the agent. */
  voiceAsked() { this.c.voiceAsks++; }
  get step(): VrStep | undefined { return this.steps[this.index]; }
  go(i: number) {
    this.index = Math.max(0, Math.min(i, this.steps.length - 1));
    this.base = { ...this.c };
    this.advanceAt = 0;
    const st = this.step;
    if (st) {
      logEvent('tour_step', { id: st.id, index: this.index, vr: true });
      useApp.getState().set((s) => ({ tour: s.tour ? { ...s.tour, step: this.index } : s.tour }));
      st.enter?.();
      this.onStep(st.id, this.steps[this.index + 1]?.id);
    }
    this.panel.dirty = true;
  }
  next() { if (this.index >= this.steps.length - 1) this.finish(); else this.go(this.index + 1); }
  satisfied(): boolean { const st = this.step; return !st?.waitFor || st.waitFor(this.c, this.base, program()); }
  update(ctx: VrTourCtx) {
    if (!this.active) return;
    if (ctx.grabbing && !this.wasGrabbing) this.c.grabs++;
    this.wasGrabbing = ctx.grabbing;
    const st = this.step;
    if (st?.waitFor && this.satisfied()) {
      if (!this.advanceAt) this.advanceAt = performance.now() + 700;
      else if (performance.now() > this.advanceAt) this.next();
    }
  }
  /** End the tour: completed, or skipped / left VR (demo tours only; the study tour is required). */
  finish(completed = true) {
    if (!this.active) return;
    this.active = false;
    this.unsub?.();
    this.onEnd();
    endTour(completed);
    this.panel.group.visible = false;
  }
  dispose() { this.unsub?.(); }
}

class TourPanel extends Panel {
  constructor(private tour: VrTour) { super({ id: 'tour', title: 'Guided tour', w: 0.7, h: 0.4 }); }
  key() { return `${this.tour.index}|${this.tour.satisfied()}|${this.tour.active}`; }
  protected paint(d: Draw) {
    const st = this.tour.step;
    if (!st) return;
    d.card();
    const y = d.header(`Guided tour ${this.tour.index + 1}/${this.tour.count}`);
    d.text(st.title, 40, y + 26, { size: 36, weight: 750, color: T.aquaDeep });
    d.wrap(st.body, 40, y + 56, d.W - 80, { size: 26, color: T.ink, maxLines: 5 });
    const by = d.H - 96;
    if (st.waitFor) {
      d.text(this.tour.satisfied() ? 'Done!' : 'Waiting for you...', 40, by + 32, { size: 24, weight: 650, color: this.tour.satisfied() ? T.leaf : T.ink3 });
      if (st.helper) d.button('tour-helper', d.W - 560, by, 280, 64, st.helper.label, { size: 22, click: () => st.helper!.run() });
    } else d.button('tour-next', d.W - 260, by, 220, 64, this.tour.index === this.tour.count - 1 || st.id === 'done' ? 'Finish' : 'Next', { tone: 'aqua', icon: 'go', size: 26, click: () => this.tour.next() });
    if (!useApp.getState().tour?.required) d.button('tour-skip', d.W - 230, 22, 200, 56, 'Skip tour', { size: 22, click: () => this.tour.finish(false) });
    if (this.tour.index > 0 && !st.waitFor) d.button('tour-back', d.W - 480, by, 200, 64, 'Back', { icon: 'back', size: 24, click: () => this.tour.go(this.tour.index - 1) });
  }
}
