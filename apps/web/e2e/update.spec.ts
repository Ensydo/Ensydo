import { expect, type BrowserContext, type Page } from '@playwright/test';
import { fromMore, holdWrites, setUp, syncStatus, tasks, test, withServiceWorker } from './helpers';

/**
 * A new version of the app arriving while a page of the old one is open (lib/update.ts,
 * service-worker/index.ts; 4xV0Ca4a): the page opens from the cached old version, untouched, and
 * the new worker takes over seconds later, as on most starts after a release (the
 * telemetry over a week: 24 of 64 web starts the first on a new version, 10 of them a second start
 * within 10 min of the one before).
 *
 * Playwright can't change the worker script the browser fetches (neither routes nor CDP's Fetch
 * see that request), so the open page is made the older version instead: its version's cache
 * copied under another version's name, with a file only that version has (a lazy part the
 * newer one changed), and the page saying it runs that version. The new worker is the same
 * script at another address (a new script address installs a new worker).
 */
const OLD = 'older';
const OLD_ONLY = '/_app/immutable/chunks/older-only.js';

/** The older version's cache */
async function olderCache(page: Page) {
  await page.evaluate(
    async ({ old, only }) => {
      const current = (await caches.keys()).find((k) => k.startsWith('shell-'))!;
      const from = await caches.open(current);
      const to = await caches.open(`shell-${old}`);
      for (const req of await from.keys()) await to.put(req, (await from.match(req))!);
      await to.put(
        only,
        new Response('// older', { headers: { 'content-type': 'text/javascript' } }),
      );
    },
    { old: OLD, only: OLD_ONLY },
  );
}

async function olderPage(page: Page) {
  await olderCache(page);
  await page.evaluate(
    (old) => navigator.serviceWorker.controller!.postMessage({ type: 'page', version: old }),
    OLD,
  );
}

/** A new worker installs and takes over the open pages (as after a deploy) */
async function arrive(page: Page) {
  test.setTimeout(120_000);
  await page.evaluate(() => {
    // Noted where a reload keeps it (the tab's session storage).
    navigator.serviceWorker.addEventListener('controllerchange', () =>
      sessionStorage.setItem('e2e:taken', '1'),
    );
    return navigator.serviceWorker.register('/service-worker.js?next', { type: 'module' });
  });
  await expect
    .poll(
      () => page.evaluate(() => sessionStorage.getItem('e2e:taken')).catch(() => null),
      // It installs the whole version first (~360 files): over 30 s next to a full suite's
      // other workers once (ruEDnnlU).
      { timeout: 60_000 },
    )
    .toBe('1');
}

/** The paths a cache holds, null when there's no such cache */
const cached = (page: Page, name: string) =>
  page.evaluate(
    async (n) =>
      (await caches.has(n))
        ? (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname)
        : null,
    name,
  );

/** A started page of the account, from the cached version and not touched yet */
async function started(ctx: BrowserContext, user: string) {
  const a = await ctx.newPage();
  await setUp(a, user, (s) => s.tasks(s.inbox, ['Kept']));
  await a.waitForFunction(() => !!navigator.serviceWorker.controller);
  const res = await a.reload();
  expect(res?.fromServiceWorker()).toBe(true);
  await expect(tasks(a)).toHaveCount(1);
  return a;
}

