import { expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import {
  account,
  anotherDevice,
  appOpened,
  login,
  loginScreen,
  setUp,
  tasks,
  test,
} from './helpers';

/** The page's requests to `url` wait from when they come in (`asked`) until `go` */
async function held(page: Page, url: string) {
  let go!: () => void;
  let ask!: () => void;
  const going = new Promise<void>((r) => (go = r));
  const asked = new Promise<void>((r) => (ask = r));
  const wait = async (route: Route) => {
    ask();
    await going;
    await route.continue().catch(() => {});
  };
  await page.route(url, wait);
  // (Off again then: a page with a route loads without the browser's cache, slowly.)
  return { asked, go: () => page.unroute(url, wait).then(go) };
}

/** Signed in with one task, in two tabs */
async function twoTabs(ctx: BrowserContext, user: string) {
  const a = await ctx.newPage();
  await setUp(a, user, (s) => s.tasks(s.inbox, ['Call the bank']));
  const b = await ctx.newPage();
  await b.goto('/');
  await expect(tasks(b)).toHaveCount(1);
  return [a, b] as const;
}
const tick = (page: Page) => tasks(page).getByRole('checkbox').click();

// @feature:account.logout
test('a task checked off in another tab while one logs out isn’t lost without a word (9oIYPZqK)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const [a, b] = await twoTabs(ctx, `e2e-out-tab-${Date.now()}`);
  const logout = await held(a, '**/api/auth/logout');
  await account(a, 'Log out');
  await logout.asked;
  await tick(b);
  // (A tick is stored only after its pause.)
  await b.waitForTimeout(1000);
  await logout.go();
  await expect(loginScreen(a)).toBeVisible();
  await expect(loginScreen(b)).toBeVisible();
  await expect(b.getByText("Your last change wasn't saved.")).toBeVisible();
  const dbs = await b.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  expect(dbs.filter((n) => n?.startsWith('ensydo-'))).toEqual([]);
  await ctx.close();
});

// @feature:account.logout
test('a task checked off in another tab during a logout’s last sync goes along (9oIYPZqK)', async ({
  browser,
}) => {
  const user = `e2e-out-sync-${Date.now()}`;
  const ctx = await browser.newContext();
  const [a, b] = await twoTabs(ctx, user);
  await b.route('**/api/sync/**', (route) => route.abort());
  const pull = await held(a, '**/api/sync/pull');
  await account(a, 'Log out');
  await pull.asked;
  await tick(b);
  await b.waitForTimeout(1000);
  await pull.go();
  await expect(loginScreen(a)).toBeVisible();
  await ctx.close();
  const other = await browser.newContext();
  const c = await other.newPage();
  await anotherDevice(c, user);
  await expect(tasks(c)).toHaveCount(0);
  await other.close();
});

// @feature:account.logout
test('after a logout called off both tabs still save changes (9oIYPZqK)', async ({ browser }) => {
  const ctx = await browser.newContext();
  const [a, b] = await twoTabs(ctx, `e2e-out-off-${Date.now()}`);
  await ctx.route('**/api/sync/**', (route) => route.abort());
  await tick(b);
  await expect(tasks(a)).toHaveCount(0);
  await account(a, 'Log out');
  const ask = a.getByRole('alertdialog');
  await expect(ask).toContainText('1');
  // Another tab isn't held up by the question.
  await b.getByRole('button', { name: 'Undo' }).click();
  await expect(tasks(b)).toHaveCount(1);
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(tasks(a)).toHaveCount(1);
  await tick(a);
  await expect(tasks(b)).toHaveCount(0);
  await b.reload();
  await expect(b.getByRole('main').first()).toBeVisible();
  await expect(tasks(b)).toHaveCount(0);
  await ctx.close();
});

