import { expect, type Page } from '@playwright/test';
import { setUp, test, withServiceWorker } from './helpers';

// A browser without CSS round() (Chromium 111 to 124) drops every spacing of the app, and a task
// couldn't be added there: it gets a page that says to update it, and nothing of the app runs
// (ZsSzmqrv).

/** The start stops itself there, so its `load` never comes */
const STOPPED = { waitUntil: 'commit' } as const;

/** The page's browser doesn't know round(), and is the Android app's WebView if `app` says so */
const old = (page: Page, app = false) =>
  page.addInitScript((app) => {
    if (window.name === 'updated') return;
    const supports = CSS.supports.bind(CSS) as (...a: string[]) => boolean;
    CSS.supports = (...a: string[]) => !a.join().includes('round(') && supports(...a);
    if (app) Object.assign(window, { Capacitor: { isNativePlatform: () => true } });
  }, app);

test('an old browser is asked to update, in its language, and nothing is stored', async ({
  browser,
}) => {
  for (const [locale, title] of [
    ['en-GB', 'Please update your browser'],
    ['de-AT', 'Bitte aktualisiere deinen Browser'],
  ] as const) {
    const ctx = await browser.newContext({ locale });
    const page = await ctx.newPage();
    await old(page);
    const stored = () =>
      page.evaluate(async () => ({
        databases: (await indexedDB.databases()).length,
        local: { ...localStorage },
        session: { ...sessionStorage },
      }));
    // The page alone: what the tests' own setup stores.
    await page.goto('/browser-outdated.html');
    const before = await stored();
    const asked: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/')) asked.push(r.url());
    });
    await page.goto('/today', STOPPED);
    await expect(page.getByRole('heading')).toHaveText(title);
    await expect(page).toHaveURL(/\/today$/);
    expect(await stored()).toEqual(before);
    expect(before.databases).toBe(0);
    expect(asked).toEqual([]);
    await ctx.close();
  }
});

test('what is saved on the device stays, and opens anyway, offline too', async ({ browser }) => {
  const ctx = await browser.newContext(withServiceWorker);
  const a = await ctx.newPage();
  await setUp(a, `e2e-old-browser-${Date.now()}`, (s) => s.tasks(s.inbox, ['Still here']));
  await a.waitForFunction(() => !!navigator.serviceWorker.controller);
  await a.close();

  await ctx.setOffline(true);
  const b = await ctx.newPage();
  await old(b);
  await b.goto('/anytime', STOPPED);
  const steps = await b.evaluate(() => history.length);
  await expect(b.getByRole('heading')).toHaveText('Please update your browser');
  await b.getByRole('link', { name: 'open it anyway' }).click();
  await expect(b.getByText('Still here')).toBeVisible();
  // At the address that was opened, and Back has no page to return to.
  await expect(b).toHaveURL(/\/anytime$/);
  expect(await b.evaluate(() => history.length)).toBe(steps);
  // For this tab, not only once.
  await b.reload();
  await expect(b.getByText('Still here')).toBeVisible();
  await ctx.close();
});

test('once the browser is updated, the same tab opens the app', async ({ page }) => {
  await old(page);
  await page.goto('/', STOPPED);
  await expect(page.getByRole('heading')).toHaveText('Please update your browser');
  await page.evaluate(() => (window.name = 'updated'));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Please update your browser' })).toBeHidden();
  await expect(page.getByRole('button').first()).toBeVisible();
});

test('the Android app says to update the WebView, and opens anyway', async ({ page }) => {
  await old(page, true);
  await page.goto('/', STOPPED);
  await expect(page.getByRole('heading')).toHaveText('Please update Android System WebView');
  await expect(page.getByRole('link', { name: 'open it anyway' })).toBeVisible();
  // Shown by Capacitor itself (a WebView before 111), the app wouldn't start: no way in.
  await page.goto('/webview-outdated.html');
  await expect(page.getByRole('heading')).toHaveText('Please update Android System WebView');
  await expect(page.getByRole('link', { name: 'open it anyway' })).toBeHidden();
});
