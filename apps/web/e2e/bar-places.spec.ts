import {
  expect,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Locator,
  type Page,
} from '@playwright/test';
import { openNavMenu, phoneTool, setUp, shifted, test, touchAgain, withMotion } from './helpers';

/**
 * The phone bar's four places (iaCy6q3W): Inbox · Today · + ·
 * Search · Browse, the first, second and fourth button places the user picks (a hold on any of
 * them, Search too, or Settings › Appearance › Bottom bar). Picking what another place holds swaps
 * the two. Areas are places too. And pulled down at its top, a list opens the search; a list that
 * opens shows that pull for a moment, at most three times on a device, never once it was used.
 */

type Point = { x: number; y: number };

/** Raw touches with their own timestamps (CDP calls arrive tens of ms apart on a busy page) */
function finger(cdp: CDPSession) {
  let t = Date.now() / 1000;
  const send = (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    p?: Point,
    { gap = 0.016, clock = true } = {},
  ) => {
    // (Never behind the clock: a hold that waited for its card is as long as it really was)
    t = clock ? Math.max(t + gap, Date.now() / 1000) : t + gap;
    return cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: p ? [{ x: p.x, y: p.y }] : [],
      timestamp: t,
    });
  };
  return {
    down: (p: Point) => send('touchStart', p, { gap: 0 }),
    move: (p: Point) => send('touchMove', p),
    /** Right on after the last one, however long the page took for that: a real finger doesn't wait
     * for the page, and its touch would be a hold (0eO9TSnX) */
    moveOn: (p: Point) => send('touchMove', p, { clock: false }),
    up: () => send('touchEnd'),
  };
}

