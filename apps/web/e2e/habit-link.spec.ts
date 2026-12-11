import { expect } from '@playwright/test';
import { createHabit } from '@ensydo/core';
import { test, setUp, localDay } from './helpers';

// A habit's reminder (a tapped notification, a reminder email's link) opens it where it lives.
test('a habit’s reminder opens it in its list, or in Habits when it is in none', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  let own = '';
  let inList = '';
  await setUp(a, `e2e-habit-link-${Date.now()}`, async (s) => {
    const work = await s.list('Work', { tasks: ['A task'] });
    inList = await createHabit(
      s.engine,
      { name: 'Water the plants', order: 'a1', startDate: localDay(-7) },
      work.id,
    );
    own = await createHabit(s.engine, { name: 'Read', order: 'a0', startDate: localDay(-7) });
    s.open('/today');
  });
  // What the service worker posts when a reminder notification is tapped.
  const tap = (id: string) =>
    a.evaluate(
      (taskId) =>
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent('message', { data: { type: 'focus', taskId } }),
        ),
      id,
    );
  const detail = a.getByTestId('habit-detail');

  await tap(inList);
  await expect(detail.getByTestId('habit-title')).toHaveText('Water the plants');
  await expect(a).toHaveURL(/\/l\/\w{8}$/);
  await expect(a.getByRole('heading', { name: 'Work' })).toBeVisible();

  await tap(own);
  await expect(detail.getByTestId('habit-title')).toHaveText('Read');
  await expect(a).toHaveURL(/\/routines$/);
  await ctx.close();
});

test('the Habits page says what it is under its title', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-habits-subtitle-${Date.now()}`);
  await a.getByTestId('tool-habits').click();
  await expect(a.getByTestId('habits-subtitle')).toHaveText('All your routines in one view');
  await ctx.close();
});
