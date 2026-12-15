import { expect } from '@playwright/test';
import { test, setUp, tasks, addTask, closeWhenPanel } from './helpers';

// @feature:tasks.duration
test('a timed task has a duration, set on the date menu’s Time page', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-duration-${Date.now()}`);
  const detail = a.getByTestId('task-detail');
  await addTask(a, 'Workshop');
  await tasks(a).filter({ hasText: 'Workshop' }).getByTestId('task-title').click();

  const menu = a.getByTestId('due-editor');
  const lengths = menu.getByRole('radiogroup', { name: 'Duration' });
  await detail.getByRole('button', { name: 'When', exact: true }).click();
  await menu.getByRole('button', { name: 'Today', exact: true }).click();
  await detail.getByRole('button', { name: 'When', exact: true }).click();
  // Without a time its lengths are days: a task over several days (vIohy5ee).
  await menu.getByRole('button', { name: /^Start time/ }).click();
  await expect(lengths.getByRole('radio', { name: '2 days', exact: true })).toBeVisible();
  await expect(lengths.getByRole('radio', { name: '1 h', exact: true })).toHaveCount(0);
  await menu.getByLabel('Type a time').fill('10:00');
  await menu.getByLabel('Type a time').press('Enter');
  await expect(menu.getByTestId('time-value')).toHaveText(/^10:00( AM)?$/);
  // (Typed, the page stays open, its wheels at the time)
  await closeWhenPanel(a);

  const pick = async (choice: string) => {
    await menu.getByRole('button', { name: /^Start time/ }).click();
    await lengths.getByRole('radio', { name: choice, exact: true }).click();
    await closeWhenPanel(a);
  };
  await pick('1 h');
  // The Time chip shows it with the time.
  await expect(menu.getByTestId('time-value')).toHaveText(/^10:00( AM)? · 1 h$/);
  await menu.getByTestId('when-done').click();
  await expect(menu).toBeHidden();

  // Reopened, it is still there and checked; change it.
  await detail.getByRole('button', { name: 'When', exact: true }).click();
  await expect(menu.getByTestId('time-value')).toHaveText(/^10:00( AM)? · 1 h$/);
  await menu.getByRole('button', { name: /^Start time/ }).click();
  await expect(lengths.getByRole('radio', { name: '1 h', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await closeWhenPanel(a);
  await pick('45 min');
  await expect(menu.getByTestId('time-value')).toHaveText(/^10:00( AM)? · 45 min$/);
  await pick('None');
  await expect(menu.getByTestId('time-value')).toHaveText(/^10:00( AM)?$/);

  // Without the time, the hours' lengths go away; days are left.
  await menu.getByRole('button', { name: /^Start time/ }).click();
  await menu.getByRole('radio', { name: 'All day', exact: true }).click();
  await expect(menu.getByTestId('time-value')).toHaveText('Start time');
  await menu.getByRole('button', { name: /^Start time/ }).click();
  await expect(lengths.getByRole('radio', { name: '1 h', exact: true })).toHaveCount(0);
  await expect(lengths.getByRole('radio', { name: '2 days', exact: true })).toBeVisible();
});
