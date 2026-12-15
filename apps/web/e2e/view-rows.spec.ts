import { expect, type Page } from '@playwright/test';
import {
  addTask,
  clippedEdges,
  setLayout,
  setUp,
  settled,
  tasks,
  test,
  viewMore,
  viewOptions,
} from './helpers.js';

// The view options for rows and cards: title lines and the description below it (BazOQYvL).
const LONG =
  'A long title that goes on and on about what has to happen before the review next week, with the slides, the room, the catering and the people who have to be there, and then some more words so it takes five lines at least #work';
const shot = (page: Page, name: string) =>
  process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : undefined;

/** The title's height in lines, and whether its details still show inside the row. */
async function measure(page: Page) {
  await settled(page);
  const row = tasks(page).filter({ hasText: 'A long title' });
  const title = row.getByTestId('task-title');
  const lineHeight = await title.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
  const box = (await title.boundingBox())!;
  const tag = (await row.getByTestId('task-tags').boundingBox())!;
  const rowBox = (await row.boundingBox())!;
  expect(tag.y + tag.height).toBeLessThanOrEqual(rowBox.y + rowBox.height);
  return Math.round(box.height / lineHeight);
}

/** Adds a task: with N on desktop, from the add button's sheet on a phone. */
async function add(page: Page, title: string) {
  if (page.viewportSize()!.width >= 768) return addTask(page, title);
  await page.getByRole('button', { name: 'Add a task' }).click();
  const sheet = page.getByTestId('new-task-sheet');
  await sheet.getByLabel('Title').fill(title);
  await sheet.getByLabel('Title').press('Enter');
  await expect(tasks(page).filter({ hasText: title.slice(0, 20) })).toBeVisible();
  if (await sheet.isVisible()) await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
}

async function addDescribed(page: Page) {
  await add(page, 'Plan the review');
  await tasks(page).filter({ hasText: 'Plan the review' }).getByTestId('task-title').click();
  const detail = page.getByTestId('task-detail');
  await detail.getByRole('textbox', { name: 'Description' }).click();
  await page.keyboard.type('Call Anna first');
  await page.keyboard.press('Enter');
  await page.keyboard.type('then book the room');
  // Out of the field, then the task closes; a phone's sheet with Back.
  if (page.viewportSize()!.width < 768) await page.goBack();
  else {
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
  await expect(detail).toHaveCount(0);
}

const DESCRIPTION = 'Call Anna first · then book the room';

// @feature:views.options
test('title lines and description: list and board, kept per list', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-rows-${Date.now()}`, async (s) => s.open(await s.list('Review')));
  await add(a, LONG);
  await addDescribed(a);
  await add(a, 'Short one');

  // By default: 2 lines, the details right after the cut line's …; no description.
  expect(await measure(a)).toBe(2);
  await expect(a.getByTestId('task-description')).toHaveCount(0);
  await expect(
    tasks(a).filter({ hasText: 'Plan the review' }).getByTestId('notes-mark'),
  ).toBeVisible();
  // A short title isn't cut: its details stay after its last word.
  const short = tasks(a).filter({ hasText: 'Short one' }).locator('[data-title-area]');
  await expect(short).not.toHaveAttribute('data-clamped');

  await viewOptions(a);
  await viewMore(a);
  const menu = a.getByTestId('view-options-menu');
  await expect(menu.getByTestId('title-lines-2')).toHaveAttribute('aria-checked', 'true');
  await menu.getByTestId('title-lines-1').click();
  await menu.getByTestId('view-description').click();
  await shot(a, 'desktop-list-menu');
  expect(await measure(a)).toBe(1);
  const described = tasks(a).filter({ hasText: 'Plan the review' });
  await expect(described.getByTestId('task-description')).toHaveText(DESCRIPTION);
  await expect(described.getByTestId('notes-mark')).toHaveCount(0);

  await menu.getByTestId('title-lines-0').click();
  expect(await measure(a)).toBeGreaterThan(2);
  await menu.getByTestId('title-lines-3').click();
  expect(await measure(a)).toBe(3);
  await a.keyboard.press('Escape');
  expect(await clippedEdges(a, 'main')).toEqual([]);
  await shot(a, 'desktop-list');

  // The board's cards follow the same options, and they stay with the list.
  await setLayout(a, 'Board');
  await expect(
    tasks(a).filter({ hasText: 'Plan the review' }).getByTestId('task-description'),
  ).toHaveText(DESCRIPTION);
  expect(await measure(a)).toBe(3);
  await viewOptions(a);
  await viewMore(a);
  await a.getByTestId('view-options-menu').getByTestId('title-lines-2').click();
  expect(await measure(a)).toBe(2);
  await a.keyboard.press('Escape');
  await shot(a, 'desktop-board');
  await a.reload();
  await expect(
    tasks(a).filter({ hasText: 'Plan the review' }).getByTestId('task-description'),
  ).toHaveText(DESCRIPTION);
  expect(await measure(a)).toBe(2);
  await ctx.close();
});

// @feature:views.options
test('title lines and description on a phone', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-rows-phone-${Date.now()}`, async (s) => s.open(await s.list('Review')));
  await add(a, LONG);
  await addDescribed(a);
  expect(await measure(a)).toBe(2);

  await viewOptions(a);
  await viewMore(a);
  const sheet = a.getByTestId('view-sheet');
  await sheet.getByTestId('view-description').click();
  await expect(sheet.getByTestId('view-description')).toHaveAttribute('aria-checked', 'true');
  expect(await clippedEdges(a, '[data-testid=view-sheet]')).toEqual([]);
  await shot(a, 'phone-sheet');
  await a.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(
    tasks(a).filter({ hasText: 'Plan the review' }).getByTestId('task-description'),
  ).toHaveText(DESCRIPTION);
  expect(await clippedEdges(a, 'main')).toEqual([]);
  await shot(a, 'phone-list');

  await setLayout(a, 'Board');
  expect(await measure(a)).toBe(2);
  await expect(
    tasks(a).filter({ hasText: 'Plan the review' }).getByTestId('task-description'),
  ).toHaveText(DESCRIPTION);
  await shot(a, 'phone-board');
  await ctx.close();
});
