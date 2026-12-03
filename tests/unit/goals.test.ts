/** Goals must check the task itself: doing nothing, or skipping what the brief asks for, must not pass. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { TASKS, DEMO_TASKS } from '../../src/content';
import { simFor } from './helpers';
import { runHeadless, splitLanes, type ProgramSource } from '../../src/runtime/headless';
import { stepsToJs, type Step } from '../../src/blocks/steps';

async function passes(id: string, src: ProgramSource) {
  const t = TASKS[id];
  const tr = await runHeadless(simFor(id), src, { predicates: t.predicates, seed: t.seed, maxSimTimeSec: 300 });
  return tr.outcome === 'completed' && tr.predicates.every((p) => p.pass);
}
const solution = (id: string) => readFileSync(`tests/fixtures/solutions/${id}.js`, 'utf8');

describe('no demo task passes without doing it', () => {
  for (const id of DEMO_TASKS.filter((i) => TASKS[i].passOn !== 'live')) {
    it(id, async () => {
      const sim = simFor(id);
      const each = (src: string): ProgramSource => (sim.multi ? Object.fromEntries(sim.robotIds.map((r) => [r, src])) : src);
      expect(await passes(id, each('')), 'empty program').toBe(false);
      expect(await passes(id, each('await robot.home();\n')), 'only Go home').toBe(false);
    }, 60000);
  }
});

describe('skipping part of the brief fails', () => {
  it('tut-first-program: the positions must be visited, in order, ending at home', async () => {
    expect(await passes('tut-first-program', 'await robot.home();\nawait robot.moveJ("place.approach");\nawait robot.moveJ("bin.drop");\nawait robot.home();\n')).toBe(true);
    expect(await passes('tut-first-program', 'await robot.home();\nawait robot.moveJ("bin.drop");\nawait robot.moveJ("place.approach");\nawait robot.home();\n'), 'wrong order').toBe(false);
    expect(await passes('tut-first-program', 'await robot.home();\nawait robot.moveJ("place.approach");\nawait robot.moveJ("bin.drop");\n'), 'no home at the end').toBe(false);
  }, 60000);
  it('lab-tubes: tubes must be 50 mm apart in the rack', async () => {
    const sol = solution('lab-tubes');
    expect(await passes('lab-tubes', sol.replace("offset('rack.slot1', i * 50, 0, 0)", "offset('rack.slot1', 0, 0, 0)")), 'all in one slot').toBe(false);
    expect(await passes('lab-tubes', sol.replace("offset('rack.slot1', i * 50, 0, 0)", "offset('rack.slot1', i * 25, 0, 0)")), '25 mm apart').toBe(false);
  }, 120000);
  it('duo-tutorial: both arms must finish at ready.low', async () => {
    const sol = splitLanes(solution('duo-tutorial')) as Record<string, string>;
    const noTogether = { A: sol.A.replace("await robot.moveTogether('ready.low');\n", ''), B: sol.B.replace('await robot.follow();\n', '') };
    expect(noTogether.A).not.toContain('moveTogether');
    expect(await passes('duo-tutorial', noTogether), 'without the final Move together').toBe(false);
  }, 120000);
});

describe('the docs\' advice works', () => {
  it('sort-colors with blocks: decide by part_color before picking (blocks-reference "For sorting")', async () => {
    const pickAndDrop = (c: string): Step[] => [
      { move: 'pick.approach' }, { move: 'pick', mode: 'linear' }, { gripper: 'close' }, { move: 'pick.approach', mode: 'linear' },
      { move: `${c}.drop` }, { gripper: 'open' },
    ];
    const steps: Step[] = [{ home: true }, { gripper: 'open' }, { repeat: 6, do: [
      { waitInput: 'part_present', value: true },
      { ifInput: 'part_color', value: 'red', do: pickAndDrop('red'), else: [{ ifInput: 'part_color', value: 'green', do: pickAndDrop('green'), else: pickAndDrop('blue') }] },
    ] }, { home: true }];
    expect(await passes('sort-colors', stepsToJs(steps))).toBe(true);
    // reading the color after picking (what the AI tried) does not work: the sensor says none by then
    const late: Step[] = [{ home: true }, { gripper: 'open' }, { repeat: 6, do: [
      { waitInput: 'part_present', value: true },
      { move: 'pick.approach' }, { move: 'pick', mode: 'linear' }, { gripper: 'close' }, { move: 'pick.approach', mode: 'linear' },
      { ifInput: 'part_color', value: 'red', do: [{ move: 'red.drop' }, { gripper: 'open' }], else: [{ ifInput: 'part_color', value: 'green', do: [{ move: 'green.drop' }, { gripper: 'open' }], else: [{ move: 'blue.drop' }, { gripper: 'open' }] }] },
    ] }];
    expect(await passes('sort-colors', stepsToJs(late))).toBe(false);
  }, 120000);
});
