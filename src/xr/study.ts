/**
 * TandemVR study helpers used by `// TandemVR:` hooks in src/study/session.ts (SPEC-VR §11).
 * No three.js: this runs on the code gate before VR is loaded.
 */
import type { ExperimentDef } from '../content';
import type { VrCondition } from './hooks';
import { BUILD, setPairContext, xrSupported } from './hooks';

export interface LocalRedeem { sessionId: string; experimentId: string; condition: string; orderIndex: number; checkpoint: null; pairId?: string; participantId?: string }

/**
 * Local VR test codes (no Firebase), next to upstream's TEST-SUGGEST-1 etc.:
 *  - TEST-VR-SUGGEST-1, TEST-VR-QA-2, TEST-VR-OFF-3      → experiment vr-pilot, condition vr-suggest / vr-qa / vr-off
 *  - TEST-VRPAIR-DN-1-A / -B, TEST-VRPAIR-SHARED-1-A / -B → the two linked codes of pair 1 (vr-pair-dn / vr-pair-shared)
 * An experiment id can follow, as upstream: TEST-VR-OFF-1-MY-EXPERIMENT.
 */
export function localRedeemVr(code: string): LocalRedeem | null {
  const c = code.toUpperCase();
  const solo = c.match(/^TEST-VR-(SUGGEST|QA|OFF)-(\d+)(?:-([A-Z0-9][A-Z0-9-]*))?$/);
  if (solo) return { sessionId: `local-${c.toLowerCase()}`, experimentId: solo[3]?.toLowerCase() ?? 'vr-pilot', condition: `vr-${solo[1].toLowerCase()}`, orderIndex: Number(solo[2]) - 1, checkpoint: null };
  const pair = c.match(/^TEST-VRPAIR-(DN|SHARED)-(\d+)-([AB])(?:-([A-Z0-9][A-Z0-9-]*))?$/);
  if (pair) {
    const kind = pair[1] === 'DN' ? 'dn' : 'shared';
    const pairId = `local-pair-${kind}-${pair[2]}`;
    return { sessionId: `local-${c.toLowerCase()}`, experimentId: pair[4]?.toLowerCase() ?? 'vr-pilot', condition: `vr-pair-${kind}`, orderIndex: Number(pair[2]) - 1, checkpoint: null, pairId, participantId: c };
  }
  return null;
}

type Cond = ExperimentDef['conditions'][string];
/** The VR part of a condition for StudyInfo.vr (undefined for desktop conditions, so desktop StudyInfo is unchanged). */
export function vrConditionInfo(cond: Cond): VrCondition | undefined {
  if (cond.platform !== 'vr') return undefined;
  const agentOn = cond.agent.mode !== 'off';
  return {
    platform: 'vr',
    voice: agentOn && (cond.voice ?? true),
    avatar: agentOn && (cond.avatar ?? true),
    point: agentOn && !!(cond.agent.features as { point?: boolean } | undefined)?.point,
    ...(cond.multiUser ? { multiUser: cond.multiUser } : {}),
  };
}

/** Refuse to start a session this build can't run: no headset for a VR condition, or an out-of-date study link. */
export async function checkVrStart(exp: ExperimentDef, cond: Cond): Promise<void> {
  if (exp.expectedUpstreamSha && BUILD.upstreamSha !== 'dev' && !BUILD.upstreamSha.startsWith(exp.expectedUpstreamSha) && !exp.expectedUpstreamSha.startsWith(BUILD.upstreamSha)) {
    throw new Error('This study link is out of date. Please contact the study team.');
  }
  if (cond.platform === 'vr' && !(await xrSupported())) throw new Error('This study session needs a VR headset. Open this link in the Meta Quest browser.');
}

/** Pair sessions: remember who we are so every event carries the pair id (SPEC-VR §11.2). */
export function startPairContext(r: { pairId?: string; participantId?: string }) {
  if (r.pairId && r.participantId) setPairContext({ pairId: r.pairId, participantId: r.participantId });
}

/** Extra session_start fields: the build stamp (SPEC-VR §17.4). */
export const sessionStamp = () => ({ upstreamSha: BUILD.upstreamSha, vrVersion: BUILD.vrVersion });
