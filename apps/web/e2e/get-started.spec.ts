import { expect, type BrowserContext, type Page } from '@playwright/test';
import {
  localDay,
  phoneView,
  setUp,
  steppedBack,
  tasks,
  test,
  toast,
  withServiceWorker,
  signedInOnly,
  PASSWORD,
} from './helpers';

/** Unique per run: `--repeat-each` copies start in the same millisecond and their accounts collided. */
const stamp = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

/**
 * Get started (B4Wph02B, the calmer first start NDThBpTl, reordered 7PC9CFC9): nothing but the
 * first task in the empty Inbox, then one step at a time (the tour first) atop the Inbox and
 * Today and nowhere else, hidden only on purpose (with Undo) and always in the account menu; and
 * the download page.
 */

/**
 * helpers.ts starts every test with Get started hidden: these start with it shown (once). The
 * guide stays over (guide.spec has it hand over to Get started).
 */
const shown = (ctx: BrowserContext) =>
  ctx.addInitScript(() => {
    if (sessionStorage.getItem('e2e-started')) return;
    sessionStorage.setItem('e2e-started', '1');
    localStorage.setItem(
      'ensydo:started',
      JSON.stringify({ done: { guide: '2026-10-31T00:00:00.000Z' }, skipped: {}, hidden: null }),
    );
  });

const step = (page: Page, id: string) => page.locator(`[data-testid=start-step][data-step=${id}]`);
/** The steps of the opened row, in order */
const stepIds = (page: Page) =>
  page
    .getByTestId('start-steps')
    .getByTestId('start-step')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-step')));

// @feature:onboarding.get-started
test('desktop: the empty Inbox asks for a task only; then one step at a time, the tour first, and hiding is undoable', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await shown(ctx);
  const a = await ctx.newPage();
  await setUp(a, `e2e-start-${stamp()}`);

  // A new account: one question and one button, no checklist yet (NDThBpTl).
  await expect(a.getByTestId('empty-list')).toContainText("What's up next?");
  await expect(a.getByTestId('start-card')).toHaveCount(0);
  await expect(a.getByTestId('start-row')).toHaveCount(0);
  await a.getByTestId('empty-new-task').click();
  const title = a.getByTestId('new-task-card').getByLabel('Title');
  await title.fill('Call mum');
  await title.press('Enter');
  await expect(tasks(a).filter({ hasText: 'Call mum' })).toBeVisible();
  // Its card closes into the row it became; T below must not find it still on its way (two
  // new-task cards at once, 1uJPa8Jz).
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);

  // The first task counts; the card offers the tour first (7PC9CFC9), then the phone.
  const card = a.getByTestId('start-card');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('start-step')).toHaveAttribute('data-step', 'showcase');
  await expect(card.getByTestId('start-progress')).toHaveText(/^1 of \d$/);
  // Skip: the next one follows right away, and skipping ticks it off (sxUbcBqy).
  await card.getByTestId('start-skip').click();
  await expect(card.getByTestId('start-step')).toHaveAttribute('data-step', 'phone');
  await expect(card.getByTestId('start-progress')).toHaveText(/^2 of \d$/);
  await card.getByTestId('start-skip').click();
  await expect(card.getByTestId('start-step')).not.toHaveAttribute('data-step', 'phone');
  await expect(card.getByTestId('start-progress')).toHaveText(/^3 of \d$/);

  // A date given any way ticks its step off, wherever it is in the order.
  await a.keyboard.press('Escape');
  await a.keyboard.press('t');
  const next = a.getByTestId('new-task-card').getByLabel('Title');
  await next.fill('Dentist tomorrow');
  await next.press('Enter');
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await expect(card.getByTestId('start-progress')).toHaveText(/^4 of \d$/);
  await expect(card.getByTestId('start-step')).not.toHaveAttribute('data-step', 'date');

  // Fold: the row, which opens in place to every step, in this order: the tour, the
  // phone, reminders (where they can be had: headless Chromium blocks them), a date, the
  // extension, import (7PC9CFC9).
  await a.getByTestId('start-fold').click();
  const row = a.getByTestId('start-row');
  await expect(row).toBeVisible();
  await expect(a.getByTestId('start-card')).toHaveCount(0);
  await a.getByTestId('start-toggle').click();
  const order = await stepIds(a);
  expect(order.filter((id) => id !== 'reminders')).toEqual([
    'task',
    'showcase',
    'phone',
    'date',
    'extension',
    'import',
  ]);
  if (order.includes('reminders')) expect(order.indexOf('reminders')).toBe(3);
  await expect(step(a, 'task')).toHaveAttribute('data-state', 'done');
  await expect(step(a, 'date')).toHaveAttribute('data-state', 'done');
  await expect(step(a, 'showcase')).toHaveAttribute('data-state', 'skipped');
  await expect(step(a, 'phone')).toHaveAttribute('data-state', 'skipped');
  await expect(step(a, 'phone').locator('svg')).toBeVisible();
  await expect(step(a, 'phone').getByTestId('start-go')).toHaveCount(0);
  await expect(row.getByTestId('start-progress')).toHaveText(/^4 of \d$/);

  // Today has it too; there is no view or sidebar entry of its own.
  await a.getByTestId('view').filter({ hasText: 'Today' }).first().click();
  await expect(a.getByTestId('start-steps')).toBeVisible();
  await expect(a.getByTestId('sidebar-start')).toHaveCount(0);

  // Hiding: the opened row's button, with Undo; the toast says where it went.
  await a.getByTestId('start-hide').click();
  await expect(toast(a, 'Get started hidden')).toBeVisible();
  await expect(a.getByTestId('start-row')).toHaveCount(0);
  await toast(a, 'Get started hidden').getByRole('button', { name: 'Undo' }).click();
  await expect(a.getByTestId('start-row')).toBeVisible();
  await a.getByTestId('start-toggle').click();
  await a.getByTestId('start-hide').click();
  await expect(a.getByTestId('start-row')).toHaveCount(0);

  // The account menu brings it back, opened atop the Inbox.
  await a.getByRole('button', { name: 'Account' }).first().click();
  await a.getByTestId('menu-start').click();
  await expect(a.getByTestId('start-steps')).toBeVisible();
  await expect(tasks(a).filter({ hasText: 'Call mum' })).toBeVisible();
  await ctx.close();
});