async function centre(l: Locator): Promise<Point> {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

const slot = (a: Page, i: number) => a.getByTestId(`fab-slot-${i}`);
/** The bar's buttons from left to right, by their names (+ as '+': its name follows the tool) */
const barOrder = (a: Page) =>
  a
    .getByTestId('nav-bar')
    .locator(
      '[data-testid^=fab-slot-], [data-testid=fab-go], [data-testid=fab-add], [data-testid=fab-places]',
    )
    .evaluateAll((els) =>
      els
        .map((el) => ({
          x: el.getBoundingClientRect().left,
          name:
            el.getAttribute('data-testid') === 'fab-add'
              ? '+'
              : (el.getAttribute('aria-label') ?? ''),
        }))
        .sort((p, q) => p.x - q.x)
        .map((b) => b.name),
    );

// @feature:views.phone-bar @feature:settings.bottom-bar
test('phone bar: four places, held to pick (Search too), areas, swaps, in Settings too', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(
    a,
    `e2e-bar-places-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      // An area of their own, Work, with Groceries in it.
      const work = await s.list('Work');
      await s.set(work, { kind: 'area' });
      await s.set(await s.list('Groceries', { tasks: ['Milk'] }), { parent: work.id });
    },
  );
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  const f = finger(await ctx.newCDPSession(a));
  const picker = a.getByTestId('nav-menu-slot');
  /** Holds a bar button until its place picker opens, lets go there (it stays open) */
  const hold = async (button: Locator) => {
    // (The last picker gone first: closing, it keeps its test ID, and a hold let go on it early
    // is a tap)
    await expect(picker).toHaveCount(0);
    await f.down(await centre(button));
    await expect(picker).toBeVisible();
    await f.up();
  };
  const pick = (name: string) =>
    picker.getByRole('menuitem').filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) });

  // By default: Inbox · Today · Search · Routines · Browse, + above the bar's right end.
  await expect
    .poll(() => barOrder(a))
    .toEqual(['Inbox', 'Today', 'Search', 'Routines', 'Browse', '+']);

  // Search held: the place picker, Search lit in it. The views, the tools (Search with them) and
  // the areas with their lists, in groups; a list a step in under its area.
  await hold(a.getByTestId('fab-go'));
  await expect(pick('Search')).toHaveAttribute('aria-current', /.+/);
  const top = async (l: Locator) => (await l.boundingBox())!.y;
  expect(await top(pick('Inbox'))).toBeLessThan(await top(pick('Search')));
  expect(await top(pick('Search'))).toBeLessThan(await top(pick('Work')));
  expect(await top(pick('Work'))).toBeLessThan(await top(pick('Groceries')));
  const iconX = async (l: Locator) => (await l.locator(':scope > :first-child').boundingBox())!.x;
  expect(await iconX(pick('Groceries'))).toBeGreaterThan(await iconX(pick('Work')));
  await expect(picker.getByTestId('nav-slot-rule')).not.toHaveCount(0);

  // Today picked for Search's place: Today held one already, so the two swap.
  await pick('Today').tap();
  await expect(picker).toBeHidden();
  await expect
    .poll(() => barOrder(a))
    .toEqual(['Inbox', 'Search', 'Today', 'Routines', 'Browse', '+']);
  await expect(a.getByTestId('fab-go')).toHaveCount(1);

  // An area is a place too: the Inbox's place held, Work picked, it opens the area.
  await hold(slot(a, 0));
  await pick('Work').tap();
  await expect(slot(a, 0)).toHaveAccessibleName('Work');
  await slot(a, 0).tap();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Work');
  await expect(slot(a, 0)).toHaveAttribute('aria-current', 'page');

  // A tool too: Routines in the third place (it held the fourth: the two swap).
  await hold(slot(a, 2));
  await pick('Routines').tap();
  await expect(slot(a, 2)).toHaveAccessibleName('Routines');
  await expect(slot(a, 3)).toHaveAccessibleName('Today');
  await slot(a, 2).tap();
  await expect(a).toHaveURL(/\/routines$/);

  // Settings › Appearance › Bottom bar: the same four places; picking Search for the first swaps
  // it with the second, and the bar follows.
  const browse = await openNavMenu(a, 'places');
  await browse.getByTestId('browse-settings').tap();
  await a.getByRole('tab', { name: 'Appearance' }).tap();
  const group = a.getByTestId('settings-bottom-bar');
  await expect(group).toBeVisible();
  const place = (n: number) => group.getByTestId(`bar-slot-${n}`);
  await expect(place(0)).toContainText('Work');
  await expect(place(1)).toContainText('Search');
  await expect(place(2)).toContainText('Routines');
  await expect(place(3)).toContainText('Today');
  await place(0).tap();
  await a.getByRole('option', { name: 'Search', exact: true }).tap();
  await expect(place(0)).toContainText('Search');
  await expect(place(1)).toContainText('Work');
  await a.keyboard.press('Escape');
  await a.keyboard.press('Escape');
  await expect(group).toBeHidden();
  await expect
    .poll(() => barOrder(a))
    .toEqual(['Search', 'Work', 'Routines', 'Today', 'Browse', '+']);

  // Kept on this device.
  await a.reload();
  await expect
    .poll(() => barOrder(a))
    .toEqual(['Search', 'Work', 'Routines', 'Today', 'Browse', '+']);
  await ctx.close();
});

// @feature:settings.bottom-bar
test('phone bar: a place whose list is gone falls back to one no other place holds', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-bar-gone-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  // Search in the first place, a list since deleted in the third.
  await a.evaluate(() =>
    localStorage.setItem('ensydo:bar-slots', JSON.stringify(['search', 'today', 'gone-list'])),
  );
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  // The third place opens the Inbox, not Search a second time; the fourth Routines (none stored).
  await expect
    .poll(() => barOrder(a))
    .toEqual(['Search', 'Today', 'Inbox', 'Routines', 'Browse', '+']);
  await expect(a.getByTestId('fab-go')).toHaveCount(1);
  await ctx.close();
});

/** How often the pull's hint has played on this page (the dropped field moving on its own) */
const peeks = (a: Page) => a.evaluate(() => (window as unknown as { __peeks: number }).__peeks);

/** Counts the hint's plays on each page: the dropped field come into sight with no finger down */
async function countPeeks(ctx: BrowserContext) {
  await ctx.addInitScript(() => {
    let down = 0;
    addEventListener('touchstart', () => down++, true);
    addEventListener('touchend', () => (down = Math.max(0, down - 1)), true);
    const w = window as unknown as { __peeks: number };
    w.__peeks = 0;
    // Each frame: the field come into sight with no finger on the screen is a peek.
    let shown = false;
    const look = () => {
      const field = document.querySelector('[data-pull-field]');
      const now = !!field && Number(getComputedStyle(field).opacity) > 0.5;
      if (now && !shown && !down) w.__peeks++;
      shown = now;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

/**
 * A phone on which the hint was never shown (e2e marks it learned for the other specs), started
 * afresh: the Inbox it opens on is the first list to show it.
 */
async function freshPhone(browser: Browser) {
  // (With motion: the hint is motion, none with reduced motion.)
  const ctx = await browser.newContext({ ...withMotion, hasTouch: true, isMobile: true });
  await countPeeks(ctx);
  const a = await ctx.newPage();
  await setUp(a, `e2e-pull-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, async (s) => {
    for (const n of LISTS) await s.list(n, { tasks: [`${n} task`] });
  });
  await a.setViewportSize({ width: 390, height: 844 });
  // Only as the page starts again: set on this one, a phone already, its Inbox could show the hint
  // before the reload, and one of the three was gone. (Once: a later start keeps the count.)
  await a.addInitScript(() => {
    if (sessionStorage.getItem('e2e:no-peeks-yet')) return;
    sessionStorage.setItem('e2e:no-peeks-yet', '1');
    localStorage.setItem('ensydo:pull-peeks', '0');
  });
  await touchAgain(a);
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Inbox');
  await expect.poll(() => peeks(a), { message: 'the Inbox peeked' }).toBe(1);
  return { ctx, a, f: finger(await ctx.newCDPSession(a)) };
}
const LISTS = ['Alpha', 'Bravo', 'Charlie'];

/** Opens a list from Browse and waits for its title */
async function openList(a: Page, name: string) {
  const browse = await openNavMenu(a, 'places');
  await browse.getByTestId('list-name').filter({ hasText: name }).tap();
  await expect(browse).toHaveCount(0);
  await expect(a.getByRole('heading', { level: 1 })).toHaveText(name);
}

/**
 * Pulls the view down from its top, past where the search opens, and lets go: from the pane's
 * middle, or from `on`'s
 */
async function pullDown(a: Page, f: ReturnType<typeof finger>, on?: Locator) {
  const main = (await (on ?? a.locator('[data-list-pane]')).boundingBox())!;
  const from = { x: main.x + main.width / 2, y: main.y + main.height / 2 };
  await f.down(from);
  for (let i = 1; i <= 15; i++) await f.moveOn({ x: from.x, y: from.y + i * 16 });
  await f.up();
}

/**
 * Nothing says "it won't play": the hint comes within a second of a list settling, so two seconds
 * without one is none.
 */
async function noPeek(a: Page, before: number) {
  await a.waitForTimeout(2000);
  expect(await peeks(a)).toBe(before);
}

// @feature:search.open-shortcut
test('phone: a list pulled down at its top opens the search, its field ready to type', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(
    a,
    `e2e-pull-search-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      s.open(await s.list('Groceries', { tasks: ['Milk'] }));
    },
  );
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  const f = finger(await ctx.newCDPSession(a));
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Groceries');

  await pullDown(a, f);
  const search = a.getByTestId('fs-float');
  await expect(search).toBeVisible();
  await expect(a.getByTestId('fs-input')).toBeFocused();
  // It finds what's typed, as Search's does.
  await a.keyboard.type('Milk');
  await expect(search.getByTestId('fs-result').filter({ hasText: 'Milk' })).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(search).toBeHidden();
  await ctx.close();
});

test(
  "phone: the search pulled down is as wide as Search's from the bar (KJ4Ax2lI)",
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
    const a = await ctx.newPage();
    await setUp(a, `e2e-pull-width-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    await touchAgain(a);
    await a.setViewportSize({ width: 390, height: 844 });
    const f = finger(await ctx.newCDPSession(a));
    await expect(a.getByRole('heading', { level: 1 })).toHaveText('Inbox');
    const search = a.getByTestId('fs-float');
    const sides = async () => {
      await expect(a.getByTestId('fs-input')).toBeFocused();
      const r = (await search.boundingBox())!;
      return { left: Math.round(r.x), right: Math.round(r.x + r.width) };
    };

    // Search tapped, and again for the keyboard: the bar's card comes loose as the search.
    const go = a.getByTestId('fab-go');
    await go.tap();
    await expect(a.getByTestId('nav-menu-go')).toBeVisible();
    await go.tap();
    const tapped = await sides();
    await a.keyboard.press('Escape');
    await expect(search).toBeHidden();

    await pullDown(a, f);
    expect(await sides(), 'the same sides as the tapped one').toEqual(tapped);
    await ctx.close();
  },
);

test(
  'phone: the pull hint plays when a list opens, three times on a device',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await freshPhone(browser);
    // One peek is one appearance: the field stays in sight while it's held, and doesn't vanish and
    // come back for the way up (X6hx668Y round 6: "the search bar peeks twice").
    await noPeek(a, 1);
    // The Inbox was the first; two more lists show it, once each.
    for (const [i, name] of LISTS.slice(0, 2).entries()) {
      await openList(a, name);
      await expect.poll(() => peeks(a), { message: `${name} peeked` }).toBe(i + 2);
    }
    // The fourth list: no more.
    await openList(a, LISTS[2]!);
    await noPeek(a, 3);
    await ctx.close();
  },
);

