/**
 * TandemVR fields in Tandem Studio's experiment editor (SPEC-VR §11.1). Kept here so the upstream editor gains two
 * one-line hooks only. Platform, voice, avatar, pointing and multi-user per condition; pairs and the expected
 * upstream commit per experiment.
 */
import type { ExperimentDef } from '../content';
import { Check, Field, Num, Select, Text } from '../studio/fields';

type Exp = ExperimentDef;
type Cond = Exp['conditions'][string];
type Up = (fn: (e: Exp) => void) => void;

export function VrExperimentFields({ d, up }: { d: Exp; up: Up }) {
  return (
    <>
      <Check label="VR: codes come in pairs (multi-user conditions)" value={!!d.pairs} onChange={(v) => up((e) => { e.pairs = v || undefined; })} />
      <Field label="Expected Tandem commit (optional)" hint="desktop-vs-VR studies: both sites must be built from this upstream commit; other builds refuse the link">
        <Text mono value={d.expectedUpstreamSha} onChange={(v) => up((e) => { e.expectedUpstreamSha = v.trim() || undefined; })} placeholder="git SHA" />
      </Field>
    </>
  );
}

export function VrConditionFields({ name, c, up }: { name: string; c: Cond; up: Up }) {
  const set = (fn: (c: Cond) => void) => up((e) => fn(e.conditions[name]));
  const vr = c.platform === 'vr';
  const agentOn = c.agent.mode !== 'off';
  return (
    <>
      <Field label="Platform"><Select value={c.platform ?? 'desktop'} onChange={(v) => set((x) => {
        if (v === 'vr') x.platform = 'vr';
        else { delete x.platform; delete x.voice; delete x.avatar; delete x.multiUser; if (x.agent.features) delete x.agent.features.point; }
      })} options={[{ value: 'desktop', label: 'Desktop (browser)' }, { value: 'vr', label: 'VR headset (Quest 3 / 3S)' }]} /></Field>
      {vr && (
        <div className="feat">
          {agentOn && <Check label="Voice: push-to-talk and spoken replies" value={c.voice !== false} onChange={(v) => set((x) => { x.voice = v; })} />}
          {agentOn && <Check label="Embodied AI avatar" value={c.avatar !== false} onChange={(v) => set((x) => { x.avatar = v; })} />}
          {agentOn && <Check label="Avatar points at things (point_at)" value={!!c.agent.features?.point} onChange={(v) => set((x) => { x.agent.features = { ...x.agent.features, point: v || undefined }; })} />}
          <Check label="Two participants in one session" value={!!c.multiUser} onChange={(v) => set((x) => { x.multiUser = v ? { control: 'shared' } : undefined; })} />
          {c.multiUser && (
            <>
              <Field label="Control"><Select value={c.multiUser.control} onChange={(v) => set((x) => { x.multiUser!.control = v; })}
                options={[{ value: 'shared', label: 'Shared: both edit, with locks' }, { value: 'driverNavigator', label: 'Driver / navigator: one edits, roles swap' }]} /></Field>
              {c.multiUser.control === 'driverNavigator' && (
                <Field label="Swap roles every (minutes)" hint="empty: only when the pair asks"><Num min={1} value={c.multiUser.autoSwapMinutes} onChange={(v) => set((x) => { x.multiUser!.autoSwapMinutes = v; })} /></Field>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