// The phone's: the desktop places the card with the same code (MainPane, ListView, SmartView).
for (const phone of [true])
  // @feature:onboarding.get-started
  test(`${phone ? 'phone' : 'desktop'}: Get started is atop the Inbox and Today only, not in other lists or views (7PC9CFC9)`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext(
      phone
        ? { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true }
        : { viewport: { width: 1280, height: 800 } },
    );
    await shown(ctx);
    const a = await ctx.newPage();
    let project = '';
    await setUp(a, `e2e-start-where-${phone}-${stamp()}`, async (s) => {
      await s.tasks(s.inbox, ['Pack for Amsterdam']);
      const p = await s.list('Project', { tasks: ['Book the train'] });
      project = p.path;
    });
    const host = a.getByTestId('start-host');
    // The Inbox and Today: the card with the next step.
    await expect(tasks(a).filter({ hasText: 'Pack for Amsterdam' })).toBeVisible();
    await expect(a.getByTestId('start-card')).toBeVisible();
    await expect(a.getByTestId('start-card').getByTestId('start-step')).toHaveAttribute(
      'data-step',
      'showcase',
    );
    await a.goto('/today');
    await expect(a.getByTestId('smart-view')).toBeVisible();
    await expect(a.getByTestId('start-card')).toBeVisible();
    // Another list, Upcoming and Anytime: nothing.
    for (const where of [project, '/upcoming', '/anytime']) {
      await a.goto(where);
      if (where === project)
        await expect(tasks(a).filter({ hasText: 'Book the train' })).toBeVisible();
      else await expect(a.getByTestId('smart-view')).toBeVisible();
      await expect(host).toHaveCount(0);
    }
    await ctx.close();
  });

