import { describe, expect, it } from 'vitest';
import { EXPERIMENTS, TASKS, isMultiArm } from '../../../src/content';
import { vrExperimentProblems } from '../../../src/xr/schema';
import { localRedeemVr, vrConditionInfo } from '../../../src/xr/study';
import { planCodes, toCsv } from '../../../scripts/lib/codes';

const mm = (t: Parameters<typeof isMultiArm>[0]) => isMultiArm(t);
describe('VR experiments (SPEC-VR §11.1)', () => {
  it('vr-pilot is valid and has the five VR conditions', () => {
    const e = EXPERIMENTS['vr-pilot'];
    expect(Object.keys(e.conditions).sort()).toEqual(['vr-off', 'vr-pair-dn', 'vr-pair-shared', 'vr-qa', 'vr-suggest']);
    expect(vrExperimentProblems(e, TASKS, mm as never)).toEqual([]);
    expect(vrConditionInfo(e.conditions['vr-off'])).toEqual({ platform: 'vr', voice: false, avatar: false, point: false });
    expect(vrConditionInfo(e.conditions['vr-pair-dn'])?.multiUser).toEqual({ control: 'driverNavigator', autoSwapMinutes: 10 });
  });
  it('rejects code tasks, multi-arm tasks, VR-only fields on desktop, and unpaired multi-user', () => {
    const codeTask = 'code-task'; // no code-editor task ships in content, so add one for the check
    const tasks = { ...TASKS, [codeTask]: { ...TASKS['factory-pick-one'], editor: 'code' as const } };
    const multi = Object.entries(TASKS).find(([, t]) => isMultiArm(t))?.[0];
    const exp = { id: 'x', conditions: {
      a: { platform: 'vr' as const, taskSequence: [codeTask, multi!] },
      b: { taskSequence: [], voice: true },
      c: { platform: 'vr' as const, taskSequence: [], multiUser: { control: 'shared' } },
    } };
    const errs = vrExperimentProblems(exp, tasks, mm as never);
    expect(errs.some((e) => e.includes('code-editor'))).toBe(true);
    expect(errs.some((e) => e.includes('multi-arm'))).toBe(true);
    expect(errs.some((e) => e.includes('"voice" only applies'))).toBe(true);
    expect(errs.some((e) => e.includes('pairs'))).toBe(true);
  });
  it('local test codes', () => {
    expect(localRedeemVr('TEST-VR-SUGGEST-1')).toMatchObject({ experimentId: 'vr-pilot', condition: 'vr-suggest', orderIndex: 0 });
    expect(localRedeemVr('TEST-VRPAIR-DN-2-B')).toMatchObject({ condition: 'vr-pair-dn', orderIndex: 1, participantId: 'TEST-VRPAIR-DN-2-B' });
    expect(localRedeemVr('TEST-SUGGEST-1')).toBeNull();
  });
  it('pair conditions get linked code pairs', () => {
    const rows = planCodes(EXPERIMENTS['vr-pilot'] as never, 2, 'https://x/');
    const pair = rows.filter((r) => r.condition === 'vr-pair-shared');
    expect(pair).toHaveLength(4);
    expect(pair[0].pairId).toBe(pair[1].pairId);
    expect(pair[0].code.endsWith('-A') && pair[1].code.endsWith('-B')).toBe(true);
    expect(pair[0].orderIndex).toBe(pair[1].orderIndex);
    expect(rows.filter((r) => r.condition === 'vr-suggest').every((r) => !r.pairId)).toBe(true);
    expect(toCsv(rows).split('\n')[0]).toContain('pairId');
  });
});
