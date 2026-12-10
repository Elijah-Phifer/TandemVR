/**
 * Runs inside `firebase emulators:exec` (see package.json "test"). Starts the mock LLM upstream on :8787.
 * Covers SPEC §20.1 checks 9–11: auth, model allowlist/lock, quotas, kill switch, and security rules.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
/** The emulated function's salt (functions/.env.demo-tandem), so the test can hash IPs the same way. */
const IP_SALT = /^IP_SALT=(.*)$/m.exec(readFileSync(new URL('../.env.demo-tandem', import.meta.url), 'utf8'))?.[1].trim() ?? 'tandem';

const PROJECT = 'demo-tandem';
const FN = `http://127.0.0.1:5001/${PROJECT}/us-central1`;
const FS = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
const MOCK = 'http://127.0.0.1:8787';
initializeApp({ projectId: PROJECT });
const db = getFirestore();
let mock: ChildProcess;

async function anonToken(): Promise<{ token: string; uid: string }> {
  const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake', { method: 'POST', body: JSON.stringify({ returnSecureToken: true }), headers: { 'Content-Type': 'application/json' } });
  const j = await r.json() as { idToken: string; localId: string };
  return { token: j.idToken, uid: j.localId };
}
const chat = (token: string | null, model: string, origin = 'http://localhost:5173', ip?: string) => fetch(`${FN}/llmProxy/v1/chat/completions`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...(token ? { 'X-Firebase-Token': token } : {}), ...(ip ? { 'X-Forwarded-For': ip } : {}) },
  body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hello' }], stream: true }),
});
const redeem = (token: string, code: string) => fetch(`${FN}/redeemCode`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Firebase-Token': token }, body: JSON.stringify({ code }) });
async function clearUsage() { const s = await db.collection('usage').get(); await Promise.all(s.docs.map((d) => d.ref.delete())); }

beforeAll(async () => {
  mock = spawn('npx', ['tsx', '../tests/fixtures/mock-llm/server.ts'], { stdio: 'ignore', env: { ...process.env, MOCK_LLM_PORT: '8787' } });
  for (let i = 0; i < 60; i++) { try { await fetch(`${MOCK}/__reset`, { method: 'POST' }); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  await db.doc('codes/TEST-0001').set({ experimentId: 'pilot', condition: 'suggest', orderIndex: 0, model: 'gpt-5-mini', agentMode: 'suggest', active: true });
  await db.doc('codes/TEST-OFF1').set({ experimentId: 'pilot', condition: 'off', orderIndex: 0, agentMode: 'off', active: true });
});
afterAll(() => { mock?.kill(); });
beforeEach(async () => {
  await db.doc('config/llm').set({ enabled: true, demoModels: ['gpt-5-mini'], limits: { demo: { requests: 50, tokens: 1e9 }, study: { requests: 50, tokens: 1e9 } }, demoDailyTokenBudget: 1e9, maxOutputTokens: 1000 });
  await clearUsage();
  await fetch(`${MOCK}/__reset`, { method: 'POST' });
});

describe('llmProxy', () => {
  it('rejects requests without a token (401)', async () => {
    expect((await chat(null, 'gpt-5-mini')).status).toBe(401);
  });
  it('rejects non-allowlisted models in demo mode (400)', async () => {
    const { token } = await anonToken();
    expect((await chat(token, 'gpt-4o-super')).status).toBe(400);
  });
  it('streams for an allowlisted demo model', async () => {
    const { token } = await anonToken();
    const r = await chat(token, 'gpt-5-mini');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/event-stream');
    expect(await r.text()).toContain('[DONE]');
  });
  it('locks study participants to the condition model', async () => {
    const { token } = await anonToken();
    expect((await redeem(token, 'TEST-0001')).status).toBe(200);
    const r = await chat(token, 'some-other-model');
    expect(r.status).toBe(200); await r.text();
    const reqs = await (await fetch(`${MOCK}/__requests`)).json() as { model: string }[];
    expect(reqs.at(-1)!.model).toBe('gpt-5-mini');
  });
  it('rejects participants whose condition has the agent off (403)', async () => {
    const { token } = await anonToken();
    await redeem(token, 'TEST-OFF1');
    expect((await chat(token, 'gpt-5-mini')).status).toBe(403);
  });
  it('enforces the per-uid demo cap (429)', async () => {
    await db.doc('config/llm').set({ limits: { demo: { requests: 2, tokens: 1e9 }, study: { requests: 50, tokens: 1e9 } } }, { merge: true });
    const { token } = await anonToken();
    for (let i = 0; i < 2; i++) { const r = await chat(token, 'gpt-5-mini'); expect(r.status).toBe(200); await r.text(); }
    expect((await chat(token, 'gpt-5-mini')).status).toBe(429);
  });
  it('exempts allowlisted IP hashes from the per-uid and per-IP caps, but not the global budget', async () => {
    const ip = '203.0.113.7';
    const hash = createHash('sha256').update(`${IP_SALT}:${ip}`).digest('hex').slice(0, 24);
    await db.doc('config/llm').set({ limits: { demo: { requests: 1, tokens: 1e9 }, study: { requests: 50, tokens: 1e9 } }, unlimitedIpHashes: [hash] }, { merge: true });
    const { token } = await anonToken();
    for (let i = 0; i < 3; i++) { const r = await chat(token, 'gpt-5-mini', undefined, ip); expect(r.status).toBe(200); await r.text(); }
    const other = await anonToken();
    for (let i = 0; i < 1; i++) { const r = await chat(other.token, 'gpt-5-mini', undefined, '198.51.100.9'); expect(r.status).toBe(200); await r.text(); }
    expect((await chat(other.token, 'gpt-5-mini', undefined, '198.51.100.9')).status).toBe(429);
    await db.doc('config/llm').set({ demoDailyTokenBudget: 100 }, { merge: true });
    await new Promise((res) => setTimeout(res, 300));
    expect((await chat(token, 'gpt-5-mini', undefined, ip)).status).toBe(429);
  });
  it('enforces the global demo token budget for fresh users (429)', async () => {
    await db.doc('config/llm').set({ demoDailyTokenBudget: 100 }, { merge: true });
    const a = await anonToken();
    const r = await chat(a.token, 'gpt-5-mini'); await r.text(); // mock reports 120 tokens
    await new Promise((res) => setTimeout(res, 300));
    const b = await anonToken();
    const r2 = await chat(b.token, 'gpt-5-mini');
    expect(r2.status).toBe(429);
    expect(((await r2.json()) as { scope: string }).scope).toBe('demo:global');
  });
  it('honours the kill switch (503)', async () => {
    await db.doc('config/llm').set({ enabled: false }, { merge: true });
    const { token } = await anonToken();
    expect((await chat(token, 'gpt-5-mini')).status).toBe(503);
  });
  it('grants CORS to the allowed origin', async () => {
    // (the Functions emulator reflects every origin itself, so the deny path is unit-tested in cors.test.ts)
    const { token } = await anonToken();
    const ok = await chat(token, 'gpt-5-mini', 'http://localhost:5173');
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173'); await ok.text();
  });
});

describe('redeemCode + security rules', () => {
  const batch = (token: string, sid: string) => fetch(`${FS}/sessions/${sid}/batches`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { seqStart: { integerValue: '1' }, seqEnd: { integerValue: '1' }, clientTime: { integerValue: '1' }, events: { arrayValue: { values: [{ mapValue: { fields: { type: { stringValue: 'session_start' } } } }] } } } }),
  });
  it('unknown codes are rejected', async () => {
    const { token } = await anonToken();
    expect((await redeem(token, 'NOPE-0000')).status).toBe(404);
  });
  it('clients cannot read codes, usage or sessions', async () => {
    const { token } = await anonToken();
    for (const p of ['codes/TEST-0001', 'config/llm', 'sessions/s_TEST-0001']) {
      const r = await fetch(`${FS}/${p}`, { headers: { Authorization: `Bearer ${token}` } });
      expect(r.status).toBe(403);
    }
  });
  it('only the bound participant can append log batches; nobody can read them', async () => {
    const a = await anonToken();
    expect((await batch(a.token, 's_TEST-0001')).status).toBe(403); // before redeem
    expect((await redeem(a.token, 'TEST-0001')).status).toBe(200);
    expect((await batch(a.token, 's_TEST-0001')).status).toBe(200);
    const b = await anonToken();
    expect((await batch(b.token, 's_TEST-0001')).status).toBe(403);
    const list = await fetch(`${FS}/sessions/s_TEST-0001/batches`, { headers: { Authorization: `Bearer ${a.token}` } });
    expect(list.status).toBe(403);
  });
  it('re-redeeming on a new device rebinds the code', async () => {
    const a = await anonToken();
    await redeem(a.token, 'TEST-0001');
    const b = await anonToken();
    const r = await (await redeem(b.token, 'TEST-0001')).json() as { rebound: boolean; sessionId: string };
    expect(r.rebound).toBe(true);
    expect((await batch(b.token, r.sessionId)).status).toBe(200);
    expect((await batch(a.token, r.sessionId)).status).toBe(403);
  });
});

