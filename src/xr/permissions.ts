/**
 * Permissions before VR (SPEC-VR §6). Browser prompts (the microphone above all) pull a Quest user out of the
 * headset view, so everything the VR session needs is asked for on the 2D page, from the Enter VR press:
 * - audio playback is unlocked (spoken replies, sounds) while the click still counts as a user gesture;
 * - the microphone (push-to-talk and dictation) is opened once and kept for the session.
 * Inside VR nothing ever calls getUserMedia: if the microphone was refused, voice stays off with a message.
 */
import { audioCtx, voiceAvailable } from './voice';

let mic: MediaStream | null = null;
let micRefused = false;

/** The voice features need the microphone whenever the speech service is configured (questions and dictation). */
export const needsMic = () => voiceAvailable() && typeof navigator.mediaDevices?.getUserMedia === 'function';

/** The microphone opened before VR (live tracks only), or null. */
export function micStream(): MediaStream | null {
  if (mic && mic.getAudioTracks().some((t) => t.readyState === 'live')) return mic;
  mic = null;
  return null;
}
export const micWasRefused = () => micRefused;
/** Mute the kept stream between push-to-talk presses (the tracks stay open, so no new prompt). */
export function setMicLive(on: boolean) { mic?.getAudioTracks().forEach((t) => { t.enabled = on; }); }
/** Close the microphone (leaving VR). */
export function releaseMic() { mic?.getTracks().forEach((t) => t.stop()); mic = null; }

export interface Preflight {
  /** The press no longer counts as a user gesture (a prompt was answered): another press is needed to enter VR. */
  needsClick: boolean;
  /** 'ok', 'refused' (voice will be off) or 'unused' (no voice features in this session). */
  mic: 'ok' | 'refused' | 'unused';
}

/** Call first thing from the Enter VR click, before any other await. */
export async function preflight(): Promise<Preflight> {
  // 1. audio: create and resume the context inside the gesture
  try { audioCtx(); } catch { /* no WebAudio: replies stay silent */ }
  // 2. microphone
  let state: Preflight['mic'] = 'unused';
  if (needsMic()) {
    if (micStream()) state = 'ok';
    else {
      try {
        mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        setMicLive(false);
        micRefused = false;
        state = 'ok';
      } catch {
        micRefused = true;
        state = 'refused';
      }
    }
  }
  const ua = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  return { needsClick: !!ua && !ua.isActive, mic: state };
}
