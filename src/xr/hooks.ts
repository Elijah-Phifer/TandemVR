/**
 * TandemVR bridge: the only src/xr module that upstream files import (through `// TandemVR:` hook lines).
 * Keep it tiny and free of three.js, panels and avatar code: the VR layer itself (`./index`) is lazy-loaded.
 */
import type { Scene3D } from '../view/Scene3D';
import { useApp } from '../store';

// ---------------------------------------------------------------- the desktop viewport's renderer
let scene3d: Scene3D | null = null;
/** Viewport registers its Scene3D so VR can reuse the same renderer and scene graph (SPEC-VR §4). */
export function registerScene(s: Scene3D | null) { scene3d = s; }
export const activeScene = () => scene3d;

// ---------------------------------------------------------------- VR study condition (SPEC-VR §11.1)
export interface VrCondition {
  platform: 'vr';
  voice: boolean;
  avatar: boolean;
  point: boolean;
  multiUser?: { control: 'driverNavigator' | 'shared'; autoSwapMinutes?: number };
}
/** Is this app instance a VR one: a VR study session, or a demo user currently inside a headset? */
let presenting = false;
export function setPresenting(v: boolean) { presenting = v; }
export const isPresenting = () => presenting;
export function vrPlatform(): boolean {
  const s = useApp.getState();
  return s.mode === 'study' ? s.study?.vr?.platform === 'vr' : presenting;
}

// ---------------------------------------------------------------- input tags on logged events (SPEC-VR §11.2)
export type InputTag = 'grab' | 'pendant' | 'pointer' | 'poke' | 'voice' | 'keyboard';
let currentInput: InputTag | null = null;
/** Run `fn` with every event it logs tagged with `input` (only VR code calls this, so desktop events are unchanged). */
export function withInput<T>(tag: InputTag, fn: () => T): T {
  const prev = currentInput;
  currentInput = tag;
  try { return fn(); } finally { currentInput = prev; }
}
export const currentInputTag = () => currentInput;

/** Pair sessions (SPEC-VR §10): every event carries the pair id and the acting participant. */
let pair: { pairId: string; participantId: string } | null = null;
let actor: string | null = null;
export function setPairContext(p: { pairId: string; participantId: string } | null) { pair = p; }
/** The study pair this participant belongs to (from the redeemed code), if any. */
export const pairContext = () => pair;
/** Run `fn` as another participant (the host applies a guest's intent). */
export function asParticipant<T>(participantId: string, fn: () => T): T {
  const prev = actor;
  actor = participantId;
  try { return fn(); } finally { actor = prev; }
}

const AGENT_EVENTS = new Set(['agent_user_msg', 'agent_model_msg', 'agent_tool_call', 'agent_proposal', 'agent_proposal_decision', 'agent_error', 'agent_visual', 'agent_plan']);
/** Extra event fields; empty on desktop, so desktop event shapes stay identical to upstream. */
export function eventExtras(type: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (currentInput) out.input = currentInput;
  if (vrPlatform() && AGENT_EVENTS.has(type)) {
    out.via = currentInput === 'voice' ? 'voice' : 'text';
    out.vrPrompt = VR_PROMPT_VERSION;
    if (pair) out.speaker = actor ?? pair.participantId;
  }
  if (pair) { out.pairId = pair.pairId; out.participantId = actor ?? pair.participantId; }
  return out;
}

// ---------------------------------------------------------------- system prompt (SPEC-VR §9.1)
/** Logged on agent events as `vrPrompt`; the desktop PROMPT_VERSION is unchanged. Bump when the addendum changes. */
export const VR_PROMPT_VERSION = 'vr-1';
export const VR_PROMPT_ADDENDUM = `

## You are in virtual reality
The user is wearing a VR headset and stands inside the robot cell. Your replies are spoken aloud by a 3D character standing across the table, and also shown in a chat panel.
- Keep replies short and conversational: one to three sentences for the spoken part.
- Don't put code blocks, tables or long lists in replies. Describe blocks by their names ("Move to P1", "Close gripper").
- The user builds programs with blocks on a floating panel, teaches positions by grabbing the tool and dragging it, and uses a handheld teach pendant. Refer to those, not to a mouse or keyboard.`;
/** Applied by the agent controller to every system prompt; adds the VR section only on the VR platform. */
export function vrPromptAddendum(system: string): string {
  return vrPlatform() ? system + VR_PROMPT_ADDENDUM : system;
}

// ---------------------------------------------------------------- AI partner speech vs the demo voice guide
let speaking = false;
export function setAgentSpeaking(v: boolean) { speaking = v; }
export const agentSpeaking = () => speaking;

// ---------------------------------------------------------------- extra agent tools (avatar pointing, SPEC-VR §9.3)
type AnyTool = import('@langchain/core/tools').StructuredToolInterface;
let extraTools: () => AnyTool[] = () => [];
/** The VR layer registers `point_at` while in VR and the condition allows it. */
export function setVrExtraTools(fn: (() => AnyTool[]) | null) { extraTools = fn ?? (() => []); }
export const vrExtraTools = (): AnyTool[] => extraTools();

// ---------------------------------------------------------------- build stamp (SPEC-VR §17.4)
export const BUILD = {
  upstreamSha: (import.meta.env.VITE_UPSTREAM_SHA as string | undefined) || 'dev',
  vrVersion: (import.meta.env.VITE_VR_VERSION as string | undefined) || 'dev',
};

// ---------------------------------------------------------------- entering VR
let support: Promise<boolean> | null = null;
/** Immersive VR available in this browser (WebXR `immersive-vr`)? */
export function xrSupported(): Promise<boolean> {
  if (!support) {
    const xr = (navigator as Navigator & { xr?: { isSessionSupported(m: string): Promise<boolean> } }).xr;
    support = xr ? xr.isSessionSupported('immersive-vr').catch(() => false) : Promise.resolve(false);
  }
  return support;
}
/** Start an immersive session (must be called from a user gesture). Lazy-loads the VR layer. */
export async function enterVR(): Promise<void> {
  const m = await import('./index');
  await m.startXR();
}
/** `?vr` route: shows the Enter VR card on top of the app (or the study gate). */
export function mountVrCard() {
  void import('./card').then((m) => m.mountVrCard());
}
