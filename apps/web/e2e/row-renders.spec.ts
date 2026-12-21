import { expect, type Page } from '@playwright/test';
import { localDay, settled, setUp, tasks, test } from './helpers';

/**
 * Phones: opening a task's card in place and closing it (Back) redraws that task's row, not every
 * row of the view (QxXEvNR6). Nothing was written, yet each row of Today got new props on the
 * close: its date labels and its dnd-kit sortable were worked out again, ~100 ms of the close at
 * load ~40 on the perf pass's profile (VRJNLnt6). Counted, not timed: the rows handed new props
 * (lib/render-count.ts, TaskRow).
 */

const TITLES = Array.from({ length: 30 }, (_, i) => `Errand ${i + 1}`);

async function open(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('ensydo:phone-details', '"inline"');
    (window as unknown as { __renderCounts: Record<string, number> }).__renderCounts = {};
  });
  const suffix = Math.random().toString(36).slice(2, 6);
  await setUp(page, `e2e-row-renders-${Date.now()}-${suffix}`, async (s) => {
    const list = await s.list('Errands', {
      tasks: TITLES.map((title, i) => ({
        title,
        // Today's rows (TaskRows), some started earlier, some with a deadline or a tag
        start: { date: localDay(-(i % 3)), time: null },
        ...(i % 4 === 1 ? { tags: ['home'] } : {}),
        ...(i % 3 ? {} : { deadline: { date: localDay(i), time: null } }),
      })),
    });
    await s.tasks(list, [{ title: 'Pick up', parent: list.tasks['Errand 2'] }]);
    s.open('/today');
  });
  await expect(tasks(page).filter({ hasText: 'Errand 5' })).toHaveCount(1);
  // Every row built: past the first screen they come in batches after it's painted
  // (data.firstRows), and on a busy runner the last batch came during the open and its 5 new rows
  // were counted as redrawn (fQ0FOJLl).
  await expect(tasks(page)).toHaveCount(TITLES.length);
  await settled(page);
}

/** Rows handed new props since the last call */
const redrawn = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __renderCounts: Record<string, number> };
    const n = w.__renderCounts.TaskRow ?? 0;
    w.__renderCounts = {};
    return n;
  });

test('phone: opening and closing a task’s card in place redraws only its row', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 412, height: 915 },
  });
  const page = await ctx.newPage();
  await open(page);
  const rows = await tasks(page).count();
  expect(rows).toBeGreaterThan(10);
  await redrawn(page);

  await tasks(page).filter({ hasText: 'Errand 5' }).getByTestId('task-title').tap();
  await expect(page.getByTestId('inline-detail')).toHaveCount(1);
  await settled(page);
  const opening = await redrawn(page);

  await page.goBack();
  await expect(page.getByTestId('inline-detail')).toHaveCount(0);
  await settled(page);
  const closing = await redrawn(page);

  // The opened task's own row only (it's selected, then not); every row of the view before.
  expect(opening).toBeLessThanOrEqual(1);
  expect(closing).toBeLessThanOrEqual(1);
  await ctx.close();
});