// @feature:platform.update
test('a new version arriving right after a start takes over without reloading the page, which goes on loading its own files (4xV0Ca4a)', async ({
  browser,
}) => {
  const ctx = await browser.newContext(withServiceWorker);
  const a = await started(ctx, `e2e-update-${Date.now()}`);
  await olderPage(a);
  let loads = 0;
  a.on('load', () => loads++);
  await a.evaluate(() => ((window as unknown as { started: number }).started = 1));
  await arrive(a);
  // Long enough for the reload the old code did at once (after up to 2 s for unsaved text).
  await a.waitForTimeout(3000);
  expect(loads).toBe(0);
  expect(await a.evaluate(() => (window as unknown as { started?: number }).started)).toBe(1);
  // Its own version's file the new one doesn't have still loads.
  expect(await a.evaluate((p) => fetch(p).then((r) => r.text()), OLD_ONLY)).toBe('// older');
  // Kept for the page: only that file, not the older version's shell (a start would open the
  // older version from it) nor the files the new version's cache has too.
  expect(await cached(a, `shell-${OLD}`)).toEqual([OLD_ONLY]);
  // A new start opens the new version, which works.
  const b = await ctx.newPage();
  const res = await b.goto('/');
  expect(res?.fromServiceWorker()).toBe(true);
  await expect(tasks(b)).toHaveCount(1);
  await ctx.close();
});

// @feature:platform.update
test('the older version files go once no page of it is open (4xV0Ca4a)', async ({ browser }) => {
  const ctx = await browser.newContext(withServiceWorker);
  const a = await started(ctx, `e2e-update-gone-${Date.now()}`);
  await olderPage(a);
  await arrive(a);
  await expect.poll(() => cached(a, `shell-${OLD}`)).toEqual([OLD_ONLY]);
  // The page goes; the next start, on the new version, clears up after it.
  const b = await ctx.newPage();
  await a.close();
  await b.goto('/');
  await expect(tasks(b)).toHaveCount(1);
  await expect.poll(() => cached(b, `shell-${OLD}`)).toBeNull();
  await ctx.close();
});

test("a new version whose files another's clearing up took while it installed has them all in the end (LvfQ3dSJ)", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext(withServiceWorker);
  // The worker asks for its page last, once the files are in: held there.
  let asked = () => {};
  const atPage = new Promise<void>((r) => (asked = r));
  let go = () => {};
  const gone = new Promise<void>((r) => (go = r));
  let first = true;
  await ctx.route('**/', async (route) => {
    if (route.request().serviceWorker() && first) {
      first = false;
      asked();
      await gone;
    }
    await route.continue();
  });
  const page = await ctx.newPage();
  await page.goto('/');
  await atPage;
  const name = (await page.evaluate(async () => caches.keys())).find((k) =>
    k.startsWith('shell-'),
  )!;
  const all = (await cached(page, name))!;
  const taken = all.filter((p) => p.startsWith('/_app/immutable/')).slice(0, 5);
  expect(taken).toHaveLength(5);
  await page.evaluate(
    async ({ name, taken }) => {
      const cache = await caches.open(name);
      for (const path of taken) await cache.delete(path);
    },
    { name, taken },
  );
  expect(await cached(page, name)).toHaveLength(all.length - 5);
  go();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, {
    timeout: 60_000,
  });
  expect(await cached(page, name)).toEqual(expect.arrayContaining([...all, '/']));
  await ctx.close();
});

test("a new version whose files another's clearing up took before it took over opens from the older one's until it has them again (LvfQ3dSJ)", async ({
  browser,
}) => {
  const ctx = await browser.newContext(withServiceWorker);
  const page = await started(ctx, `e2e-update-taken-${Date.now()}`);
  await olderCache(page);
  const name = (await page.evaluate(() => caches.keys())).find(
    (k) => k.startsWith('shell-') && k !== `shell-${OLD}`,
  )!;
  const all = (await cached(page, name))!;
  await page.evaluate((n) => caches.delete(n), name);
  // Offline there's nothing to fetch them from: every start opens from the older version's.
  await ctx.setOffline(true);
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await expect(tasks(page)).toHaveCount(1);
    // Its worker has heard of the start (and would have cleared up by now).
    await page.waitForTimeout(1000);
  }
  expect(await cached(page, `shell-${OLD}`)).toContain('/');
  await ctx.setOffline(false);
  await page.reload();
  await expect
    .poll(() => cached(page, name), { timeout: 30_000 })
    .toEqual(expect.arrayContaining(all.filter((p) => p === '/' || /\.\w+$/.test(p))));
  // Then the older version's go, and this one opens offline by itself.
  await expect.poll(() => cached(page, `shell-${OLD}`)).toBeNull();
  await ctx.setOffline(true);
  await page.reload();
  await expect(tasks(page)).toHaveCount(1);
  await ctx.close();
});

