/**
 * Pair session controller (SPEC-VR §10). The host runs the live SimCore, ProgramRunner and the AI agent; the guest
 * sends intents and mirrors the state it receives. Either person can talk to the shared AI.
 */
import { host } from '../../simHost';
import { toast, updateWorkspace, useApp, type ChatMsg } from '../../store';
import { logEvent } from '../../study/logger';
import { asParticipant, setPairContext, withInput, type InputTag } from '../hooks';
import { liveHost, refused, setRouter, currentMarks } from '../actions';
import { applyIntent, intentKind, packPose, type HostMsg, type Intent, type Mark, type Presence, type SimFrame, type StoreSlice } from './protocol';
import { canDo, join, leave, newPairState, requestSwap, role, setLock, takeOver, type Control, type PairState } from './roles';
import { openChannel, pairRoom, roomCode, type Channel, type Meta } from './transport';

const COLORS = ['#1a8cff', '#f5a524'];
export interface PairView { code: string | null; role: string; partner: string | null; control: Control | null; swapPending: string | null; me: string; canHost: boolean; waiting: boolean }

export class PairSession {
  ch: Channel | null = null;
  isHost = false;
  state: PairState | null = null;
  meta: Meta | null = null;
  readonly presence = new Map<string, Presence>();
  /** Chat message id → who said it (labels in the chat panel). */
  readonly labels = new Map<string, string>();
  marks: Record<string, Mark | null> = {};
  private timers: ReturnType<typeof setInterval>[] = [];
  private lastFrame = '';
  private lastStore = '';
  private lastPair = '';
  private unsub: (() => void) | null = null;
  private guideQueue: Intent | null = null;
  private autoSwapAt = 0;
  private study: boolean;
  private hostGoneSince = 0;
  onChange: () => void = () => undefined;

  constructor(readonly me: string, readonly name: string, private control: Control, private autoSwapMinutes?: number, readonly pairId?: string) {
    this.study = !!pairId;
  }
  get color() { return this.isHost ? COLORS[0] : COLORS[1]; }
  colorOf(who: string) { return this.state?.members[0] === who ? COLORS[0] : COLORS[1]; }
  partner(): string | null { return this.state?.members.find((m) => m !== this.me) ?? (this.isHost ? this.meta?.guest ?? null : this.meta?.host ?? null); }

  /** Create (host) or join (guest) a room. Study pairs use a room derived from the pair id. */
  async start(code: string | null): Promise<void> {
    const room = code ?? (this.pairId ? pairRoom(this.pairId) : roomCode());
    const { ch, slot } = await openChannel(room, this.me);
    this.ch = ch;
    // BroadcastChannel: whoever creates is host; joining with a code makes a guest (study pairs: first one in hosts)
    let hosting = slot ? slot === 'host' : code === null;
    if (!slot && this.pairId) hosting = await new Promise<boolean>((res) => { let got = false; ch.onMeta((m) => { if (m && !got) { got = true; res(m.host === this.me); } }); setTimeout(() => { if (!got) { got = true; res(true); } }, 700); });
    this.isHost = hosting;
    if (this.pairId) setPairContext({ pairId: this.pairId, participantId: this.me });
    ch.onMeta((m) => { this.meta = m; this.onMeta(m); });
    ch.onPresence((p, who) => { if (who === this.me) return; if (p) this.presence.set(who, p); else { this.presence.delete(who); if (this.isHost) this.partnerLeft(who); } this.onChange(); });
    if (hosting) this.becomeHost(room); else this.becomeGuest();
    logEvent('pair_join', { room, role: hosting ? 'host' : 'guest', control: this.control });
    this.onChange();
  }

  private becomeHost(room: string) {
    const ch = this.ch!;
    this.isHost = true;
    const guest = this.meta && this.meta.host !== this.me ? this.meta.host : this.meta?.guest ?? null;
    this.state = this.state ? takeOver(this.state, this.me) : newPairState(this.control, this.me, guest ?? undefined);
    this.meta = { host: this.me, guest, control: this.control, createdAt: this.meta?.createdAt ?? Date.now() };
    ch.setMeta(this.meta);
    ch.onIntent((from, intent, input) => this.hostApply(from, intent, input));
    setRouter((i, input) => this.hostApply(this.me, i, input));
    if (this.autoSwapMinutes) this.autoSwapAt = Date.now() + this.autoSwapMinutes * 60_000;
    // replicate: sim frames at 20 Hz while anything moves, the store slice on change, presence at 15 Hz
    this.timers.push(setInterval(() => this.hostPublish(), 50));
    void room;
  }
  private becomeGuest() {
    const ch = this.ch!;
    this.isHost = false;
    ch.onHostMsg((m) => this.guestReceive(m));
    setRouter((i, input) => this.guestSend(i, input));
    this.timers.push(setInterval(() => { if (this.guideQueue) { ch.sendIntent(this.guideQueue, 'grab'); this.guideQueue = null; } }, 50));
  }
  private onMeta(m: Meta | null) {
    if (!m) return;
    if (this.isHost && m.guest !== this.state?.members[1] && m.host === this.me && m.guest) { this.state = join(this.state!, m.guest); }
    if (!this.isHost && m.host !== this.me) {
      // announce ourselves to the host
      if (m.guest !== this.me && !m.hostLeft) this.ch!.setMeta({ ...m, guest: this.me });
      this.hostGoneSince = m.hostLeft ? Date.now() : 0;
    }
    this.onChange();
  }

