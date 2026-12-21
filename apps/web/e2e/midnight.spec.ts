import { expect, type Page } from '@playwright/test';
import { createHabit } from '@ensydo/kernel';
import { test, setUp, shifted, tasks } from './helpers';

/**
 * A page left open overnight (lMMd0Ihe): what it shows and
 * writes for "today" moves on at midnight. Habit rows used to keep the day they were mounted (a
 * check-in after midnight went to yesterday), and the date menu's Today set yesterday's date.
 * Twice: with the page's timers running through midnight, and with them stalled (a hidden tab,
 * a frozen page, the phone app in the background) until the page comes back.
 */

const day = (d: Date) => d.toLocaleDateString('sv');

/**
 * The page comes back after its timers stalled (the paused clock): frozen and resumed, or hidden
 * and shown again. Headless Chromium neither hides a tab nor freezes a shown page (CDP's
 * Page.setWebLifecycleState fires nothing there), so the page is told as a browser would.
 */
async function comeBack(page: Page, how: 'frozen' | 'hidden') {
  await page.evaluate((how) => {
    if (how === 'frozen') {
      document.dispatchEvent(new Event('freeze'));
      document.dispatchEvent(new Event('resume'));
      return;
    }
    const state = (s: DocumentVisibilityState) =>
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
    state('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    state('visible');
    document.dispatchEvent(new Event('visibilitychange'));
  }, how);
}

for (const timers of ['running', 'frozen', 'hidden'] as const) {
  test(`a page open overnight (${timers === 'running' ? 'timers running' : `${timers}, then back`}): habits check in and Today picks the new day`, async ({
    browser,
  }) => {
    test.skip(shifted, 'pins its own clock');
    const ctx = await browser.newContext({ locale: 'en-US' });
    const a = await ctx.newPage();
    // Details beside the list, where they stay open overnight on a desktop.
    await a.addInitScript(() => localStorage.setItem('ensydo:task-details', '"panel"'));
    const evening = new Date();
    evening.setHours(23, 58, 0, 0);
    const morning = new Date(evening);
    morning.setDate(morning.getDate() + 1);
    morning.setHours(0, 1, 0, 0);
    const yesterday = day(evening);
    const today = day(morning);
    const week = new Date(evening);
    week.setDate(week.getDate() - 7);
    await a.clock.install({ time: evening });
    await setUp(a, `e2e-midnight-${timers}-${Date.now()}`, async (s) => {
      await s.tasks(s.inbox, [
        'Call the bank',
        { title: 'Pay rent', start: { date: yesterday, time: null } },
      ]);
      await createHabit(
        s.engine,
        { name: 'Meditate', order: 'a0', startDate: day(week) },
        s.inbox.id,
      );
      s.open(s.inbox);
    });
    const habit = a.getByTestId('list-habit').filter({ hasText: 'Meditate' });
    await expect(habit.getByTestId('habit-check')).not.toHaveAttribute('data-done', 'true');
    const rent = tasks(a).filter({ hasText: 'Pay rent' });
    await expect(rent.getByTestId('due')).toHaveText('Today');

    // In the evening: the bank's details open, its date menu and the search used once.
    await tasks(a).filter({ hasText: 'Call the bank' }).getByTestId('task-title').click();
    const detail = a.getByTestId('task-detail');
    const menu = a.getByTestId('due-editor');
    await detail.getByRole('button', { name: 'When', exact: true }).click();
    await expect(menu.getByTestId('pick-today')).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    const search = a.getByTestId('search-dialog');
    await a.getByTestId('sidebar-search').click();
    await expect(search).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(search).toBeHidden();

    if (timers === 'running') {
      await a.clock.runFor(3 * 60_000);
    } else {
      // No timer fires from here: the clock moves on while the page sleeps.
      await a.clock.pauseAt(new Date(evening.getTime() + 61_000));
      await a.clock.setSystemTime(morning);
      await comeBack(a, timers);
      await a.clock.resume();
    }
    await expect.poll(() => a.evaluate(() => new Date().toLocaleDateString('sv'))).toBe(today);

    // Soft from here: each of these went wrong on its own before.
    // The row's date says yesterday now, and the habit's check is today's (not done yet).
    await expect.soft(rent.getByTestId('due')).toHaveText('Yesterday');
    await expect(habit.getByTestId('habit-check')).not.toHaveAttribute('data-done', 'true');
    await habit.getByTestId('habit-check').click();
    await expect(habit.getByTestId('habit-check')).toHaveAttribute('data-done', 'true');

    // The date menu's Today is today.
    await detail.getByRole('button', { name: 'When', exact: true }).click();
    await menu.getByTestId('pick-today').click();
    await expect(menu).toBeHidden();
    const bank = tasks(a).filter({ hasText: 'Call the bank' });
    await expect.soft(bank.getByTestId('due')).toHaveText('Today');

    // Search says so too.
    await a.getByTestId('sidebar-search').click();
    await search.getByTestId('search-input').fill('rent');
    await expect.soft(search.getByTestId('search-task')).toContainText('Yesterday');
    await a.keyboard.press('Escape');

    // The check-in went to today, not yesterday.
    await habit.getByTestId('list-habit-name').click();
    const month = a.getByTestId('habit-detail').getByTestId('habit-month');
    await expect
      .soft(month.locator(`[data-date="${today}"]`))
      .toHaveAttribute('data-state', 'done');
    // Overnight into a new month (a run on 2026-11-30): yesterday is a month back.
    if (yesterday.slice(0, 7) !== today.slice(0, 7))
      await month.getByRole('button', { name: 'Previous month' }).click();
    await expect
      .soft(month.locator(`[data-date="${yesterday}"]`))
      .not.toHaveAttribute('data-state', 'done');
    await ctx.close();
  });
}