test("the app's own reload waits for the connection where no service worker can answer it: not the browser's offline page (U3IMpruF)", async ({
  browser,
}) => {
  // A device whose worker isn't there yet (a new one; one that blocks them).
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await setUp(
    page,
    `e2e-offline-reload-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    (s) => s.tasks(s.inbox, ['Still here']),
  );
  await expect(tasks(page).filter({ hasText: 'Still here' })).toBeVisible();
  await ctx.setOffline(true);
  // One of the app's own reloads (update.ts: a file of this version is gone; also a 426, a 401).
  await page.evaluate(() =>
    window.dispatchEvent(new Event('vite:preloadError', { cancelable: true })),
  );
  // (A reload offline lands at once on the browser's error page.)
  await page.waitForTimeout(1000);
  expect(page.url()).toMatch(/^https?:/);
  await expect(tasks(page).filter({ hasText: 'Still here' })).toBeVisible();
  // Back online: the reload it asked for goes ahead.
  const reloaded = page.waitForEvent('load');
  await ctx.setOffline(false);
  await reloaded;
  await expect(tasks(page).filter({ hasText: 'Still here' })).toBeVisible();
  await ctx.close();
});

test("a task ticked while the app's own reload waits for a restarting server is stored before it goes (LvfQ3dSJ)", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await setUp(
    page,
    `e2e-reload-tick-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    (s) => s.tasks(s.inbox, ['Ticked', 'Left']),
  );
  const row = (title: string) => tasks(page).filter({ hasText: title });
  await expect(row('Ticked')).toBeVisible();
  let up = false;
  let asked = 0;
  await page.route('**/*', (route) => {
    if (route.request().method() !== 'HEAD') return route.fallback();
    asked++;
    return up ? route.fallback() : route.fulfill({ status: 502 });
  });
  await page.evaluate(() =>
    window.dispatchEvent(new Event('vite:preloadError', { cancelable: true })),
  );
  await expect.poll(() => asked).toBeGreaterThan(0);
  const letGo = await holdWrites(page);
  await row('Ticked').getByLabel('Mark as done').click();
  await expect(row('Ticked').getByRole('checkbox')).toBeChecked();
  const reloaded = page.waitForEvent('load');
  const answered = page.waitForResponse((r) => r.request().method() === 'HEAD' && r.ok());
  up = true;
  await answered;
  await page.waitForTimeout(500);
  await letGo();
  await reloaded;
  await expect(row('Left')).toBeVisible();
  await expect(row('Ticked')).toHaveCount(0);
  await ctx.close();
});

