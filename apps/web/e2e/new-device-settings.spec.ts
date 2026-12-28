import { expect, type Page } from '@playwright/test';
import { appOpened, PASSWORD, setUp, signedInOnly, syncNow, test } from './helpers';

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
