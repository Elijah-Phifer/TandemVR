import { describe, expect, it } from 'vitest';
import { speakable, splitSentences } from '../../../src/xr/voice/text';

describe('spoken replies (SPEC-VR §9.2)', () => {
  it('strips code, markdown, links and emojis', () => {
    expect(speakable('Use **Move to** `P1` 🙂\n```js\nrobot.home()\n```\nSee [docs](https://x.y).')).toBe('Use Move to P1 See docs.');
  });
  it('splits complete sentences and keeps the rest', () => {
    const r = splitSentences('First one. Second one! Third');
    expect(r.done).toEqual(['First one.', 'Second one!']);
    expect(r.rest).toBe(' Third');
  });
  it('does not break on decimals or abbreviations', () => {
    expect(splitSentences('Move 1.5 mm, e.g. to P1. Next').done).toEqual(['Move 1.5 mm, e.g. to P1.']);
  });
  it('holds back an unclosed code block', () => {
    const r = splitSentences('Try this. ```js\nrobot.home(). more');
    expect(r.done).toEqual(['Try this.']);
    expect(r.rest).toContain('```js');
  });
});
