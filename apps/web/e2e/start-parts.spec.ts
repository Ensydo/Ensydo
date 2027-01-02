import { expect, type Page } from '@playwright/test';
import { newDeviceLinkKey } from '@ensydo/kernel';
import { account, loginScreen, setUp, tasks, test as base } from './helpers';

/**
 * Questions that load after the start, not with it: what the app does while the file of one is
 * still on its way, and when it doesn't come.
 */

/** Without the service worker, which would answer for the files from its cache: `test.use` doesn't
 * reach the contexts of the helpers' browser, so the page comes from one of its own. */
const test = base.extend({
  page: async ({ browser }, use) => {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await use(page);
    // (The app still loads files ahead when a test ends: theirs are let go with the page.)
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  },
});

/** The app's file with `marker` in it (its name is a hash): held until `come`, or never there */
async function partFile(page: Page, marker: string, then: 'hold' | 'missing') {
  const files = '**/_app/immutable/**/*.js';
  let come!: () => void;
  const released = new Promise<void>((r) => (come = r));
  // (`wait`: the app's loading ahead may be asking for the file just then. `unroute` alone lets that
  // request go on under the handler below, and the handler's own answer then fails the test.)
  const seen = { asked: 0, come, off: () => page.unrouteAll({ behavior: 'wait' }) };
  await page.route(files, async (route) => {
    const response = await route.fetch().catch(() => null);
    if (!response) return;
    if ((await response.text()).includes(marker)) {
      seen.asked++;
      if (then === 'missing') return route.abort();
      await released;
    }
    await route.fulfill({ response }).catch(() => {});
  });
  return seen;
}

const NOT_LOADED = "That didn't work. Check your connection";

/** A page whose file is missing starts over, once a minute at most (update.ts): it did already. */
const startedOver = (page: Page) =>
  page.evaluate(() => sessionStorage.setItem('ensydo:reloaded', String(Date.now())));

// @feature:account.app-handoff
test('a sign-in from the app whose question doesn’t load hands nothing over, and asks after a reload', async ({
  page,
}) => {
  await setUp(page, `e2e-part-handoff-${Date.now()}`, (s) => s.tasks(s.inbox, ['Call the bank']));
  const handed: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/auth/app-handoff')) handed.push(r.url());
  });
  await startedOver(page);
  const file = await partFile(page, 'handoff-ask', 'missing');
  const key = await newDeviceLinkKey();
  const c = 'A'.repeat(43);
  await page.goto(
    `/app-signin#${new URLSearchParams({ c, s: 'e2e-state-0123456789', k: key.publicKey })}`,
  );
  await expect.poll(() => file.asked).toBeGreaterThan(0);
  await expect(page.getByText(NOT_LOADED)).toBeVisible();
  await expect(tasks(page)).toHaveCount(1);
  await expect(page.getByTestId('handoff-ask')).toHaveCount(0);
  expect(handed).toEqual([]);
  await file.off();
  await page.reload();
  await expect(page.getByTestId('handoff-ask')).toBeVisible();
  expect(handed).toEqual([]);
});

// @feature:account.passkeys
test('the passkey step after setup covers the app from the start, and lets it through if it doesn’t load', async ({
  page,
}) => {
  await setUp(page, `e2e-part-passkey-${Date.now()}`, (s) => s.tasks(s.inbox, ['Call the bank']));
  await page.evaluate(() => localStorage.setItem('ensydo:passkey-step', '1'));
  await startedOver(page);
  const step = page.getByTestId('passkey-step');
  const title = tasks(page).getByTestId('task-title');
  /** Whether a press on the task reaches it: nothing lies over it */
  const reachable = () =>
    title.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return !!top && (el.contains(top) || top.contains(el));
    });

  const missing = await partFile(page, 'passkey-step-add', 'missing');
  await page.reload();
  await expect.poll(() => missing.asked).toBeGreaterThan(0);
  await expect.poll(reachable).toBe(true);
  await expect(step).toHaveCount(0);
  await missing.off();

  const held = await partFile(page, 'passkey-step-add', 'hold');
  await page.reload();
  await expect.poll(() => held.asked).toBeGreaterThan(0);
  await expect(title).toBeAttached();
  expect(await reachable()).toBe(false);
  held.come();
  await step.getByTestId('passkey-step-skip').click();
  await expect(step).toHaveCount(0);
  expect(await reachable()).toBe(true);
});

// @feature:account.logout
test('logging out whose question doesn’t load deletes nothing and says so, and works again after', async ({
  page,
}) => {
  await setUp(page, `e2e-part-logout-${Date.now()}`, (s) => s.tasks(s.inbox, ['Milk', 'Bread']));
  await startedOver(page);
  const file = await partFile(page, 'Log out anyway?', 'missing');
  await page.reload();
  await expect(tasks(page)).toHaveCount(2);
  // A change the server doesn't have yet: logging out asks.
  await page.context().route('**/api/sync/push', (route) => route.abort());
  await tasks(page).filter({ hasText: 'Milk' }).getByRole('checkbox').click();
  await expect(tasks(page)).toHaveText(['Bread']);

  const ended: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/auth/logout')) ended.push(r.url());
  });
  await account(page, 'Log out');
  await expect.poll(() => file.asked).toBeGreaterThan(0);
  await expect(page.getByText(NOT_LOADED)).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(tasks(page)).toHaveText(['Bread']);
  expect(ended).toEqual([]);

  await file.off();
  await account(page, 'Log out');
  const question = page.getByRole('alertdialog');
  await expect(question).toContainText('synced');
  await question.getByRole('button', { name: 'Log out' }).click();
  await expect(loginScreen(page)).toBeVisible();
});

// @feature:account.logout
test('an Enter pressed before logging out’s question shows doesn’t answer it', async ({ page }) => {
  await setUp(page, `e2e-part-enter-${Date.now()}`, (s) => s.tasks(s.inbox, ['Milk', 'Bread']));
  const file = await partFile(page, 'Log out anyway?', 'hold');
  await page.reload();
  await expect(tasks(page)).toHaveCount(2);
  await page.context().route('**/api/sync/push', (route) => route.abort());
  await tasks(page).filter({ hasText: 'Milk' }).getByRole('checkbox').click();
  await expect(tasks(page)).toHaveText(['Bread']);
  const ended: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/auth/logout')) ended.push(r.url());
  });
  await account(page, 'Log out');
  await expect.poll(() => file.asked).toBeGreaterThan(0);
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.keyboard.press('Enter');
  const question = page.getByRole('alertdialog');
  await expect(question).toHaveCount(0);
  // Every Enter that gets through from here on, whatever has the focus
  await page.evaluate(() => {
    const got: string[] = [];
    Object.assign(window, { enters: got });
    document.addEventListener(
      'keydown',
      (e) => e.key === 'Enter' && got.push((e.target as Element).tagName),
      { capture: true },
    );
  });
  file.come();
  await expect(question).toBeVisible();
  // (A kept key would be pressed two frames after it's there.)
  await page.evaluate(async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => requestAnimationFrame(r));
  });
  expect(await page.evaluate(() => (window as unknown as { enters: string[] }).enters)).toEqual([]);
  await expect(question).toBeVisible();
  await expect(question).toHaveAttribute('data-state', 'open');
  expect(ended).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(tasks(page)).toHaveText(['Bread']);
  expect(ended).toEqual([]);
});
