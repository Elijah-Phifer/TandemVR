/** TandemVR in an emulated Quest 3 (IWER, SPEC-VR §16): enter VR, use panels with a controller ray, hand-guide and teach. */
import { test, expect } from '@playwright/test';
import { app, clearStorage, resetMock, setBlocks } from '../helpers';
import { enterVr, frames, press, xr } from './helpers';

// software WebGL in CI renders the emulated headset 2-3x slower than a desktop GPU
test.describe.configure({ timeout: 300_000 });

test('enter VR, grade from the task panel, leave VR', async ({ page }) => {
  await clearStorage(page);
  await resetMock();
  const errors = await enterVr(page, '/?demo=factory-pick-one');
  expect(await app<boolean>(page, `return true;`)).toBe(true);
  const panels = await page.evaluate(async () => (await (window as unknown as { __tandemXR: { app(): Promise<{ panels: { id: string }[] }> } }).__tandemXR.app()).panels.map((p) => p.id));
  expect(panels).toEqual(expect.arrayContaining(['task', 'pendant', 'blocks', 'chat', 'wrist']));
  await setBlocks(page, [{ home: true }, { move: 'place.approach' }, { move: 'bin.drop' }, { home: true }]);
  await app(page, `T.host.setSpeed(10); return null;`);
  await press(page, 'task', 'task-grade');
  await expect.poll(() => app<boolean>(page, `const s = T.useApp.getState(); return !s.grading && s.runState === 'idle' && !!s.grades[s.taskId];`), { timeout: 150_000 }).toBe(true);
  await page.evaluate(async () => { await (window as unknown as { __tandemXR: { device: { activeSession?: { end(): Promise<void> } } } }).__tandemXR.device.activeSession?.end(); });
  await expect.poll(() => page.evaluate(async () => !!(await (window as unknown as { __tandemXR: { app(): Promise<unknown> } }).__tandemXR.app()))).toBe(false);
  expect(errors).toEqual([]);
});

test('hand guiding is off until switched on from the pendant; then grab the tool, teach with the other trigger', async ({ page }) => {
  await clearStorage(page);
  const errors = await enterVr(page, '/?demo=tut-jog-teach');
  const tcp = await app<number[]>(page, `const m = T.host.sim.tcpWorld(T.host.arm()); return [m[12], m[13], m[14]];`);
  const q0 = await app<number[]>(page, `return T.host.sim.rs(T.host.arm()).q.slice();`);
  const at = await xr<number[]>(page, 'toFloor', ...tcp);
  // off by default (as on a real cobot): grabbing the tool does not move the arm
  await xr(page, 'hand', 'right', at[0], at[1], at[2]);
  await frames(page, 6);
  await xr(page, 'button', 'right', 'squeeze', 1);
  for (let i = 1; i <= 5; i++) { await xr(page, 'hand', 'right', at[0], at[1] + 0.006 * i, at[2]); await frames(page, 2); }
  await xr(page, 'button', 'right', 'squeeze', 0);
  await frames(page, 4);
  expect(await app<number[]>(page, `return T.host.sim.rs(T.host.arm()).q.slice();`)).toEqual(q0);
  // switch it on from the pendant's Jog screen
  await xr(page, 'hand', 'right', 0.25, 1.1, -0.2);
  await app(page, `T.useApp.getState().set({ pendantScreen: 'jog' }); return null;`);
  await frames(page, 6);
  await press(page, 'pendant', 'jog-guide-full');
  await xr(page, 'hand', 'right', at[0], at[1], at[2]);
  await frames(page, 6);
  await xr(page, 'button', 'right', 'squeeze', 1);
  await frames(page, 4);
  for (let i = 1; i <= 10; i++) { await xr(page, 'hand', 'right', at[0], at[1] + 0.006 * i, at[2] + 0.004 * i); await frames(page, 2); }
  const q1 = await app<number[]>(page, `return T.host.sim.rs(T.host.arm()).q.slice();`);
  expect(q1.some((v, i) => Math.abs(v - q0[i]) > 1e-3)).toBe(true);
  const before = await app<number>(page, `const s = T.useApp.getState(); return Object.keys(s.workspaces[s.taskId]?.targets ?? {}).length;`);
  await xr(page, 'button', 'left', 'trigger', 1);
  await frames(page, 4);
  await xr(page, 'button', 'left', 'trigger', 0);
  await frames(page, 4);
  await expect.poll(() => app<number>(page, `const s = T.useApp.getState(); return Object.keys(s.workspaces[s.taskId]?.targets ?? {}).length;`)).toBe(before + 1);
  await xr(page, 'button', 'right', 'squeeze', 0);
  await frames(page, 4);
  expect(errors).toEqual([]);
});

test('demo: start the guided tour from the VR menu, hear it, skip it, and get the task back', async ({ page }) => {
  await clearStorage(page);
  await resetMock();
  const errors = await enterVr(page, '/?demo=factory-pick-one');
  await page.evaluate(async () => { const a = await (window as unknown as { __tandemXR: { app(): Promise<{ wrist: { pinned: boolean } }> } }).__tandemXR.app(); a.wrist.pinned = true; });
  await frames(page, 6);
  await xr(page, 'hand', 'left', -0.3, 0.8, -0.2); // lower the pendant hand out of the way
  await frames(page, 4);
  const welcomeLine = page.waitForResponse((r) => /voice\/vr\/vrtour\.welcome\.mp3/.test(r.url()) && r.ok(), { timeout: 30_000 });
  await press(page, 'wrist', 'wr-tour');
  await expect.poll(() => app<string>(page, `const s = T.useApp.getState(); return s.tour?.vr ? s.taskId : '';`)).toBe('tour-practice');
  await expect.poll(() => page.evaluate(async () => (await (window as unknown as { __tandemXR: { app(): Promise<{ tour: { active: boolean } }> } }).__tandemXR.app()).tour.active)).toBe(true);
  // the guide reads the step aloud from its recording (public/voice/vr)
  await welcomeLine;
  await frames(page, 6);
  await press(page, 'tour', 'tour-skip');
  await expect.poll(() => app<string>(page, `const s = T.useApp.getState(); return s.tour ? 'tour' : s.taskId;`)).toBe('factory-pick-one');
  expect(errors).toEqual([]);
});
