/**
 * SPEC-VR §3 / §11.2: on desktop the VR hooks change nothing. Prompts, event fields, agent tools and parsed
 * experiments must be identical to upstream unless a VR condition or a headset session is active.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { useApp } from '../../../src/store';
import { EXPERIMENTS } from '../../../src/content';
import { asParticipant, eventExtras, setPairContext, setPresenting, setVrExtraTools, vrExtraTools, vrPromptAddendum, withInput, VR_PROMPT_ADDENDUM } from '../../../src/xr/hooks';
import { vrConditionInfo } from '../../../src/xr/study';

afterEach(() => { setPresenting(false); setPairContext(null); setVrExtraTools(null); });

describe('desktop invariance', () => {
  it('adds nothing to events, prompts or tools on desktop', () => {
    expect(eventExtras('run_start')).toEqual({});
    expect(eventExtras('agent_user_msg')).toEqual({});
    expect(vrPromptAddendum('SYSTEM')).toBe('SYSTEM');
    expect(vrExtraTools()).toEqual([]);
  });
  it('desktop experiments parse without VR fields', () => {
    for (const id of ['pilot', 'duo-pilot']) {
      for (const c of Object.values(EXPERIMENTS[id].conditions)) {
        expect(c.platform).toBeUndefined();
        expect(vrConditionInfo(c)).toBeUndefined();
        expect((c.agent.features as Record<string, unknown> | undefined)?.point).toBeUndefined();
      }
    }
  });
  it('tags input only inside withInput', () => {
    expect(withInput('grab', () => eventExtras('jog'))).toEqual({ input: 'grab' });
    expect(eventExtras('jog')).toEqual({});
    expect(withInput('pendant', () => withInput('voice', () => eventExtras('x')).input)).toBe('voice');
  });
  it('in a headset: VR prompt section, via/vrPrompt on agent events', () => {
    useApp.getState().set({ mode: 'demo' });
    setPresenting(true);
    expect(vrPromptAddendum('S')).toBe(`S${VR_PROMPT_ADDENDUM}`);
    expect(withInput('voice', () => eventExtras('agent_user_msg'))).toEqual({ input: 'voice', via: 'voice', vrPrompt: 'vr-1' });
    expect(eventExtras('run_start')).toEqual({});
  });
  it('pair sessions tag pairId, participant and speaker', () => {
    useApp.getState().set({ mode: 'demo' });
    setPresenting(true);
    setPairContext({ pairId: 'p1', participantId: 'A' });
    expect(eventExtras('run_start')).toEqual({ pairId: 'p1', participantId: 'A' });
    expect(asParticipant('B', () => eventExtras('agent_user_msg'))).toMatchObject({ pairId: 'p1', participantId: 'B', speaker: 'B' });
  });
});