for (const lang of ['en', 'de'] as const)
  // @feature:onboarding.get-started
  test(`phone (${lang}): the card starts the tour, whose short intro points at the banner right below it, and the tour counts as done`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 800 },
      hasTouch: true,
      isMobile: true,
    });
    await shown(ctx);
    const a = await ctx.newPage();
    await setUp(a, `e2e-start-phone-${lang}-${stamp()}`, async (s) => {
      await s.tasks(s.inbox, ['Pack for Amsterdam']);
    });
    // (setUp waits for the English Inbox: German from here on, as Settings picks it.)
    if (lang === 'de') {
      await a.evaluate(() => localStorage.setItem('ensydo:language', 'de'));
      await a.reload();
    }
    // The tour is the first step (7PC9CFC9).
    const card = a.getByTestId('start-card');
    await expect(card.getByTestId('start-step')).toHaveAttribute('data-step', 'showcase');
    await card.getByTestId('start-go').tap();
    const tour = lang === 'de' ? 'Rundgang' : 'Tour';
    await expect(a.getByRole('heading', { name: tour, exact: true })).toBeVisible({
      timeout: 15_000,
    });
    // Not atop the tour's list: Get started lives in the Inbox and Today.
    await expect(a.getByTestId('start-host')).toHaveCount(0);
    // The intro says "list", not "project", and points at the banner where it is: right below
    // it, on the first screen.
    const intro = a.getByText(
      lang === 'de' ? 'Das Banner darunter beendet den Rundgang' : 'The banner below ends the tour',
    );
    const banner = a.getByTestId('showcase-banner');
    await expect(intro).toBeVisible();
    await expect(banner).toBeInViewport({ ratio: 1 });
    await expect(a.getByText(lang === 'de' ? /Projekt/ : /project/)).toHaveCount(0);
    const [i, b] = [(await intro.boundingBox())!, (await banner.boundingBox())!];
    expect(b.y).toBeGreaterThan(i.y + i.height - 1);
    // Back in the Inbox (`/` opens the last list: the tour) the step is ticked.
    await phoneView(a, lang === 'de' ? 'Eingang' : 'Inbox');
    await a.getByTestId('start-fold').tap();
    await a.getByTestId('start-toggle').tap();
    await expect(step(a, 'showcase')).toHaveAttribute('data-state', 'done');
    await ctx.close();
  });

