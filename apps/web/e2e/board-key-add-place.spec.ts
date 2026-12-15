import { expect, type Page } from '@playwright/test';
import { setUp, settled, test } from './helpers';

// 8JcpedDy: T on a board scrolled sideways. A column is only as tall as its cards, so with the
// pointer below a short column's one card T missed the column and went to the header's +: the
// board's first column, scrolled out of sight, its card under the sidebar's edge at the window's
// bottom left. T anywhere down a column's width writes in that column; where no column is under
// the pointer, the first column in sight takes it.

/**
 * The list's sheet as drawn (the inset's ::before, redesign.css): a board scrolled sideways slides
 * under the sidebar, which folds to its strip, and the sheet runs on to it (once it has slid).
 */
async function sheetBox(a: Page) {
  const box = () =>
    a.evaluate(() => {
      const inset = document.querySelector<HTMLElement>('[data-slot=sidebar-inset]')!;
      const r = inset.getBoundingClientRect();
      const s = getComputedStyle(inset, '::before');
      const x = r.left + parseFloat(s.left);
      return { x, y: r.top, width: r.right - parseFloat(s.right) - x, height: r.height };
    });
  // (Still while it's measured twice, a frame apart)
  let last = await box();
  await expect
    .poll(async () => {
      const now = await box();
      const same = now.x === last.x && now.width === last.width;
      last = now;
      return same;
    })
    .toBe(true);
  return last;
}

async function board(a: Page) {
  await setUp(a, `e2e-board-key-add-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Projects', {
        layout: 'board',
        sections: ['Polish', 'Planning', 'Manual', 'Todo', 'Doing', 'Review'],
        tasks: [
          ...['Fix the hinge', 'Oil the door', 'Paint the gate'].map((title) => ({
            title,
            section: 'Polish',
          })),
          ...['Plan the week', 'Call the bank', 'Book flights', 'Renew passport'].map((title) => ({
            title,
            section: 'Planning',
          })),
          { title: 'Only one', section: 'Todo' },
          ...['Write the report', 'Send invoices'].map((title) => ({ title, section: 'Doing' })),
          ...['Review A', 'Review B', 'Review C', 'Review D'].map((title) => ({
            title,
            section: 'Review',
          })),
        ],
      }),
    ),
  );
  await settled(a);
  // (Scrolled to its last column: the first one is out of sight on the left.)
  await a.getByTestId('column').filter({ hasText: 'Review D' }).scrollIntoViewIfNeeded();
  await settled(a);
  const first = (await a.getByTestId('column').filter({ hasText: 'Fix the hinge' }).boundingBox())!;
  const sheet = await sheetBox(a);
  expect(first.x).toBeLessThan(sheet.x);
  return sheet;
}

async function newCard(a: Page) {
  await a.keyboard.press('t');
  const card = a.getByTestId('new-task-card');
  await expect(card.getByLabel('Title')).toBeFocused();
  await settled(a);
  return (await card.boundingBox())!;
}

// @feature:keys.new-task
test('desktop board: T writes in the column under the pointer, else in the first one in sight', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const a = await ctx.newPage();
  const sheet = await board(a);

  await test.step('desktop board: T below a short column’s card writes in that column', async () => {
    const todo = a.getByTestId('column').filter({ hasText: 'Only one' });
    const col = (await todo.boundingBox())!;
    // Down the board, well below the column's one card and its New task.
    await a.mouse.move(col.x + col.width / 2, col.y + col.height + 200);
    const card = await newCard(a);
    // In the column: across its width (give or take the card's edge round it).
    const now = (await todo.boundingBox())!;
    expect(card.x).toBeGreaterThan(now.x - 40);
    expect(card.x + card.width).toBeLessThan(now.x + now.width + 40);
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  });

  await test.step('desktop board: T with no column under the pointer writes in the first column in sight', async () => {
    // (Still scrolled to its last column after step one: the first one out of sight on the left.)
    const first = (await a
      .getByTestId('column')
      .filter({ hasText: 'Fix the hinge' })
      .boundingBox())!;
    expect(first.x).toBeLessThan((await sheetBox(a)).x);
    // Over the header, beside the list's name.
    await a.mouse.move(sheet.x + sheet.width / 2, sheet.y + 30);
    const scrolled = () => a.getByTestId('board').evaluate((b) => b.scrollLeft);
    const left = await scrolled();
    const card = await newCard(a);
    // Where you are: the board isn't scrolled back to its first column for it…
    expect(Math.abs((await scrolled()) - left)).toBeLessThan(2);
    // Wholly on the list's sheet as it's drawn now, not out of sight under the sidebar.
    const now = await sheetBox(a);
    expect(card.x).toBeGreaterThanOrEqual(now.x);
    expect(card.x + card.width).toBeLessThanOrEqual(now.x + now.width);
    expect(card.y + card.height).toBeLessThanOrEqual(now.y + now.height);
  });
  await ctx.close();
});
