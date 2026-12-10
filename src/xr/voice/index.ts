/**
 * Voice for the AI partner (SPEC-VR §9.2).
 *  - Push-to-talk: MediaRecorder while held; on release the audio goes to `POST /v1/audio/transcriptions` on the
 *    Tandem proxy (same auth headers, quotas and kill switch as the chat endpoint). Audio is never sent anywhere
 *    else, stored or logged.
 *  - Spoken replies: the assistant's text is split into sentences as it streams; each goes to `POST /v1/audio/speech`
 *    and plays in order through an AnalyserNode whose level drives the avatar's mouth. Captions show the current
 *    sentence. Mute stops speech (text still shows). The demo voice guide yields while the partner talks.
 */
import { CONFIG } from '../../config';
import { getIdToken } from '../../firebase';
import { useApp, type ChatMsg } from '../../store';
import { stopVoice } from '../../voice/voice';
import { setAgentSpeaking } from '../hooks';
import { speakable, splitSentences } from './text';

async function authHeaders(): Promise<Record<string, string>> {
  const h: Record<string, string> = {};
  const tok = await getIdToken();
  if (tok) h['X-Firebase-Token'] = tok;
  const sid = useApp.getState().study?.sessionId;
  if (sid) h['X-Session-Id'] = sid;
  return h;
}
const audioBase = () => `${CONFIG.llmProxyUrl}/v1/audio`;
export const voiceAvailable = () => !!CONFIG.llmProxyUrl;

let ctx: AudioContext | null = null;
export function audioCtx(): AudioContext {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

// ---------------------------------------------------------------- push-to-talk
export class PushToTalk {
  on = false;
  busy = false;
  level = 0;
  private stream: MediaStream | null = null;
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private analyser: AnalyserNode | null = null;
  private buf = new Uint8Array(512);
  private startedAt = 0;
  /**
   * The microphone, opened on the 2D page before VR (`../permissions.ts`). Push-to-talk never asks for it itself:
   * a permission prompt would throw the user out of the headset view.
   */
  source: () => MediaStream | null = () => null;
  /** Unmute / mute the kept stream around a recording. */
  setLive: (on: boolean) => void = () => undefined;
  async start(): Promise<void> {
    if (this.on || this.busy) return;
    this.on = true;
    try {
      const stream = this.source();
      if (!stream) throw Object.assign(new Error('The microphone was not allowed before VR.'), { code: 'no-mic' });
      if (stream !== this.stream) {
        this.stream = stream;
        const src = audioCtx().createMediaStreamSource(this.stream);
        this.analyser = audioCtx().createAnalyser();
        this.analyser.fftSize = 512;
        src.connect(this.analyser);
      }
      if (!this.on) return;
      this.setLive(true);
      this.chunks = [];
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m));
      this.rec = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
      this.rec.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
      this.rec.start();
      this.startedAt = performance.now();
    } catch (e) {
      this.on = false;
      throw e;
    }
  }
  /** Stop recording and transcribe. Resolves to the transcript ('' if too short or nothing was heard). */
  async stop(): Promise<string> {
    if (!this.on) return '';
    this.on = false;
    const rec = this.rec;
    this.rec = null;
    if (!rec) return '';
    const held = performance.now() - this.startedAt;
    await new Promise<void>((res) => { rec.onstop = () => res(); rec.stop(); });
    this.setLive(false);
    if (held < 350 || !this.chunks.length) return '';
    const blob = new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' });
    this.busy = true;
    try { return await transcribe(blob); } finally { this.busy = false; }
  }
  /** Mic level 0..1 for the meter. */
  sample(): number {
    if (!this.on || !this.analyser) { this.level = 0; return 0; }
    this.analyser.getByteTimeDomainData(this.buf);
    let sum = 0;
    for (const v of this.buf) { const x = (v - 128) / 128; sum += x * x; }
    this.level = Math.sqrt(sum / this.buf.length);
    return this.level;
  }
  /** The stream belongs to `permissions.ts` (closed when VR ends), so this only lets go of it. */
  dispose() { try { this.rec?.stop(); } catch { /* already stopped */ } this.rec = null; this.stream = null; this.analyser = null; }
}
export async function transcribe(blob: Blob): Promise<string> {
  // raw audio bytes: the proxy wraps them for the upstream API and picks the model (SPEC-VR §9.2)
  const r = await fetch(`${audioBase()}/transcriptions`, { method: 'POST', headers: { 'Content-Type': blob.type.split(';')[0] || 'audio/webm', ...(await authHeaders()) }, body: blob });
  if (!r.ok) throw Object.assign(new Error(r.status === 429 ? 'Voice limit reached for today.' : r.status === 503 ? 'Voice is switched off right now.' : `Transcription failed (${r.status})`), { status: r.status });
  const j = await r.json() as { text?: string };
  return (j.text ?? '').trim();
}