// @feature:onboarding.empty-states
test('phone: the empty Inbox points at the +, and a task open in place dims the Get started card', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  await shown(ctx);
  await ctx.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  const a = await ctx.newPage();
  await setUp(a, `e2e-start-dim-${stamp()}`, async (s) => {
    await s.tasks(s.inbox, ['Pack for Amsterdam', 'Return the parcel']);
  });
  const card = a.getByTestId('start-card');
  await expect(card).toBeVisible();
  const steps = card.locator('xpath=..');
  await expect.poll(() => steps.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  await tasks(a).filter({ hasText: 'Pack for Amsterdam' }).getByTestId('task-title').tap();
  const detail = a.getByTestId('inline-detail');
  await expect(detail).toBeVisible();
  // It steps back with the rows (its own ground kept it bright over the shade, DgFuMRL1): under
  // the list's veil, as they are.
  await expect.poll(() => steppedBack(card)).toBe(true);
  await a.goBack();
  await expect(detail).toHaveCount(0);
  await expect.poll(() => steppedBack(card)).toBe(false);
  await expect.poll(() => steps.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  await ctx.close();
});

// @feature:onboarding.empty-states
test('phone: an empty list points at the + instead of a button of its own', async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-start-plus-${stamp()}`);
  await expect(a.getByTestId('empty-list')).toContainText("What's up next?");
  await expect(a.getByTestId('empty-plus')).toBeVisible();
  // One muted line in words, no arrow, in English and German.
  await expect(a.getByTestId('empty-plus')).toHaveText('Tap + to add a task or note.');
  await expect(a.getByTestId('empty-new-task')).toHaveCount(0);
  await a.evaluate(() => localStorage.setItem('ensydo:language', 'de'));
  await a.reload();
  await expect(a.getByTestId('empty-plus')).toHaveText(
    'Tippe auf +, um eine Aufgabe oder Notiz hinzuzufügen.',
  );
  await ctx.close();
});

// @feature:settings.get-apps @feature:account.menu
test('Get the apps and Settings › Help: the account menu opens the download page and Help; the signed-in devices are in Privacy & security', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.route('https://ensydo.com/**', (r) =>
    r.fulfill({ contentType: 'text/html', body: 'ok' }),
  );
  const a = await ctx.newPage();
  await setUp(a, `e2e-apps-${stamp()}`);
  await a.getByRole('button', { name: 'Account' }).first().click();
  // Get the apps is in Help ›
  await a.getByTestId('menu-help-more').click();
  const site = ctx.waitForEvent('page');
  await a.getByTestId('menu-apps').click();
  expect((await site).url()).toBe('https://ensydo.com/download/');
  // An old link to Devices (or Apps & devices) lands on the devices' new place.
  await a.goto('/settings/devices');
  await expect(a.getByRole('tab', { name: 'Privacy & security' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(a.getByTestId('device')).toHaveCount(1);
  await a.keyboard.press('Escape');

  await a.goto('/extension');
  await expect(a.getByTestId('extension-page')).toBeVisible();
  await expect(a.getByTestId('extension-zip')).toHaveAttribute('href', /ensydo-extension\.zip$/);
  await expect(a.getByTestId('extension-firefox')).toBeVisible();

  // Settings › Help is reachable from the account menu (under Help, with Shortcuts, the website
  // and Reload page: D2).
  await a.goto('/');
  await a.getByRole('button', { name: 'Account' }).first().click();
  await a.getByTestId('menu-help-more').click();
  await a.getByTestId('menu-help').click();
  await expect(a.getByTestId('settings-add-showcase')).toBeVisible();
  await ctx.close();
});

// @feature:onboarding.get-started
test('local mode in a browser: no backup step, not even weeks later (the web only downloads one when asked)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await shown(ctx);
  const a = await ctx.newPage();
  await a.goto('/');
  await a.getByRole('button', { name: 'Get started' }).click();
  await expect(a.getByTestId('list')).toHaveText([/Inbox/]);
  // Three weeks in local mode: in the app this is when backups come first (the safety net).
  await a.evaluate(() =>
    localStorage.setItem('ensydo:local-since', String(Date.now() - 21 * 24 * 60 * 60 * 1000)),
  );
  await a.reload();
  await a.getByTestId('empty-new-task').click();
  const title = a.getByTestId('new-task-card').getByLabel('Title');
  await title.fill('Water the plants');
  await title.press('Enter');
  await expect(tasks(a).filter({ hasText: 'Water the plants' })).toBeVisible();

  const card = a.getByTestId('start-card');
  await expect(card.getByTestId('start-step')).toHaveAttribute('data-step', 'showcase');
  await a.getByTestId('start-fold').click();
  await a.getByTestId('start-toggle').click();
  await expect(step(a, 'import')).toBeVisible();
  await expect(step(a, 'backup')).toHaveCount(0);
  await expect(a.getByText(/backup/i)).toHaveCount(0);
  // No reminder banner either (the account is named Only on this device, that stays; the devices
  // step may say so in the list).
  await expect(a.getByTestId('notice').filter({ hasText: /your tasks are only/i })).toHaveCount(0);
  await ctx.close();
});

for (const phone of [true, false])
  test(
    `${phone ? 'phone' : 'desktop'}: Get started scrolls away with the tasks, it doesn't stick (WgBVGppR)`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext(
        phone
          ? { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true }
          : { viewport: { width: 1280, height: 800 } },
      );
      await shown(ctx);
      const a = await ctx.newPage();
      await setUp(a, `e2e-start-scroll-${phone}-${stamp()}`, async (s) => {
        const errands = Array.from({ length: 40 }, (_, i) => ({
          title: `Errand ${i + 1}`,
          start: { date: localDay(0), time: null },
        }));
        await s.tasks(s.inbox, errands);
      });
      // The Inbox's card, and Today's.
      for (const where of ['inbox', 'today']) {
        if (where === 'today') await a.goto('/today');
        const start = a
          .locator('[data-testid=start-card],[data-testid=start-row]')
          .locator('xpath=..');
        await expect(start).toBeInViewport();
        // The view's own scroller holds it: scrolled down, it's gone with the first rows.
        await start.evaluate((el) => {
          let s = el.parentElement;
          while (s && getComputedStyle(s).overflowY !== 'auto') s = s.parentElement;
          if (!s) throw new Error('Get started is outside the scrolled content');
          s.scrollTop = 1500;
        });
        await expect(start).not.toBeInViewport();
      }
      await ctx.close();
    },
  );