  // ---------------------------------------------------------------- host side
  private hostApply(from: string, intent: Intent, input: InputTag) {
    if (!this.state) return;
    if (from !== this.me && !this.state.members.includes(from)) this.state = join(this.state, from);
    const prevSwap = this.state.swapPending;
    const r = asParticipant(from, () => withInput(input, () => applyIntent(liveHost, this.state!, from, intent)));
    if (!r.ok && r.reason) { if (from === this.me) refused(r.reason); else this.ch?.publish({ k: 'refused', to: from, reason: r.reason }); }
    if (r.swapped) { asParticipant(from, () => logEvent('role_swap', { driver: r.state.driver, auto: false })); toast(`Roles swapped: ${r.state.driver === this.me ? 'you drive' : 'your partner drives'}.`, 'good'); }
    else if (intent.k === 'swap' && r.state.swapPending && r.state.swapPending !== prevSwap) toast(from === this.me ? 'Asked your partner to swap roles.' : 'Your partner asks to swap roles. Open Pair session to confirm.');
    this.state = r.state;
    if (intent.k === 'chat' && r.ok) {
      // label the user message the agent controller just added
      const list = useApp.getState().chats[useApp.getState().taskId] ?? [];
      const last = [...list].reverse().find((m) => m.role === 'user');
      if (last) this.labels.set(last.id, from === this.me ? this.name : this.partnerName(from));
    }
    this.onChange();
  }
  private partnerName(who: string) { return this.presence.get(who)?.name ?? 'Partner'; }
  private hostPublish() {
    const ch = this.ch; if (!ch || !this.state || !host.sim) return;
    const s = useApp.getState();
    // a run or grade locks editing for both
    const running = s.runState !== 'idle' || s.grading;
    if (running !== this.state.running) this.state = { ...this.state, running };
    if (this.autoSwapAt && Date.now() > this.autoSwapAt && this.state.members.length === 2 && !running) {
      const r = requestSwap(this.state, this.me, true);
      this.state = r.state;
      this.autoSwapAt = Date.now() + (this.autoSwapMinutes ?? 10) * 60_000;
      logEvent('role_swap', { driver: r.state.driver, auto: true });
      toast('Time to swap roles.', 'good');
    }
    const frame = simFrame();
    const fk = JSON.stringify({ ...frame, t: 0 });
    if (fk !== this.lastFrame) { this.lastFrame = fk; ch.publish({ k: 'frame', frame }); }
    const slice = storeSlice(this.labels);
    const sk = JSON.stringify(slice);
    if (sk !== this.lastStore) { this.lastStore = sk; ch.publish({ k: 'store', slice }); }
    const pk = JSON.stringify(this.state);
    if (pk !== this.lastPair) { this.lastPair = pk; ch.publish({ k: 'pair', state: this.state }); this.onChange(); }
    const marks = Object.fromEntries(currentMarks());
    if (JSON.stringify(marks) !== JSON.stringify(this.marks)) { this.marks = marks; ch.publish({ k: 'marks', marks }); this.onChange(); }
  }
  private partnerLeft(who: string) {
    if (!this.state) return;
    this.state = leave(this.state, who);
    logEvent('pair_leave', { who });
    toast('Your partner left the session.');
    if (this.meta) { this.meta = { ...this.meta, guest: null }; this.ch?.setMeta(this.meta); }
  }

  // ---------------------------------------------------------------- guest side
  private guestSend(i: Intent, input: InputTag) {
    if (this.state) {
      const v = canDo(this.state, this.me, intentKind(i), i.k === 'setBlocks' ? i.blockId : undefined);
      if (!v.ok && i.k !== 'lock' && i.k !== 'swap') { refused(v.reason); return; }
    }
    if (i.k === 'guide') { this.guideQueue = i; return; } // 20 Hz is plenty for lead-through over the network
    this.ch?.sendIntent(i, input);
    // optimistic local echo for locks so the UI reacts at once
    if (i.k === 'lock' && this.state) this.state = setLock(this.state, this.me, i.resource, i.on);
  }
  private guestReceive(m: HostMsg) {
    if (m.k === 'frame') applyFrame(m.frame);
    else if (m.k === 'store') applyStore(m.slice, this.labels);
    else if (m.k === 'pair') { this.state = m.state; this.onChange(); }
    else if (m.k === 'refused') { if (m.to === this.me) refused(m.reason); }
    else if (m.k === 'marks') { this.marks = m.marks; this.onChange(); }
  }
  /** The host left: the guest continues from the last snapshot as the new host. */
  takeOverAsHost() {
    if (this.isHost || !this.ch) return;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    setRouter(null);
    logEvent('host_change', { newHost: this.me });
    this.becomeHost(this.ch.code);
    this.onChange();
  }
  hostGone(): boolean { return !this.isHost && !!this.hostGoneSince; }

