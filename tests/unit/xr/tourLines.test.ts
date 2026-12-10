/** Every VR tour step has a voice line, and every line belongs to a step (like tests/unit/voice.test.ts upstream). */
import { describe, expect, it } from 'vitest';
import { VR_TOUR } from '../../../src/xr/tour';
import { VR_TOUR_LINES } from '../../../src/xr/tour/lines';

describe('VR tour voice lines', () => {
  it('cover every step, and only steps', () => {
    const ids = VR_TOUR.map((s) => s.id);
    expect(ids.filter((id) => !VR_TOUR_LINES[id])).toEqual([]);
    expect(Object.keys(VR_TOUR_LINES).filter((id) => !ids.includes(id))).toEqual([]);
  });
  it('point every step that asks for an action at something', () => {
    expect(VR_TOUR.filter((s) => s.waitFor && !s.target).map((s) => s.id)).toEqual([]);
  });
});
