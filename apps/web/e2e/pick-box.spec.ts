import { expect } from '@playwright/test';
import { holdToSelect, NOT_WARM, setUp, tasks, test, touchAgain } from './helpers';

/**
 * Phones (1FFmtIB2): once a task is selected, every row shows a round box at its right end that
 * selects or deselects it, besides tapping the row and swiping. No selection, no boxes.
 */
// @feature:tasks.selection
test('phone: once a task is selected, a round box on every row picks it', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-pick-box-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, ['Third', 'Second', 'First']);
  });
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  const row = (title: string) => tasks(a).filter({ hasText: title });
  const box = (title: string) => row(title).getByTestId('pick-box');
  const count = a.getByTestId('batch-bar').getByTestId('batch-count');

  await expect(tasks(a)).toHaveCount(3);
  await expect(a.getByTestId('pick-box')).toHaveCount(0);

  await holdToSelect(a, row('First').getByTestId('task-title'));
  await expect(count).toHaveText('1');
  for (const t of ['First', 'Second', 'Third']) await expect(box(t)).toBeVisible();
  await expect(box('First')).toHaveAttribute('aria-checked', 'true');
  await expect(box('Second')).toHaveAttribute('aria-checked', 'false');
  // At the row's right end, past its title
  const rowBox = (await row('Second').boundingBox())!;
  const pick = (await box('Second').boundingBox())!;
  expect(pick.x + pick.width).toBeGreaterThan(rowBox.x + rowBox.width - 24);

  // It adds a task, and takes one away; no task opens.
  await box('Second').tap();
  await expect(count).toHaveText('2');
  await expect(box('Second')).toHaveAttribute('aria-checked', 'true');
  await box('First').tap();
  await expect(count).toHaveText('1');
  await expect(box('First')).toHaveAttribute('aria-checked', 'false');
  await expect(a.locator(`[data-detail-title]${NOT_WARM}`)).toHaveCount(0);

  // The last one taken away: the selection is over, and the boxes go.
  await box('Second').tap();
  await expect(a.getByTestId('batch-bar')).toHaveCount(0);
  await expect(a.getByTestId('pick-box')).toHaveCount(0);
  await ctx.close();
});
