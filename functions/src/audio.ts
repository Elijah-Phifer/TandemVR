/**
 * TandemVR voice endpoints on the same llmProxy function (SPEC-VR §9.2):
 *   POST …/v1/audio/transcriptions   body = raw audio (audio/webm or audio/mp4), → { text }
 *   POST …/v1/audio/speech           body = { input, voice? }, → audio/mpeg
 * Same auth, study model lock (models are chosen here, never by the client), kill switch and per-uid / per-IP /
 * global quotas as chat, counted in audio seconds. Audio and text are never logged or stored.
 */
import type { Request } from 'firebase-functions/v2/https';
import type { Response } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import { fail, verify } from './http.js';
import type { LlmConfig } from './config.js';
import { checkAudio, addAudio } from './quota.js';

export const MAX_AUDIO_BYTES = 2 * 1024 * 1024; // ~60 s of Opus
const MAX_TTS_CHARS = 600;
const AUDIO_TYPES = ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/mpeg'];
/** File extensions the upstream API recognizes (it rejects e.g. `.mpeg` for MP3). */
const EXT: Record<string, string> = { 'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/mpeg': 'mp3' };
/** Rough duration estimates, so quotas apply before the upstream call: ~32 kbit/s speech, ~15 spoken chars per second. */
export const estimateSttSeconds = (bytes: number) => Math.max(1, Math.ceil(bytes / 4000));
export const estimateTtsSeconds = (chars: number) => Math.max(1, Math.ceil(chars / 15));

export function audioUpstream(kind: 'transcriptions' | 'speech'): string {
  const base = process.env.AUDIO_UPSTREAM_BASE ?? (process.env.LLM_UPSTREAM_URL ?? 'https://api.openai.com/v1/chat/completions').replace(/\/chat\/completions$/, '');
  return `${base}/audio/${kind}`;
}
export const isAudioPath = (path: string) => /\/audio\/(transcriptions|speech)$/.test(path);

export async function handleAudio(req: Request, res: Response, apiKey: string, db: Firestore, cfg: LlmConfig, ipKey: string) {
  if (req.method !== 'POST') return void fail(res, 405, 'method');
  const kind = req.path.endsWith('/transcriptions') ? 'transcriptions' : 'speech';
  const raw = req.rawBody ?? Buffer.alloc(0);
  if (raw.length > (kind === 'transcriptions' ? MAX_AUDIO_BYTES : 16 * 1024)) return void fail(res, 413, 'too_large');
  const uid = await verify(req);
  if (!uid) return void fail(res, 401, 'unauthenticated');
  const voice = { enabled: true, ttsVoice: 'alloy', sttModel: 'gpt-4o-mini-transcribe', ttsModel: 'gpt-4o-mini-tts', ...(cfg.voice ?? {}) };
  if (!cfg.enabled || !voice.enabled) return void fail(res, 503, 'disabled');

  let input = '';
  let type = '';
  if (kind === 'transcriptions') {
    type = String(req.headers['content-type'] ?? '').split(';')[0].trim();
    if (!AUDIO_TYPES.includes(type)) return void fail(res, 415, 'unsupported_audio');
    if (!raw.length) return void fail(res, 400, 'empty');
  } else {
    const b = (req.body ?? {}) as { input?: unknown };
    input = typeof b.input === 'string' ? b.input.slice(0, MAX_TTS_CHARS) : '';
    if (!input.trim()) return void fail(res, 400, 'empty');
  }
  const seconds = kind === 'transcriptions' ? estimateSttSeconds(raw.length) : estimateTtsSeconds(input.length);

  const part = await db.doc(`participants/${uid}`).get();
  const study = part.exists ? part.data()! : null;
  let keys: string[];
  if (study) {
    if (study.agentMode === 'off' || study.voice === false) return void fail(res, 403, 'voice_off');
    keys = [`uid:${uid}`];
    const q = await checkAudio(db, [{ key: keys[0], seconds: cfg.limits.study.audioSeconds ?? 3600 }], seconds);
    if (q) return void fail(res, 429, 'quota', { scope: q });
  } else {
    keys = [`uid:${uid}`, ipKey, 'demo:global'];
    const lim = cfg.limits.demo.audioSeconds ?? 600;
    // the same exemption as chat (upstream's unlimitedIpHashes): no per-user / per-IP limit, the global budget still applies
    const unlimited = Array.isArray(cfg.unlimitedIpHashes) && cfg.unlimitedIpHashes.includes(ipKey.slice('ip:'.length));
    const q = await checkAudio(db, [...(unlimited ? [] : [{ key: keys[0], seconds: lim }, { key: ipKey, seconds: lim }]), { key: 'demo:global', seconds: cfg.demoDailyAudioSeconds ?? 36_000 }], seconds);
    if (q) return void fail(res, 429, 'quota', { scope: q });
  }

  let upstream: globalThis.Response;
  if (kind === 'transcriptions') {
    const form = new FormData();
    form.append('model', voice.sttModel);
    form.append('file', new Blob([new Uint8Array(raw)], { type }), `speech.${EXT[type] ?? 'webm'}`);
    upstream = await fetch(audioUpstream('transcriptions'), { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: form });
  } else {
    const v = (req.body as { voice?: unknown }).voice;
    upstream = await fetch(audioUpstream('speech'), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: voice.ttsModel, voice: typeof v === 'string' && /^[a-z]{2,16}$/.test(v) ? v : voice.ttsVoice, input, response_format: 'mp3' }),
    });
  }
  if (!upstream.ok) {
    res.status(upstream.status === 429 ? 503 : upstream.status).json({ error: 'upstream_error' });
    return;
  }
  if (kind === 'transcriptions') {
    const j = await upstream.json() as { text?: string };
    res.json({ text: typeof j.text === 'string' ? j.text : '' });
  } else {
    res.status(200).setHeader('Content-Type', upstream.headers.get('content-type') ?? 'audio/mpeg');
    res.send(Buffer.from(await upstream.arrayBuffer()));
  }
  await addAudio(db, keys, seconds).catch(() => undefined);
}
