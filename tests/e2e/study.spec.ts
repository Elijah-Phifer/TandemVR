import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { app, clearStorage, finishTour, localLogs, openAgent, pendant, resetMock, runAndWait, setBlocks } from './helpers';

// Task 3 ("Fix the pour") starts with a buggy block program; this is it with both bugs fixed.
const STARTER = JSON.parse(readFileSync('content/tasks/kitchen-pour.json', 'utf8')).starter.steps as Record<string, unknown>[];
const POUR_FIXED = (() => {
  const s = structuredClone(STARTER);
  s.splice(4, 0, { gripper: 'close' });
  (s.find((x) => 'wait' in x) as { wait: number }).wait = 0.5;
  return s;
})();

test('study happy path: teach → fault → AI fix → pour → resume → finish, fully logged', async ({ page }) => {
  test.setTimeout(240_000); // longest flow: three tasks, several sim runs and a reload
  await clearStorage(page);
  await resetMock();
  await page.route('https://example.org/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Survey</h1>' }));

  await page.goto('/?code=TEST-SUGGEST-1');
  await expect(page.getByText('Study · TEST-SUGGEST-1')).toBeVisible();
  await expect(page.getByText('Task 1 of 3')).toBeVisible();
  // the interface tour is required (no skip) and untimed; task 1 restarts fresh afterwards
  const t0 = await app<number>(page, `return T.useApp.getState().timeLeftSec ?? -1;`);
  await finishTour(page, { expectRequired: true });
  expect(await app<boolean>(page, `return T.useApp.getState().tourDone;`)).toBe(true);
  expect(await app<number>(page, `return T.useApp.getState().timeLeftSec ?? -1;`)).toBe(t0);
  await openAgent(page);
  await expect(page.getByLabel('Model')).toHaveCount(0); // model is locked (no picker)
  await expect(page.locator('.panel-head .chip', { hasText: 'gpt-5-mini' })).toBeVisible();
  await page.getByRole('button', { name: 'Collapse AI partner' }).click();
  await expect(page.getByLabel('Message the AI partner')).toHaveCount(0);

  // ---- Task 1: jog, hand guide, teach P1 (on the pendant)
  await pendant(page, 'Jog');
  await page.getByRole('button', { name: 'J1 plus' }).click();
  await page.getByRole('button', { name: 'Hand guide' }).click();
  expect(await page.evaluate(() => (window as unknown as { __tandemGuide: (dx: number) => boolean }).__tandemGuide(50))).toBe(true);
  await page.getByRole('button', { name: 'Hand guide' }).click();
  // P1 has to be just above the part: bring the gripper over it, then teach
  await pendant(page, 'Positions');
  await page.locator('.target-row', { hasText: 'pick.approach' }).getByRole('button', { name: /Go to/ }).click();
  await page.waitForFunction(() => !(window as unknown as { __tandem: { host: { sim: { busy(): boolean } } } }).__tandem.host.sim.busy());
  await pendant(page, 'Jog');
  await page.getByRole('button', { name: 'Teach position' }).click();
  await pendant(page, 'Positions');
  await expect(page.locator('.target-row .name', { hasText: /^P1$/ })).toBeVisible();
  await pendant(page, 'Task');
  await expect(page.locator('.checklist li.pass')).toHaveCount(1);
  await page.getByRole('button', { name: /Next task/ }).click();

  // ---- Task 2: blocks with an unreachable move → protective stop → ask AI → accept → pass
  await expect(page.getByText('Task 2 of 3')).toBeVisible();
  await setBlocks(page, [{ home: true }, { moveOffset: 'place', dx: 900, dy: 0, dz: 0 }]);
  await runAndWait(page);
  await expect(page.getByText('PROTECTIVE STOP · UNREACHABLE')).toBeVisible();
  await page.getByRole('button', { name: 'Ask AI partner about this' }).click(); // opens the partner window
  const card = page.locator('.proposal');
  await expect(card).toContainText('Suggested blocks');
  await expect(card).toContainText('3/3 goals');
  await card.getByRole('button', { name: 'Accept' }).click();
  await expect(card).toContainText('Applied');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await runAndWait(page);
  await expect(page.getByText('TASK COMPLETE')).toBeVisible();
  await page.getByRole('button', { name: /Next task/ }).click();

  // ---- Task 3: fix a buggy block program; reload mid-task resumes with the program intact
  await expect(page.getByText('Task 3 of 3')).toBeVisible();
  await pendant(page, 'Program');
  const blocksJson = () => app<string>(page, `return JSON.stringify(T.useApp.getState().workspaces[T.useApp.getState().taskId].blocks ?? null);`);
  await expect.poll(blocksJson, { timeout: 20_000 }).toContain('pour.tilt'); // the starter is loaded…
  expect(await blocksJson()).not.toContain('gripper_close'); // …with its bug
  await setBlocks(page, POUR_FIXED);
  await expect.poll(blocksJson, { timeout: 20_000 }).toContain('gripper_close');
  await page.waitForTimeout(3600); // checkpoint interval
  await page.reload();
  await expect(page.getByText('Task 3 of 3')).toBeVisible();
  expect(await blocksJson()).toContain('gripper_close');
  await runAndWait(page);
  await expect(page.getByText('TASK COMPLETE')).toBeVisible();
  await page.locator('.success-card').getByRole('button', { name: /Finish/ }).click(); // the card's button (the top bar has one too)
  await page.waitForURL(/example\.org/);
  expect(page.url()).toContain('pid=TEST-SUGGEST-1');

  // ---- Logs: contiguous, complete, and token-free
  await page.goto('/?study=1');
  const logs = (await localLogs(page, 'local-test-suggest-1')).sort((a, b) => a.seq - b.seq);
  const seqs = logs.map((e) => e.seq);
  expect(seqs).toEqual(Array.from({ length: seqs.length }, (_, i) => i + 1));
  const types = logs.map((e) => e.type);
  const order = ['session_start', 'task_start', 'tour_start', 'tour_step', 'tour_end', 'task_start', 'handguide_start', 'handguide_end', 'target_teach', 'task_start', 'run_start', 'run_fault', 'agent_user_msg', 'agent_tool_call', 'agent_proposal', 'agent_proposal_decision', 'run_end', 'task_start', 'resume', 'session_end'];
  let from = 0;
  for (const t of order) { const i = types.indexOf(t, from); expect(i, `expected ${t} after index ${from}`).toBeGreaterThanOrEqual(0); from = i + 1; }
  expect(logs.some((e) => e.type === 'run_fault' && e.data.code === 'UNREACHABLE')).toBe(true);
  expect(logs.some((e) => e.type === 'agent_tool_call' && e.data.name === 'dry_run')).toBe(true);
  expect(logs.some((e) => e.type === 'agent_proposal_decision' && e.data.decision === 'accepted')).toBe(true);
  expect(logs.some((e) => e.type === 'run_end' && e.data.outcome === 'completed' && (e.data.predicates as { pass: boolean }[]).every((p) => p.pass))).toBe(true);
  expect(JSON.stringify(logs)).not.toMatch(/eyJ[\w-]{10,}\.[\w-]{10,}\./);
});
