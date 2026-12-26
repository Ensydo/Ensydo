import { chromium, expect, type Page } from '@playwright/test';
import { setUp, tasks, test, withServiceWorker } from './helpers';

// A browser too old for the app (Chromium before 119) gets a page that says to update it, and
// nothing of the app runs (ZsSzmqrv). One from 119 to 124 has no CSS round(), which every spacing
// uses: it gets the stylesheets without it (static/old-css.js, ebt9X8Du).

/** The start stops itself there, so its `load` never comes */
const STOPPED = { waitUntil: 'commit' } as const;

/** The page's browser says it doesn't know `lacks`; the Android app's WebView if `app` says so */
const without = (page: Page, lacks: string[], app = false) =>
  page.addInitScript(
    ([lacks, app]) => {
      if (window.name === 'updated') return;
      const supports = CSS.supports.bind(CSS) as (...a: string[]) => boolean;
      CSS.supports = (...a: string[]) => !lacks.some((l) => a.join().includes(l)) && supports(...a);
      if (app) Object.assign(window, { Capacitor: { isNativePlatform: () => true } });
    },
    [lacks, app] as const,
  );
/** Chromium before 119 */
const old = (page: Page, app = false) => without(page, ['round(', 'oklab(from'], app);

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

// @feature:tasks.add
test('a browser without CSS round() gets the app with its spacings, and adds a task (ebt9X8Du)', async ({
  browser,
}) => {
  // OLD_CHROMIUM=<a real one from 119 to 124>, by hand: else today's, which says it lacks round().
  // The real one runs without the service worker: with it, today's Playwright fails its requests.
  const real = process.env.OLD_CHROMIUM;
  const from = real ? await chromium.launch({ executablePath: real }) : browser;
  const ctx = await from.newContext({
    ...(real ? { serviceWorkers: 'block' as const } : withServiceWorker),
    baseURL: test.info().project.use.baseURL!,
    viewport: { width: 390, height: 780 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await ctx.newPage();
  if (!real) await without(page, ['round(']);
  await setUp(page, `e2e-no-round-${Date.now()}`, (s) => s.tasks(s.inbox, ['Still here']));
  const row = tasks(page).filter({ hasText: 'Still here' });
  /** The stylesheets in use: how many are copies, and what is left of round() in them */
  const sheets = () =>
    page.evaluate(() => {
      const used = [...document.styleSheets].filter((s) => s.media.mediaText !== 'not all');
      const text = used.flatMap((s) => [...s.cssRules].map((r) => r.cssText)).join('\n');
      return {
        copies: used.filter((s) => (s.ownerNode as Element).localName === 'style').length,
        left: text.match(/(?<![\w.\\-])round\([^;]*/g) ?? [],
      };
    });
  const spaced = async () => {
    await expect(row).toBeVisible();
    const { copies, left } = await sheets();
    expect(left).toEqual([]);
    expect(copies).toBeGreaterThan(0);
    // Lost, the row's space above and below is 0.
    expect(
      await row.evaluate((el) =>
        [el, ...el.querySelectorAll('*')].some(
          (e) => parseFloat(getComputedStyle(e).paddingTop) > 4,
        ),
      ),
    ).toBe(true);
  };
  await page.goto('/inbox');
  await spaced();

  await page.getByTestId('fab-add').tap();
  // A sheet with the tests' settings; without them (a real one), a card in the list.
  const title = page.getByTestId(/^new-task-(sheet|card)$/).getByLabel('Title');
  await expect(title).toBeVisible();
  expect((await title.boundingBox())!.height).toBeGreaterThan(15);
  await title.fill('Added on an old phone');
  await title.press('Enter');
  await expect(tasks(page).filter({ hasText: 'Added on an old phone' })).toBeVisible();
  // Parts loaded later bring stylesheets of their own.
  expect((await sheets()).left).toEqual([]);

  // Offline too: the script is one of the files the app keeps.
  if (!real) {
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await ctx.setOffline(true);
    await page.reload();
    await spaced();
  }
  await ctx.close();
  if (real) await from.close();
});
