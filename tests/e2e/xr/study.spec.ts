/** VR study session (SPEC-VR §11): TEST-VR-SUGGEST-1, the required VR tour (planned failed grade, voice question), input tags in the log. */
import { test, expect } from '@playwright/test';
import { app, clearStorage, localLogs, resetMock, setBlocks } from '../helpers';
import { frames, press, xr } from './helpers';

test.use({ launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, permissions: ['microphone'] });

const tourStep = (page: import('@playwright/test').Page) => app<number>(page, `return T.useApp.getState().tour?.step ?? -1;`);
/**
 * Grade, and grade again if the run was stopped as RUNAWAY. In CI the software-rendered headset can starve the
 * program worker for over 3 s of real time right after the grade restarts the program (upstream's watchdog); a real
 * headset renders on its GPU. Any other failure still fails the test.
 */
async function gradeUntilStep(page: import('@playwright/test').Page, step: number) {
  const state = () => app<{ step: number; at: number; code: string; idle: boolean }>(page, `const s = T.useApp.getState(); const g = s.grades[s.taskId]; return { step: s.tour?.step ?? -1, at: g?.at ?? 0, code: g?.fault?.code ?? '', idle: !s.grading && s.runState === 'idle' };`);
  for (let i = 0; i < 3; i++) {
    const before = (await state()).at;
    await press(page, 'task', 'task-grade');
    // wait for the tour to move on, or for this grade to end in RUNAWAY
    await expect.poll(async () => { const st = await state(); return st.step === step || (st.idle && st.at > before && st.code === 'RUNAWAY'); }, { timeout: 150_000 }).toBe(true);
    if ((await state()).step === step) return;
  }
  expect(await tourStep(page)).toBe(step);
}
/** Press a tour button until the tour moves on (a press can land during the panel's first redraw). */
async function tourPress(page: import('@playwright/test').Page, hit: string, from: number) {
  for (let i = 0; i < 3 && (await tourStep(page)) === from; i++) {
    await press(page, 'tour', hit);
    await expect.poll(() => tourStep(page), { timeout: 5_000 }).not.toBe(from).catch(() => undefined);
  }
  expect(await tourStep(page)).not.toBe(from);
}

test('VR study: Enter VR card, VR tour with a voice question, logged input tags', async ({ page }) => {
  test.setTimeout(480_000); // the whole tour, with software WebGL in CI
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && /TandemVR|TypeError|ReferenceError/.test(m.text())) errors.push(m.text()); });
  await clearStorage(page);
  await resetMock();
  await page.goto('/?code=TEST-VR-SUGGEST-1&iwer');
  await expect(page.getByText('Study · TEST-VR-SUGGEST-1')).toBeVisible();
  await expect(page.locator('.tour-card')).toHaveCount(0); // the desktop tour overlay is replaced by the VR tour
  await page.getByTestId('vr-card-enter').click();
  await expect.poll(() => page.evaluate(async () => !!(await (window as unknown as { __tandemXR: { app(): Promise<unknown> } }).__tandemXR.app())), { timeout: 60_000 }).toBe(true);
  await expect(page.getByTestId('vr-card')).toHaveCount(0);
  // the first XR frames compile shaders (20 s+ with software WebGL in CI); the tour panel draws its buttons then
  await frames(page, 10);
  await app(page, `T.host.setSpeed(10); return null;`);
  expect(await app<string>(page, `return T.useApp.getState().taskId;`)).toBe('tour-practice');

  await expect.poll(() => tourStep(page)).toBe(0);
  await tourPress(page, 'tour-next', 0); // welcome
  await tourPress(page, 'tour-next', 1); // look around
  await expect.poll(() => tourStep(page)).toBe(2); // turn on hand guiding (off by default, as on a real cobot)
  await tourPress(page, 'tour-helper', 2);
  await expect.poll(() => tourStep(page)).toBe(3);
  // grab the tool, then teach with the other trigger while holding it
  const tcp = await app<number[]>(page, `const m = T.host.sim.tcpWorld(T.host.arm()); return [m[12], m[13], m[14]];`);
  const at = await xr<number[]>(page, 'toFloor', ...tcp);
  await xr(page, 'hand', 'right', at[0], at[1], at[2]);
  await frames(page, 4);
  await xr(page, 'button', 'right', 'squeeze', 1);
  for (let i = 1; i <= 6; i++) { await xr(page, 'hand', 'right', at[0], at[1] + 0.005 * i, at[2]); await frames(page, 2); }
  await expect.poll(() => tourStep(page)).toBe(4);
  await xr(page, 'button', 'left', 'trigger', 1); await frames(page, 4); await xr(page, 'button', 'left', 'trigger', 0);
  await expect.poll(() => tourStep(page)).toBe(5);
  await xr(page, 'button', 'right', 'squeeze', 0);
  await xr(page, 'hand', 'right', 0.25, 1.1, -0.2);
  await frames(page, 4);
  await setBlocks(page, [{ home: true }, { move: 'pick.approach' }]);
  await expect.poll(() => tourStep(page)).toBe(6);
  await press(page, 'task', 'task-run');
  await expect.poll(() => tourStep(page), { timeout: 90_000 }).toBe(7);
  await press(page, 'task', 'task-grade');
  await expect.poll(() => tourStep(page), { timeout: 90_000 }).toBe(8);
  await tourPress(page, 'tour-helper', 8);
  await expect.poll(() => tourStep(page)).toBe(9);
  await gradeUntilStep(page, 10);
  // push-to-talk: hold A, speak (fake mic), release; the mock transcribes "How do I teach a position?"
  await xr(page, 'button', 'right', 'a-button', 1);
  await page.waitForTimeout(1200);
  await xr(page, 'button', 'right', 'a-button', 0);
  await expect.poll(() => tourStep(page), { timeout: 90_000 }).toBe(11);
  await tourPress(page, 'tour-next', 11); // finish
  await expect.poll(() => app<string>(page, `return T.useApp.getState().taskId;`)).toBe('tut-jog-teach');
  expect(await app<boolean>(page, `return T.useApp.getState().tourDone;`)).toBe(true);

  await app(page, `await T.flushLogs?.(); return null;`);
  const logs = await localLogs(page, 'local-test-vr-suggest-1') as unknown as { type: string; input?: string; via?: string; vrPrompt?: string; data: Record<string, unknown> }[];
  const types = logs.map((e) => e.type);
  expect(types).toContain('vr_enter');
  expect(logs.find((e) => e.type === 'session_start')?.data).toMatchObject({ upstreamSha: expect.any(String), vrVersion: expect.any(String) });
  expect(logs.some((e) => e.type === 'tour_step' && e.data.vr === true)).toBe(true);
  expect(logs.some((e) => e.input === 'grab')).toBe(true);
  expect(logs.some((e) => e.input === 'pointer')).toBe(true);
  const ask = logs.find((e) => e.type === 'agent_user_msg' && e.via === 'voice');
  expect(ask?.vrPrompt).toBe('vr-1');
  // the answer was spoken through the proxy's speech endpoint
  const audio = (await (await fetch('http://localhost:8787/__requests')).json() as { audio?: string }[]).map((r) => r.audio).filter(Boolean);
  expect(audio).toEqual(expect.arrayContaining(['transcriptions', 'speech']));
  expect(errors).toEqual([]);
});
