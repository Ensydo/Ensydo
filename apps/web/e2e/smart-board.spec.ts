import { expect, type Browser, type Page } from '@playwright/test';
import { localDay, saved, setLayout, setUp, test, viewChoice, viewOptions } from './helpers';
import type { Seeder } from './seed';

// Sk7dTdLv: the smart views (Today, Upcoming, …) can be boards too, a column per group of
// their Group by.

const at = (date: string) => ({ date, time: null });

async function desktop(browser: Browser, name: string, seed: (s: Seeder) => Promise<void>) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `${name}-${Date.now()}`, seed);
  return { ctx, a };
}

const columns = (a: Page) => a.getByTestId('board').getByTestId('column');
/** Each column's heading, in order */
const headings = (a: Page) => columns(a).getByTestId('group').locator('span:first-of-type');
const column = (a: Page, name: string | RegExp) =>
  columns(a).filter({ has: a.getByTestId('group').filter({ hasText: name }) });

test('Today as a board: a column per list, Overdue first; L and B switch it back and forth', async ({
  browser,
}) => {
  const { ctx, a } = await desktop(browser, 'e2e-smart-board-today', async (s) => {
    await s.list('Work', {
      tasks: [
        { title: 'Send the invoice', start: at(localDay(0)) },
        { title: 'Review the budget', deadline: at(localDay(-2)) },
      ],
    });
    await s.list('Home', {
      tasks: [
        { title: 'Water the plants', start: at(localDay(0)) },
        { title: 'Pinned one', start: at(localDay(0)), pinnedAt: '2026-01-01T00:00:00.000Z' },
        { title: 'Cook dinner', start: at(localDay(0)), evening: true },
      ],
    });
    await s.tasks(s.inbox, [{ title: 'Tomorrow only', start: at(localDay(1)) }]);
    s.open('/today');
  });
  await expect(a.getByTestId('smart-view')).toBeVisible();
  await setLayout(a, 'Board');

  // Pinned first, Overdue next, a column per list, This Evening last (the user's 1A).
  await expect(headings(a)).toHaveText(['Pinned', 'Overdue', 'Work', 'Home', 'This Evening']);
  await expect(column(a, 'Pinned').getByTestId('task-title')).toHaveText(['Pinned one']);
  await expect(column(a, 'This Evening').getByTestId('task-title')).toHaveText(['Cook dinner']);
  await expect(column(a, 'Overdue').getByTestId('task-title')).toHaveText(['Review the budget']);
  await expect(column(a, 'Work').getByTestId('task-title')).toHaveText(['Send the invoice']);
  await expect(column(a, 'Home').getByTestId('task-title')).toHaveText(['Water the plants']);
  // The columns stand side by side.
  const [w, h] = await Promise.all([
    column(a, 'Work').boundingBox(),
    column(a, 'Home').boundingBox(),
  ]);
  expect(h!.x).toBeGreaterThanOrEqual(w!.x + w!.width);

  // A board offers no "None": its Group by is the columns, and the width slider is there.
  await viewOptions(a);
  await expect(a.getByTestId('view-column-width')).toHaveCount(1);
  await a.getByRole('combobox', { name: 'Group', exact: true }).click();
  await expect(a.getByRole('option')).toHaveText(['List', 'Date', 'Priority', 'Tag']);
  await a.keyboard.press('Escape');
  await expect(a.getByRole('listbox')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('view-options-menu')).toHaveCount(0);

  // Kept on this device: still a board after a reload, and only Today is.
  await a.reload();
  await expect(headings(a)).toHaveText(['Pinned', 'Overdue', 'Work', 'Home', 'This Evening']);
  await a.goto('/upcoming');
  await expect(a.getByTestId('smart-view')).toBeVisible();
  await expect(a.getByTestId('board')).toHaveCount(0);

  // L and B, as in a list.
  await a.goto('/today');
  await expect(a.getByTestId('board')).toBeVisible();
  await a.keyboard.press('l');
  await expect(a.getByTestId('board')).toHaveCount(0);
  await expect(a.getByTestId('smart-view')).toBeVisible();
  await a.keyboard.press('b');
  await expect(headings(a)).toHaveText(['Pinned', 'Overdue', 'Work', 'Home', 'This Evening']);
  await ctx.close();
});

test('Upcoming as a board: a column per day; a card dragged into another day takes its date', async ({
  browser,
}) => {
  const { ctx, a } = await desktop(browser, 'e2e-smart-board-upcoming', async (s) => {
    await s.tasks(s.inbox, [
      { title: 'In two days', start: at(localDay(2)) },
      { title: 'In four days', start: at(localDay(4)) },
    ]);
    s.open('/upcoming');
  });
  await expect(a.getByTestId('smart-view')).toBeVisible();
  await setLayout(a, 'Board');
  await expect(columns(a)).toHaveCount(2);
  const two = columns(a).nth(0);
  // (Found by its day: more columns come while a card is dragged.)
  const four = a.locator(`[data-testid=column][data-group-drop="${localDay(4)}"]`);
  await expect(two.getByTestId('task-title')).toHaveText(['In two days']);
  await expect(four.getByTestId('task-title')).toHaveText(['In four days']);

  const card = two.getByTestId('task').filter({ hasText: 'In two days' });
  const from = (await card.getByTestId('task-title').boundingBox())!;
  await a.mouse.move(from.x + 10, from.y + from.height / 2);
  await a.mouse.down();
  await a.mouse.move(from.x + 20, from.y + from.height / 2 + 10, { steps: 3 });
  // While it's dragged, the empty days between show as columns to drop into (the user's 2A).
  await expect(columns(a)).not.toHaveCount(2);
  expect(await columns(a).count()).toBeGreaterThan(2);
  const to = (await four.getByTestId('task').boundingBox())!;
  await a.mouse.move(to.x + to.width / 2, to.y + to.height + 8, { steps: 12 });
  await a.mouse.up();
  // Both on day four now: one column left, and stored so.
  await expect(columns(a)).toHaveCount(1);
  await expect(columns(a).getByTestId('task-title')).toHaveText(['In two days', 'In four days']);
  await saved(a);
  await a.reload();
  await expect(columns(a).getByTestId('task-title')).toHaveText(['In two days', 'In four days']);

  // Grouped by priority instead, its columns are priorities.
  await viewOptions(a);
  await viewChoice(a, 'Group', 'Priority');
  await a.keyboard.press('Escape');
  await expect(headings(a)).toHaveText(['No priority']);
  await ctx.close();
});

