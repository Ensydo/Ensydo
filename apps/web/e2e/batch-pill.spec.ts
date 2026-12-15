import { expect, type Page } from '@playwright/test';
import {
  clippedEdges,
  holdToSelect,
  landed,
  layers,
  settled,
  setUp,
  tasks,
  test,
  toast,
  touchAgain,
} from './helpers';

/**
 * Phones (PMaHQbbZ): the pill is the action surface for what the screen is about. With tasks
 * selected, the bottom bar's pill turns into the batch bar (in the pill's own material) instead of
 * a second bar coming over it; clearing the selection turns it back. Desktops keep their own bar
 * (tasks.spec, "selecting several tasks").
 */

const nav = (a: Page) => a.getByTestId('nav-bar');
const bar = (a: Page) => a.getByTestId('batch-bar');

// @feature:tasks.batch-actions @feature:tasks.selection
test('phone: picking tasks turns the pill into the batch bar, and its actions work', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-batch-pill-${Date.now()}`, async (s) => {
    await s.list('Elsewhere');
    await s.tasks(s.inbox, ['Third', 'Second', 'First']);
  });
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  const cdp = await ctx.newCDPSession(a);
  /** A press on a row's title, `ms` long (long: picks it; short, while picking: toggles it) */
  const press = async (title: string, ms: number) => {
    const box = (await tasks(a)
      .filter({ hasText: title })
      .getByTestId('task-title')
      .boundingBox())!;
    const point = [{ x: box.x + 20, y: box.y + box.height / 2 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point });
    await a.waitForTimeout(ms);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const pickTwo = async () => {
    await holdToSelect(a, tasks(a).filter({ hasText: 'First' }).getByTestId('task-title'));
    await press('Second', 50);
    await expect(bar(a).getByTestId('batch-count')).toHaveText('2');
    // (The held row's drop lands first: a new drag can't start while it does.)
    await landed(a);
  };
  /** The pill's own buttons are there (and the batch bar isn't) */
  const pillBack = async () => {
    await expect(bar(a)).toHaveCount(0);
    await expect(nav(a).getByTestId('fab-add')).toBeVisible();
    for (const id of ['fab-slot-0', 'fab-slot-1', 'fab-go', 'fab-places'])
      await expect(nav(a).getByTestId(id)).toBeVisible();
    await expect(a.locator('nav[data-batch-bar]')).toHaveCount(0);
  };

  await pillBack();
  await pickTwo();
  // The pill became the bar: one bar, inside the pill, the pill's buttons gone; no second surface.
  await expect(bar(a)).toHaveCount(1);
  await expect(nav(a).getByTestId('batch-bar')).toBeVisible();
  await expect(nav(a).getByTestId('fab-add')).toBeHidden();
  for (const id of ['fab-slot-0', 'fab-slot-1', 'fab-go', 'fab-places'])
    await expect(nav(a).getByTestId(id)).toBeHidden();
  await settled(a);
  // The pill's surface (its material, edge and shadow) is what's around the bar's buttons, and the
  // bar draws no surface of its own.
  const surface = (await nav(a).locator('[data-nav-surface]').boundingBox())!;
  const own = (await bar(a).boundingBox())!;
  expect(own.x).toBeGreaterThanOrEqual(surface.x - 1);
  expect(own.x + own.width).toBeLessThanOrEqual(surface.x + surface.width + 1);
  expect(own.y).toBeGreaterThanOrEqual(surface.y - 1);
  expect(own.y + own.height).toBeLessThanOrEqual(surface.y + surface.height + 1);
  expect(surface.x).toBeGreaterThanOrEqual(0);
  expect(surface.x + surface.width).toBeLessThanOrEqual(390);
  expect(
    await bar(a).evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.backgroundImage, s.backgroundColor, s.boxShadow, s.borderTopWidth];
    }),
  ).toEqual(['none', 'rgba(0, 0, 0, 0)', 'none', '0px']);
  // In the pill's corners: fully round.
  const radius = await nav(a)
    .locator('[data-nav-surface]')
    .evaluate((el) => getComputedStyle(el).clipPath);
  expect(radius).toMatch(/round/);
  // The same phone actions as before: 44 px targets, nothing cut off.
  await expect(bar(a).getByRole('button')).toHaveCount(5);
  for (const button of await bar(a).getByRole('button').all()) {
    const box = (await button.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  expect(await clippedEdges(a, '[data-testid="nav-bar"]')).toEqual([]);
  if (process.env.BAR_SHOT) await a.screenshot({ path: process.env.BAR_SHOT });

  // A date for both.
  await bar(a).getByRole('button', { name: 'When' }).tap();
  await a
    .getByTestId('due-editor')
    .getByRole('button', { name: 'Tomorrow', exact: true })
    .first()
    .tap();
  for (const t of ['First', 'Second'])
    await expect(tasks(a).filter({ hasText: t }).getByTestId('due')).toHaveText('Tomorrow');
  await expect(tasks(a).filter({ hasText: 'Third' }).getByTestId('due')).toHaveCount(0);
  await expect(bar(a).getByTestId('batch-count')).toHaveText('2');

  // A tag for both.
  await bar(a).getByTestId('batch-tags').tap();
  const tagSheet = a.getByTestId('tag-sheet');
  await tagSheet.getByLabel('Add tag').fill('errand');
  await tagSheet.getByText('errand', { exact: true }).tap();
  for (const t of ['First', 'Second'])
    await expect(tasks(a).filter({ hasText: t }).getByTestId('task-tags')).toHaveAttribute(
      'aria-label',
      /\berrand\b/,
    );
  // (The sheet stays for more; Back closes only it.)
  await a.goBack();
  await expect(tagSheet).toHaveCount(0);
  await expect(
    tasks(a).filter({ hasText: 'Third' }).locator('[data-testid=task-tags][aria-label*="errand"]'),
  ).toHaveCount(0);
  await expect(bar(a).getByTestId('batch-count')).toHaveText('2');

  // Priority from ⋯.
  await bar(a).getByTestId('batch-more').tap();
  await a.getByTestId('batch-priority').tap();
  await a.getByRole('menuitem', { name: 'High' }).tap();
  for (const t of ['First', 'Second'])
    await expect(
      tasks(a).filter({ hasText: t }).getByRole('checkbox', { name: 'Mark as done' }),
    ).toHaveAttribute('data-priority', '3');

  // X: the selection goes, the pill comes back.
  await expect(bar(a).getByTestId('batch-count')).toHaveText('2');
  await bar(a).getByTestId('batch-clear').tap();
  await pillBack();
  await expect.poll(() => layers(a)).toBe(0);

  // Back lets go as well.
  await pickTwo();
  await expect.poll(() => layers(a)).toBe(1);
  await a.goBack();
  await pillBack();
  await expect.poll(() => layers(a)).toBe(0);

  // Done from ⋯, and Undo (it shows by itself now, the pill being the bar's again).
  await pickTwo();
  await bar(a).getByTestId('batch-more').tap();
  await a.getByRole('menuitem', { name: 'Mark as done' }).tap();
  await expect(tasks(a)).toHaveText(['Third']);
  await pillBack();
  await toast(a, '2 tasks done').getByRole('button', { name: 'Undo' }).tap();
  await expect(tasks(a)).toHaveCount(3);
  // (The rows come back moving: a hold on one starts no drag until they're still. Undo's ring
  // keeps turning, so not `settled`.)
  await expect
    .poll(() =>
      a.evaluate(
        () =>
          document
            .querySelector('main ul')!
            .getAnimations({ subtree: true })
            .filter((x) => x.playState === 'running').length,
      ),
    )
    .toBe(0);

  // Move to another list: they go, and so does the bar.
  await pickTwo();
  await bar(a).getByTestId('batch-move').tap();
  const sheet = a.getByTestId('batch-move-sheet');
  await sheet.getByText('Elsewhere').tap();
  await expect(sheet).toHaveCount(0);
  await expect(tasks(a)).toHaveText(['Third']);
  await pillBack();
  // The pill works again after all that: + opens a new task.
  await nav(a).getByTestId('fab-add').tap();
  await expect(a.getByTestId('new-task-card').or(a.getByTestId('new-task-sheet'))).toBeVisible();
  await ctx.close();
});
