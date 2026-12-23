import { expect } from '@playwright/test';
import { addTask, anotherDevice, localRecords, setUp, syncNow, tasks, test } from './helpers';

// @feature:sync.limits
test('a change the server refuses is said, the others sync, and it goes once the server takes it (bmqnyKKZ)', async ({
  page,
  browser,
}) => {
  const user = `e2e-refused-${Date.now()}`;
  await setUp(page, user, (s) => s.tasks(s.inbox, ['Refused']));
  const task = (title: string) => tasks(page).filter({ hasText: title });
  await expect(task('Refused')).toBeVisible();
  // (Its history has its title too.)
  const { id } = (await localRecords(page)).find(
    (r) => r.payload?.type === 'item' && r.payload.fields.title === 'Refused',
  )!;
  // The server's answer to a push with a record in it that it can't take (400).
  await page.route('**/api/sync/push', (route) =>
    route.request().postDataBuffer()?.includes(id)
      ? route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'invalid push' }),
        })
      : route.continue(),
  );
  await task('Refused').getByRole('checkbox').click();
  await syncNow(page);
  const notice = page.getByTestId('notice').filter({ hasText: "Some of your changes can't sync" });
  await expect(notice).toBeVisible();
  await addTask(page, 'Goes out');
  await expect(task('Goes out')).toBeVisible();
  await syncNow(page);

  const ctx = await browser.newContext();
  const other = await ctx.newPage();
  await anotherDevice(other, user);
  await expect(tasks(other).filter({ hasText: 'Goes out' })).toBeVisible();
  await expect(tasks(other).filter({ hasText: 'Refused' })).toBeVisible();

  // The server takes it now: a restart sends it again.
  await page.unrouteAll();
  await page.reload();
  await expect(notice).toHaveCount(0);
  await expect(tasks(other).filter({ hasText: 'Refused' })).toHaveCount(0);
  await ctx.close();
});
