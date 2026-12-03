import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEMO_TASKS } from '../../src/content';
import { TOUR, type TourCtx } from '../../src/tour/steps';
import { VOICE_LINES, tourLineId } from '../../src/voice/lines';

describe('voice guide lines', () => {
  it('covers every demo tour step, for blocks and code', () => {
    for (const editor of ['blocks', 'code'] as const) {
      const c: TourCtx = { mode: 'demo', agentMode: 'suggest', features: { visuals: true, plans: true, preview: true }, editor, screen: 'home', build: { approach: 'pick.approach', grasp: 'pick' } };
      for (const s of TOUR.filter((s) => !s.when || s.when(c))) expect(VOICE_LINES[tourLineId(s.id, editor)], `tour step ${s.id} (${editor})`).toBeTruthy();
    }
  });
  it('has an intro and a passed line for every demo task', () => {
    for (const id of DEMO_TASKS) {
      expect(VOICE_LINES[`task.${id}`], `task.${id}`).toBeTruthy();
      expect(VOICE_LINES[`passed.${id}`], `passed.${id}`).toBeTruthy();
    }
  });
  it('uses file-safe ids and speakable lengths', () => {
    for (const [id, text] of Object.entries(VOICE_LINES)) {
      expect(id).toMatch(/^[a-z]+\.[\w.-]+$/i);
      expect(text.length, id).toBeLessThan(320);
      expect(text, id).not.toMatch(/[`*_#]/); // spoken text, not markdown
    }
  });
  it('the recorded manifest only lists known lines', () => {
    const m = join(__dirname, '../../public/voice/manifest.json');
    if (!existsSync(m)) return;
    for (const id of Object.keys(JSON.parse(readFileSync(m, 'utf8')))) expect(VOICE_LINES[id], id).toBeTruthy();
  });
});
