import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProgramRunner, type RunState } from '../../src/runtime/ProgramRunner';
import { simFor } from './helpers';

// The runner only needs a Worker it can post to and terminate; the program itself never runs here.
class FakeWorker {
  onmessage: unknown = null; onerror: unknown = null;
  postMessage() {}
  terminate() {}
}
const realWorker = (globalThis as { Worker?: unknown }).Worker;
beforeAll(() => { (globalThis as { Worker?: unknown }).Worker = FakeWorker; });
afterAll(() => { (globalThis as { Worker?: unknown }).Worker = realWorker; });

function runner() {
  const sim = simFor('sort-colors');
  const states: RunState[] = [];
  let ended = 0;
  const r = new ProgramRunner(() => sim, { onState: (s) => states.push(s), onHighlight() {}, onLog() {}, onEnd: () => { ended++; } });
  return { r, states, ended: () => ended };
}

describe('ProgramRunner', () => {
  // Reset and task switches stop the run silently. They used to leave the state on running/paused with
  // no worker, so Resume, Stop, Grade and jogging were all stuck until a reload.
  it.each(['running', 'paused'] as const)('a silent stop while %s goes idle', (at) => {
    const { r, states, ended } = runner();
    r.start('await robot.home();', { predicates: [], seed: 1, runId: 't' });
    if (at === 'paused') r.pause();
    expect(r.state).toBe(at);
    r.stop(true);
    expect(r.state).toBe('idle');
    expect(states.at(-1)).toBe('idle');
    expect(ended()).toBe(0);
    r.resume();
    expect(r.state).toBe('idle');
  });

  it('a normal stop ends the run with a trace', () => {
    const { r, ended } = runner();
    r.start('await robot.home();', { predicates: [], seed: 1, runId: 't' });
    r.stop();
    expect(r.state).toBe('idle');
    expect(ended()).toBe(1);
  });
});