// @feature:onboarding.get-started
test('notifications allowed, but the browser refuses push (Brave): the reminders step is not open, and Settings says why', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    ...withServiceWorker,
  });
  await shown(ctx);
  await ctx.grantPermissions(['notifications']);
  // Brave without Google's push service: no subscription, and subscribing fails.
  await ctx.addInitScript(() => {
    // Headless Chromium says "denied" whatever was granted.
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
    Notification.requestPermission = () => Promise.resolve('granted');
    PushManager.prototype.getSubscription = () => Promise.resolve(null);
    PushManager.prototype.subscribe = () =>
      Promise.reject(new DOMException('Registration failed - push service error', 'AbortError'));
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-start-push-${stamp()}`, async (s) => {
    await s.tasks(s.inbox, ['Pack for Amsterdam']);
  });
  const card = a.getByTestId('start-card');
  await expect(card).toBeVisible();
  await a.getByTestId('start-fold').click();
  await a.getByTestId('start-toggle').click();
  // Allowed before the first task: it was done by itself, so it isn't asked for at all.
  await expect(step(a, 'task')).toBeVisible();
  await expect(a.locator('[data-step=reminders]:not([data-state=done])')).toHaveCount(0);

  // Settings' switch tells why it stays off, instead of asking whether we're offline.
  await a.goto('/settings/notifications');
  await a.locator('#notifications-here').click();
  await expect(a.getByText('Use Google services for push messaging')).toBeVisible();
  await ctx.close();
});

// @feature:onboarding.get-started
test('the extension step ticks off once the extension signs in, not on the download (Xhk58YM4)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await shown(ctx);
  const a = await ctx.newPage();
  const user = `e2e-start-ext-${stamp()}`;
  await setUp(a, user);
  await a.getByTestId('empty-new-task').click();
  const title = a.getByTestId('new-task-card').getByLabel('Title');
  await title.fill('Read later');
  await title.press('Enter');
  await expect(tasks(a).filter({ hasText: 'Read later' })).toBeVisible();
  await a.getByTestId('start-fold').click();
  await a.getByTestId('start-toggle').click();
  // Open, and it says what ticks it off: the download alone doesn't.
  await expect(step(a, 'extension')).toHaveAttribute('data-state', 'open');
  await expect(step(a, 'extension')).toContainText("Done once you've logged in there");

  // The extension signs in (its pages are the web app; it names itself "Chrome extension" on
  // the account's device list, lib/app.svelte.ts registerDevice).
  const ext = await browser.newContext({ userAgent: 'Chrome extension', serviceWorkers: 'block' });
  // (Not hidden there, or that answer syncs over and hides the list here.)
  await shown(ext);
  const b = await ext.newPage();
  await signedInOnly(b, user);
  await b.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await b.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(tasks(b).filter({ hasText: 'Read later' })).toBeVisible();

  // The computer's checklist ticks it off, with no press there.
  await expect(step(a, 'extension')).toHaveAttribute('data-state', 'done', { timeout: 20_000 });
  await ext.close();
  await ctx.close();
});
