import { expect } from '@playwright/test';
import { createHabit } from '@ensydo/kernel';
import { test, setUp, localDay, viewOptions } from './helpers';

test('Today’s Overdue group goes where View says: above the habits, or at the bottom', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-overdue-place-${Date.now()}`, async (s) => {
    await createHabit(s.engine, { name: 'Read', order: 'a0', startDate: localDay(-7) });
    await s.tasks(s.inbox, [
      { title: 'Pay rent', start: { date: localDay(-2), time: null } },
      { title: 'Plan the day', start: { date: localDay(0), time: null } },
    ]);
    s.open('/today');
  });
  const y = async (text: string) =>
    (await a.getByTestId('smart-view').getByText(text, { exact: true }).first().boundingBox())!.y;
  const order = async () => {
    const at = {
      habits: await y('Read'),
      overdue: await y('Pay rent'),
      today: await y('Plan the day'),
    };
    return (Object.keys(at) as (keyof typeof at)[]).sort((p, q) => at[p] - at[q]);
  };
  // As it was: the habits, then Overdue, then the day.
  await expect.poll(order).toEqual(['habits', 'overdue', 'today']);

  const choose = async (label: string) => {
    await viewOptions(a);
    await a.getByRole('combobox', { name: 'Overdue', exact: true }).click();
    await a.getByRole('option', { name: label }).click();
    await a.keyboard.press('Escape');
  };
  await choose('Top, above routines');
  await expect.poll(order).toEqual(['overdue', 'habits', 'today']);
  await choose('Bottom');
  await expect.poll(order).toEqual(['habits', 'today', 'overdue']);
  await choose('After routines');
  await expect.poll(order).toEqual(['habits', 'overdue', 'today']);
  await ctx.close();
});
