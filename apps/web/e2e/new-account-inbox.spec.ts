import { expect, type Browser, type Page } from '@playwright/test';
import {
  addTask,
  afterSetup,
  appShown,
  login,
  PASSWORD,
  signedInOnly,
  syncNow,
  syncStatus,
  tasks,
  test,
} from './helpers';

/**
 * A new account's Inbox is made by the device that set the account up, as soon as the server has
 * answered that there's nothing yet (AGvzrtMO). Cut off before that answer, or after it with no other
 * device logging in meanwhile: one Inbox in the end on every device. (Two are still possible when
 * another device logs in between the answer and this one's push.)
 */

const inboxes = (page: Page) => page.getByRole('link', { name: 'Inbox', exact: true });

/** Signs up to the recovery key's last step; `Finish setup` is left to the test */
async function upToTheEnd(page: Page, user: string) {
  await login(page, user);
  const key = (await page.getByTestId('recovery-key').textContent())!.trim();
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(key);
}
const finish = (page: Page) => page.getByRole('button', { name: 'Finish setup' }).click();

/** Another device logs in and unlocks with the password */
async function secondDevice(browser: Browser, user: string) {
  const ctx = await browser.newContext();
  const b = await ctx.newPage();
  await signedInOnly(b, user);
  await b.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await b.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(appShown(b)).toHaveText(/Inbox/, { timeout: 15_000 });
  await synced(b);
  return b;
}
const synced = (page: Page) =>
  expect(syncStatus(page)).toHaveAttribute('data-state', 'synced', { timeout: 15_000 });

/** One Inbox on `page`, also once it has started again and done what follows a sync */
async function oneInbox(page: Page, titles: string[]) {
  await page.reload();
  await expect(appShown(page)).toHaveText(/Inbox/, { timeout: 15_000 });
  await syncNow(page);
  await expect(inboxes(page)).toHaveCount(1);
  for (const title of titles) await expect(tasks(page).filter({ hasText: title })).toHaveCount(1);
}

// @feature:account.sign-up
test('a new account has its Inbox before its first sync is through (AGvzrtMO)', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const user = `e2e-inbox-first-${Date.now()}`;
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await upToTheEnd(a, user);
  // What the first sync sends has no answer until the Inbox is there.
  let answer = () => {};
  const shown = new Promise<void>((done) => (answer = done));
  await a.route('**/api/sync/push', async (route) => {
    await shown;
    await route.continue();
  });
  await finish(a);
  await afterSetup(a);
  await expect(a.getByTestId('empty-list')).toBeVisible();
  await expect(inboxes(a)).toHaveCount(1);
  answer();
  await synced(a);
  await addTask(a, 'The first one');
  await oneInbox(a, ['The first one']);
  const b = await secondDevice(browser, user);
  await oneInbox(b, ['The first one']);
  await ctx.close();
  await b.context().close();
});

for (const closed of [false, true])
  test(`the connection gone right after setting up${closed ? ', the tab closed' : ''}, a second device meanwhile, then the first again: one Inbox (AGvzrtMO)`, async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const user = `e2e-inbox-cut-${closed}-${Date.now()}`;
    const ctx = await browser.newContext();
    let a = await ctx.newPage();
    await upToTheEnd(a, user);
    let tried = false;
    await a.route('**/api/sync/**', (route) => {
      tried = true;
      return route.abort('internetdisconnected');
    });
    await finish(a);
    await afterSetup(a);
    await expect.poll(() => tried).toBe(true);
    if (closed) await a.close();

    const b = await secondDevice(browser, user);
    await addTask(b, 'Written on the second');
    await syncNow(b);

    if (closed) {
      a = await ctx.newPage();
      await a.goto('/');
    } else {
      await a.unrouteAll();
      // Unless it has just tried again by itself: what it brings is checked below.
      await a
        .getByRole('button', { name: 'Try again' })
        .click({ timeout: 2000 })
        .catch(() => {});
    }
    await expect(tasks(a).filter({ hasText: 'Written on the second' })).toBeVisible({
      timeout: 15_000,
    });
    await addTask(a, 'Written on the first');
    await syncNow(a);
    for (const page of [a, b])
      await oneInbox(page, ['Written on the first', 'Written on the second']);
    await ctx.close();
    await b.context().close();
  });

test('the connection gone once the Inbox is there: opened again offline it still is, with its tasks (AGvzrtMO)', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const user = `e2e-inbox-offline-${Date.now()}`;
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await upToTheEnd(a, user);
  await a.route('**/api/sync/push', (route) => route.abort('internetdisconnected'));
  await finish(a);
  await afterSetup(a);
  await addTask(a, 'Written offline');
  await expect(a.locator('html[data-saving]')).toHaveCount(0);

  await a.route('**/api/**', (route) => route.abort('internetdisconnected'));
  await a.reload();
  await expect(tasks(a).filter({ hasText: 'Written offline' })).toBeVisible();
  await expect(inboxes(a)).toHaveCount(1);

  await a.unrouteAll();
  await syncNow(a);
  await oneInbox(a, ['Written offline']);
  const b = await secondDevice(browser, user);
  await oneInbox(b, ['Written offline']);
  await ctx.close();
  await b.context().close();
});

// @feature:sync.start
test('tasks from before the sign-up move in: one Inbox, on a second device too (AGvzrtMO)', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const user = `e2e-inbox-moved-${Date.now()}`;
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await a.goto('/');
  await a.getByRole('button', { name: 'Get started' }).click();
  await expect(a.getByTestId('list')).toHaveText([/Inbox/]);
  await addTask(a, 'From before');
  await a.getByTestId('sidebar-account').click();
  await a.getByTestId('menu-start-syncing').click();
  await a.getByTestId('sync-start-go').click();
  await expect(a.getByTestId('move-cancel')).toBeVisible();
  await signedInOnly(a, user);
  await a.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await a.getByRole('button', { name: 'Continue' }).click();
  // The tasks are in: the account's recovery key, last.
  await expect(a.getByTestId('recovery-key')).toBeVisible({ timeout: 30_000 });
  const key = (await a.getByTestId('recovery-key').textContent())!.trim();
  await a.getByTestId('rk-next').click();
  await a.getByLabel('Recovery key', { exact: true }).fill(key);
  await finish(a);
  await a.getByTestId('sync-done-back').click();
  await oneInbox(a, ['From before']);

  const b = await secondDevice(browser, user);
  await addTask(b, 'From the second');
  await syncNow(b);
  for (const page of [a, b]) await oneInbox(page, ['From before', 'From the second']);
  await ctx.close();
  await b.context().close();
});
