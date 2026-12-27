import { expect, type Page } from '@playwright/test';
import { localDay, setUp, test, viewChoice, viewOptions } from './helpers';
import type { Seeder } from './seed';

// 6zRmgfRH, JYUtw1eS: by list, Today read as scattered; on a day the question is what matters most.

const today = { date: localDay(0), time: null };
const seed = (open: string) => async (s: Seeder) => {
  await s.tasks(s.inbox, [
    { title: 'Low one', start: today, priority: 1 },
    { title: 'Late one', deadline: { date: localDay(-2), time: null } },
  ]);
  await s.list('Home', { tasks: [{ title: 'Urgent one', start: today, priority: 3 }] });
  s.open(open);
};
const headings = (a: Page) => a.getByTestId('smart-view').locator('[data-section-heading]');
const titles = (a: Page) => a.getByTestId('smart-view').getByTestId('task-title');

// @feature:views.today-default
test('Today starts by date, the most important first, Overdue above; a grouping chosen stays', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-today-default-${Date.now()}`, seed('/today'));
  await expect(headings(a)).toHaveText([/Overdue/, /Today/]);
  await expect(titles(a)).toHaveText(['Late one', 'Urgent one', 'Low one']);

  // By list, chosen: kept over a reload, though it was the default before (JYUtw1eS).
  await viewOptions(a);
  await viewChoice(a, 'Group', 'List');
  await viewChoice(a, 'Sort', 'Date');
  await a.keyboard.press('Escape');
  await expect(headings(a)).toHaveText([/Overdue/, /Inbox/, /Home/]);
  await a.reload();
  await expect(headings(a)).toHaveText([/Overdue/, /Inbox/, /Home/]);
  await ctx.close();
});

// @feature:views.today-default
test('Today kept by list from before, never chosen (the old default, unmarked), starts by date', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  // What the app stored before: the whole default, chosen or not
  await ctx.addInitScript(() => {
    if (!localStorage.getItem('ensydo:view-config'))
      localStorage.setItem(
        'ensydo:view-config',
        JSON.stringify({ today: { group: 'list', sort: 'due', dir: 'asc' } }),
      );
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-today-old-default-${Date.now()}`, seed('/today'));
  await expect(headings(a)).toHaveText([/Overdue/, /Today/]);
  await expect(titles(a)).toHaveText(['Late one', 'Urgent one', 'Low one']);
  await ctx.close();
});