// TandemVR voice endpoints (SPEC-VR §9.2)
const stt = (token: string | null, bytes = 8000, type = 'audio/webm', ip?: string) => fetch(`${FN}/llmProxy/v1/audio/transcriptions`, {
  method: 'POST', headers: { 'Content-Type': type, Origin: 'http://localhost:5173', ...(token ? { 'X-Firebase-Token': token } : {}), ...(ip ? { 'X-Forwarded-For': ip } : {}) }, body: new Uint8Array(bytes),
});
const tts = (token: string | null, input: string) => fetch(`${FN}/llmProxy/v1/audio/speech`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', ...(token ? { 'X-Firebase-Token': token } : {}) }, body: JSON.stringify({ input, model: 'client-picked-model' }),
});
describe('llmProxy audio', () => {
  it('requires a token', async () => {
    expect((await stt(null)).status).toBe(401);
    expect((await tts(null, 'hi')).status).toBe(401);
  });
  it('transcribes with the server-chosen model', async () => {
    const { token } = await anonToken();
    const r = await stt(token);
    expect(r.status).toBe(200);
    expect((await r.json() as { text: string }).text).toBe('How do I teach a position?');
    const seen = await (await fetch(`${MOCK}/__requests`)).json() as { audio?: string; model?: string }[];
    expect(seen.find((x) => x.audio === 'transcriptions')?.model).toBe('gpt-4o-mini-transcribe');
  });
  it('rejects unknown audio types and oversized uploads', async () => {
    const { token } = await anonToken();
    expect((await stt(token, 100, 'text/plain')).status).toBe(415);
    expect((await stt(token, 3 * 1024 * 1024)).status).toBe(413);
  });
  it('speaks with the server-chosen model, ignoring the client model', async () => {
    const { token } = await anonToken();
    const r = await tts(token, 'Hello there.');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('audio');
    const seen = await (await fetch(`${MOCK}/__requests`)).json() as { audio?: string; model?: string }[];
    expect(seen.find((x) => x.audio === 'speech')?.model).toBe('gpt-4o-mini-tts');
  });
  it('enforces audio-second quotas and the voice kill switch', async () => {
    const { token } = await anonToken();
    await db.doc('config/llm').set({ limits: { demo: { requests: 50, tokens: 1e9, audioSeconds: 3 }, study: { requests: 50, tokens: 1e9 } } }, { merge: true });
    expect((await stt(token, 8000)).status).toBe(200); // ~2 s
    expect((await stt(token, 8000)).status).toBe(429);
    await db.doc('config/llm').set({ voice: { enabled: false } }, { merge: true });
    expect((await tts(token, 'hi')).status).toBe(503);
  });
  it('exempts unlimited IP hashes from the per-user and per-IP audio limits, not the global budget', async () => {
    const ip = '203.0.113.8';
    const hash = createHash('sha256').update(`${IP_SALT}:${ip}`).digest('hex').slice(0, 24);
    await db.doc('config/llm').set({ limits: { demo: { requests: 50, tokens: 1e9, audioSeconds: 3 }, study: { requests: 50, tokens: 1e9 } }, unlimitedIpHashes: [hash] }, { merge: true });
    const { token } = await anonToken();
    for (let i = 0; i < 3; i++) expect((await stt(token, 8000, 'audio/webm', ip)).status).toBe(200); // ~6 s, over the 3 s limit
    await db.doc('config/llm').set({ demoDailyAudioSeconds: 1 }, { merge: true });
    await new Promise((res) => setTimeout(res, 300));
    expect((await stt(token, 8000, 'audio/webm', ip)).status).toBe(429);
  });
  it('refuses voice to study participants whose agent is off', async () => {
    const { token } = await anonToken();
    await redeem(token, 'TEST-OFF1');
    expect((await stt(token)).status).toBe(403);
  });
});

