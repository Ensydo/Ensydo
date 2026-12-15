import { expect, type Page } from '@playwright/test';
import { test, reload, setUp, syncNow, syncStatus, workerRecoveryKey } from './helpers';

// Now and then the app asks for the recovery key (recovery-check.ts, iecX5ciS): two weeks after
// it was made, checked on the device; Not now asks again in a week.

const DAY = 24 * 60 * 60 * 1000;

/** The schedule as this device keeps it (the synced `tipsSeen`'s local copy) */
const seen = (page: Page) =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem('ensydo:tips-seen') ?? '{}') as Record<string, string>,
  );

/** A user whose recovery key the app first saw now, with the clock moved `days` on and reloaded */
async function later(page: Page, user: string, days: number) {
  const start = Date.now();
  await page.clock.install({ time: start });
  await setUp(page, user);
  await expect.poll(async () => (await seen(page))['recovery-since']).toBeTruthy();
  // On the server too: a reload before the settings record is written would start it again.
  await syncNow(page);
  await page.clock.setSystemTime(start + days * DAY);
  await reload(page);
  return start;
}

/**
 * Reloads and waits for the start's first pull and then a moment: the offer banners have had
 * their turn by then (GetStartedHost runs them once the first sync is done).
 */
async function restart(page: Page) {
  const pulled = page.waitForResponse((r) => r.url().includes('/api/sync/pull') && r.ok());
  await reload(page);
  await pulled;
  await expect(syncStatus(page)).toHaveAttribute('data-state', 'synced');
  await page.waitForTimeout(1000);
}

const banner = (page: Page) =>
  page.getByTestId('notice').filter({ hasText: 'Still have your recovery key?' });

// @feature:backup.recovery-key-check
test('asks for the recovery key after two weeks and checks it on the device', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await later(a, `e2e-rkcheck-${Date.now()}`, 15);

  await expect(banner(a)).toBeVisible();
  await banner(a).getByRole('button', { name: 'Check it' }).click();
  const dialog = a.getByTestId('recovery-check');
  const key = dialog.getByLabel('Recovery key', { exact: true });

  // Another key (well formed) isn't it, and nothing is recorded.
  await key.fill('ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789');
  await dialog.getByTestId('recovery-check-submit').click();
  await expect(dialog.getByRole('alert')).toHaveText(/not your recovery key/);
  expect((await seen(a))['recovery-checked']).toBeUndefined();

  await key.fill(await workerRecoveryKey());
  await dialog.getByTestId('recovery-check-submit').click();
  await expect(dialog).toBeHidden();
  await expect(a.getByTestId('undo-dock').getByText(/That.s your recovery key/)).toBeVisible();
  expect((await seen(a))['recovery-checks']).toBe('1');
  await syncNow(a);

  // Asked and answered: not again on the next start.
  await restart(a);
  await expect(banner(a)).toHaveCount(0);
  await ctx.close();
});

// @feature:backup.recovery-key-check
test('Not now asks again a week later', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  const start = await later(a, `e2e-rkcheck-later-${Date.now()}`, 15);

  await banner(a).getByTestId('recovery-check-later').click();
  await expect(banner(a)).toHaveCount(0);
  await expect.poll(async () => (await seen(a))['recovery-later']).toBeTruthy();
  await syncNow(a);

  await restart(a);
  await expect(banner(a)).toHaveCount(0);

  await a.clock.setSystemTime(start + 23 * DAY);
  await reload(a);
  await expect(banner(a)).toBeVisible();
  await ctx.close();
});
