/**
 * Demo voice guide: plays the pre-recorded lines in `public/voice/` (see `lines.ts`) at key moments —
 * each tour step, each task intro, task passed, faults, and the first teach / first run in a task.
 * Demo only: study sessions never speak, so study conditions are unchanged.
 *
 * Rules: one line at a time; a new line interrupts the current one unless the current one matters more.
 * Lines missing from `voice/manifest.json` (e.g. before the recordings exist) are skipped silently.
 * Browsers block audio until the first click on a page, so a blocked line plays on the next click or key.
 */
import { useApp, type Workspace } from '../store';
import { agentSpeaking } from '../xr/hooks'; // TandemVR
import { sound } from '../audio/sound';
import { FAULT_LINES } from './lines';

/** Higher interrupts lower; equal replaces (the newest event wins). */
const PRIORITY = { first: 1, intro: 2, tour: 3, passed: 3, fault: 3 } as const;
export type VoiceKind = keyof typeof PRIORITY;

let manifest: Record<string, string> | null = null;
let manifestLoad: Promise<void> | null = null;
let audio: HTMLAudioElement | null = null;
let current: { id: string; kind: VoiceKind } | null = null;
let blocked: HTMLAudioElement | null = null;

/** For tests and debugging: the last line asked for and the last one that actually started. */
export const voiceState = { requested: '' as string, played: '' as string };

function base() { return import.meta.env.BASE_URL; }
/** Study links (`?code=` / `?study`) never speak, even on the code gate before the session sets mode = 'study'. */
const STUDY_URL = typeof location !== 'undefined' && /[?&](code|study)(=|&|$)/.test(location.search);
function enabled() {
  const s = useApp.getState();
  return !STUDY_URL && s.mode === 'demo' && s.route === 'app' && sound.prefs.voice;
}
function loadManifest() {
  manifestLoad ??= fetch(`${base()}voice/manifest.json`, { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : {}))
    .then((m: unknown) => { manifest = m && typeof m === 'object' ? (m as Record<string, string>) : {}; })
    .catch(() => { manifest = {}; });
  return manifestLoad;
}

export function stopVoice() {
  if (audio) { audio.pause(); audio.src = ''; }
  audio = null; current = null; blocked = null;
  sound.duck(false);
}

/** Speak a line by id (no-op outside the demo, when muted, or if the line wasn't recorded). */
export function speak(id: string, kind: VoiceKind) {
  if (!enabled()) return;
  if (agentSpeaking()) return; // TandemVR: the AI partner's speech wins; the guide line is skipped (SPEC-VR §9.2)
  if (current && PRIORITY[current.kind] > PRIORITY[kind]) return;
  voiceState.requested = id;
  void loadManifest().then(() => {
    if (!manifest?.[id] || !enabled() || voiceState.requested !== id) return;
    if (current && current.id !== id && PRIORITY[current.kind] > PRIORITY[kind]) return;
    stopVoice();
    const a = new Audio(`${base()}voice/${id}.mp3?v=${manifest[id]}`);
    a.volume = Math.min(1, sound.prefs.volume);
    audio = a; current = { id, kind };
    const done = () => { if (audio === a) { audio = null; current = null; sound.duck(false); } };
    a.addEventListener('ended', done);
    a.addEventListener('error', done);
    a.play().then(() => { voiceState.played = id; sound.duck(true); }).catch((e: DOMException) => {
      if (e?.name === 'NotAllowedError' && audio === a) blocked = a; else done();
    });
  });
}

function retryBlocked() {
  const a = blocked;
  if (!a || a !== audio) return;
  blocked = null;
  a.play().then(() => { voiceState.played = current?.id ?? ''; sound.duck(true); }).catch(() => { /* still blocked */ });
}

function taughtCount(ws: Workspace | undefined): number {
  if (!ws) return 0;
  const all = ws.lanes ? Object.values(ws.lanes).flatMap((l) => Object.values(l.targets)) : Object.values(ws.targets);
  return all.filter((t) => t.source === 'taught').length;
}

/** Wire the voice to app events. Call once at boot. */
export function initVoice() {
  addEventListener('pointerdown', retryBlocked, { capture: true });
  addEventListener('keydown', retryBlocked, { capture: true });
  sound.on((p) => {
    if (!p.voice) stopVoice();
    else if (audio) audio.volume = Math.min(1, p.volume);
  });
  const firsts = new Set<string>(); // `${taskId}:teach` / `${taskId}:run`
  useApp.subscribe((s, p) => {
    if (s.mode !== 'demo') return;
    if (s.mode !== p.mode || s.route !== p.route) void loadManifest();
    const touring = !!s.tour;
    // tour lines are spoken by the tour itself (it knows the step list); when it ends, introduce the task
    if (p.tour && !s.tour) { stopVoice(); speak(`task.${s.taskId}`, 'intro'); return; }
    if (s.taskId !== p.taskId) {
      stopVoice();
      if (!touring && s.taskId) speak(`task.${s.taskId}`, 'intro');
      return;
    }
    if (touring) return;
    if (s.showSuccess && !p.showSuccess) { speak(`passed.${s.taskId}`, 'passed'); return; }
    if (s.fault && !p.fault) { speak(`fault.${s.fault.code in FAULT_LINES ? s.fault.code : 'generic'}`, 'fault'); return; }
    if (s.runState === 'running' && p.runState === 'idle' && !firsts.has(`${s.taskId}:run`)) {
      firsts.add(`${s.taskId}:run`);
      speak('first.run', 'first');
      return;
    }
    const ws = s.workspaces[s.taskId], pws = p.workspaces[s.taskId];
    if (ws !== pws && pws && taughtCount(ws) > taughtCount(pws) && !firsts.has(`${s.taskId}:teach`)) {
      firsts.add(`${s.taskId}:teach`);
      speak('first.teach', 'first');
    }
  });
}
