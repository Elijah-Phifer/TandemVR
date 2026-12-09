import { expect, type Page } from '@playwright/test';

type XR = { __tandemXR: Record<string, (...a: unknown[]) => unknown> };
/** Call a method on window.__tandemXR (the IWER test API). */
export async function xr<T>(page: Page, method: string, ...args: unknown[]): Promise<T> {
  await page.waitForFunction(() => !!(window as unknown as Partial<XR>).__tandemXR);
  return page.evaluate(([m, a]) => (window as unknown as XR).__tandemXR[m as string](...(a as unknown[])), [method, args] as const) as Promise<T>;
}
export const frames = (page: Page, n = 6) => page.evaluate((n) => new Promise<void>((r) => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
/** Open the app with the emulated headset and enter VR. */
export async function enterVr(page: Page, url: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && /TandemVR|TypeError|ReferenceError/.test(m.text())) errors.push(m.text()); });
  await page.goto(url.includes('?') ? `${url}&iwer` : `${url}?iwer`);
  const btn = page.getByTestId('enter-vr');
  await expect(btn).toBeVisible();
  await btn.click();
  await expect.poll(() => page.evaluate(async () => !!(await (window as unknown as XR).__tandemXR.app())), { timeout: 60_000 }).toBe(true);
  await frames(page, 10);
  return errors;
}
/** Point the right controller at a panel widget and pull the trigger. */
export async function press(page: Page, panel: string, hit: string, hand: 'left' | 'right' = 'right') {
  try { await expect.poll(() => xr(page, 'widget', panel, hit).then((w) => !!w), { timeout: 30_000, message: `${panel}/${hit} visible` }).toBe(true); }
  catch (e) {
    const info = await page.evaluate(async (id) => { const a = await (window as unknown as { __tandemXR: { app(): Promise<{ panels: { id: string; group: { visible: boolean }; hits: { id: string }[] }[]; tour: { active: boolean; index: number } } | null> } }).__tandemXR.app(); const p = a?.panels.find((x) => x.id === id); return { inVr: !!a, visible: p?.group.visible, hits: p?.hits.map((h) => h.id), tour: a ? { active: a.tour.active, index: a.tour.index } : null, frameError: (a as unknown as { frameError?: string } | null)?.frameError?.slice(0, 600) }; }, panel);
    throw new Error(`${(e as Error).message}\n${JSON.stringify(info)}`, { cause: e });
  }
  const w = await xr<{ at: number[]; from: number[] }>(page, 'widget', panel, hit);
  await xr(page, 'aim', hand, w.from, w.at);
  await frames(page, 4);
  await xr(page, 'button', hand, 'trigger', 1);
  await frames(page, 4);
  await xr(page, 'button', hand, 'trigger', 0);
  await frames(page, 4);
}
