/**
 * Host-authoritative replication (SPEC-VR §10.2). The guest never touches the sim: it sends intents, the host checks
 * them against the role rules and applies them to its live SimHost (the same calls the host's own UI makes), then
 * replicates state back. `applyIntent` works on any HostLike, so tests can drive a headless host and compare traces.
 */
import { canDo, requestSwap, setLock, type ActionKind, type PairState } from './roles';

export type Intent =
  | { k: 'setBlocks'; blocks: object; blockId?: string }
  | { k: 'teach'; name?: string }
  | { k: 'renameTarget'; from: string; to: string }
  | { k: 'deleteTarget'; name: string }
  | { k: 'gotoTarget'; name: string }
  | { k: 'home' }
  | { k: 'jogJoint'; i: number; delta: number; quiet?: boolean }
  | { k: 'jogCart'; axis: 0 | 1 | 2 | 3 | 4 | 5; delta: number; frame: 'base' | 'tool'; quiet?: boolean }
  | { k: 'guideStart' } | { k: 'guide'; m: number[] } | { k: 'guideEnd' }
  | { k: 'gripper'; action: 'open' | 'close' }
  | { k: 'run' } | { k: 'pause' } | { k: 'resume' } | { k: 'step' } | { k: 'stop' } | { k: 'reset' } | { k: 'grade' }
  | { k: 'speed'; v: number }
  | { k: 'chat'; text: string; via: 'voice' | 'text' }
  | { k: 'decide'; msgId: string; decision: 'accepted' | 'rejected' }
  | { k: 'lock'; resource: string; on: boolean }
  | { k: 'swap' }
  | { k: 'mark'; mark: Mark | null };
/** A navigator's temporary highlight: on a block, or a point in the cell (world, meters). */
export type Mark = { kind: 'block'; id: string } | { kind: 'cell'; p: [number, number, number] };

/** What the host must be able to do; the live SimHost adapter and the headless test host both implement it. */
export interface HostLike {
  setBlocks(blocks: object): void;
  teach(name?: string): string;
  renameTarget(from: string, to: string): boolean;
  deleteTarget(name: string): void;
  gotoTarget(name: string): void;
  goHome(): void;
  /** `quiet`: a repeat of a held jog key (logged once, when the key went down). */
  jogJoint(i: number, delta: number, quiet?: boolean): void;
  jogCart(axis: 0 | 1 | 2 | 3 | 4 | 5, delta: number, frame: 'base' | 'tool', quiet?: boolean): void;
  guideStart(): void;
  guideTo(m: number[]): boolean;
  guideEnd(): void;
  gripper(action: 'open' | 'close'): void;
  run(): void; pause(): void; resume(): void; step(): void; stop(): void; reset(): void; grade(): void;
  setSpeed(v: number): void;
  chat(text: string, via: 'voice' | 'text'): void;
  decide(msgId: string, decision: 'accepted' | 'rejected'): void;
  mark(who: string, mark: Mark | null): void;
}

const KIND: Record<Intent['k'], ActionKind> = {
  setBlocks: 'edit', teach: 'jog', renameTarget: 'edit', deleteTarget: 'edit', gotoTarget: 'jog', home: 'jog', jogJoint: 'jog', jogCart: 'jog',
  guideStart: 'guide', guide: 'guide', guideEnd: 'guide', gripper: 'jog',
  run: 'run', pause: 'run', resume: 'run', step: 'run', stop: 'stop', reset: 'run', grade: 'run', speed: 'run',
  chat: 'chat', decide: 'decide', lock: 'chat', swap: 'chat', mark: 'highlight',
};
export const intentKind = (i: Intent): ActionKind => KIND[i.k];

