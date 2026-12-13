import { expect, type Locator, type Page } from '@playwright/test';
import { test, setUp, tasks, addTask } from './helpers';

// The open task's ⋯ menu on a desktop (design A, E6Pp9odM): one plain list that opens below the
// ⋯ when it fits, else above, and keeps its size: Priority, Assign, Move to and More open beside
// it. Before, More grew it upwards past the window's top, where it got a scroll bar of its own.

const box = async (l: Locator) => (await l.boundingBox())!;

/** It's inside the window (8 px off its edges), shows all of itself, and the page doesn't scroll. */
async function fits(page: Page, l: Locator) {
  const b = await box(l);
  const { width, height } = page.viewportSize()!;
  expect(b.x).toBeGreaterThanOrEqual(7.5);
  expect(b.y).toBeGreaterThanOrEqual(7.5);
  expect(b.x + b.width).toBeLessThanOrEqual(width - 7.5);
  expect(b.y + b.height).toBeLessThanOrEqual(height - 7.5);
  const page_ = await page.evaluate(() => [
    document.documentElement.scrollHeight - innerHeight,
    document.documentElement.scrollWidth - innerWidth,
  ]);
  expect(page_).toEqual([0, 0]);
  return b;
}
const scrolls = (l: Locator) => l.evaluate((e) => e.scrollHeight > e.clientHeight + 1);

test(
  'the ⋯ menu opens where it fits, keeps its size and opens More beside it',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    // Open in place, as a card in the list: its ⋯ can be anywhere in the window.
    // Once: the panel's turn below switches it back and reloads.
    await ctx.addInitScript(() => {
      if (!sessionStorage.getItem('details-set'))
        localStorage.setItem('ensydo:task-details', '"inline"');
    });
    const a = await ctx.newPage();
    await setUp(a, `more-menu-${Date.now()}`);
    // (Added at the end: Task 12 first, so it stays at the top.)
    for (let i = 12; i >= 1; i--) await addTask(a, `Task ${i}`);
    await a.keyboard.press('Escape');

    const menu = a.getByTestId('more-menu');
    const open = async (title: string, panel = false) => {
      // The menu, then the card of the last time: gone before the next one opens.
      await a.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await a.keyboard.press('Escape');
      await expect(a.getByTestId('inline-detail')).toHaveCount(0);
      await tasks(a).getByTestId('task-title').getByText(title, { exact: true }).click();
      // The open card's (a new task's card may be open at the bottom too), or the side panel's.
      const more = (
        panel ? a.getByTestId('task-detail') : a.getByTestId('inline-detail')
      ).getByTestId('detail-more');
      await more.click();
      await expect(menu).toBeVisible();
      // Its zoom-in is over.
      await expect(async () => {
        const t = await menu.evaluate((e) => getComputedStyle(e).transform);
        expect(t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)').toBe(true);
      }).toPass();
      return {
        menu: await fits(a, menu),
        more: await box(a.locator('[data-testid=detail-more][aria-expanded=true]')),
      };
    };

    // A task near the top: below its ⋯, in one piece.
    const top = await open('Task 12');
    expect(top.menu.y).toBeGreaterThan(top.more.y + top.more.height - 1);
    expect(await scrolls(menu)).toBe(false);
    // One plain list, Delete last.
    await expect(menu.getByRole('menuitem').last()).toContainText('Delete task');

    // More opens beside it; the menu stays as it was.
    await menu.getByTestId('more-expand').click();
    const sub = a.locator('[data-slot=dropdown-menu-sub-content]');
    await expect(sub.getByTestId('detail-convert')).toBeVisible();
    const s = await fits(a, sub);
    // (Submenus overlap their menu by a few pixels, as everywhere in the app.)
    expect(s.x >= top.menu.x + top.menu.width - 8 || s.x + s.width <= top.menu.x + 8).toBe(true);
    expect(await box(menu)).toEqual(top.menu);

    // Near the bottom of a shorter window: above it, still in one piece.
    await a.setViewportSize({ width: 1280, height: 720 });
    const low = await open('Task 1');
    if (low.more.y + low.more.height + 4 + low.menu.height > 712)
      expect(low.menu.y + low.menu.height).toBeLessThan(low.more.y + 1);
    expect(await scrolls(menu)).toBe(false);

    // A narrow window: More flips to the menu's left, inside the window.
    await a.setViewportSize({ width: 820, height: 720 });
    const narrow = await open('Task 6');
    await menu.getByTestId('more-expand').click();
    await expect(sub.getByTestId('detail-convert')).toBeVisible();
    await fits(a, sub);
    expect(await box(menu)).toEqual(narrow.menu);

    // Room on neither side: capped at the window, scrolling inside, never the page.
    await a.setViewportSize({ width: 1280, height: 380 });
    await open('Task 9');
    expect(await scrolls(menu)).toBe(true);

    // In the side panel its ⋯ is at the bottom: above it, in one piece.
    await a.evaluate(() => {
      sessionStorage.setItem('details-set', '1');
      localStorage.setItem('ensydo:task-details', '"panel"');
    });
    await a.reload();
    await a.setViewportSize({ width: 1280, height: 900 });
    const panel = await open('Task 3', true);
    expect(panel.menu.y + panel.menu.height).toBeLessThan(panel.more.y + 1);
    expect(await scrolls(menu)).toBe(false);
    await ctx.close();
  },
);
