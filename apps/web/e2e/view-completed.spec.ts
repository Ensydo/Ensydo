import { expect } from '@playwright/test';
import { test, setUp, tasks, localDay, now, openHidden } from './helpers';

// The views of tasks have the filter bar's Completed as a list has (oA7g6iFw: Today and most other views need a Completed filter like any other list): the same chip,
// going round hidden → in their places → in a Completed section at the end. Today's completed
// tasks are those of Today's done today; each view keeps its own choice.

const at = (date: string) => ({ date, time: null });

// @feature:views.completed-toggle @feature:history.completed
test('Today: a task completed today shows only while Completed is on; each view its own', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  const day = 24 * 60 * 60 * 1000;
  await setUp(a, `e2e-view-completed-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Water plants', deadline: at(localDay(0)) },
      { title: 'Pay rent', deadline: at(localDay(0)), completedAt: now().toISOString() },
      // Done on an earlier day: that day's, not today's.
      {
        title: 'Call Bob',
        deadline: at(localDay(-1)),
        completedAt: new Date(now().getTime() - day).toISOString(),
      },
      { title: 'Learn piano', someday: true, completedAt: now().toISOString() },
    ]);
    s.open('/today');
  });
  const chip = a.getByTestId('done-filter-chip');
  const titles = tasks(a).getByTestId('task-title');
  const section = a.getByTestId('completed-section');

  // Off: only the open one; the chip counts today's completed one.
  await expect(titles).toHaveText(['Water plants']);
  await expect(chip).toHaveText(/Completed\s*1/);
  await expect(chip).toHaveAttribute('aria-pressed', 'false');

  // In their places, among the open ones.
  await chip.click();
  await expect(chip).toHaveAttribute('data-mode', 'inline');
  await expect(titles).toHaveText(['Water plants', 'Pay rent']);
  await expect(section).toHaveCount(0);

  // In a Completed section at the end.
  await chip.click();
  await expect(chip).toHaveAttribute('data-mode', 'section');
  await expect(section.getByTestId('task-title')).toHaveText(['Pay rent']);

  // Off again: gone.
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await expect(titles).toHaveText(['Water plants']);

  // Someday has its own, off until chosen there; Today's choice stays Today's.
  await chip.click();
  await expect(titles).toHaveText(['Water plants', 'Pay rent']);
  await openHidden(a, 'someday');
  await expect(chip).toHaveText(/Completed\s*1/);
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await expect(titles).toHaveCount(0);
  await chip.click();
  await expect(titles).toHaveText(['Learn piano']);

  // Kept on this device.
  await a.reload();
  await expect(titles).toHaveText(['Learn piano']);
  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  await expect(chip).toHaveAttribute('data-mode', 'inline');
  await expect(titles).toHaveText(['Water plants', 'Pay rent']);
  await ctx.close();
});

// Anytime's Completed section was always there, folded; now it follows the chip as in a list.
// @feature:views.anytime @feature:views.completed-toggle
test('Anytime: its completed tasks show as the chip says, not before', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-anytime-completed-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      'Water plants',
      { title: 'Pay rent', completedAt: now().toISOString() },
    ]);
  });
  await openHidden(a, 'anytime');
  const chip = a.getByTestId('done-filter-chip');
  const section = a.getByTestId('completed-section');
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Water plants']);
  await expect(chip).toHaveText(/Completed\s*1/);
  await expect(section).toHaveCount(0);
  await chip.click();
  await chip.click();
  await expect(chip).toHaveAttribute('data-mode', 'section');
  await expect(section.getByTestId('task-title')).toHaveText(['Pay rent']);
  await ctx.close();
});
