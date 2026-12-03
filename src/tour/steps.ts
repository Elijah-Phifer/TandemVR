/** The guided interface tour. Each step points at an element marked `data-tour="<target>"`. */
import type { AgentFeatures, AgentMode, PendantScreen } from '../store';

/**
 * The tour runs on its own practice task (TOUR_TASK_ID), never on the user's real task, so it can teach grading:
 * the hands-on part builds a pick program (home → above the part → down → grab → back up → home), grades it once
 * half-built (a planned failure), then finishes it, runs it, and grades it again until it passes.
 * `build` names the two positions it uses.
 */
export const TOUR_TASK_ID = 'tour-practice';
export const TOUR_BUILD: TourBuild = { approach: 'pick.approach', grasp: 'pick' };
export interface TourBuild { approach: string; grasp: string }
export interface TourCtx {
  mode: 'demo' | 'study'; agentMode: AgentMode; features: AgentFeatures; editor: 'blocks' | 'code'; screen: PendantScreen;
  build?: TourBuild | null;
  /** The program so far as tokens: `home`, `move:<target>`, `grip:open|close` (from the blocks or the code). */
  program?: string[];
  /** A test run (Run, not Grade) has been started since this step began. */
  ran?: boolean;
  /** A test run has started and finished since this step began. */
  runDone?: boolean;
  /** Grades finished since this step began (cancelled ones don't count), and how many of them failed / passed. */
  graded?: number;
  failedGrades?: number;
  passedGrades?: number;
  /** The latest grade of the practice task passed. */
  lastGradePass?: boolean;
}

/** Is `want` a subsequence of the program (other blocks in between are fine)? */
export function hasSequence(program: string[] | undefined, want: string[]): boolean {
  let i = 0;
  for (const t of program ?? []) if (t === want[i]) i++;
  return i >= want.length;
}
const SEQ = (b: TourBuild) => ['home', `move:${b.approach}`, `move:${b.grasp}`, 'grip:close', `move:${b.approach}`, 'home'];
export interface TourStep {
  id: string;
  target?: string;
  place?: 'left' | 'right' | 'top' | 'bottom';
  title: string;
  body: (c: TourCtx) => string;
  clip?: (c: TourCtx) => string | undefined;
  /** Open this pendant screen when the step starts. */
  screen?: PendantScreen;
  /** The step waits for the user to do something (and moves on by itself once they have). */
  waitFor?: (c: TourCtx) => boolean;
  waitHint?: string;
  when?: (c: TourCtx) => boolean;
  /** Put the cell back to its starting state when the step begins (the program and positions are kept). */
  resetCell?: boolean;
}

