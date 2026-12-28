import { expect, type Page } from '@playwright/test';
import { test, setUp, settled, syncStatus } from './helpers';

/**
 * A sync that runs longer than a second shows a spinning sync icon on your picture (EArr3Juj);
 * a short one shows nothing, and it goes when the sync is done. The account's head button.
 */

/** Holds the sync's pull until `release()` */
async function holdPull(page: Page) {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  await page.route('**/api/sync/pull', async (route) => {
    await gate;
    await route.continue();
  });
  return release;
}

const startSync = async (page: Page) => {
  await settled(page);
  await page.getByRole('button', { name: 'Account' }).first().click();
  await page.getByTestId('sync-now').click();
  await page.keyboard.press('Escape');
};

const badge = (page: Page) => page.getByTestId('sidebar-account').getByTestId('sync-badge');

// @feature:sync.status
test(
  'a sync over a second spins on the picture, and stops with it',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-sync-spinner-${Date.now()}`);
    await expect(syncStatus(a)).toHaveAttribute('data-state', 'synced');
    await expect(badge(a)).toHaveCount(0);

    // How long a sync had been running each time the badge came (watched in the page, not
    // sampled; a busy machine's sync can take a second by itself, and then it may show).
    await a.evaluate(() => {
      const w = window as unknown as { __badges: number[] };
      w.__badges = [];
      let since = 0;
      let [syncing, shows] = [false, false];
      new MutationObserver(() => {
        const account = document.querySelector('[data-testid=sidebar-account]')!;
        const now = !!account.querySelector('[data-testid=sync-status][data-state=syncing]');
        if (now && !syncing) since = performance.now();
        syncing = now;
        const badge = !!account.querySelector('[data-testid=sync-badge]');
        if (badge && !shows) w.__badges.push(syncing ? performance.now() - since : 0);
        shows = badge;
      }).observe(document.body, { childList: true, subtree: true, attributes: true });
    });
    const badges = () => a.evaluate(() => (window as unknown as { __badges: number[] }).__badges);
    // Short syncs: it never comes before the sync has run a second.
    await startSync(a);
    await expect(syncStatus(a)).toHaveAttribute('data-state', 'synced');
    for (const ran of await badges()) expect(ran).toBeGreaterThanOrEqual(950);
    await expect(badge(a)).toHaveCount(0);

    // Held sync: no badge at first, then the spinner once it's been going for over a second.
    const release = await holdPull(a);
    await startSync(a);
    await expect(syncStatus(a)).toHaveAttribute('data-state', 'syncing');
    await expect(badge(a)).toHaveAttribute('data-state', 'syncing', { timeout: 5000 });
    await expect(badge(a).locator('svg.animate-spin')).toBeVisible();
    const all = await badges();
    expect(all.length).toBeGreaterThan(0);
    for (const ran of all) expect(ran).toBeGreaterThanOrEqual(950);
    release();
    await expect(badge(a)).toHaveCount(0);
    await expect(syncStatus(a)).toHaveAttribute('data-state', 'synced');
    await ctx.close();
  },
);

test(
  'the notification dot keeps its corner while the sync badge shows',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-sync-dot-${Date.now()}`);
    // The server says an answer to your feedback waits: the avatar gets its dot.
    await a.route(/\/api\/me(\?|$)/, async (route) => {
      const res = await route.fetch();
      const me = await res.json();
      await route.fulfill({ response: res, json: { ...me, feedback: { ...me.feedback, new: 1 } } });
    });
    await a.reload();
    await settled(a);
    const dot = a.getByTestId('sidebar-account').getByTestId('avatar-dot');
    await expect(dot).toBeVisible();
    const before = (await dot.boundingBox())!;

    const release = await holdPull(a);
    await startSync(a);
    await expect(badge(a)).toHaveAttribute('data-state', 'syncing', { timeout: 5000 });
    const after = (await dot.boundingBox())!;
    const spin = (await badge(a).boundingBox())!;
    expect(after.x).toBeCloseTo(before.x, 0);
    expect(after.y).toBeCloseTo(before.y, 0);
    const apart =
      after.x + after.width <= spin.x ||
      spin.x + spin.width <= after.x ||
      after.y + after.height <= spin.y ||
      spin.y + spin.height <= after.y;
    expect(apart).toBe(true);
    release();
    await expect(badge(a)).toHaveCount(0);
    await ctx.close();
  },
);
