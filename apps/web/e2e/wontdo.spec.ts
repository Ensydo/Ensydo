import { expect } from '@playwright/test';
import {
  addTask,
  fromMore,
  localDay,
  openHistory,
  setUp,
  tasks,
  test,
  toast,
  touchAgain,
} from './helpers';

// @feature:tasks.wont-do @feature:tasks.repeat-wont-do @feature:history.completed
test("won't do: from the menus, apart in Completed and History, a repeating one asks, reopened", async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-wontdo-${Date.now()}`, async (s) => s.open(await s.list('Errands')));
  for (const t of ['Renew the gym', 'Pay the bill', 'Plan a trip']) await addTask(a, t);
  await addTask(a, 'Water plants every day');
  await a.keyboard.press('Escape');

  // The row's menu: Won't do, and it leaves the open tasks.
  await tasks(a).filter({ hasText: 'Renew the gym' }).click({ button: 'right' });
  await a.getByTestId('task-menu').getByTestId('more-expand').click();
  await a.getByTestId('wontdo').click();
  await expect(toast(a, 'Won’t do')).toBeVisible();
  await expect(tasks(a).filter({ hasText: 'Renew the gym' })).toHaveCount(0);
  // Done the usual way.
  await tasks(a).filter({ hasText: 'Pay the bill' }).getByRole('checkbox').click();
  await expect(tasks(a).filter({ hasText: 'Pay the bill' })).toHaveCount(0);
  // From the open task's ⋯ menu.
  await tasks(a).filter({ hasText: 'Plan a trip' }).getByTestId('task-title').click();
  await fromMore(a, 'wontdo');
  await expect(tasks(a).filter({ hasText: 'Plan a trip' })).toHaveCount(0);

  // A repeating one asks: just this one moves it on and leaves a won't-do copy. (The open task's
  // ⋯ menu gone first: closing, it still held a More of its own; Q8IXQNSu.)
  await expect(a.getByTestId('more-menu')).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Water plants' }).click({ button: 'right' });
  await a.getByTestId('task-menu').getByTestId('more-expand').click();
  await a.getByTestId('wontdo').click();
  await a.getByTestId('wontdo-dialog').getByTestId('wontdo-once').click();
  await expect(toast(a, 'Won’t do. Next:')).toBeVisible();
  await expect(tasks(a).filter({ hasText: 'Water plants' })).toHaveCount(1);

  // Completed as a section: chips tell them apart and show one kind (its heading has no count
  // since 3KkysFsI).
  const chip = a.getByTestId('done-filter-chip');
  await chip.click();
  await chip.click();
  const section = a.getByTestId('completed-section');
  await expect(section.locator('h2')).toHaveText('Completed');
  const done = a.getByTestId('completed-list').getByTestId('task');
  await expect(done).toHaveCount(4);
  await section.getByTestId('completed-kinds').locator('[data-kind=wontdo]').click();
  await expect(done).toHaveCount(3);
  await expect(done.locator('[data-cancelled]')).toHaveCount(3);
  await section.getByTestId('completed-kinds').locator('[data-kind=done]').click();
  await expect(done).toHaveText([/Pay the bill/]);
  await section.getByTestId('completed-kinds').locator('[data-kind=all]').click();

  // Reopened from its checkbox: back among the open tasks, not won't do any more.
  await done.filter({ hasText: 'Renew the gym' }).getByRole('checkbox').click();
  const back = tasks(a).filter({ hasText: 'Renew the gym' });
  await expect(back).toHaveCount(1);
  await expect(back.locator('[data-cancelled]')).toHaveCount(0);

  // History: Completed holds the done one only, Won't do the others.
  await openHistory(a, 'Completed');
  const view = a.getByTestId('completed-view');
  await expect(view.getByTestId('task')).toHaveText([/Pay the bill/]);
  await a.getByRole('tab', { name: 'Won’t do' }).click();
  await expect(view.getByTestId('task')).toHaveCount(2);
  await expect(view.getByTestId('task').filter({ hasText: 'Plan a trip' })).toHaveCount(1);
  await ctx.close();
});

/** A repeating task to ask about: Won't do opens WontDoDialog (an AlertDialog, role=alertdialog). */
const waterPlants = {
  title: 'Water plants',
  start: { date: localDay(0), time: null },
  due: { date: localDay(0), time: null },
  repeat: { freq: 'daily' as const, interval: 1 },
};

// @feature:tasks.wont-do
test("won't do on a phone: the dialog's first tap answers it, with the card open in place (eCzIJd9X)", async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const a = await ctx.newPage();
  // In place, the app's own default on phones (e2e's defaults() opens a sheet).
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-wontdo-phone-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [waterPlants, 'Buy milk']);
  });
  await touchAgain(a);
  await tasks(a).filter({ hasText: 'Water plants' }).getByTestId('task-title').tap();
  await expect(a.getByTestId('inline-detail')).toBeVisible();
  await a.getByTestId('task-detail').getByTestId('detail-more').tap();
  await a.getByTestId('more-expand').waitFor();
  if (!(await a.getByTestId('wontdo').isVisible())) await a.getByTestId('more-expand').tap();
  await a.getByTestId('wontdo').tap();
  const dialog = a.getByTestId('wontdo-dialog');
  await expect(dialog).toBeVisible();
  // Before: the tap counted as one outside the card, which closed and ate its click.
  await dialog.getByTestId('wontdo-once').tap();
  await expect(toast(a, 'Won’t do. Next:')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.wont-do
test(
  'a confirm dialog on a phone stands as far from the left edge as from the right, inside the screen',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true, viewport: { width: 360, height: 800 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-confirm-edges-${Date.now()}`, async (s) => {
      await s.tasks(s.inbox, [waterPlants]);
    });
    await touchAgain(a);
    await tasks(a).filter({ hasText: 'Water plants' }).getByTestId('task-title').tap();
    await a.getByTestId('task-detail').getByTestId('detail-more').tap();
    await a.getByTestId('more-expand').waitFor();
    if (!(await a.getByTestId('wontdo').isVisible())) await a.getByTestId('more-expand').tap();
    await a.getByTestId('wontdo').tap();
    const dialog = a.getByTestId('wontdo-dialog');
    await expect(dialog).toBeVisible();
    // The phones, then a tablet and a computer, where it's a box in the middle.
    for (const width of [320, 360, 412, 768, 1280]) {
      await a.setViewportSize({ width, height: 800 });
      // Before: as wide as the screen, from the left inset on, so its right edge was cut off.
      await expect
        .poll(
          () =>
            dialog.evaluate((el) => {
              const { left, right } = el.getBoundingClientRect();
              const after = document.documentElement.clientWidth - right;
              return { even: Math.abs(left - after) < 1, inside: left > 0 && after > 0 };
            }),
          { message: `at ${width} px` },
        )
        .toEqual({ even: true, inside: true });
    }
    await ctx.close();
  },
);

// @feature:tasks.wont-do
test("won't do on a desktop: letter shortcuts don't reach the task behind the dialog (eCzIJd9X)", async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-wontdo-keys-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [waterPlants, 'Buy milk']);
  });
  const row = tasks(a).filter({ hasText: 'Water plants' });
  await row.getByTestId('task-title').click();
  await fromMore(a, 'wontdo');
  const dialog = a.getByTestId('wontdo-dialog');
  await expect(dialog).toBeVisible();
  // The keys go to the dialog (bits-ui focuses its content).
  await expect
    .poll(() => a.evaluate(() => !!document.activeElement?.closest('[data-testid=wontdo-dialog]')))
    .toBe(true);
  // Before: C completed the open task behind the dialog, 3 set its priority, D duplicated it.
  for (const key of ['c', '3', 'd']) await a.keyboard.press(key);
  await expect(dialog).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(tasks(a)).toHaveCount(2);
  await expect(row).toHaveCount(1);
  await expect(row.locator('[data-priority]')).toHaveCount(0);
  await ctx.close();
});
