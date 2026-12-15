import { expect, type Page } from '@playwright/test';
import { inNewList, reload, saved, settled, setUp, test } from './helpers';

// Sidebar lists by drag (xcSbqiuG): over another list's row it takes that list's place among
// its area's lists. Lists don't go inside lists (areas, docs/decisions 2026-11-10).

const top = (a: Page) =>
  a.locator('[data-sidebar=sidebar] [data-testid=area-lists] [data-testid=list]');
const row = (a: Page, name: string) =>
  a.locator('[data-sidebar=sidebar] [data-testid=list]').filter({ hasText: name }).first();

/** Drags list `name` to `at` (0 top, 1 bottom) across the row of `onto`, stopping there first. */
async function drag(a: Page, name: string, onto: string, at: number, hover?: () => Promise<void>) {
  const dimmed = a.locator('[data-sidebar=sidebar] [data-testid=list].opacity-40');
  // Right after a drop dnd-kit still settles and a press starts nothing yet: again until the
  // dragged row dims.
  await expect(async () => {
    await a.mouse.up();
    const from = (await row(a, name).boundingBox())!;
    await a.mouse.move(from.x + 30, from.y + from.height / 2);
    await a.mouse.down();
    await a.mouse.move(from.x + 30, from.y + from.height / 2 + 6, { steps: 3 });
    await expect(dimmed).toHaveCount(1, { timeout: 300 });
  }).toPass();
  const to = (await row(a, onto).boundingBox())!;
  await a.mouse.move(to.x + 30, to.y + to.height * at, { steps: 12 });
  await hover?.();
  await a.mouse.up();
}

// @feature:lists.reorder
test('sidebar: a list dragged over others reorders; dropped on a list’s middle it never goes inside', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-list-drag-${Date.now()}`);
  for (const name of ['Home', 'Chores', 'Work']) await inNewList(a, name);
  // The list editor's overlay gone, so the presses reach the sidebar.
  await expect(a.locator('[data-slot=dialog-overlay]')).toHaveCount(0);
  await expect(top(a)).toHaveText([/Home/, /Chores/, /Work/]);

  // Down past Chores' bottom edge: Home takes its place.
  await drag(a, 'Home', 'Chores', 0.9);
  await expect(top(a)).toHaveText([/Chores/, /Home/, /Work/]);

  // Held over the middle of Work and dropped there: nothing lights up to take it inside, and
  // the three stay side by side in the one area, with no area headings.
  await drag(a, 'Chores', 'Work', 0.5, async () => {
    await expect(row(a, 'Work').locator('[data-nest-target]')).toHaveCount(0);
  });
  await expect(top(a)).toHaveCount(3);
  await expect(a.locator('[data-sidebar=sidebar] [data-testid=area-lists]')).toHaveCount(1);
  await expect(a.locator('[data-sidebar=sidebar] [data-testid=area]')).toHaveCount(0);
  const names = async () => (await top(a).allTextContents()).map((t) => t.trim()).sort();
  expect(await names()).toEqual(['Chores', 'Home', 'Work']);

  // Back up past the first list's top edge: Work goes first. Kept after a reload. (Which one is
  // first is the middle drop's to say: Chores may have stayed where it was, bX2Xckz4.)
  // (Read once the drop has landed and is stored: dnd-kit still settles after it.)
  await saved(a);
  await settled(a);
  const first = (await top(a).first().textContent())!.trim();
  expect(first).not.toBe('Work');
  await drag(a, 'Work', first, 0.1);
  await expect(top(a).first()).toHaveText(/Work/);
  const order = (await top(a).allTextContents()).map((t) => t.trim());
  // (Once it's stored.)
  await reload(a);
  await expect(top(a)).toHaveText(order.map((n) => new RegExp(n)));
  await ctx.close();
});