test(
  'phone: once pulled to search, the pull hint stops',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a, f } = await freshPhone(browser);
    await pullDown(a, f);
    await expect(a.getByTestId('fs-float')).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('fs-float')).toBeHidden();
    await openList(a, LISTS[0]!);
    await noPeek(a, 1);
    await ctx.close();
  },
);

/** The pull opened the floating search; Escape closes it again */
async function searchOpened(a: Page, where: string) {
  const search = a.getByTestId('fs-float');
  await expect(search, `the pull opened the search (${where})`).toBeVisible();
  await expect(a.getByTestId('fs-input')).toBeFocused();
  await a.keyboard.press('Escape');
  await expect(search).toBeHidden();
}

// @feature:search.open-shortcut
test('phone: every view pulls down to search: Habits, a board, the calendar by month and by day (zwPKuwNj)', async ({
  browser,
}) => {
  test.skip(shifted, 'pins its own clock');
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  // Today's day opens its hours an hour and a half before now: run at noon, so they open scrolled
  // down at any time of day (before 1:30 they rightly start at the top: the runners went red at 00:01, kQcdjqvD).
  const noon = new Date();
  noon.setHours(12, 0, 0, 0);
  await a.clock.install({ time: noon });
  await setUp(
    a,
    `e2e-pull-views-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      s.open(await s.list('Project', { layout: 'board', sections: ['Doing'], tasks: ['Idea'] }));
    },
  );
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  const f = finger(await ctx.newCDPSession(a));

  await expect(a.getByTestId('board')).toBeVisible();
  await pullDown(a, f);
  await searchOpened(a, 'a board');

  await phoneTool(a, 'habits');
  await expect(a.getByTestId('habits')).toBeVisible();
  await pullDown(a, f);
  await searchOpened(a, 'Habits');

  await phoneTool(a, 'calendar');
  // The month, the phone's first range: it fills the screen
  await expect(a.getByTestId('calendar-month')).toBeVisible();
  await pullDown(a, f);
  await searchOpened(a, 'Month');

  // A range from the View sheet
  const range = async (id: 'day' | 'week' | 'month') => {
    await a.getByTestId('calendar-page').getByTestId('view-options').tap();
    await a.getByTestId(`view-sheet-range:${id}`).tap();
    await expect(a.getByTestId(`view-sheet-range:${id}`)).toHaveCount(0);
  };
  // A day opens at the morning: a pull in its hours scrolls them, from the day's heading above
  // them opens the search.
  await range('day');
  const hours = a.getByTestId('calendar-hours');
  await expect.poll(() => hours.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await pullDown(a, f, hours);
  await a.waitForTimeout(500);
  await expect(a.getByTestId('fs-float')).toHaveCount(0);
  const head = a
    .getByTestId('calendar-grid')
    .filter({ has: hours })
    .getByTestId('calendar-day-head')
    .first();
  await pullDown(a, f, head);
  await searchOpened(a, 'Day');
  await ctx.close();
});
