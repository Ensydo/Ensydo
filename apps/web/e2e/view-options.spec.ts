import { expect, type Page } from '@playwright/test';
import { setUp, tasks, test, viewChoice, viewMore, viewOptions } from './helpers.js';

// View options, menu A (l5egLrdw): the essentials in order, the rest behind More, and the line at
// the bottom saying how a list stands against this device's defaults for lists.

const menu = (page: Page) => page.getByTestId('view-options-menu');
const footer = (page: Page) => page.getByTestId('view-defaults');
const width = (page: Page) => page.getByTestId('view-width');
const sort = (page: Page) => page.getByRole('combobox', { name: 'Sort', exact: true });
const group = (page: Page) => page.getByRole('combobox', { name: 'Group', exact: true });

// @feature:views.options
test('view options: essentials in order, More, and a list against your defaults', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  let other = '';
  let board = '';
  await setUp(a, `e2e-view-options-${Date.now()}`, async (s) => {
    other = (await s.list('Errands', { tasks: [{ title: 'Post office' }] })).path;
    board = (await s.list('Plans', { layout: 'board', sections: ['Todo'] })).path;
    s.open(await s.list('Groceries', { tasks: [{ title: 'Oat milk' }, { title: 'Bread' }] }));
  });
  await expect(tasks(a).first()).toBeVisible();

  await viewOptions(a);
  // Layout (with its keys), Tasks open (this device's: all lists), Sort, Group, Width, More
  await expect(menu(a).locator('h3')).toHaveText([
    'Layout',
    /^Tasks open\s*All lists$/,
    'Sort',
    'Group',
    'Width',
  ]);
  await expect(menu(a).getByRole('radio', { name: 'List', exact: true })).toHaveAttribute(
    'aria-keyshortcuts',
    'L',
  );
  await expect(menu(a).getByTestId('view-title-lines')).toHaveCount(0);
  await viewMore(a);
  await expect(menu(a).getByTestId('view-title-lines')).toBeVisible();
  await expect(menu(a).getByTestId('view-description')).toBeVisible();

  // A new list is as your defaults; each change is named, its direction once it isn't Manual
  await expect(footer(a)).toHaveText('Same as your defaults');
  await expect(a.getByTestId('view-order')).toHaveCount(0);
  await viewChoice(a, 'Sort', 'Title');
  await expect(a.getByTestId('view-order')).toBeVisible();
  await expect(footer(a)).toContainText('Changed: Sort');
  await width(a).getByRole('radio', { name: 'Wide' }).click();
  await expect(footer(a)).toContainText('Changed: Sort, Width');
  await expect(a.locator('[data-list-pane]')).toHaveAttribute('data-list-width', 'wide');

  // Use for new lists: these are the defaults now, and a list never changed follows them
  await a.getByTestId('view-use-for-new').click();
  await expect(footer(a)).toHaveText('Same as your defaults');
  await a.keyboard.press('Escape');
  await a.goto(other);
  await expect(tasks(a).filter({ hasText: 'Post office' })).toBeVisible();
  await viewOptions(a);
  await expect(sort(a)).toHaveText('Title');
  await expect(width(a).getByRole('radio', { name: 'Wide' })).toBeChecked();
  await expect(footer(a)).toHaveText('Same as your defaults');

  // Reset: a list's own choices give way to the defaults again
  await viewChoice(a, 'Group', 'Priority');
  await expect(footer(a)).toContainText('Changed: Group');
  await a.getByTestId('view-reset').click();
  await expect(footer(a)).toHaveText('Same as your defaults');
  await expect(group(a)).toHaveText('Section');
  await expect(sort(a)).toHaveText('Title');
  await a.keyboard.press('Escape');

  // Boards fill the window: no Width
  await a.goto(board);
  await expect(a.getByTestId('board')).toBeVisible();
  await viewOptions(a);
  await expect(menu(a).getByRole('radio', { name: 'Board', exact: true })).toBeChecked();
  await expect(width(a)).toHaveCount(0);
  await a.keyboard.press('Escape');

  // Not a list (Today): its own choices, no defaults line
  await a.goto('/today');
  await viewOptions(a);
  await expect(sort(a)).toBeVisible();
  await expect(footer(a)).toHaveCount(0);
  await ctx.close();
});
