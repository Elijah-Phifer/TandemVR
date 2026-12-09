/**
 * Who may do what in a pair session (SPEC-VR §10.3). Pure, so the host, the guest's UI and tests share one rule set.
 *  - driverNavigator: only the driver edits, jogs, hand-guides, runs and grades. The navigator points, highlights and
 *    talks to the AI. Swapping needs both people to confirm (or the experiment's auto-swap timer).
 *  - shared: both can do everything; locks prevent conflicts (the tool grab locks jog/lead-through for the other
 *    person, editing a block locks that block, a run or grade locks editing for both).
 * Anyone may press STOP: it only ever makes the cell safer.
 */
export type Control = 'driverNavigator' | 'shared';
export type ActionKind = 'edit' | 'jog' | 'guide' | 'run' | 'stop' | 'chat' | 'point' | 'highlight' | 'decide';
export interface PairState {
  control: Control;
  /** Participant ids, host first. */
  members: string[];
  /** driverNavigator: the current driver. */
  driver: string;
  /** Resource → holder. Resources: "guide" (tool grab + jog), "block:<id>". */
  locks: Record<string, string>;
  /** A swap one person asked for, waiting for the other to confirm. */
  swapPending: string | null;
  /** A run or grade is in progress. */
  running: boolean;
}
export type Verdict = { ok: true } | { ok: false; reason: string };
const OK: Verdict = { ok: true };
const no = (reason: string): Verdict => ({ ok: false, reason });

export function newPairState(control: Control, host: string, guest?: string): PairState {
  return { control, members: guest ? [host, guest] : [host], driver: host, locks: {}, swapPending: null, running: false };
}
export const role = (s: PairState, who: string): 'driver' | 'navigator' | 'peer' => (s.control === 'shared' ? 'peer' : s.driver === who ? 'driver' : 'navigator');

/** May `who` do `kind` now? `blockId` names the block an edit touches (shared mode locks per block). */
export function canDo(s: PairState, who: string, kind: ActionKind, blockId?: string): Verdict {
  if (!s.members.includes(who)) return no('Not in this session');
  if (kind === 'chat' || kind === 'point' || kind === 'highlight' || kind === 'stop') return OK;
  if (s.control === 'driverNavigator' && s.driver !== who) return no('Only the driver can do that. Ask to swap roles.');
  if ((kind === 'edit' || kind === 'decide') && s.running) return no('Stop the program before editing.');
  if (kind === 'jog' || kind === 'guide') {
    if (s.running) return no('Stop the program before jogging.');
    const g = s.locks.guide;
    if (g && g !== who) return no('Your partner is holding the robot.');
  }
  if (kind === 'edit' && blockId) {
    const l = s.locks[`block:${blockId}`];
    if (l && l !== who) return no('Your partner is editing that block.');
  }
  if (kind === 'decide') {
    // accepting a proposal replaces the program: not while the partner edits a block
    const other = Object.entries(s.locks).find(([k, v]) => k.startsWith('block:') && v !== who);
    if (other) return no('Your partner is editing a block.');
  }
  return OK;
}

/** Take or release a lock. Returns the new state, or the same state if refused. */
export function setLock(s: PairState, who: string, resource: string, on: boolean): PairState {
  const holder = s.locks[resource];
  if (on) {
    if (holder && holder !== who) return s;
    if (resource === 'guide' && !canDo(s, who, 'guide').ok) return s;
    if (resource.startsWith('block:') && !canDo(s, who, 'edit').ok) return s;
    return { ...s, locks: { ...s.locks, [resource]: who } };
  }
  if (holder !== who) return s;
  const { [resource]: _gone, ...locks } = s.locks;
  void _gone;
  return { ...s, locks };
}
/** Drop every lock someone holds (they left, or a swap happened). */
export function releaseAll(s: PairState, who: string): PairState {
  return { ...s, locks: Object.fromEntries(Object.entries(s.locks).filter(([, v]) => v !== who)) };
}

/** Swap roles: the first call asks, the other member's call confirms. `force` is the auto-swap timer. */
export function requestSwap(s: PairState, who: string, force = false): { state: PairState; swapped: boolean } {
  if (s.control !== 'driverNavigator' || s.members.length < 2 || !s.members.includes(who)) return { state: s, swapped: false };
  if (force || (s.swapPending && s.swapPending !== who)) {
    const next = s.members.find((m) => m !== s.driver)!;
    let st: PairState = { ...s, driver: next, swapPending: null };
    for (const m of s.members) st = releaseAll(st, m);
    return { state: st, swapped: true };
  }
  return { state: { ...s, swapPending: who }, swapped: false };
}
export const cancelSwap = (s: PairState): PairState => ({ ...s, swapPending: null });

export function join(s: PairState, who: string): PairState {
  return s.members.includes(who) ? s : { ...s, members: [...s.members, who].slice(0, 2) };
}
export function leave(s: PairState, who: string): PairState {
  const st = releaseAll(s, who);
  const members = st.members.filter((m) => m !== who);
  return { ...st, members, driver: st.driver === who ? members[0] ?? st.driver : st.driver, swapPending: null };
}
/** The guest takes over as host (the host left): they become the first member and, in driverNavigator, the driver. */
export function takeOver(s: PairState, who: string): PairState {
  return { ...s, members: [who, ...s.members.filter((m) => m !== who)], driver: s.control === 'driverNavigator' && !s.members.includes(s.driver) ? who : s.driver };
}