export interface ApplyResult { state: PairState; ok: boolean; reason?: string; swapped?: boolean }
/** Check `intent` from `who` against the rules, apply it to the host, and return the new pair state. */
export function applyIntent(host: HostLike, s: PairState, who: string, intent: Intent): ApplyResult {
  if (intent.k === 'lock') {
    const next = setLock(s, who, intent.resource, intent.on);
    return { state: next, ok: next.locks[intent.resource] === (intent.on ? who : undefined) };
  }
  if (intent.k === 'swap') {
    const r = requestSwap(s, who);
    return { state: r.state, ok: true, swapped: r.swapped };
  }
  const v = canDo(s, who, intentKind(intent), intent.k === 'setBlocks' ? intent.blockId : undefined);
  if (!v.ok) return { state: s, ok: false, reason: v.reason };
  let state = s;
  switch (intent.k) {
    case 'setBlocks': host.setBlocks(intent.blocks); break;
    case 'teach': host.teach(intent.name); break;
    case 'renameTarget': host.renameTarget(intent.from, intent.to); break;
    case 'deleteTarget': host.deleteTarget(intent.name); break;
    case 'gotoTarget': host.gotoTarget(intent.name); break;
    case 'home': host.goHome(); break;
    case 'jogJoint': host.jogJoint(intent.i, intent.delta, intent.quiet); break;
    case 'jogCart': host.jogCart(intent.axis, intent.delta, intent.frame, intent.quiet); break;
    case 'guideStart': state = setLock(s, who, 'guide', true); host.guideStart(); break;
    case 'guide': host.guideTo(intent.m); break;
    case 'guideEnd': host.guideEnd(); state = setLock(s, who, 'guide', false); break;
    case 'gripper': host.gripper(intent.action); break;
    case 'run': host.run(); state = { ...s, running: true }; break;
    case 'grade': host.grade(); state = { ...s, running: true }; break;
    case 'pause': host.pause(); break;
    case 'resume': host.resume(); break;
    case 'step': host.step(); break;
    case 'stop': host.stop(); break;
    case 'reset': host.reset(); break;
    case 'speed': host.setSpeed(intent.v); break;
    case 'chat': host.chat(intent.text, intent.via); break;
    case 'decide': host.decide(intent.msgId, intent.decision); break;
    case 'mark': host.mark(who, intent.mark); break;
  }
  return { state, ok: true };
}

// ---------------------------------------------------------------- what the host sends back
/** Robot and object state at ~20 Hz while anything moves; a full snapshot also on run end, grade end and reset. */
export interface SimFrame {
  t: number;
  /** Per robot: joints and gripper. */
  robots: Record<string, { q: number[]; open: boolean; holding: string | null }>;
  /** Object poses (column-major 4x4, rounded) and container fill. */
  objects: { id: string; pose: number[]; fill?: number }[];
  outputs: Record<string, unknown>;
  inputs: Record<string, unknown>;
  simTime: number;
}
/** The replicated slice of the app store (program, targets, run status, chat, grades): the store is the contract. */
export interface StoreSlice {
  taskId: string;
  taskIndex: number;
  workspace: unknown;
  runState: string;
  grading: boolean;
  highlight: unknown;
  fault: unknown;
  grades: unknown;
  passed: unknown;
  chat: unknown[];
  agentBusy: boolean;
  speed: number;
}
export interface Presence {
  who: string;
  name: string;
  color: string;
  /** Head and hands in world space: [x, y, z, qx, qy, qz, qw] (meters), hands may be absent. */
  head: number[];
  hands: (number[] | null)[];
  /** A pointing laser (navigator, or anyone pointing): origin + end, world meters. */
  laser?: [number, number, number, number, number, number] | null;
  t: number;
}
export type HostMsg =
  | { k: 'frame'; frame: SimFrame }
  | { k: 'store'; slice: StoreSlice }
  | { k: 'pair'; state: PairState }
  | { k: 'refused'; to: string; reason: string }
  | { k: 'marks'; marks: Record<string, Mark | null> }
  | { k: 'speech'; text: string };

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
/** Compact a 4x4 pose for the wire. */
export const packPose = (m: ArrayLike<number>) => Array.from(m, r4);