test('a new task from the header on a Today board: a card in the middle, the task in its column', async ({
  browser,
}) => {
  const { ctx, a } = await desktop(browser, 'e2e-smart-board-add', async (s) => {
    await s.tasks(s.inbox, [{ title: 'Today one', start: at(localDay(0)) }]);
    s.open('/today');
  });
  await expect(a.getByTestId('smart-view')).toBeVisible();
  await setLayout(a, 'Board');
  await expect(headings(a)).toHaveText(['Inbox']);

  await a.getByTestId('header-add').click();
  await a.getByTestId('header-add-task').click();
  const card = a.getByTestId('new-task-card');
  await expect(card.getByLabel('Title')).toBeFocused();
  // In the middle of the window, over the board.
  const box = (await card.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - 640)).toBeLessThan(160);
  await a.keyboard.type('Written on the board');
  await a.keyboard.press('Enter');
  // Today's: in the Inbox's column, the board still a board.
  await expect(column(a, 'Inbox').getByTestId('task-title')).toContainText([
    'Written on the board',
  ]);
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(a.getByTestId('board')).toBeVisible();
  await ctx.close();
});

test('a tag as a board: a column per list, its list layout still ungrouped; the Completed chip shows them in their columns', async ({
  browser,
}) => {
  const { ctx, a } = await desktop(browser, 'e2e-smart-board-tag', async (s) => {
    await s.list('Work', {
      tasks: [
        { title: 'Print the tickets', tags: ['errand'] },
        { title: 'Posted the letter', tags: ['errand'], completedAt: new Date().toISOString() },
      ],
    });
    await s.list('Home', { tasks: [{ title: 'Buy bulbs', tags: ['errand'] }] });
    s.open('/tag/errand');
  });
  await expect(a.getByTestId('smart-view')).toBeVisible();
  // Ungrouped in its list layout.
  await expect(a.getByTestId('smart-view').getByTestId('group')).toHaveCount(0);
  await setLayout(a, 'Board');
  await expect(headings(a)).toHaveText(['Work', 'Home']);

  // The Completed chip: its completed ones in their columns, and gone again.
  const chip = a.getByTestId('done-filter-chip');
  await chip.click();
  await expect(column(a, 'Work').getByTestId('task-title')).toContainText(['Posted the letter']);
  await chip.click();
  await expect(column(a, 'Work').getByTestId('task-title')).toHaveText(['Print the tickets']);

  // Another sort chosen on the board doesn't make its list layout grouped by list.
  await viewOptions(a);
  await viewChoice(a, 'Sort', 'Title');
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('view-options-menu')).toHaveCount(0);
  await a.keyboard.press('l');
  await expect(a.getByTestId('board')).toHaveCount(0);
  await expect(a.getByTestId('smart-view').getByTestId('task-title').first()).toBeVisible();
  await expect(a.getByTestId('smart-view').getByTestId('group')).toHaveCount(0);
  await ctx.close();
});

test('an empty Today as a board says so, and its New task writes one into a column', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await a.addInitScript(() =>
    localStorage.setItem(
      'ensydo:list-looks',
      JSON.stringify({ 'view:today': { layout: 'board' } }),
    ),
  );
  await setUp(a, `e2e-smart-board-empty-${Date.now()}`, async (s) => {
    s.open('/today');
  });
  await expect(a.getByTestId('empty-view')).toBeVisible();
  await expect(a.getByTestId('board')).toHaveCount(0);
  await a.getByTestId('empty-new-task').click();
  const card = a.getByTestId('new-task-card');
  await expect(card.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Call the bank');
  await a.keyboard.press('Enter');
  await expect(column(a, 'Inbox').getByTestId('task-title')).toHaveText(['Call the bank']);
  await expect(a.getByTestId('empty-view')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await ctx.close();
});

test("Upcoming's day columns show the day's whole name, the date beside it giving way", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  // A narrow board: the columns at their narrowest width.
  await a.addInitScript(() =>
    localStorage.setItem(
      'ensydo:list-looks',
      JSON.stringify({ 'view:upcoming': { layout: 'board', columnWidth: 200 } }),
    ),
  );
  await setUp(a, `e2e-smart-board-days-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Tomorrow one', start: at(localDay(1)) },
      { title: 'Later one', start: at(localDay(3)) },
    ]);
    s.open('/upcoming');
  });
  await expect(columns(a)).toHaveCount(2);
  await expect(headings(a).first()).toHaveText('Tomorrow');
  // Each day's name whole (not "Tomorr…"): its text fits its box.
  const cut = await a
    .getByTestId('board')
    .locator('[data-section-label]')
    .evaluateAll((els) =>
      els.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent),
    );
  expect(cut).toEqual([]);
  await ctx.close();
});
