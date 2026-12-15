import { expect } from '@playwright/test';
import { test, setUp, addTask, inNewList } from './helpers';

// @feature:keys.layout @feature:views.layout-switch
test('L and B show the list as a list or a board; typed in a field they are only letters', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-layout-keys-${Date.now()}`);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'mouse');
  await inNewList(a);
  await addTask(a, 'Alpha');
  const columns = a.locator('main').getByTestId('column');
  const blur = () => a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  await blur();
  await expect(columns).toHaveCount(0);
  await a.keyboard.press('b');
  await expect(columns.first()).toBeVisible();
  await a.keyboard.press('l');
  await expect(columns).toHaveCount(0);
  await expect(a.locator('main').getByTestId('task').filter({ hasText: 'Alpha' })).toBeVisible();

  // In a new task's title, as a list: "b" is a letter, the list stays a list.
  await a.keyboard.press('t');
  const title = a.getByTestId('new-task-card').getByLabel('Title');
  await expect(title).toBeFocused();
  await a.keyboard.type('blb');
  await expect(title).toHaveValue('blb');
  await expect(columns).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);

  // As a board: "l" in the filter field is a letter, the board stays.
  await blur();
  await a.keyboard.press('b');
  await expect(columns.first()).toBeVisible();
  await a.keyboard.press('f');
  const field = a.getByTestId('filter-input');
  await expect(field).toBeFocused();
  await a.keyboard.type('lal');
  await expect(field).toHaveValue('lal');
  await expect(columns.first()).toBeVisible();

  // The overview lists both.
  await a.keyboard.press('Escape');
  await blur();
  await a.keyboard.press('?');
  const overview = a.getByTestId('shortcuts');
  await expect(overview).toContainText('Show the list as a list');
  await expect(overview).toContainText('Show the list as a board');
  await ctx.close();
});
