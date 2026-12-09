/**
 * SPEC-VR §10, §13: role and lock rules, and host-authoritative replication: a stream of guest intents applied on a
 * headless host reproduces the same RunTrace as the host doing the same things itself.
 */
import { describe, expect, it } from 'vitest';
import { simFor } from '../helpers';
import { runHeadless } from '../../../src/runtime/headless';
import { stepsToJs, stepsToWorkspaceJson, workspaceJsonToSteps, type Step } from '../../../src/blocks/steps';
import { DEG } from '../../../src/sim/math/mat4';
import type { Target } from '../../../src/sim/types';
import type { RunTrace } from '../../../src/runtime/protocol';
import { applyIntent, type HostLike, type Intent } from '../../../src/xr/multiuser/protocol';
import { canDo, join, leave, newPairState, requestSwap, role, setLock, takeOver } from '../../../src/xr/multiuser/roles';

const TASK = 'tut-first-program';
/** A headless stand-in for SimHost: same sim, targets and run path as the app (SimCore + runHeadless). */
function headlessHost() {
  const sim = simFor(TASK);
  const targets: Record<string, Target> = {};
  let blocks: object = stepsToWorkspaceJson([]);
  const traces: Promise<RunTrace>[] = [];
  const h: HostLike = {
    setBlocks: (b) => { blocks = b; },
    teach: (name) => { const n = name ?? `P${Object.keys(targets).length + 1}`; targets[n] = { name: n, pose: sim.tcpPose(), q: sim.rs().q.slice(), source: 'taught' }; sim.setTargets(targets); return n; },
    renameTarget: () => true, deleteTarget: () => undefined, gotoTarget: () => undefined, goHome: () => undefined,
    jogJoint: (i, d) => { const q = sim.rs().q.slice(); q[i] += d * DEG; sim.setJoints(q); },
    jogCart: () => undefined, guideStart: () => undefined, guideTo: () => true, guideEnd: () => undefined,
    gripper: (a) => sim.gripperNow(a),
    run: () => { traces.push(runHeadless(sim.clone(), stepsToJs(workspaceJsonToSteps(blocks)), { runId: 'r1', seed: 1 })); },
    pause: () => undefined, resume: () => undefined, step: () => undefined, stop: () => undefined, reset: () => undefined, grade: () => undefined,
    setSpeed: () => undefined, chat: () => undefined, decide: () => undefined, mark: () => undefined,
  };
  return { h, traces, sim };
}
const PROGRAM: Step[] = [{ home: true }, { move: 'P1' }, { move: 'place.approach' }, { home: true }];
const SCRIPT: Intent[] = [
  { k: 'jogJoint', i: 0, delta: 25 }, { k: 'jogJoint', i: 1, delta: -10 }, { k: 'teach' },
  { k: 'setBlocks', blocks: stepsToWorkspaceJson(PROGRAM) }, { k: 'run' },
];

describe('pair replication', () => {
  it('guest intents on the host reproduce the solo RunTrace', async () => {
    const solo = headlessHost();
    solo.h.jogJoint(0, 25); solo.h.jogJoint(1, -10); solo.h.teach(); solo.h.setBlocks(stepsToWorkspaceJson(PROGRAM)); solo.h.run();
    const pair = headlessHost();
    let st = newPairState('shared', 'host', 'guest');
    for (const i of SCRIPT) { const r = applyIntent(pair.h, st, 'guest', i); expect(r.ok).toBe(true); st = r.state; }
    const [a, b] = await Promise.all([solo.traces[0], pair.traces[0]]);
    expect(a.outcome).toBe('completed');
    expect(JSON.stringify(b)).toEqual(JSON.stringify(a));
  });

  it('a navigator cannot drive; after a swap the roles reverse', () => {
    const p = headlessHost();
    let st = newPairState('driverNavigator', 'host', 'guest');
    expect(role(st, 'host')).toBe('driver');
    expect(applyIntent(p.h, st, 'guest', { k: 'teach' }).ok).toBe(false);
    expect(applyIntent(p.h, st, 'guest', { k: 'run' }).ok).toBe(false);
    expect(applyIntent(p.h, st, 'guest', { k: 'mark', mark: { kind: 'block', id: 'b1' } }).ok).toBe(true);
    expect(applyIntent(p.h, st, 'guest', { k: 'chat', text: 'hi', via: 'voice' }).ok).toBe(true);
    expect(applyIntent(p.h, st, 'guest', { k: 'stop' }).ok).toBe(true); // anyone may stop
    // swap needs both to confirm
    let r = applyIntent(p.h, st, 'guest', { k: 'swap' });
    expect(r.swapped).toBe(false);
    st = r.state;
    expect(st.swapPending).toBe('guest');
    expect(requestSwap(st, 'guest').swapped).toBe(false); // the same person asking twice is not a confirmation
    r = applyIntent(p.h, st, 'host', { k: 'swap' });
    expect(r.swapped).toBe(true);
    st = r.state;
    expect(role(st, 'guest')).toBe('driver');
    expect(applyIntent(p.h, st, 'host', { k: 'teach' }).ok).toBe(false);
    expect(applyIntent(p.h, st, 'guest', { k: 'teach' }).ok).toBe(true);
    expect(requestSwap(st, 'host', true).state.driver).toBe('host'); // auto-swap timer
  });

  it('shared mode: locks prevent simultaneous grabs and edits of the same block', () => {
    const p = headlessHost();
    let st = newPairState('shared', 'host', 'guest');
    st = applyIntent(p.h, st, 'host', { k: 'guideStart' }).state;
    expect(st.locks.guide).toBe('host');
    expect(applyIntent(p.h, st, 'guest', { k: 'guideStart' }).ok).toBe(false);
    expect(applyIntent(p.h, st, 'guest', { k: 'jogJoint', i: 0, delta: 1 }).ok).toBe(false);
    expect(applyIntent(p.h, st, 'guest', { k: 'setBlocks', blocks: {} }).ok).toBe(true); // editing is still fine
    st = applyIntent(p.h, st, 'host', { k: 'guideEnd' }).state;
    expect(st.locks.guide).toBeUndefined();
    st = setLock(st, 'guest', 'block:b7', true);
    expect(canDo(st, 'host', 'edit', 'b7').ok).toBe(false);
    expect(canDo(st, 'host', 'edit', 'b8').ok).toBe(true);
    expect(setLock(st, 'host', 'block:b7', true)).toBe(st);
    expect(canDo(st, 'host', 'decide').ok).toBe(false);
    // a run locks editing for both
    st = applyIntent(p.h, setLock(st, 'guest', 'block:b7', false), 'guest', { k: 'run' }).state;
    expect(canDo(st, 'host', 'edit').ok).toBe(false);
    expect(canDo(st, 'guest', 'jog').ok).toBe(false);
  });

  it('join, leave and take over', () => {
    let st = newPairState('driverNavigator', 'host');
    st = join(st, 'guest');
    expect(st.members).toEqual(['host', 'guest']);
    st = setLock(st, 'host', 'guide', true);
    st = leave(st, 'host');
    expect(st.locks).toEqual({});
    expect(st.driver).toBe('guest');
    expect(takeOver(st, 'guest').members[0]).toBe('guest');
    expect(canDo(st, 'stranger', 'chat').ok).toBe(false);
  });
});
