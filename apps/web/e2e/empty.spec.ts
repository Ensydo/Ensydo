import { expect } from '@playwright/test';
import { phoneView, settled, setUp, tasks, test } from './helpers';

/** Pictures for a review when SHOTS names a folder. */
const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

// @feature:lists.inbox @feature:onboarding.empty-states
test('empty Inbox and Today: no Add a task row, New task, all done', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-empty-today-${Date.now()}`);
  await expect(a.getByTestId('empty-list')).toContainText("What's up next?");
  await shot(a, 'desk-inbox');

  await test.step('empty Today: New task writes a task due today; checked off, Today is all done', async () => {
    await a.getByTestId('view').filter({ hasText: 'Today' }).click();
    const empty = a.getByTestId('empty-view');
    await expect(empty).toContainText('Nothing planned for today');
    await shot(a, 'desk-today');
    await empty.getByTestId('empty-new-task').click();
    const card = a.getByTestId('new-task-card');
    await card.getByLabel('Title').fill('Water the plants');
    await card.getByLabel('Title').press('Enter');
    await expect(tasks(a).filter({ hasText: 'Water the plants' })).toBeVisible();
    await expect(empty).toHaveCount(0);

    await tasks(a).filter({ hasText: 'Water the plants' }).getByRole('checkbox').click();
    await expect(a.getByTestId('empty-today-done')).toHaveText('All done for today');
    await shot(a, 'desk-today-done');
  });

  await test.step('an empty list has no Add a task row, with or without completed tasks (XOwptaez)', async () => {
    // (Today's task, done, is in the Inbox: completed ones don't count.)
    await a.getByTestId('list').filter({ hasText: 'Inbox' }).click();
    const row = a.locator('main [data-add-row]');
    await expect(a.getByTestId('empty-list')).toBeVisible();
    await expect(row).toHaveCount(0);

    await a.getByTestId('empty-new-task').click();
    const card = a.getByTestId('new-task-card');
    await card.getByLabel('Title').fill('Pour the slab');
    await card.getByLabel('Title').press('Enter');
    await a.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await expect(a.getByTestId('empty-list')).toHaveCount(0);
    await expect(row).toHaveCount(1);

    // Checked off: empty again (completed ones don't count), and the row goes with it.
    await tasks(a).filter({ hasText: 'Pour the slab' }).getByRole('checkbox').click();
    await expect(a.getByTestId('empty-list')).toBeVisible();
    await expect(row).toHaveCount(0);
    await shot(a, 'desk-empty-done');
  });
  await ctx.close();
});

// @feature:onboarding.empty-states
test('phone: empty Today has a thumb-sized New task', async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-empty-today-phone-${Date.now()}`);
  await shot(a, 'phone-inbox');
  await phoneView(a, 'Today');
  const add = a.getByTestId('empty-view').getByTestId('empty-new-task');
  await expect(add).toBeVisible();
  // Measured once the view stands (it came in scaled a little: 43.99998 px).
  await settled(a);
  expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await shot(a, 'phone-today');
  await add.click();
  await expect(a.getByTestId('new-task-sheet')).toBeVisible();
  await ctx.close();
});
