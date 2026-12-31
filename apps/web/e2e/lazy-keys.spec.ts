import { expect, type Page, type Route } from '@playwright/test';
import { localDay, test, openSettings, setUp, tasks } from './helpers';

/**
 * Keys pressed while a dialog is still loading (its part comes on its own, lib/lazy.svelte.ts;
 * oLwhlMyZ): ⌘K and typing at once, Escape right after opening Settings, a link to Settings
 * whose part comes after the list. The part's file is
 * held back here until the keys are in, as on a slow connection before the idle prefetch got
 * to it; service workers blocked, or the cached file would come from there.
 */

/**
 * The chunk the route asks for, fetched: null when the fetch or reading its body fails, as both do
 * when the test closes its context meanwhile ("Response has been disposed"); nothing waits then.
 */
async function fetched(route: Route) {
  const response = await route.fetch().catch(() => null);
  const body = await response?.text().catch(() => null);
  return response && body != null ? { response, body } : null;
}

/** Holds the app's chunk holding `marker` back until the returned function is called */
async function holdPart(page: Page, marker: string) {
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  let asked = false;
  let markDone!: () => void;
  const done = new Promise<void>((r) => (markDone = r));
  await page.route('**/_app/immutable/chunks/*.js', async (route) => {
    const got = await fetched(route);
    if (!got) return;
    const { response, body } = got;
    const held = body.includes(marker);
    if (held) {
      asked = true;
      await released;
    }
    await route.fulfill({ response, body });
    if (held) markDone();
  });
  return { release, asked: () => asked, done };
}

// @feature:keys.search-palette @feature:search.open-shortcut
test('⌘K and typing at once: what was typed while search loaded is the search, not shortcuts', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
  });
  const a = await ctx.newPage();
  const search = await holdPart(a, 'search-dialog');
  await setUp(a, `e2e-lazy-search-${Date.now()}`, (s) => s.tasks(s.inbox, ['Palette task']));
  await expect(tasks(a)).toHaveCount(1);
  // The open task's card is gone: T, S and the rest would act on the page.
  await a.keyboard.press('Escape');

  await a.keyboard.press('Control+k');
  await expect.poll(search.asked).toBe(true);
  // Typed (Backspace too) and chosen before the dialog is there.
  await a.keyboard.type('>go to upcomx');
  await a.keyboard.press('Backspace');
  await a.keyboard.type('ing');
  await a.keyboard.press('Enter');
  await expect(a.getByTestId('search-dialog')).toHaveCount(0);
  search.release();

  await expect(a.getByRole('heading', { name: 'Upcoming' })).toBeVisible();
  await expect(a.getByTestId('search-dialog')).toHaveCount(0);
  // None of it ran as a shortcut: no new task card, the task untouched.
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await a.getByTestId('list').filter({ hasText: 'Inbox' }).click();
  await expect(tasks(a)).toHaveCount(1);
  await expect(tasks(a).first()).toHaveText(/Palette task/);
  await expect(tasks(a).first().getByTestId('due')).toHaveCount(0);
  await ctx.close();
});

// @feature:habits.create @feature:keys.global
test('H and typing at once: what was typed while the routine editor loaded is its name (wfgdxuBA)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
  });
  const a = await ctx.newPage();
  const editor = await holdPart(a, 'habit-editor');
  await setUp(a, `e2e-lazy-habit-${Date.now()}`, (s) => s.tasks(s.inbox, ['Untouched']));
  await expect(tasks(a)).toHaveCount(1);
  await a.keyboard.press('Escape');

  const name = a.getByTestId('habit-editor').getByRole('textbox').first();
  await a.keyboard.press('h');
  await expect.poll(editor.asked).toBe(true);
  // T is a shortcut too: a new task.
  await a.keyboard.type('stretch');
  editor.release();
  await expect(a.getByTestId('habit-editor')).toBeVisible();
  await expect(name).toHaveValue('stretch');
  // And on, with the focus in the name.
  await a.keyboard.type('ing');
  await expect(name).toHaveValue('stretching');
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  // Called off, the next one starts empty.
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('habit-editor')).toHaveCount(0);
  await a.keyboard.press('h');
  await expect(name).toHaveValue('');
  await expect(tasks(a)).toHaveCount(1);
  await ctx.close();
});

