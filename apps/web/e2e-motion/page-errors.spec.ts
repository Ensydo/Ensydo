import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';

/**
 * The stage starts without errors in a fresh Playwright context, under vite dev (local
 * `pnpm motion:check`) as on the image (CI). Every motion spec fails on page errors; this one
 * names the cause when the service worker is it (tv3vYgFl: under vite dev it pulled in ~22 MB
 * of unbundled modules, which Chromium can't keep for an incognito context, and every local
 * scenario failed with "ServiceWorker cannot be started").
 */
test.use(PHONE);

test('the stage starts without page or service worker errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /service ?worker/i.test(m.text())) errors.push(m.text());
  });
  await openStage(page, 'phone-fab-drag');
  // Long enough for a registration to fail (2-5 s under vite dev) or to finish installing.
  const active = () =>
    page.evaluate(async () => !!(await navigator.serviceWorker?.getRegistration())?.active);
  await expect
    .poll(active, { timeout: 10_000 })
    .toBe(true)
    .catch(() => {});
  expect(errors).toEqual([]);
});