// @feature:account.logout
test('closing the tab that logs out lets the others go on (9oIYPZqK)', async ({ browser }) => {
  const ctx = await browser.newContext();
  const [a, b] = await twoTabs(ctx, `e2e-out-closed-${Date.now()}`);
  const logout = await held(a, '**/api/auth/logout');
  await account(a, 'Log out');
  await logout.asked;
  await tick(b);
  await b.waitForTimeout(1000);
  await a.close();
  await expect(tasks(b)).toHaveCount(0);
  await b.reload();
  await expect(b.getByRole('main').first()).toBeVisible();
  await expect(tasks(b)).toHaveCount(0);
  await ctx.close();
});

// @feature:account.logout
test('a task checked off in a tab closed right after goes along with a logout in another (9oIYPZqK)', async ({
  browser,
}) => {
  const user = `e2e-out-left-${Date.now()}`;
  const ctx = await browser.newContext();
  const [a, b] = await twoTabs(ctx, user);
  await tick(b);
  // (Before the tick is stored: it's kept for the next start, which there isn't.)
  await b.goto('about:blank');
  await account(a, 'Log out');
  await expect(loginScreen(a)).toBeVisible();
  await ctx.close();
  const other = await browser.newContext();
  const c = await other.newPage();
  await anotherDevice(c, user);
  await expect(tasks(c)).toHaveCount(0);
  await other.close();
});

// @feature:account.logout
test('a tab closed with a change that came too late has the logout say so (9oIYPZqK)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const [a, b] = await twoTabs(ctx, `e2e-out-late-${Date.now()}`);
  const logout = await held(a, '**/api/auth/logout');
  await account(a, 'Log out');
  await logout.asked;
  await tick(b);
  await b.waitForTimeout(1000);
  await b.goto('about:blank');
  await logout.go();
  await expect(loginScreen(a)).toBeVisible();
  await expect(a.getByText("Your last change wasn't saved.")).toBeVisible();
  await ctx.close();
});

// @feature:account.logout
test('Done tapped on a reminder during a logout leaves nothing behind for the next login (9oIYPZqK)', async ({
  browser,
}) => {
  const user = `e2e-out-push-${Date.now()}`;
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  let itemId = '';
  await setUp(page, user, async (s) => {
    await s.tasks(s.inbox, ['Call the bank']);
    itemId = s.inbox.tasks['Call the bank']!;
  });
  await expect(tasks(page)).toHaveCount(1);
  const dbs = () =>
    page.evaluate(async () =>
      (await indexedDB.databases()).map((d) => d.name!).filter((n) => n.startsWith('ensydo-')),
    );
  const [db] = await dbs();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const [worker] = ctx.serviceWorkers();
  const logout = await held(page, '**/api/auth/logout');
  await account(page, 'Log out');
  await logout.asked;
  // (No permission for real notifications here: the tap as the browser hands it over.)
  await worker!.evaluate(
    (data) => {
      const tap = Object.assign(new Event('notificationclick'), {
        action: 'done',
        notification: { data, close: () => {} },
        waitUntil: (p: Promise<unknown>) =>
          Object.assign(self, {
            tapped: p.then(
              () => 'saved',
              () => 'refused',
            ),
          }),
      });
      self.dispatchEvent(tap);
    },
    {
      type: 'reminder',
      userId: db!.slice('ensydo-'.length),
      spaceId: '',
      itemId,
      fireAt: new Date().toISOString(),
    },
  );
  // It waits for the logout.
  await expect
    .poll(() => page.evaluate(async () => (await navigator.locks.query()).pending?.length))
    .toBeGreaterThan(0);
  await logout.go();
  await expect(loginScreen(page)).toBeVisible();
  const tapped = () => (self as unknown as { tapped: Promise<string> }).tapped;
  expect(await worker!.evaluate(tapped)).toBe('refused');
  expect(await dbs()).toEqual([]);
  await login(page, user);
  await appOpened(page);
  await expect(tasks(page)).toHaveCount(1);
  await ctx.close();
});