// @feature:keys.global @feature:settings.sections-nav
test('Escape while Settings loads calls it off: it doesn’t come up afterwards over the app', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
  });
  const a = await ctx.newPage();
  const settings = await holdPart(a, 'settings-sheet');
  await setUp(a, `e2e-lazy-settings-${Date.now()}`);

  await openSettings(a);
  await expect.poll(settings.asked).toBe(true);
  await a.keyboard.press('Escape');
  settings.release();
  await settings.done;
  // Loaded (the next open is at once) but closed: the account menu answers. (A moment for it to
  // come up, as it did before.)
  await a.waitForTimeout(500);
  await expect(a.getByRole('dialog')).toHaveCount(0);
  await a.getByRole('button', { name: 'Account' }).first().click();
  await expect(a.getByTestId('open-settings')).toBeVisible();
  await a.getByTestId('open-settings').click();
  await expect(a.getByRole('dialog')).toBeVisible();
  await ctx.close();
});

// @feature:settings.sections-nav
test('a link to Settings opens them, even when their part comes after the list', async ({
  browser,
}) => {
  // The view's data was in before Settings' part: the URL followed the view (`/`) until they
  // were there, and Settings closed again when the app read it meanwhile (the Inbox instead of
  // the section the link named).
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-lazy-settings-link-${Date.now()}`, (s) => s.tasks(s.inbox, ['Link task']));
  const settings = await holdPart(a, 'settings-sheet');
  const urls: string[] = [];
  a.on('framenavigated', (f) => f === a.mainFrame() && urls.push(new URL(f.url()).pathname));
  await a.goto('/settings/notifications');
  await expect.poll(settings.asked).toBe(true);
  await expect(tasks(a)).toHaveCount(1);
  settings.release();
  await settings.done;
  await expect(a.getByRole('dialog').getByRole('heading', { name: 'Notifications' })).toBeVisible();
  await expect(a).toHaveURL(/\/settings\/notifications$/);
  expect(urls).not.toContain('/');
  await ctx.close();
});

// @feature:settings.sections-nav
test('Settings whose part can’t load are called off: the URL follows the views again', async ({
  browser,
}) => {
  // Left open (their part never there, offline or its file gone), the URL stopped following the
  // views: it waits for Settings to say where they are.
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
  });
  const a = await ctx.newPage();
  // Reloaded for it a moment ago (at most once a minute, lib/update.ts): this time it stays.
  await a.addInitScript(() => sessionStorage.setItem('ensydo:reloaded', String(Date.now())));
  let refused = false;
  await a.route('**/_app/immutable/chunks/*.js', async (route) => {
    const got = await fetched(route);
    if (!got) return;
    const { response, body } = got;
    if (body.includes('settings-sheet')) {
      refused = true;
      return route.abort();
    }
    await route.fulfill({ response, body });
  });
  await setUp(a, `e2e-lazy-settings-gone-${Date.now()}`);
  await openSettings(a);
  await expect.poll(() => refused, 'its part was asked for').toBe(true);
  await expect(a.getByRole('dialog')).toHaveCount(0);
  await a.getByRole('link', { name: 'Today' }).first().click();
  await expect(a).toHaveURL(/\/today$/);
  await ctx.close();
});

// @feature:keys.calendar
test('P right after picking the calendar, while it loads: Plan mode, not a lost key (agiJHkae)', async ({
  browser,
}) => {
  // Since the calendar loads on its own, the keys pressed before it was there went
  // to the page's shortcuts or nowhere: P for Plan was lost (calendar-view.spec's Plan tests
  // flaked on it), T made a task in the list instead of on the day.
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
  });
  const a = await ctx.newPage();
  const calendar = await holdPart(a, 'calendar-drop-preview');
  await setUp(a, `e2e-lazy-calendar-${Date.now()}`);

  await a.getByTestId('tool-calendar').click();
  await expect.poll(calendar.asked).toBe(true);
  await a.keyboard.press('p');
  await expect(a.getByTestId('calendar-page')).toHaveCount(0);
  calendar.release();

  await expect(a.getByTestId('calendar-tray')).toBeVisible();
  await ctx.close();
});

// @feature:account.menu
test('Enter and Tab on a button while Completed loads are the button’s, a menu opened then gets no key held before it (xDzlhfj8)', async ({
  browser,
}) => {
  // Held for the view as every key was, Enter on the account button right after opening Completed
  // opened nothing, and none of the keys came back once the view was there.
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
  });
  const a = await ctx.newPage();
  const completed = await holdPart(a, 'completed-view');
  await setUp(a, `e2e-lazy-completed-${Date.now()}`);
  const account = a.getByTestId('sidebar-account');
  const menu = a.getByRole('menu');

  await a.getByTestId('sidebar-history').click();
  await expect.poll(completed.asked).toBe(true);
  await account.focus();
  await a.keyboard.press('Enter');
  await expect(menu).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(account).toBeFocused();
  await a.keyboard.press('Tab');
  await expect(account).not.toBeFocused();
  // Enter on the page is kept; the menu opened after it doesn't get it once the view is there.
  await a.evaluate(() => (document.activeElement as HTMLElement).blur());
  await a.keyboard.press('Enter');
  await account.focus();
  await a.keyboard.press('Enter');
  // (On an item: what a key pressed now would run.)
  await a.keyboard.press('ArrowDown');
  await expect(menu.locator('[role^=menuitem]:focus')).toBeVisible();
  completed.release();
  await expect(a.getByTestId('completed-view')).toBeVisible();
  // (Pressed two frames after the view came.)
  await a.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 200))),
      ),
  );
  await expect(menu).toBeVisible();
  await expect(a.getByRole('dialog')).toHaveCount(0);
  await ctx.close();
});

// @feature:keys.global
test('? pressed while Completed loads comes once it’s there (xDzlhfj8)', async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
  });
  const a = await ctx.newPage();
  const completed = await holdPart(a, 'completed-view');
  await setUp(a, `e2e-lazy-completed-key-${Date.now()}`);
  await a.getByTestId('sidebar-history').click();
  await expect.poll(completed.asked).toBe(true);
  await a.keyboard.press('?');
  await expect(a.getByRole('dialog')).toHaveCount(0);
  completed.release();
  await expect(a.getByRole('dialog')).toBeVisible();
  await ctx.close();
});

// @feature:keys.search-palette
test('a part that fails to load ahead leaves the page alone; wanted, the page reloads for it (xDzlhfj8)', async ({
  browser,
}) => {
  // One lost request of the idle prefetch reloaded the page under the user.
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
  });
  const a = await ctx.newPage();
  let lost = 0;
  let back = false;
  await a.route('**/_app/immutable/chunks/*.js', async (route) => {
    const got = await fetched(route);
    if (!got) return;
    const { response, body } = got;
    if (!back && body.includes('search-dialog')) {
      lost++;
      return route.abort();
    }
    await route.fulfill({ response, body });
  });
  // Kept over a reload; one may come while the account is still being set up.
  await a.addInitScript(() => {
    const [nav] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    if (nav?.type === 'reload') sessionStorage.setItem('e2e:reloads', '1');
  });
  const reloads = () => a.evaluate(() => sessionStorage.getItem('e2e:reloads'));
  await setUp(a, `e2e-lazy-ahead-${Date.now()}`, (s) => s.tasks(s.inbox, ['Still here']));
  await expect(tasks(a)).toHaveCount(1);
  await expect.poll(() => lost).toBeGreaterThan(0);
  // A reload would come within a moment (it asks the server first).
  await a.waitForTimeout(1500);
  expect(await reloads()).toBeNull();

  // Wanted while its file still fails: now the page reloads for it.
  await a.keyboard.press('Control+k');
  // (The page may be going away as it's asked.)
  await expect.poll(() => reloads().catch(() => null)).toBe('1');
  back = true;
  await expect(tasks(a)).toHaveCount(1);
  await a.keyboard.press('Control+k');
  await expect(a.getByTestId('search-dialog')).toBeVisible();
  await ctx.close();
});

// @feature:settings.sections-nav
test('a stylesheet that fails to load ahead leaves the page alone; its part opens with it (xDzlhfj8)', async ({
  browser,
}) => {
  // Vite takes a stylesheet that failed once for loaded, and the page reloaded for it, under
  // someone signing in (tC557qOX: two quick Backs cancel what's loading).
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
  });
  const a = await ctx.newPage();
  let lost = 0;
  let back = false;
  await a.route('**/_app/immutable/assets/Settings.*.css', (route) => {
    if (back) return route.continue();
    lost++;
    return route.abort();
  });
  await a.addInitScript(() => {
    const [nav] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    if (nav?.type === 'reload') sessionStorage.setItem('e2e:reloads', '1');
  });
  await setUp(a, `e2e-lazy-style-${Date.now()}`, (s) => s.tasks(s.inbox, ['Still here']));
  await expect(tasks(a)).toHaveCount(1);
  await expect.poll(() => lost).toBeGreaterThan(0);
  // A reload would come within a moment (it asks the server first).
  await a.waitForTimeout(1500);
  // Still lost: that's nothing to the other parts.
  await a.keyboard.press('Control+k');
  await expect(a.getByTestId('search-dialog')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('search-dialog')).toBeHidden();
  back = true;
  await openSettings(a);
  await expect(a.getByRole('dialog')).toBeVisible();
  // (Its rules are there: a lost one's sheet has none.)
  expect(
    await a.evaluate(() =>
      [...document.styleSheets].some(
        (s) => s.href?.includes('/assets/Settings.') && s.cssRules.length > 0,
      ),
    ),
  ).toBe(true);
  expect(await a.evaluate(() => sessionStorage.getItem('e2e:reloads'))).toBeNull();
  await ctx.close();
});

// @feature:reminders.set
for (const [name, viewport] of [
  ['the date menu', { width: 1440, height: 900 }],
  ['the date sheet on a phone', { width: 390, height: 844 }],
] as const)
  test(`Reminder tapped in ${name} while its page loads: never an empty page first (BgjFBfdv)`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport, serviceWorkers: 'block' });
    const a = await ctx.newPage();
    const page = await holdPart(a, 'reminder-custom-');
    await setUp(a, `e2e-lazy-reminder-${viewport.width}-${Date.now()}`, (s) =>
      s.tasks(s.inbox, [{ title: 'Renew passport', start: { date: localDay(3), time: null } }]),
    );
    await tasks(a).getByTestId('task-title').click();
    await a.getByTestId('task-detail').getByRole('button', { name: 'When', exact: true }).click();
    // Every frame: is the Reminder page open without what's on it? (It would open small and jump.)
    await a.evaluate(() => {
      const w = window as unknown as { emptyPages: number };
      w.emptyPages = 0;
      const look = () => {
        if (
          document.querySelector('[data-panel=reminder]') &&
          !document.querySelector('[data-testid=reminders-start]')
        )
          w.emptyPages++;
        requestAnimationFrame(look);
      };
      look();
    });
    const menu = a.getByTestId('due-editor');
    await menu.locator('[data-row=reminder]').click();
    await expect.poll(page.asked).toBe(true);
    // The menu stays as it is until then.
    await expect(menu.locator('[data-row=reminder]')).toBeVisible();
    await expect(a.getByTestId('reminders-start')).toHaveCount(0);
    page.release();
    await expect(a.getByTestId('reminders-start')).toBeVisible();
    expect(await a.evaluate(() => (window as unknown as { emptyPages: number }).emptyPages)).toBe(
      0,
    );
    await ctx.close();
  });