  sendPresence(p: Omit<Presence, 'who' | 'name' | 'color' | 't'>) {
    this.ch?.setPresence({ ...p, who: this.me, name: this.name, color: this.color, t: Date.now() });
  }
  view(): PairView {
    return {
      code: this.study ? null : this.ch?.code ?? null,
      role: this.state ? role(this.state, this.me) : 'peer',
      partner: this.partner() ? this.partnerName(this.partner()!) : null,
      control: this.state?.control ?? this.control, swapPending: this.state?.swapPending ?? null, me: this.me,
      canHost: !this.isHost, waiting: this.hostGone() || (this.study && (this.state?.members.length ?? 0) < 2),
    };
  }
  lockOf(resource: string): { color: string; mine: boolean } | null {
    const who = this.state?.locks[resource];
    return who ? { color: this.colorOf(who), mine: who === this.me } : null;
  }
  canDrive(): boolean { return !this.state || canDo(this.state, this.me, 'jog').ok; }
  stop() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.unsub?.();
    setRouter(null);
    if (this.ch) logEvent('pair_leave', { who: this.me });
    this.ch?.close();
    this.ch = null;
    setPairContext(null);
  }
}

// ---------------------------------------------------------------- replication helpers
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
export function simFrame(): SimFrame {
  const sim = host.sim;
  return {
    t: Date.now(),
    robots: Object.fromEntries(sim.robotIds.map((id) => { const r = sim.rs(id); return [id, { q: r.q.map(r4), open: r.gripperOpen, holding: r.holding?.id ?? null }]; })),
    objects: sim.s.objects.map((o) => ({ ...o, pose: packPose(o.pose), size: o.size.map(r4) as typeof o.size, ...(o.container ? { fill: r4(o.container.fill) } : {}) })),
    outputs: { ...sim.s.outputs }, inputs: { ...sim.s.inputs }, simTime: r4(sim.simTime),
  };
}
export function applyFrame(f: SimFrame) {
  const sim = host.sim;
  if (!sim) return;
  for (const [id, r] of Object.entries(f.robots)) {
    const rs = sim.s.robots[id];
    if (!rs) continue;
    rs.q = r.q.slice();
    rs.gripperOpen = r.open;
    rs.holding = r.holding ? { id: r.holding, rel: rs.holding?.rel ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } : null;
  }
  sim.s.objects = (f.objects as unknown as typeof sim.s.objects).map((o) => {
    const fill = (o as unknown as { fill?: number }).fill;
    return fill !== undefined && o.container ? { ...o, container: { ...o.container, fill } } : o;
  });
  Object.assign(sim.s.outputs, f.outputs);
  Object.assign(sim.s.inputs, f.inputs);
  sim.s.simTime = f.simTime;
}
function storeSlice(labels: Map<string, string>): StoreSlice & { labels: Record<string, string> } {
  const s = useApp.getState();
  const chat = s.chats[s.taskId] ?? [];
  return {
    taskId: s.taskId, taskIndex: s.taskIndex, workspace: s.workspaces[s.taskId], runState: s.runState, grading: s.grading, highlight: s.highlight, fault: s.fault,
    grades: s.grades, passed: s.passed, chat: chat.slice(-40), agentBusy: s.agentBusy, speed: s.speed,
    labels: Object.fromEntries([...labels].filter(([id]) => chat.some((m) => m.id === id))),
  };
}
function applyStore(sl: StoreSlice & { labels?: Record<string, string> }, labels: Map<string, string>) {
  const st = useApp.getState();
  if (sl.taskId !== st.taskId) { st.set({ taskIndex: sl.taskIndex }); host.loadTask(sl.taskId); }
  const ws = sl.workspace as { blocks?: object } | undefined;
  const mine = useApp.getState().workspaces[sl.taskId];
  if (ws && JSON.stringify(ws) !== JSON.stringify(mine)) {
    const changedBlocks = JSON.stringify(ws.blocks) !== JSON.stringify(mine?.blocks);
    updateWorkspace({ ...(ws as object), ...(changedBlocks && ws.blocks ? { blocks: { ...ws.blocks, __external: true } } : { blocks: mine?.blocks ?? ws.blocks }) });
    host.syncTargets();
  }
  useApp.getState().set((s) => ({
    runState: sl.runState as typeof s.runState, grading: sl.grading, highlight: sl.highlight as typeof s.highlight, fault: sl.fault as typeof s.fault,
    grades: sl.grades as typeof s.grades, passed: sl.passed as typeof s.passed, agentBusy: sl.agentBusy, speed: sl.speed,
    chats: { ...s.chats, [sl.taskId]: sl.chat as ChatMsg[] },
  }));
  for (const [k, v] of Object.entries(sl.labels ?? {})) labels.set(k, v);
}