export const TOUR: TourStep[] = [
  {
    id: 'welcome', title: 'Welcome to Tandem',
    body: (c) => `This short tour shows you around the robot cell and the teach pendant. It takes about three minutes.${c.mode === 'study' ? ' It isn’t timed — your first task starts when you finish.' : ''}`,
  },
  { id: 'cell', target: 'viewport', place: 'right', title: 'The robot cell', body: () => 'A live 3D simulation of the cobot and its workspace. Drag to orbit, scroll to zoom, and right-drag to pan.' },
  { id: 'goals', target: 'goals', place: 'bottom', title: 'Your goals', body: () => 'Each task has goals. When you press **Grade**, each one turns green or red to show how you did. Click here any time to read the full task.' },
  { id: 'pendant', target: 'pendant', place: 'left', screen: 'home', title: 'The teach pendant', body: () => 'Real cobot programmers use a handheld teach pendant. This one works the same way: one screen at a time, with Home always a tap away.' },
  {
    id: 'open-jog', target: 'tile-jog', place: 'left', screen: 'home', title: 'Open Jog', body: () => 'Jog is how you move the robot by hand. Tap the Jog tile.',
    waitFor: (c) => c.screen === 'jog', waitHint: 'Tap Jog to continue',
  },
  { id: 'stick', target: 'jog-stick', place: 'left', screen: 'jog', title: 'Move with the joystick', clip: () => 'jog-joystick', body: () => 'Drag the joystick to move the arm — the further you push, the faster it goes. The arrows nudge it in small steps. Give it a try.' },
  { id: 'modes', target: 'jog-modes', place: 'left', screen: 'jog', title: 'What the stick moves', body: () => 'Switch between joints 1–3, joints 4–6, straight lines in X/Y/Z, and rotating the tool.' },
  { id: 'teach', target: 'jog-teach', place: 'left', screen: 'jog', title: 'Teach a position', clip: () => 'teach-position', body: () => 'When the gripper is where you want it, press Teach position. The pose is saved as P1, P2… and your program can move to it later.' },
  { id: 'guide', target: 'jog-handguide', place: 'left', screen: 'jog', title: 'Hand guiding', clip: () => 'hand-guide', body: () => 'Turn on Hand guide, then drag the green handle at the gripper in the 3D view to pull the arm into place — like guiding a real cobot by hand.' },
  {
    id: 'open-program', target: 'dock-program', place: 'top', title: 'Open your program', body: () => 'Tap Program to open the program editor.',
    waitFor: (c) => c.screen === 'program', waitHint: 'Tap Program to continue',
  },
  {
    id: 'editor', target: 'pendant-body', place: 'left', screen: 'program', title: 'How a program works',
    clip: (c) => (c.editor === 'blocks' ? 'build-blocks' : 'approach-retreat'),
    body: (c) => c.editor === 'blocks'
      ? `Programs run **top to bottom**, starting at the blue **When Run is pressed** block. You drag blocks from the toolbox on the left and snap them underneath it.${c.build ? ' Let’s build one that **picks up the part** on the conveyor.' : ''}`
      : `Programs run **top to bottom**. Each line is one robot command, and every command starts with \`await\` so it finishes before the next one.${c.build ? ' Let’s write one that **picks up the part** on the conveyor.' : ''}`,
  },
  {
    id: 'build-home', target: 'pendant-body', place: 'left', screen: 'program', title: 'Step 1: start from home', when: (c) => !!c.build,
    body: (c) => c.editor === 'blocks'
      ? 'Open **Motion** in the toolbox and drag **Go home** under **When Run is pressed**, until it clicks into place. Starting from home makes every run begin the same way.'
      : 'Type `await robot.home();` on the first line. Starting from home makes every run begin the same way.',
    waitFor: (c) => hasSequence(c.program, ['home']), waitHint: 'Add Go home to continue',
  },
  {
    id: 'build-approach', target: 'pendant-body', place: 'left', screen: 'program', title: 'Step 2: move above the part', when: (c) => !!c.build,
    body: (c) => c.editor === 'blocks'
      ? `From **Motion**, drag a **Move to** block under **Go home** and choose **${c.build!.approach}** in its menu. Leave it on **joint move**: the fastest way to get close.`
      : `Next line: \`await robot.moveJ('${c.build!.approach}');\` A joint move (moveJ) is the fastest way to get close.`,
    waitFor: (c) => hasSequence(c.program, SEQ(c.build!).slice(0, 2)), waitHint: 'Add the Move to block to continue',
  },
  {
    id: 'build-grab', target: 'pendant-body', place: 'left', screen: 'program', title: 'Step 3: reach down and grab', when: (c) => !!c.build,
    body: (c) => c.editor === 'blocks'
      ? `Add the **Move to … straight line** block and choose **${c.build!.grasp}**, so the gripper comes straight down onto the part. Then, from **Gripper**, add **Close gripper** to grab it.`
      : `Add \`await robot.moveL('${c.build!.grasp}');\` (a straight line down onto the part), then \`await gripper.close();\` to grab it.`,
    waitFor: (c) => hasSequence(c.program, SEQ(c.build!).slice(0, 4)), waitHint: 'Add the move down and Close gripper to continue',
  },
  {
    id: 'grade-early', target: 'grade-key', place: 'top', title: 'Try grading it', when: (c) => !!c.build,
    body: () => 'Your program grabs the part, but it doesn’t lift it or go home yet. Press **Grade** to see what happens when a task isn’t finished. Grade puts the part back where it started and runs your program from the top, so watch the cell.',
    waitFor: (c) => !!c.graded, waitHint: 'Press Grade to continue',
  },
  {
    id: 'grade-card', target: 'grade-card', place: 'top', title: 'Not passed yet, and that’s fine', when: (c) => !!c.build,
    body: (c) => c.lastGradePass
      ? 'It passed already: you were ahead of the tour! When a grade fails, a card like the success card shows each goal in **green** (met) or **red** (not met). Failing a grade costs nothing, so you can grade as often as you like.'
      : 'This card shows each goal: **green** is met, **red** is not. The robot grabbed the part, but it never lifted it and went home. Failing a grade costs nothing: fix your program and grade again as often as you like.',
  },
  {
    id: 'build-lift', target: 'pendant-body', place: 'left', screen: 'program', title: 'Step 4: lift it and go home', when: (c) => !!c.build,
    body: (c) => c.editor === 'blocks'
      ? `Lift straight back up: another **Move to … straight line** to **${c.build!.approach}**. Finish with **Go home**. Your program is: Go home → Move to ${c.build!.approach} → Move to ${c.build!.grasp} → Close gripper → Move to ${c.build!.approach} → Go home.`
      : `Lift straight back up with \`await robot.moveL('${c.build!.approach}');\` and finish with \`await robot.home();\`.`,
    waitFor: (c) => hasSequence(c.program, SEQ(c.build!)), waitHint: 'Add the lift and Go home to continue',
  },
  {
    id: 'run', target: 'run-keys', place: 'top', title: 'Test it with Run', clip: (c) => (c.build ? undefined : 'run-program'), resetCell: true,
    body: (c) => c.build
      ? 'Before grading again, test your finished program. Press **Run** and watch: does the robot lift the part and bring it home? Run starts from wherever the cell is, so we put the part back for you. The running block lights up as it goes, **Step** runs one command at a time, and the red **Stop** halts the robot immediately.'
      : 'These hardware keys run your program. **Step** runs one command at a time, and the red **Stop** halts the robot immediately. Running is for testing: when you are ready, **Grade** resets the cell and checks your program against the goals.',
    waitFor: (c) => !c.build || !!c.runDone, waitHint: 'Press Run and let it finish to continue',
  },
  {
    id: 'grade-pass', target: 'grade-key', place: 'top', title: 'Grade it when you’re confident', when: (c) => !!c.build,
    body: (c) => `Did the robot lift the part and bring it home? If not, fix your program and **Run** it again. When you’re confident it works, press **Grade**.${(c.failedGrades ?? 0) >= 2
      ? `\n\n**Here’s the fix:** ${c.editor === 'blocks'
        ? `Go home → Move to ${c.build!.approach} → Move to ${c.build!.grasp} (straight line) → Close gripper → Move to ${c.build!.approach} (straight line) → Go home.`
        : `\`robot.home()\`, \`robot.moveJ('${c.build!.approach}')\`, \`robot.moveL('${c.build!.grasp}')\`, \`gripper.close()\`, \`robot.moveL('${c.build!.approach}')\`, \`robot.home()\`, each with \`await\`.`}`
      : (c.failedGrades ?? 0) === 1 ? '\n\nNot yet: look at the red goals on the card, fix that part, and try again.' : ''}`,
    waitFor: (c) => !!c.passedGrades, waitHint: 'Press Grade and pass to continue',
  },
  {
    id: 'passed', target: 'goals', place: 'bottom', title: 'Passed!', when: (c) => !!c.build,
    body: () => 'Every goal is green. That’s how every task works: **Run** to test as often as you like, then **Grade** when you’re confident. Only a passing grade completes a task.',
  },
  {
    id: 'ai', target: 'agent-btn', place: 'bottom', title: 'Your AI partner', when: (c) => c.agentMode !== 'off',
    clip: (c) => (c.agentMode === 'suggest' ? 'ai-suggestion' : undefined),
    body: (c) => {
      const base = c.agentMode === 'suggest'
        ? 'Ask your AI partner anything. It can test changes in a hidden copy of the cell and suggest edits — nothing changes until you press Accept.'
        : 'Ask your AI partner anything. It explains and points you in the right direction, but it can’t change your program.';
      const extras = [c.features.visuals && 'show pictures of blocks and example clips', c.features.plans && 'make a checklist that ticks itself off', c.features.preview && c.agentMode === 'suggest' && 'play a ghost robot to preview a suggestion'].filter(Boolean);
      return `${base}${extras.length ? ` It can also ${extras.join(', ').replace(/, ([^,]*)$/, ' and $1')}.` : ''} Drag its window anywhere and minimize it when you don’t need it.`;
    },
  },
  { id: 'reset', target: 'vp-controls', place: 'top', title: 'Speed and reset', body: () => 'Change the simulation speed here. Reset puts every part back where it started — your positions and program are kept.' },
  {
    id: 'done', title: 'You’re ready!',
    body: (c) => c.mode === 'study' ? 'That’s the tour. Your first task — and its timer — begins when you press the button below.' : 'Everything you did in the tour was practice, so your task starts fresh. Have fun! You can replay this tour any time from Settings on the pendant.',
  },
];
