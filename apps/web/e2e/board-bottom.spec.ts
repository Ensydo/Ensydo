import { expect, type Locator, type Page } from '@playwright/test';
import { test, clippedEdges, setUp, tasks } from './helpers';
import type { Seeder } from './seed';

/**
 * A desktop board's columns run down to the window's bottom (crtxoBjt), New task under each
 * column's cards (on hover with a mouse, always with touch), in sight below a long column, which
 * scrolls above it (ASjd9HR9: it was a + in the heading for a while); the board's sideways
 * scrollbar is a thin one over the columns' bottom edge, taking no height.
 */

const many = (section: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ title: `${section} ${i + 1}`, section }));

/** A board wider than the window, with a long column (Todo), a short one and an empty one */
const seed = async (s: Seeder) =>
  s.open(
    await s.list('Projects', {
      layout: 'board',
      sections: ['Todo', 'Doing', 'Empty', 'Review', 'Later', 'Someday'],
      tasks: [...many('Todo', 30), ...many('Doing', 3), ...many('Review', 4), 'Loose'],
    }),
  );

const column = (a: Page, name: string) =>
  a.getByTestId('column').filter({ has: a.getByTestId('section-name').getByText(name) });
const plus = (a: Page, name: string) => a.getByRole('button', { name: `Add a task to ${name}` });
const bottom = async (l: Locator) => {
  const b = (await l.boundingBox())!;
  return b.y + b.height;
};
const opacity = (l: Locator) => l.evaluate((el) => getComputedStyle(el).opacity);

// @feature:board.add-card
test('desktop board: New task under a column adds at its end, in sight below a long one; the thin scrollbar scrolls it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-board-bottom-${Date.now()}`, seed);
  await expect(tasks(a)).toHaveCount(38);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'mouse');
  const board = a.getByTestId('board');

  // New task under each column's cards, not in its heading.
  const doing = column(a, 'Doing');
  await expect(board.locator('[data-section-heading] [data-column-add]')).toHaveCount(0);
  await expect(plus(a, 'Doing')).toContainText('New task');
  expect((await plus(a, 'Doing').boundingBox())!.y).toBeGreaterThanOrEqual(
    await bottom(doing.getByTestId('task').last()),
  );

  // A long column scrolls above it: it stays in the window, under the cards in sight, as the
  // column scrolls.
  const todo = column(a, 'Todo');
  const scroller = todo.locator('[data-column-scroll]');
  const at = (await plus(a, 'Todo').boundingBox())!;
  expect(at.y + at.height).toBeLessThanOrEqual(800);
  expect(at.y).toBeGreaterThanOrEqual(await bottom(scroller));
  await scroller.evaluate((el) => (el.scrollTop = 300));
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect((await plus(a, 'Todo').boundingBox())!.y).toBe(at.y);
  await scroller.evaluate((el) => (el.scrollTop = 0));

  // Its scrollbar shows only while the pointer is over the column (sn41X0lJ), and its heading,
  // which drags the column, shows a hand to grab it (ASjd9HR9).
  /** Its scrollbar's thumb is drawn (its colour not see-through) */
  const bar = () =>
    scroller.evaluate(
      (el) => !/^(transparent|rgba\(\d+, \d+, \d+, 0\))/.test(getComputedStyle(el).scrollbarColor),
    );
  await a.mouse.move(640, 4);
  await expect.poll(bar).toBe(false);
  await todo.getByTestId('task-title').first().hover();
  await expect.poll(bar).toBe(true);
  const handle = todo.locator('[data-column-handle]');
  expect(await handle.evaluate((el) => getComputedStyle(el).cursor)).toBe('grab');

  // With a mouse: shown on the column under the pointer, always on an empty one.
  await a.mouse.move(640, 4);
  await expect.poll(() => opacity(plus(a, 'Doing'))).toBe('0');
  await expect.poll(() => opacity(plus(a, 'Empty'))).toBe('1');
  await doing.getByTestId('task-title').first().hover();
  await expect.poll(() => opacity(plus(a, 'Doing'))).toBe('1');

  // It opens the new card at the column's end, as the row did; the task lands there.
  await plus(a, 'Doing').click();
  // (The card floats over the board, its place held in the column: L2LOsbUH.)
  await expect(doing.getByTestId('new-task-place')).toHaveCount(1);
  const card = a.getByTestId('new-task-card');
  await expect(card.getByLabel('Title')).toBeFocused();
  // While it's written, the column's New task is hidden, not moved on below the card's place
  // (9cy4QWb8); the others stay.
  await expect(plus(a, 'Doing')).toBeHidden();
  await expect(plus(a, 'Empty')).toBeVisible();
  const last = (await doing.getByTestId('task-title').last().boundingBox())!;
  expect((await card.boundingBox())!.y).toBeGreaterThan(last.y);
  await card.getByLabel('Title').fill('Fresh');
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  await expect(doing.getByTestId('task-title')).toHaveText([
    'Doing 1',
    'Doing 2',
    'Doing 3',
    'Fresh',
  ]);
  await expect(plus(a, 'Doing')).toBeVisible();
  await a.keyboard.press('Escape');

  // The board's thin scrollbar, inside the window
  const thumb = a.getByTestId('board-scrollbar-thumb');
  const t = (await thumb.boundingBox())!;
  expect(t.y + t.height).toBeLessThanOrEqual(800);

  // Dragging its thumb scrolls the board sideways, as a native one does.
  await thumb.hover();
  await a.mouse.down();
  await a.mouse.move(t.x + t.width / 2 + 150, t.y + t.height / 2, { steps: 5 });
  await a.mouse.up();
  const scrolled = await board.evaluate((el) => el.scrollLeft);
  expect(scrolled).toBeGreaterThan(150);
  // (The thumb went along with the pointer.)
  await expect
    .poll(async () => Math.abs((await thumb.boundingBox())!.x - t.x - 150))
    .toBeLessThan(2);

  // Nothing at the columns' bottoms is cut off, with a + focused.
  await board.evaluate((el) => (el.scrollLeft = 0));
  await plus(a, 'Todo').focus();
  expect(await clippedEdges(a, 'main [data-testid=board]')).toEqual([]);
  await ctx.close();
});

// @feature:board.add-card
test('touch board on a desktop-sized screen: every column shows its New task', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-board-bottom-touch-${Date.now()}`, seed);
  // (setUp's clicks moved a mouse.)
  await a.reload();
  await expect(tasks(a)).toHaveCount(38);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  for (const name of ['Todo', 'Doing', 'Empty'])
    await expect.poll(() => opacity(plus(a, name))).toBe('1');
  await plus(a, 'Doing').tap();
  await expect(column(a, 'Doing').getByTestId('new-task-place')).toHaveCount(1);
  await expect(a.getByTestId('new-task-card').getByLabel('Title')).toBeFocused();
  await ctx.close();
});
