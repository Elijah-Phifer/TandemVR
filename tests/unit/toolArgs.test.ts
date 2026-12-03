import { describe, expect, it } from 'vitest';
import { normalizeToolArgs } from '../../src/agent/tools';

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
});
