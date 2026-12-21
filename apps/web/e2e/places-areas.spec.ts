import { expect } from '@playwright/test';
import { createArea, setPlacement } from '@ensydo/kernel';
import { allLists, setUp, test } from './helpers';

// Phones' Browse (the bar's card, the desktop's sidebar) lists the lists in their areas as the sidebar does
// (docs/decisions/areas-hold-lists-lists-don-t-nest.md): each area's heading, its lists
// under it; an area opens its page, its lists' tasks grouped by list.

// @feature:views.phone-bar
test('phone Browse: lists grouped under their areas; an area opens its page', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-places-areas-${Date.now()}`, async (s) => {
    // Areas Home and Work; in Home a list named Work too (an area and a list may share names).
    const home = await createArea(s.engine, { name: 'Home', order: 'a0' });
    const work = await createArea(s.engine, { name: 'Work', order: 'b0' });
    for (const [name, task, area] of [
      ['Chores', 'Vacuum', home],
      ['Garden', 'Mow', home],
      ['Work', 'Fix the desk', home],
      ['Q4', 'Report', work],
    ] as const) {
      const list = await s.list(name, { tasks: [task] });
      await setPlacement(s.engine, list.id, area);
    }
  });

  const box = await allLists(a);
  const areas = box.getByTestId('area-name');
  await expect(areas).toHaveText(['Home', 'Work']);
  // Each area's lists right under its heading, flush with it (qvCM9l7U), in order.
  const rows = box.getByTestId('areas').locator('[data-testid=area-name], [data-testid=list-name]');
  await expect(rows).toHaveText(['Home', 'Chores', 'Garden', 'Work', 'Work', 'Q4']);
  await expect(rows.nth(3)).toHaveAttribute('data-testid', 'list-name');
  await expect(rows.nth(4)).toHaveAttribute('data-testid', 'area-name');
  const left = async (row: ReturnType<typeof box.locator>) => (await row.boundingBox())!.x;
  expect(await left(box.getByTestId('list').filter({ hasText: 'Chores' }).getByRole('link'))).toBe(
    await left(areas.first()),
  );

  // The list named Work opens that list, not the area.
  await rows.nth(3).click();
  await expect(box).toHaveCount(0);
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Work');
  await expect(a.getByTestId('task').filter({ hasText: 'Fix the desk' })).toBeVisible();
  await expect(a.getByTestId('sublist-section')).toHaveCount(0);

  // The area Work opens its page: its lists' tasks, a section per list.
  await (await allLists(a)).getByTestId('area-name').filter({ hasText: 'Work' }).click();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Work');
  await expect(a.getByTestId('sublist-section')).toHaveText([/Q4/]);
  await expect(a.getByTestId('task').filter({ hasText: 'Report' })).toBeVisible();
  await expect(a.getByTestId('task').filter({ hasText: 'Fix the desk' })).toHaveCount(0);

  // Home's page: its three lists, in order.
  await (await allLists(a)).getByTestId('area-name').filter({ hasText: 'Home' }).click();
  await expect(a.getByTestId('sublist-section')).toHaveText([/Chores/, /Garden/, /Work/]);
  await ctx.close();
});