for (const [what, sent] of [
  ['a task added', true],
  ["a new task's half title typed", false],
] as const)
  // @feature:platform.update
  test(`${what} while the app's own reload waits for a restarting server is still there after it (LvfQ3dSJ)`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await setUp(
      page,
      `e2e-reload-add-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      (s) => s.tasks(s.inbox, ['Here before']),
    );
    const row = (title: string) => tasks(page).filter({ hasText: title });
    await expect(row('Here before')).toBeVisible();
    let up = false;
    let asked = 0;
    await page.route('**/*', (route) => {
      if (route.request().method() !== 'HEAD') return route.fallback();
      asked++;
      return up ? route.fallback() : route.fulfill({ status: 502 });
    });
    await page.evaluate(() =>
      window.dispatchEvent(new Event('vite:preloadError', { cancelable: true })),
    );
    await expect.poll(() => asked).toBeGreaterThan(0);
    const letGo = await holdWrites(page);
    await page.keyboard.press('t');
    const title = page.getByTestId('new-task-card').getByLabel('Title');
    await title.fill('Oat milk');
    if (sent) {
      await title.press('Enter');
      // Asked for, and not stored yet.
      await expect(page.locator('html[data-saving]')).toHaveCount(1);
    }
    const reloaded = page.waitForEvent('load');
    const answered = page.waitForResponse((r) => r.request().method() === 'HEAD' && r.ok());
    up = true;
    await answered;
    await page.waitForTimeout(500);
    await letGo();
    await reloaded;
    await expect(row('Here before')).toBeVisible();
    if (sent) {
      await expect(row('Oat milk')).toHaveCount(1);
    } else {
      await page.keyboard.press('t');
      await expect(title).toHaveValue('Oat milk');
    }
    await ctx.close();
  });

/** How often the page was asked for: a file may come before or after `domcontentloaded` */
function asks(page: Page) {
  const asked = { times: 0 };
  page.on('request', (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) asked.times++;
  });
  return asked;
}

for (const [what, file] of [
  ['code', '**/_app/immutable/entry/start.*.js'],
  ['styles', '**/_app/immutable/**/*.css'],
] as const)
  test(`a page whose ${what} a release has just replaced opens again by itself, not left on its outline (LvfQ3dSJ)`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    const page = await ctx.newPage();
    const asked = asks(page);
    // The page came from the server before, the file is asked from the one after.
    await page.route(file, (route) =>
      asked.times === 1 ? route.fulfill({ status: 404, body: '' }) : route.continue(),
    );
    await page.goto('/', { waitUntil: 'commit' });
    await expect.poll(() => asked.times).toBe(2);
    await expect(page.getByRole('button').first()).toBeVisible();
    expect(asked.times).toBe(2);
    await ctx.close();
  });

test('a start that misses a file right after another reload tries again soon, not left on its outline (LvfQ3dSJ)', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await setUp(page, `e2e-boot-again-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, (s) =>
    s.tasks(s.inbox, ['Here']),
  );
  await expect(tasks(page)).toHaveCount(1);
  // It has just loaded again for a release, and the next one takes the file it isn't through with:
  // the app's main part, by what only that one has in it. (Vite reports it, not a rejection.)
  await page.evaluate(() => sessionStorage.setItem('ensydo:reloaded', String(Date.now())));
  const asked = asks(page);
  let missed = 0;
  await page.route('**/_app/immutable/**/*.js', async (route) => {
    if (asked.times > 1) return route.continue();
    const response = await route.fetch();
    if (!(await response.text()).includes('data-plan-column')) return route.fulfill({ response });
    missed++;
    return route.fulfill({ status: 404, body: '' });
  });
  await page.reload({ waitUntil: 'commit' });
  await expect.poll(() => missed).toBeGreaterThan(0);
  await expect(tasks(page)).toHaveCount(1, { timeout: 25_000 });
  expect(asked.times).toBe(2);
  await ctx.close();
});

test("a start whose first screen didn't come right after another reload opens it by itself, not left on the error page (LvfQ3dSJ)", async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.goto('/');
  await expect(page.getByTestId('start-screen')).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem('ensydo:reloaded', String(Date.now())));
  const asked = asks(page);
  let missed = 0;
  await page.route('**/_app/immutable/**/*.js', async (route) => {
    if (asked.times > 1) return route.continue();
    const response = await route.fetch();
    if (!(await response.text()).includes('start-restore')) return route.fulfill({ response });
    missed++;
    return route.fulfill({ status: 404, body: '' });
  });
  await page.reload({ waitUntil: 'commit' });
  await expect.poll(() => missed).toBeGreaterThan(0);
  await expect(page.locator('#boot-shell')).toHaveCount(0);
  await expect(page.getByTestId('start-screen')).toBeVisible({ timeout: 25_000 });
  expect(asked.times).toBe(2);
  await ctx.close();
});

