import { expect, type Browser } from '@playwright/test';
import { test, setUp, tasks } from './helpers';

// Completed subtasks follow the filter bar's Completed as completed tasks do (w09tM9XK: subtasks that are done are
// hidden unless the completed filter is enabled):
// hidden under their open parent while it's off, shown while it's on; the parent's count still
// counts them.

async function open(browser: Browser, layout: 'list' | 'board') {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-done-subtasks-${layout}-${Date.now()}`, async (s) => {
    const list = await s.list('Home', { layout, sections: ['Doing'], tasks: ['Clean up'] });
    const parent = list.tasks['Clean up'];
    await s.tasks(list, [
      { title: 'Kitchen', parent, completedAt: new Date().toISOString() },
      { title: 'Garage', parent },
    ]);
    s.open(list);
  });
  return { ctx, a, nested: a.getByTestId('subtasks').getByTestId('task-title') };
}

// @feature:tasks.subtasks
test('list: a done subtask is hidden while Completed is off, shown while it is on', async ({
  browser,
}) => {
  const { ctx, a, nested } = await open(browser, 'list');
  const chip = a.getByTestId('done-filter-chip');
  await expect(nested).toHaveText(['Garage']);
  await expect(a.getByTestId('subtask-count')).toHaveText('1/2');
  // The chip is there with only a done subtask in the list, and counts it.
  await expect(chip).toHaveText(/Completed\s*1/);

  // Completed in place, then in a section at the end: under its parent both times, after the
  // open ones.
  await chip.click();
  await expect(nested).toHaveText(['Garage', 'Kitchen']);
  await chip.click();
  await expect(chip).toHaveAttribute('data-mode', 'section');
  await expect(nested).toHaveText(['Garage', 'Kitchen']);
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await expect(nested).toHaveText(['Garage']);

  // Checked off with Completed off, the other one leaves too, as a task does.
  await tasks(a).filter({ hasText: 'Garage' }).getByRole('checkbox').click();
  await expect(nested).toHaveCount(0);
  await expect(a.getByTestId('subtask-count')).toHaveText('2/2');
  await chip.click();
  await expect(nested).toHaveCount(2);
  await ctx.close();
});

// @feature:tasks.subtasks
test('board: a done subtask shows under its card only while Completed is shown', async ({
  browser,
}) => {
  const { ctx, a, nested } = await open(browser, 'board');
  const chip = a.getByTestId('done-filter-chip');
  await expect(nested).toHaveText(['Garage']);
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(nested).toHaveText(['Garage', 'Kitchen']);
  await chip.click();
  await expect(nested).toHaveText(['Garage']);
  await ctx.close();
});
