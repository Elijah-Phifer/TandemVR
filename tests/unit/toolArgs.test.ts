import { describe, expect, it } from 'vitest';
import { ToolMessage, HumanMessage, AIMessage } from '@langchain/core/messages';
import { makeTools, normalizeToolArgs } from '../../src/agent/tools';
import { brokenToolsThisTurn, dryRunsThisTurn } from '../../src/agent/graph';

const steps = [{ home: true }, { repeat: 6, do: [{ ifInput: 'part_color', value: 'red', do: [{ move: 'red.drop' }] }] }];

describe('normalizeToolArgs', () => {
  it('leaves well-formed args alone', () => {
    expect(normalizeToolArgs('propose_patch', { steps, explanation: 'x' })).toEqual({ steps, explanation: 'x' });
  });
  it('parses steps sent as a JSON string (zod would reject it as "expected array, received string")', () => {
    expect(normalizeToolArgs('dry_run', { steps: JSON.stringify(steps) }).steps).toEqual(steps);
  });
  it('unwraps a doubly wrapped {"steps": [...]}', () => {
    expect(normalizeToolArgs('dry_run', { steps: { steps } }).steps).toEqual(steps);
    expect(normalizeToolArgs('dry_run', { steps: JSON.stringify({ steps }) }).steps).toEqual(steps);
  });
  it('parses lanes / programs sent as strings', () => {
    const lanes = { A: steps, B: [] };
    expect(normalizeToolArgs('propose_patch', { lanes: JSON.stringify(lanes), explanation: 'x' }).lanes).toEqual(lanes);
    expect(normalizeToolArgs('dry_run', { programs: JSON.stringify({ programs: { A: 'a' } }) }).programs).toEqual({ A: 'a' });
  });
  it('fills a missing propose_patch explanation', () => {
    expect(normalizeToolArgs('propose_patch', { steps }).explanation).toBeTruthy();
  });
  it('keeps unparseable strings so the schema error still reaches the model', () => {
    expect(normalizeToolArgs('dry_run', { steps: '[{"home": tru' }).steps).toBe('[{"home": tru');
  });
  it('drops top-level nulls (zod .optional() rejects null)', () => {
    expect(normalizeToolArgs('dry_run', { steps, program: null })).toEqual({ steps });
  });
});

describe('make_plan args', () => {
  const plan = makeTools({ makePlan: () => ({ ok: true }) } as never, 'suggest', { visuals: true, plans: true, preview: true }).find((t) => t.name === 'make_plan')!;
  const fix = (a: Record<string, unknown>) => normalizeToolArgs('make_plan', a);
  it('turns what GPT-5 models actually send into a valid plan', async () => {
    const sent = { title: 'Pick from the conveyor', steps: [
      { text: 'Teach the pick position', check: { type: 'target', name: 'pick', command: null, screen: null, index: null } },
      { text: 'Open the Jog screen', check: { type: 'screen', name: null, command: null, screen: 'Jog', index: null } },
      { text: 'Wait for the part', check: { type: 'uses', command: 'robot.waitFor', name: null, screen: null, index: null } },
      { text: 'Check the I/O', check: { type: 'screen', screen: 'I/O' } },
      { text: 'Grade it', check: null },
      'Ask for help if stuck',
    ] };
    await expect(plan.invoke(sent)).rejects.toThrow(/expected schema/);
    const a = fix(sent);
    expect(a.steps).toEqual([
      { text: 'Teach the pick position', check: { type: 'target', name: 'pick' } },
      { text: 'Open the Jog screen', check: { type: 'screen', screen: 'jog' } },
      { text: 'Wait for the part', check: { type: 'uses', command: 'waitFor' } },
      { text: 'Check the I/O', check: { type: 'screen', screen: 'io' } },
      { text: 'Grade it' },
      { text: 'Ask for help if stuck' },
    ]);
    await expect(plan.invoke(a)).resolves.toBeTruthy();
  });
  it('drops checks the app cannot use instead of failing the plan, and keeps at most 8 steps', async () => {
    const a = fix({ title: 'x', steps: Array.from({ length: 10 }, (_, i) => ({ text: `s${i}`, check: { type: i ? 'conveyor' : 'goal', index: null } })) });
    expect(a.steps).toHaveLength(8);
    expect((a.steps as object[]).every((s) => !('check' in s))).toBe(true);
    await expect(plan.invoke(a)).resolves.toBeTruthy();
  });
});

describe('brokenToolsThisTurn', () => {
  const bad = (id: string) => new ToolMessage({ name: 'make_plan', tool_call_id: id, content: 'Error: Received tool input did not match expected schema' });
  it('takes a tool away after two schema failures in the same turn only', () => {
    expect(brokenToolsThisTurn([new HumanMessage('a'), new AIMessage(''), bad('1')])).toEqual([]);
    expect(brokenToolsThisTurn([new HumanMessage('a'), bad('1'), bad('2')])).toEqual(['make_plan']);
    expect(brokenToolsThisTurn([bad('1'), bad('2'), new HumanMessage('b')])).toEqual([]);
  });
});

describe('dryRunsThisTurn', () => {
  const dry = (id: string) => new ToolMessage({ name: 'dry_run', tool_call_id: id, content: '{"outcome":"completed"}' });
  it('counts only the current turn', () => {
    expect(dryRunsThisTurn([dry('0'), new HumanMessage('a'), dry('1'), dry('2'), new ToolMessage({ name: 'read_task', tool_call_id: 'r', content: 'x' })])).toBe(2);
  });
});