test("another's stylesheet that never loads (a browser extension's) doesn't reload the page (LvfQ3dSJ)", async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    addEventListener('DOMContentLoaded', () => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'https://extension.invalid/look.css';
      link.onerror = () => (document.documentElement.dataset.refused = '');
      document.head.append(link);
    });
  });
  let loads = 0;
  page.on('domcontentloaded', () => loads++);
  await page.goto('/');
  await expect(page.locator('html[data-refused]')).toHaveCount(1);
  await expect(page.getByTestId('start-screen')).toBeVisible();
  // (It would go at once: this tab hasn't reloaded yet.)
  await page.waitForTimeout(3000);
  expect(loads).toBe(1);
  await ctx.close();
});

// @feature:offline.use
test("the connection lost while a sync asks for the groups doesn't reload the page (wfgdxuBA)", async ({
  page,
}) => {
  await setUp(page, `e2e-groups-cut-${Date.now()}`, (s) => s.tasks(s.inbox, ['Still here']));
  let cut = 0;
  await page.route('**/api/groups', (route) => {
    cut++;
    return route.abort('internetdisconnected');
  });
  let loads = 0;
  page.on('load', () => loads++);
  await page.reload();
  await expect(tasks(page).filter({ hasText: 'Still here' })).toBeVisible();
  await expect.poll(() => cut).toBeGreaterThan(0);
  // (The reload came within a moment of the failed request.)
  await page.waitForTimeout(1500);
  expect(loads).toBe(1);
});

// @feature:comments.draft
test('a request that failed leaves the page, a file that is gone reloads it with what was typed and sent still there (wfgdxuBA, LvfQ3dSJ)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await setUp(page, `e2e-typed-reload-${Date.now()}`, (s) => s.tasks(s.inbox, ['Groceries']));
  let cut = 0;
  await page.route('**/api/groups', (route) => {
    cut++;
    return route.abort('internetdisconnected');
  });
  await tasks(page).filter({ hasText: 'Groceries' }).getByTestId('task-title').click();
  await expect(page).toHaveURL(/\/t\//);
  const asked = asks(page);
  await page.reload();
  const detail = page.getByTestId('task-detail');
  const field = detail.getByRole('textbox', { name: 'Add a comment' });
  await fromMore(page, 'add-comment');
  await expect(field).toBeFocused();
  await expect.poll(() => cut).toBeGreaterThan(0);
  await page.keyboard.type('Oat milk');
  await page.keyboard.press('Enter');
  await expect(detail.getByTestId('comment')).toHaveText([/Oat milk/]);
  await page.keyboard.type('Half a line');
  expect(asked.times).toBe(1);
  await page.evaluate(() =>
    window.dispatchEvent(
      Object.assign(new Event('vite:preloadError', { cancelable: true }), {
        payload: new TypeError('Failed to fetch dynamically imported module'),
      }),
    ),
  );
  await expect.poll(() => asked.times).toBe(2);
  await expect(field).toHaveText('Half a line');
  await expect(detail.getByTestId('comment')).toHaveText([/Oat milk/]);
  await ctx.close();
});

// @feature:sync.update-required
test('a version the server no longer syncs with offers Update, not Send feedback, which reloads into the new one (BEDaDKMt)', async ({
  page,
}) => {
  await setUp(page, `e2e-too-old-${Date.now()}`, (s) => s.tasks(s.inbox, ['Kept']));
  // The server's answer to a version it no longer syncs with (routes/sync.ts, HTTP 426).
  await page.route('**/api/sync/**', (route) =>
    route.fulfill({
      status: 426,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'update' }),
    }),
  );
  await page.reload();
  const notice = page.getByTestId('notice').filter({ hasText: 'Update the app to keep syncing' });
  await expect(notice).toBeVisible();
  await expect(notice.getByTestId('notice-tell-us')).toHaveCount(0);
  // The new version: the reload Update makes syncs again.
  await page.unrouteAll();
  const reloaded = page.waitForEvent('load');
  await notice.getByRole('button', { name: 'Update', exact: true }).click();
  await reloaded;
  await expect(tasks(page).filter({ hasText: 'Kept' })).toBeVisible();
  await expect(syncStatus(page)).toHaveAttribute('data-state', 'synced');
  await expect(notice).toHaveCount(0);
});
