import { describe, expect, it } from 'vitest';
import { TASKS, DEMO_TASKS } from '../../src/content';
import { simFor } from './helpers';
import { runHeadless } from '../../src/runtime/headless';
import { TOUR_TASK_ID } from '../../src/tour/steps';

/** The tour has the user grade a half-built program first (a planned failure), then the finished one. */
const grade = async (src: string) => {
  const t = TASKS[TOUR_TASK_ID];
  const trace = await runHeadless(simFor(TOUR_TASK_ID), src, { predicates: t.predicates, seed: t.seed });
  return { outcome: trace.outcome, goals: trace.predicates.map((p) => p.pass) };
};
const HOME = "await robot.home();\n";
const GRAB = "await robot.moveJ('pick.approach');\nawait robot.moveL('pick');\nawait gripper.close();\n";
const LIFT = "await robot.moveL('pick.approach');\nawait robot.home();\n";

describe('tour practice task', () => {
  it('is gradable and never a level', () => {
    expect(TASKS[TOUR_TASK_ID].passOn).toBe('run');
    expect(DEMO_TASKS).not.toContain(TOUR_TASK_ID);
  });
  it('the half-built program (grab, no lift) fails exactly the lift-and-home goal', async () => {
    expect(await grade(HOME + GRAB)).toEqual({ outcome: 'completed', goals: [true, false, true, true] });
  });
  it('the finished program passes every goal', async () => {
    expect(await grade(HOME + GRAB + LIFT)).toEqual({ outcome: 'completed', goals: [true, true, true, true] });
  });
  it('going home without closing the gripper fails the holding goal', async () => {
    expect((await grade(HOME + GRAB.replace('await gripper.close();\n', '') + LIFT)).goals[0]).toBe(false);
  });
});
