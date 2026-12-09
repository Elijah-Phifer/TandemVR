/**
 * Live channel for pair sessions (SPEC-VR §10.2). Firebase Realtime Database when Firebase is configured
 * (`/vrSessions/{code}`, members-only rules in database.rules.json); otherwise a BroadcastChannel, which joins two
 * tabs or windows of the same browser (development and E2E tests).
 *
 * Layout under /vrSessions/{code}:
 *   slots/host, slots/guest   auth uid of each member (a slot can only be claimed while empty)
 *   meta                      { host, guest, control, createdAt } participant ids and the control mode
 *   intents/{push id}         guest → host: { from, intent, input, t }
 *   state/{frame|store|pair|marks}   host → everyone (latest value only)
 *   events/{push id}          host → guest one-shot messages (refused, speech)
 *   presence/{participant}    head + hands + laser at ~15 Hz
 */
import type { InputTag } from '../hooks';
import type { HostMsg, Intent, Presence } from './protocol';
import { CONFIG } from '../../config';
import { currentUid, firebaseEnabled, initFirebase } from '../../firebase';

export interface Meta { host: string; guest: string | null; control: 'driverNavigator' | 'shared'; createdAt: number; hostLeft?: boolean }
export interface Channel {
  readonly code: string;
  readonly me: string;
  sendIntent(intent: Intent, input: InputTag): void;
  onIntent(cb: (from: string, intent: Intent, input: InputTag) => void): void;
  publish(msg: HostMsg): void;
  onHostMsg(cb: (msg: HostMsg) => void): void;
  setPresence(p: Presence): void;
  onPresence(cb: (p: Presence | null, who: string) => void): void;
  setMeta(m: Meta): void;
  onMeta(cb: (m: Meta | null) => void): void;
  close(): void;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function roomCode(len = 5): string {
  const a = new Uint32Array(len);
  crypto.getRandomValues(a);
  return [...a].map((v) => ALPHABET[v % ALPHABET.length]).join('');
}
/** Study pairs meet in a room derived from the pair id, so nobody has to type a code. */
export function pairRoom(pairId: string): string {
  let h = 2166136261;
  for (const ch of pairId) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  let s = 'P';
  for (let i = 0; i < 6; i++) { s += ALPHABET[(h >>> 0) % ALPHABET.length]; h = Math.imul(h ^ (h >>> 13), 2246822519); }
  return s;
}

// ---------------------------------------------------------------- BroadcastChannel (same browser)
class LocalChannel implements Channel {
  private bc: BroadcastChannel;
  private cbs: { intent?: (f: string, i: Intent, t: InputTag) => void; host?: (m: HostMsg) => void; presence?: (p: Presence | null, who: string) => void; meta?: (m: Meta | null) => void } = {};
  private meta: Meta | null = null;
  private state: Record<string, HostMsg> = {};
  constructor(readonly code: string, readonly me: string) {
    this.bc = new BroadcastChannel(`tandemvr-${code}`);
    this.bc.onmessage = (e) => {
      const m = e.data as { t: string; [k: string]: unknown };
      if (m.t === 'intent') this.cbs.intent?.(m.from as string, m.intent as Intent, m.input as InputTag);
      else if (m.t === 'host') this.cbs.host?.(m.msg as HostMsg);
      else if (m.t === 'presence') this.cbs.presence?.(m.p as Presence | null, m.who as string);
      else if (m.t === 'meta') { this.meta = m.meta as Meta | null; this.cbs.meta?.(this.meta); }
      else if (m.t === 'hello') {
        // a newcomer asks for the current state: the host answers with meta and the latest state messages
        if (this.meta && this.meta.host === this.me) { this.post({ t: 'meta', meta: this.meta }); for (const s of Object.values(this.state)) this.post({ t: 'host', msg: s }); }
      }
    };
    setTimeout(() => this.post({ t: 'hello', from: me }), 0);
  }
  private post(m: unknown) { this.bc.postMessage(m); }
  sendIntent(intent: Intent, input: InputTag) { this.post({ t: 'intent', from: this.me, intent, input }); }
  onIntent(cb: LocalChannel['cbs']['intent']) { this.cbs.intent = cb; }
  publish(msg: HostMsg) {
    if (msg.k === 'frame' || msg.k === 'store' || msg.k === 'pair' || msg.k === 'marks') this.state[msg.k] = msg;
    this.post({ t: 'host', msg });
  }
  onHostMsg(cb: (m: HostMsg) => void) { this.cbs.host = cb; }
  setPresence(p: Presence) { this.post({ t: 'presence', p, who: this.me }); }
  onPresence(cb: (p: Presence | null, who: string) => void) { this.cbs.presence = cb; }
  setMeta(m: Meta) { this.meta = m; this.post({ t: 'meta', meta: m }); this.cbs.meta?.(m); }
  onMeta(cb: (m: Meta | null) => void) { this.cbs.meta = cb; if (this.meta) cb(this.meta); }
  close() { this.post({ t: 'presence', p: null, who: this.me }); if (this.meta?.host === this.me) this.post({ t: 'meta', meta: { ...this.meta, hostLeft: true } }); this.bc.close(); }
}

// ---------------------------------------------------------------- Firebase Realtime Database
type Db = import('firebase/database').Database;
class RtdbChannel implements Channel {
  private offs: (() => void)[] = [];
  private lastSent: Record<string, number> = {};
  constructor(readonly code: string, readonly me: string, private db: Db, private fb: typeof import('firebase/database')) {}
  private p(s: string) { return this.fb.ref(this.db, `vrSessions/${this.code}/${s}`); }
  /** Claim a slot (host if free, else guest). Rules allow writing a slot only while it is empty or already ours. */
  async claim(): Promise<'host' | 'guest' | null> {
    const uid = currentUid();
    if (!uid) return null;
    for (const slot of ['host', 'guest'] as const) {
      const r = await this.fb.runTransaction(this.p(`slots/${slot}`), (cur) => (cur === null || cur === uid ? uid : undefined));
      if (r.committed) { this.fb.onDisconnect(this.p(`presence/${this.me}`)).remove(); return slot; }
    }
    return null;
  }
  sendIntent(intent: Intent, input: InputTag) { void this.fb.push(this.p('intents'), { from: this.me, intent: JSON.stringify(intent), input, t: Date.now() }); }
  onIntent(cb: (f: string, i: Intent, t: InputTag) => void) {
    this.offs.push(this.fb.onChildAdded(this.p('intents'), (snap) => {
      const v = snap.val() as { from: string; intent: string; input: InputTag };
      void this.fb.remove(snap.ref);
      try { cb(v.from, JSON.parse(v.intent), v.input); } catch { /* malformed */ }
    }));
  }
  publish(msg: HostMsg) {
    if (msg.k === 'refused' || msg.k === 'speech') { void this.fb.push(this.p('events'), { msg: JSON.stringify(msg), t: Date.now() }); return; }
    void this.fb.set(this.p(`state/${msg.k}`), JSON.stringify(msg));
    this.lastSent[msg.k] = Date.now();
  }
  onHostMsg(cb: (m: HostMsg) => void) {
    for (const k of ['frame', 'store', 'pair', 'marks']) this.offs.push(this.fb.onValue(this.p(`state/${k}`), (s) => { const v = s.val(); if (typeof v === 'string') cb(JSON.parse(v)); }));
    const since = Date.now() - 2000;
    this.offs.push(this.fb.onChildAdded(this.p('events'), (s) => { const v = s.val() as { msg: string; t: number }; if (v.t >= since) cb(JSON.parse(v.msg)); }));
  }
  setPresence(p: Presence) { void this.fb.set(this.p(`presence/${this.me}`), JSON.stringify(p)); }
  onPresence(cb: (p: Presence | null, who: string) => void) {
    this.offs.push(this.fb.onChildChanged(this.p('presence'), (s) => cb(JSON.parse(s.val()), s.key!)));
    this.offs.push(this.fb.onChildAdded(this.p('presence'), (s) => cb(JSON.parse(s.val()), s.key!)));
    this.offs.push(this.fb.onChildRemoved(this.p('presence'), (s) => cb(null, s.key!)));
  }
  setMeta(m: Meta) { void this.fb.set(this.p('meta'), m); }
  onMeta(cb: (m: Meta | null) => void) { this.offs.push(this.fb.onValue(this.p('meta'), (s) => cb(s.val() as Meta | null))); }
  close() { for (const o of this.offs) o(); void this.fb.remove(this.p(`presence/${this.me}`)); }
}

/** Open the live channel for a room. Returns the slot we got when Firebase decides it (null = BroadcastChannel). */
export async function openChannel(code: string, me: string): Promise<{ ch: Channel; slot: 'host' | 'guest' | null }> {
  const url = import.meta.env.VITE_FIREBASE_DATABASE_URL as string | undefined;
  if (firebaseEnabled() && url && CONFIG.firebase) {
    await initFirebase();
    const fb = await import('firebase/database');
    const { getApp } = await import('firebase/app');
    const db = fb.getDatabase(getApp(), url);
    if (CONFIG.useEmulators) fb.connectDatabaseEmulator(db, '127.0.0.1', 9000);
    const ch = new RtdbChannel(code, me, db, fb);
    const slot = await ch.claim();
    if (!slot) throw new Error('That session is full.');
    return { ch, slot };
  }
  return { ch: new LocalChannel(code, me), slot: null };
}
