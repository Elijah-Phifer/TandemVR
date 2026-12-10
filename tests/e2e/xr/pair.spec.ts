/** Two people in one cell (SPEC-VR §10), two pages of one browser over the BroadcastChannel transport: the guest's actions run on the host's sim, and the host's state reaches the guest. */
import { test, expect, type Page } from '@playwright/test';
import { app, clearStorage, resetMock, setBlocks } from '../helpers';
import { enterVr, frames, press, xr } from './helpers';

const vr = (page: Page, fn: string) => page.evaluate(`(async () => { const a = await window.__tandemXR.app(); ${fn} })()`);

test('pair session: guest grades and hand-guides through the host', async ({ browser }) => {
  test.setTimeout(480_000);
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 760 } });
  const host = await ctx.newPage(), guest = await ctx.newPage();
  await clearStorage(host);
  await resetMock();
  const hostErrors = await enterVr(host, '/?demo=factory-pick-one');
  const guestErrors = await enterVr(guest, '/?demo=factory-pick-one');
  // the guest hand-guides below: switch hand guiding on (off by default, as on a real cobot)
  await vr(guest, `a.prefs.guide = 'full'; return null;`);
  await vr(host, `await a.startPair(null); return null;`);
  const code = await vr(host, `return a.pair.ch.code;`) as string;
  expect(code).toMatch(/^[A-Z0-9]{5}$/);
  await vr(guest, `await a.startPair(${JSON.stringify(code)}); return null;`);
  await expect.poll(() => vr(host, `return a.pair.state?.members.length ?? 0;`), { timeout: 30_000 }).toBe(2);
  expect(await vr(guest, `return a.pair.isHost;`)).toBe(false);

  // the host's program reaches the guest
  await setBlocks(host, [{ home: true }, { move: 'place.approach' }, { move: 'bin.drop' }, { home: true }]);
  await expect.poll(() => app<number>(guest, `const s = T.useApp.getState(); return (s.workspaces[s.taskId]?.blocks?.blocks?.blocks ?? []).length;`), { timeout: 20_000 }).toBeGreaterThan(0);
  // the guest presses Grade: the host grades, and the result shows for both
  await app(host, `T.host.setSpeed(10); return null;`);
  await press(guest, 'task', 'task-grade');
  await expect.poll(() => app<boolean>(host, `const s = T.useApp.getState(); return !s.grading && s.runState === 'idle' && !!s.grades[s.taskId];`), { timeout: 150_000 }).toBe(true);
  await expect.poll(() => app<boolean>(guest, `const s = T.useApp.getState(); return !!s.grades[s.taskId];`), { timeout: 20_000 }).toBe(true);

  // the guest grabs its mirrored tool; the host's arm moves, and the guest's mirror follows
  const q0 = await app<number[]>(host, `return T.host.sim.rs(T.host.arm()).q.slice();`);
  const tcp = await app<number[]>(guest, `const m = T.host.sim.tcpWorld(T.host.arm()); return [m[12], m[13], m[14]];`);
  const at = await xr<number[]>(guest, 'toFloor', ...tcp);
  await xr(guest, 'hand', 'right', at[0], at[1], at[2]);
  await frames(guest, 4);
  await xr(guest, 'button', 'right', 'squeeze', 1);
  for (let i = 1; i <= 10; i++) { await xr(guest, 'hand', 'right', at[0], at[1] + 0.006 * i, at[2]); await frames(guest, 3); }
  await expect.poll(async () => { const q = await app<number[]>(host, `return T.host.sim.rs(T.host.arm()).q.slice();`); return q.some((v, i) => Math.abs(v - q0[i]) > 1e-3); }, { timeout: 20_000 }).toBe(true);
  await xr(guest, 'button', 'right', 'squeeze', 0);
  await frames(guest, 6);
  await expect.poll(async () => {
    const [h, g] = await Promise.all([app<number[]>(host, `return T.host.sim.rs(T.host.arm()).q;`), app<number[]>(guest, `return T.host.sim.rs(T.host.arm()).q;`)]);
    return h.every((v, i) => Math.abs(v - g[i]) < 1e-3);
  }, { timeout: 20_000 }).toBe(true);
  // presence: each sees the other
  await expect.poll(() => vr(host, `return a.pair.presence.size;`), { timeout: 10_000 }).toBe(1);
  expect(hostErrors).toEqual([]);
  expect(guestErrors).toEqual([]);
  await ctx.close();
});
