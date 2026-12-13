import { expect, type Locator, type Page } from '@playwright/test';
import { setUp, tasks, test, withMotion } from './helpers';

/**
 * A task deleted at a board column's bottom, or a new-task card closed there, faded the card
 * above it out for a few frames (g0ZFKi4A): the column's bottom fade came on for a moment, from
 * what hung below its end while it went.
 */

const TITLES = ['Plan the week', 'Call the bank', 'Book flights', 'Water the plants'];

async function board(page: Page, user: string) {
  await setUp(page, `${user}-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        layout: 'board',
        sections: ['Doing'],
        tasks: TITLES.map((title) => ({ title, section: 'Doing' })),
      }),
    ),
  );
  const column = page.locator('[data-column-section]').filter({ hasText: 'Doing' });
  await expect(column.getByTestId('task-title')).toHaveText(TITLES);
  return column;
}

/** Nothing in the column moves any more (no running animation that ends) */
const still = (column: Locator) =>
  expect
    .poll(() =>
      column.evaluate(
        (el) =>
          el
            .getAnimations({ subtree: true })
            .filter(
              (a) =>
                a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity,
            ).length,
      ),
    )
    .toBe(0);

/** Whether the column's scroller had its bottom fade on, in any frame, until stopped */
async function watchFade(page: Page, id: string) {
  await page.evaluate((id) => {
    const w = window as unknown as { faded: number; stop: boolean };
    w.faded = 0;
    w.stop = false;
    const scroller = document.querySelector(
      `[data-column-section="${CSS.escape(id)}"] [data-column-scroll]`,
    )!;
    const step = () => {
      if (scroller.hasAttribute('data-fade-bottom')) w.faded++;
      if (!w.stop) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, id);
  return async () =>
    page.evaluate(() => {
      const w = window as unknown as { faded: number; stop: boolean };
      w.stop = true;
      return w.faded;
    });
}

test(
  "board: deleting a column's last card, or closing a new card there, fades nothing above it (g0ZFKi4A)",
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ ...withMotion, viewport: { width: 1400, height: 900 } });
    const a = await ctx.newPage();
    const column = await board(a, 'e2e-board-fade');
    const scroller = column.locator('[data-column-scroll]');
    await expect(scroller).not.toHaveAttribute('data-fade-bottom');
    const id = (await column.getAttribute('data-column-section'))!;
    await still(column);

    // Deleted at the bottom: the card above it never fades.
    let faded = await watchFade(a, id);
    await tasks(a).filter({ hasText: 'Water the plants' }).click({ button: 'right' });
    await a.getByRole('menuitem', { name: 'Delete' }).click();
    await expect(tasks(a).filter({ hasText: 'Water the plants' })).toHaveCount(0);
    await still(column);
    expect(await faded()).toBe(0);

    // A new card closed at the bottom, empty: the same.
    await column.hover();
    await a.getByRole('button', { name: 'Add a task to Doing' }).click();
    await expect(a.getByTestId('new-task-card').getByLabel('Title')).toBeFocused();
    await still(column);
    faded = await watchFade(a, id);
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('new-task-card')).toHaveCount(0);
    await still(column);
    expect(await faded()).toBe(0);
    await ctx.close();
  },
);
