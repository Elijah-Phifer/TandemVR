/**
 * TandemVR experiment fields (SPEC-VR §11.1), spread into the upstream experiment schema by a `// TandemVR:` hook.
 * Pure: zod only, so content loading, Studio and unit tests can use it.
 */
import { z } from 'zod';

export const MultiUserZ = z.object({ control: z.enum(['driverNavigator', 'shared']), autoSwapMinutes: z.number().positive().optional() });
/** Extra per-condition fields. All optional: a condition without them is a desktop condition, exactly as upstream. */
export const VR_CONDITION_FIELDS = {
  platform: z.enum(['desktop', 'vr']).optional(),
  /** VR only: push-to-talk and spoken replies (default: on when the agent is on). */
  voice: z.boolean().optional(),
  /** VR only: the embodied avatar is visible (default: on when the agent is on). */
  avatar: z.boolean().optional(),
  multiUser: MultiUserZ.optional(),
};
export const VR_EXPERIMENT_FIELDS = {
  /** Codes are generated and linked in pairs (SPEC-VR §10.1). */
  pairs: z.boolean().optional(),
  /** Desktop-vs-VR comparisons: the Tandem commit both sites must be built from (SPEC-VR §17.4). */
  expectedUpstreamSha: z.string().optional(),
};

interface CondLike { platform?: 'desktop' | 'vr'; taskSequence: string[]; multiUser?: unknown; voice?: boolean; avatar?: boolean }
interface ExpLike { id: string; pairs?: boolean; conditions: Record<string, CondLike> }
interface TaskLike { editor: 'blocks' | 'code'; sceneId: string }
/**
 * Rules zod can't see on its own because they need the task list: VR conditions use single-arm blocks tasks only
 * (SPEC-VR §2, §8.3), VR-only fields need platform "vr", and pair conditions need `pairs: true`.
 */
export function vrExperimentProblems(exp: ExpLike, tasks: Record<string, TaskLike | undefined>, isMultiArm: (t: TaskLike) => boolean): string[] {
  const errs: string[] = [];
  for (const [name, c] of Object.entries(exp.conditions)) {
    const vr = c.platform === 'vr';
    if (!vr) {
      for (const k of ['voice', 'avatar', 'multiUser'] as const) if (c[k] !== undefined) errs.push(`condition ${name}: "${k}" only applies to platform "vr" conditions`);
      continue;
    }
    for (const id of c.taskSequence) {
      const t = tasks[id];
      if (!t) continue;
      if (t.editor === 'code') errs.push(`condition ${name}: task ${id} is a code-editor task; VR conditions use blocks tasks only`);
      else if (isMultiArm(t)) errs.push(`condition ${name}: task ${id} is a multi-arm task; VR supports single-arm tasks only`);
    }
    if (c.multiUser && !exp.pairs) errs.push(`condition ${name}: multiUser needs "pairs": true on the experiment`);
  }
  return errs;
}
