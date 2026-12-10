import { describe, expect, it } from 'vitest';
import { simFor } from './helpers';
import { waitHint, waitStatus } from '../../src/ui/waitText';

/** sort-colors with the belt emptied and the sensor clear, then the program blocks on part_present. */
function waiting(opts: { spawned?: number; running?: boolean } = {}) {
  const sim = simFor('sort-colors');
  sim.s.objects = sim.s.objects.filter((o) => !o.onConveyor);
  sim.s.conveyors.infeed.spawned = opts.spawned ?? 6;
  sim.s.outputs.conveyor_run = opts.running ?? true;
  sim.s.inputs.part_present = false;
  const r = sim.begin({ op: 'waitInput', name: 'part_present', value: true });
  expect(r).toMatchObject({ ok: true });
  return sim;
}

describe('SimCore.waits', () => {
  it('is empty when nothing is waiting', () => {
    expect(simFor('sort-colors').waits()).toEqual([]);
  });

  it('a wait that can still be met is not stuck', () => {
    const [w] = waiting({ spawned: 3 }).waits();
    expect(w).toEqual({ robot: 'A', input: 'part_present', value: true });
    expect(waitStatus(w)).toBe('Waiting for part_present');
  });

  it('flags a conveyor that has delivered every part', () => {
    const [w] = waiting().waits();
    expect(w.stuck).toEqual({ reason: 'out-of-parts', count: 6 });
    expect(waitStatus(w)).toBe('Waiting: no parts left');
    expect(waitHint(w)).toContain('all 6 parts');
  });

  it('flags a stopped conveyor', () => {
    const [w] = waiting({ spawned: 2, running: false }).waits();
    expect(w.stuck).toEqual({ reason: 'conveyor-off', output: 'conveyor_run' });
  });

  it('is reported to the AI partner only while waiting', () => {
    expect(simFor('sort-colors').agentView().waiting).toBeUndefined();
    expect(waiting().agentView().waiting?.[0].stuck?.reason).toBe('out-of-parts');
  });
});
