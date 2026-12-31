import { expect, type Page } from '@playwright/test';
import { test, setUp, localDay, now, openHistory, clippedEdges } from './helpers';

// Your week (bgP4IqRS): Archive's look back at the last seven days: what got done, and what has
// waited more than a week, moved or let go right there.

const PHONE = { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true };
const at = (date: string) => ({ date, time: null });
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(now().getTime() - days * DAY).toISOString();

const week = (page: Page) =>
  setUp(page, `e2e-week-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Water plants', completedAt: ago(0) },
      { title: 'Pay rent', completedAt: ago(2) },
      { title: 'Call Bob', completedAt: ago(2) },
      { title: 'Long ago', completedAt: ago(12) },
      { title: 'Not doing it', completedAt: ago(1), cancelled: true },
      { title: 'Renew the passport', deadline: at(localDay(-21)) },
      { title: 'Call the plumber', deadline: at(localDay(-9)) },
      { title: 'Late since yesterday', deadline: at(localDay(-1)) },
    ]);
    s.open('/today');
  });

for (const [name, opts] of [
  ['desktop', { viewport: { width: 1280, height: 800 } }],
  ['phone', PHONE],
] as const) {
  // @feature:history.week
  test(`${name}: what got done and what waits, moved and let go right there`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext(opts);
    const a = await ctx.newPage();
    await week(a);
    await openHistory(a, 'Your week');
    await expect(a).toHaveURL(/\/week$/);
    await expect(a.getByTestId('week-done')).toHaveText('3 things done');
    const rows = a.getByTestId('week-waiting-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Renew the passport');
    await expect(rows.nth(0)).toContainText('3 weeks');
    await expect(rows.nth(1)).toContainText('Call the plumber');
    await expect(rows.nth(1)).toContainText('9 days');
    expect(await clippedEdges(a, '[data-testid=week-view]')).toEqual([]);

    // Moved to tomorrow: it no longer waits, the keyboard goes on at the next one.
    await a.getByRole('button', { name: 'Move “Renew the passport”' }).click();
    await a.getByTestId('reschedule-tomorrow').click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first().getByRole('button').first()).toBeFocused();

    // Let go, and taken back.
    await a.getByRole('button', { name: 'Let go of “Call the plumber”' }).click();
    await expect(a.getByTestId('week-waiting-none')).toBeVisible();
    await a.getByRole('button', { name: 'Undo' }).last().click();
    await expect(rows).toHaveText([/Call the plumber/]);

    // Looking back counts nothing new.
    await expect(a.getByTestId('week-done')).toHaveText('3 things done');
    await ctx.close();
  });
}

// @feature:history.week
test('a week with nothing done says so calmly, and nothing waits', async ({ page }) => {
  await setUp(page, `e2e-week-none-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [{ title: 'Some day soon', deadline: at(localDay(2)) }]);
    s.open('/week');
  });
  await expect(page.getByTestId('week-done')).toBeVisible();
  await expect(page.getByTestId('week-days')).toHaveCount(0);
  await expect(page.getByTestId('week-waiting-none')).toBeVisible();
});