// ---------------------------------------------------------------- spoken replies
export class Speaker {
  /** Current caption (the sentence being spoken). */
  caption = '';
  level = 0;
  muted = () => false;
  onStart: () => void = () => undefined;
  onEnd: () => void = () => undefined;
  private queue: Promise<AudioBuffer | null>[] = [];
  private playing = false;
  private source: AudioBufferSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private buf = new Uint8Array(256);
  private spoken = new Map<string, number>(); // message id → characters already queued
  private pendingText = new Map<string, string>();
  private gen = 0;
  /** Follow the chat: speak new assistant text sentence by sentence as it streams. */
  watch(): () => void {
    let started = Date.now();
    const seen = new Set<string>();
    const st = useApp.getState();
    for (const m of st.chats[st.taskId] ?? []) seen.add(m.id); // never read out old messages
    const unsub = useApp.subscribe((s, p) => {
      if (s.taskId !== p.taskId) { this.stop(); for (const m of s.chats[s.taskId] ?? []) seen.add(m.id); return; }
      const list = s.chats[s.taskId] ?? [];
      if (list === p.chats[p.taskId]) return;
      for (const m of list) {
        if (m.role !== 'assistant' || seen.has(m.id)) continue;
        this.feed(m, !s.agentBusy || list[list.length - 1]?.id !== m.id);
      }
      // a finished turn flushes the last partial sentence
      if (p.agentBusy && !s.agentBusy) for (const m of list) if (m.role === 'assistant' && !seen.has(m.id)) { this.feed(m, true); seen.add(m.id); }
      void started;
    });
    started = Date.now();
    return unsub;
  }
  private feed(m: ChatMsg, final: boolean) {
    const done = this.spoken.get(m.id) ?? 0;
    const fresh = m.text.slice(done);
    if (!fresh) return;
    const { done: sentences, rest } = splitSentences((this.pendingText.get(m.id) ?? '') + fresh);
    this.spoken.set(m.id, m.text.length);
    const all = final && rest.trim() ? [...sentences, rest] : sentences;
    this.pendingText.set(m.id, final ? '' : rest);
    for (const s of all) this.say(s);
  }
  /** Queue one sentence. */
  say(text: string) {
    const t = speakable(text);
    if (!t || this.muted() || !voiceAvailable()) return;
    const gen = this.gen;
    this.queue.push(synth(t).then((b) => (gen === this.gen ? b : null)).catch(() => null));
    (this.queue[this.queue.length - 1] as Promise<AudioBuffer | null> & { text?: string }).text = t;
    if (!this.playing) void this.pump();
  }
  private async pump() {
    this.playing = true;
    while (this.queue.length) {
      const next = this.queue.shift()! as Promise<AudioBuffer | null> & { text?: string };
      const buf = await next;
      if (!buf || this.muted()) continue;
      this.caption = next.text ?? '';
      await this.play(buf);
    }
    this.playing = false;
    this.caption = '';
    setAgentSpeaking(false);
    this.onEnd();
  }
  private play(buf: AudioBuffer): Promise<void> {
    const ac = audioCtx();
    if (!this.analyser) { this.analyser = ac.createAnalyser(); this.analyser.fftSize = 256; this.analyser.connect(ac.destination); }
    stopVoice(); // the agent wins over the demo voice guide
    setAgentSpeaking(true);
    this.onStart();
    return new Promise((res) => {
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.connect(this.analyser!);
      src.onended = () => { if (this.source === src) this.source = null; res(); };
      this.source = src;
      src.start();
    });
  }
  /** Mouth-opening level 0..1 from the playing audio. */
  sample(): number {
    if (!this.source || !this.analyser) { this.level *= 0.8; return this.level; }
    this.analyser.getByteTimeDomainData(this.buf);
    let sum = 0;
    for (const v of this.buf) { const x = (v - 128) / 128; sum += x * x; }
    const target = Math.min(1, Math.sqrt(sum / this.buf.length) * 4);
    this.level += (target - this.level) * 0.5;
    return this.level;
  }
  get talking() { return this.playing; }
  stop() {
    this.gen++;
    this.queue = [];
    try { this.source?.stop(); } catch { /* already stopped */ }
    this.source = null;
    this.caption = '';
    setAgentSpeaking(false);
  }
}
const ttsVoice = () => (import.meta.env.VITE_TTS_VOICE as string | undefined) || '';
export async function synth(text: string): Promise<AudioBuffer> {
  const r = await fetch(`${audioBase()}/speech`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ input: text.slice(0, 600), ...(ttsVoice() ? { voice: ttsVoice() } : {}) }),
  });
  if (!r.ok) throw new Error(`speech ${r.status}`);
  return audioCtx().decodeAudioData(await r.arrayBuffer());
}