// TandemVR pair sessions: Firestore vrSessions + RTDB rules (SPEC-VR §10.2, §10.4)
const RTDB = (path: string, token: string) => `http://127.0.0.1:9000/${path}.json?ns=${PROJECT}-default-rtdb&auth=${token}`;
const put = (path: string, token: string, v: unknown) => fetch(RTDB(path, token), { method: 'PUT', body: JSON.stringify(v) });
describe('pair sessions', () => {
  beforeAll(async () => {
    await db.doc('codes/TEST-PAIR1-A').set({ experimentId: 'vr-pilot', condition: 'vr-pair-shared', orderIndex: 0, agentMode: 'suggest', active: true, pairId: 'pair-1' });
    await db.doc('codes/TEST-PAIR1-B').set({ experimentId: 'vr-pilot', condition: 'vr-pair-shared', orderIndex: 0, agentMode: 'suggest', active: true, pairId: 'pair-1' });
  });
  it('redeeming a pair code returns the pair and links both members', async () => {
    const a = await anonToken(), b = await anonToken(), c = await anonToken();
    const ra = await (await redeem(a.token, 'TEST-PAIR1-A')).json() as { pairId: string; participantId: string };
    expect(ra.pairId).toBe('pair-1');
    expect(ra.participantId).toBe('TEST-PAIR1-A');
    await redeem(b.token, 'TEST-PAIR1-B');
    const doc = await db.doc('vrSessions/pair-1').get();
    expect(doc.data()!.uids).toEqual(expect.arrayContaining([a.uid, b.uid]));
    expect((await fetch(`${FS}/vrSessions/pair-1`, { headers: { Authorization: `Bearer ${a.token}` } })).status).toBe(200);
    expect((await fetch(`${FS}/vrSessions/pair-1`, { headers: { Authorization: `Bearer ${c.token}` } })).status).toBe(403);
    expect((await fetch(`${FS}/vrSessions/pair-1`, { method: 'PATCH', headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: {} }) })).status).toBe(403);
  });
  it('RTDB: only the two slot holders can use a session; only the host publishes state', async () => {
    const h = await anonToken(), g = await anonToken(), x = await anonToken();
    const room = `R${Date.now()}`;
    expect((await put(`vrSessions/${room}/slots/host`, h.token, h.uid)).status).toBe(200);
    expect((await put(`vrSessions/${room}/slots/host`, x.token, x.uid)).status).toBe(401); // taken
    expect((await put(`vrSessions/${room}/slots/guest`, g.token, g.uid)).status).toBe(200);
    expect((await put(`vrSessions/${room}/slots/guest`, x.token, x.uid)).status).toBe(401); // full
    expect((await put(`vrSessions/${room}/state/frame`, h.token, '{}')).status).toBe(200);
    expect((await put(`vrSessions/${room}/state/frame`, g.token, '{}')).status).toBe(401);
    expect((await put(`vrSessions/${room}/intents/a1`, g.token, { from: 'g', intent: '{}', input: 'pointer', t: 1 })).status).toBe(200);
    expect((await fetch(RTDB(`vrSessions/${room}/state`, g.token))).status).toBe(200);
    expect((await fetch(RTDB(`vrSessions/${room}/state`, x.token))).status).toBe(401);
    expect((await fetch(RTDB(`vrSessions/${room}/presence`, x.token))).status).toBe(401);
  });
});
