import { expect, type Page } from '@playwright/test';
import {
  account,
  addTask,
  appOpened,
  loginScreen,
  PASSWORD,
  settingsTab,
  setUp,
  signedInOnly,
  syncNow,
  tasks,
  test,
  unlock,
} from './helpers';

/** The left swipe's action as this device keeps it, which follows the account's settings */
const swipeLeft = (page: Page) => page.evaluate(() => localStorage.getItem('ensydo:swipe-left'));

// @feature:settings.swipe-actions
test('a new device with older choices of its own takes the account’s settings, and changes none of them elsewhere (AGvzrtMO)', async ({
  browser,
}) => {
  const user = `e2e-new-device-settings-${Date.now()}`;
  const ctxA = await browser.newContext();
  await ctxA.addInitScript(() => localStorage.setItem('ensydo:swipe-left', '"none"'));
  const a = await ctxA.newPage();
  await setUp(a, user);
  await syncNow(a);

  // Someone was here before: their choice is still in the browser.
  const ctxB = await browser.newContext();
  const b = await ctxB.newPage();
  await signedInOnly(b, user);
  await b.evaluate(() => localStorage.setItem('ensydo:swipe-left', '"complete"'));
  // The app opens before the server has answered, as on a slow connection.
  let answer = () => {};
  const shown = new Promise<void>((done) => (answer = done));
  await b.route('**/api/sync/pull**', async (route) => {
    await shown;
    await route.continue();
  });
  await b.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await b.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(b.getByTestId('first-sync')).toBeVisible();
  await expect(b.locator('html[data-saving]')).toHaveCount(0);
  answer();
  await appOpened(b);
  await syncNow(b);
  expect(await swipeLeft(b)).toBe('"none"');

  await syncNow(a);
  expect(await swipeLeft(a)).toBe('"none"');
  await ctxA.close();
  await ctxB.close();
});

/** Whether this device sends crash reports without asking, which follows the account's settings */
const alwaysReports = (page: Page) =>
  page.evaluate(() => localStorage.getItem('ensydo:always-reports') === 'true');

for (const left of ['logged out', 'whose session ended'])
  // @feature:account.logout
  // @feature:settings.swipe-actions
  test(`the next account in a browser gets none of the settings of the one ${left} (VpYYdP0k)`, async ({
    browser,
  }) => {
    const id = Date.now();
    const next = `e2e-next-account-${id}`;
    // The next one has an account already, on a device of their own, and never chose either.
    const ctxOwn = await browser.newContext();
    const own = await ctxOwn.newPage();
    await setUp(own, next);
    await syncNow(own);

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await setUp(page, `e2e-last-account-${id}`);
    await account(page, 'Settings');
    await settingsTab(page, 'Privacy & security');
    await page.locator('#always-reports').click();
    await expect(page.locator('#always-reports')).toBeChecked();
    await page.keyboard.press('Escape');
    // (Closed, and out of the address: a reload before that opens it again.)
    await expect(page.locator('#always-reports')).toHaveCount(0);
    await expect(page).not.toHaveURL(/settings/);
    // (Swipes are set on a touch screen; the device's choice goes to the account at a start.)
    await page.evaluate(() => localStorage.setItem('ensydo:swipe-left', '"none"'));
    await page.reload();
    await appOpened(page);
    await syncNow(page);
    expect([await swipeLeft(page), await alwaysReports(page)]).toEqual(['"none"', true]);

    if (left === 'logged out') await account(page, 'Log out');
    else {
      await page.goto('about:blank');
      await ctx.clearCookies();
      await page.goto('/');
    }
    await expect(loginScreen(page)).toBeVisible();

    await signedInOnly(page, next);
    await unlock(page);
    await syncNow(page);
    await expect(page.locator('html[data-saving]')).toHaveCount(0);
    await syncNow(page);
    expect([(await swipeLeft(page)) ?? '"select"', await alwaysReports(page)]).toEqual([
      '"select"',
      false,
    ]);

    // Nor did any of it go into their account: their own device says so.
    await syncNow(own);
    expect([(await swipeLeft(own)) ?? '"select"', await alwaysReports(own)]).toEqual([
      '"select"',
      false,
    ]);
    await account(own, 'Settings');
    await settingsTab(own, 'Privacy & security');
    await expect(own.locator('#always-reports')).not.toBeChecked();
    await ctx.close();
    await ctxOwn.close();
  });

// @feature:account.logout
// @feature:sync.local-tasks-choice
test('an account signed in to after a local profile gets its tasks when they’re added, not its settings (VpYYdP0k)', async ({
  browser,
}) => {
  const user = `e2e-after-local-${Date.now()}`;
  const ctxOwn = await browser.newContext();
  const own = await ctxOwn.newPage();
  await setUp(own, user);
  await syncNow(own);

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Get started' }).click();
  await addTask(page, 'Water the ferns');
  await page.evaluate(() => {
    localStorage.setItem('ensydo:swipe-left', '"none"');
    localStorage.setItem('ensydo:always-reports', 'true');
  });
  await page.reload();
  await expect(tasks(page).filter({ hasText: 'Water the ferns' })).toBeVisible();
  await account(page, 'Log out');
  await expect(page.getByTestId('start-go')).toHaveText('Continue');

  await signedInOnly(page, user);
  // (Not `unlock`: the question what becomes of the tasks here covers the app.)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await page.getByTestId('local-tasks-add').click();
  await expect(page.getByTestId('undo-dock')).toContainText('Added to your account');
  await syncNow(page);
  await expect(page.locator('html[data-saving]')).toHaveCount(0);
  await syncNow(page);
  await syncNow(own);
  await expect(tasks(own).filter({ hasText: 'Water the ferns' })).toBeVisible();
  for (const device of [page, own])
    expect([(await swipeLeft(device)) ?? '"select"', await alwaysReports(device)]).toEqual([
      '"select"',
      false,
    ]);
  await ctx.close();
  await ctxOwn.close();
});
