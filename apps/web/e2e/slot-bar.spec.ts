import { expect, type CDPSession, type Locator } from '@playwright/test';
import { setUp, test, touchAgain } from './helpers';

/**
 * The phone bar (the Slots bar, Ovy1Kd6n): Inbox · Today · + · Search · Browse. A slot
 * opens its place at a tap (Today's again: Upcoming), slid right offers the other places in the
 * bar and, held, picks another; Search opens its card (tapped again, Search itself), slid left
 * offers the recent lists in the bar, held picks its place too (it's the third place, iaCy6q3W);
 * its card has the list's sections; Browse slid left offers the sections in the bar.
 */

type Point = { x: number; y: number };

/** Raw touches with their own timestamps (CDP calls arrive tens of ms apart on a busy page) */
function finger(cdp: CDPSession) {
  let t = Date.now() / 1000;
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: Point, gap = 0.016) => {
    t += gap;
    return cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: p ? [{ x: p.x, y: p.y }] : [],
      timestamp: t,
    });
  };
  return {
    down: (p: Point) => send('touchStart', p, 0),
    move: (p: Point) => send('touchMove', p),
    up: () => send('touchEnd'),
  };
}

async function centre(l: Locator): Promise<Point> {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

// @feature:views.phone-bar
test('phone slot bar: slots, Today again, slides, Search, Browse', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  let groceries = '';
  let work = '';
  await setUp(
    a,
    `e2e-slot-bar-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      await s.tasks(s.inbox, ['Call the dentist']);
      work = (await s.list('Work', { tasks: ['Write the notes'] })).path;
      const g = await s.list('Groceries', {
        sections: ['Fridge', 'Pantry'],
        tasks: [
          { title: 'Milk', section: 'Fridge' },
          { title: 'Rice', section: 'Pantry' },
        ],
      });
      groceries = g.path;
      s.open(g);
    },
  );
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  const f = finger(await ctx.newCDPSession(a));

  // The bar: two slots, +, Search (the third place) and Browse; no Me or View of their own.
  const slot = (i: number) => a.getByTestId(`fab-slot-${i}`);
  await expect(slot(0)).toHaveAccessibleName('Inbox');
  await expect(slot(1)).toHaveAccessibleName('Today');
  await expect(a.getByTestId('fab-places')).toHaveAccessibleName('Browse');
  await expect(a.getByTestId('fab-tools')).toHaveCount(0);
  await expect(a.getByTestId('fab-view')).toHaveCount(0);

  // A tap on a slot opens its place; the slot says you're there.
  await slot(0).tap();
  await expect(slot(0)).toHaveAttribute('aria-current', 'page');
  await expect(slot(0).getByTestId('slot-here')).toBeVisible();
  await expect(slot(1).getByTestId('slot-here')).toHaveCount(0);
  await expect(a.getByTestId('task-title').filter({ hasText: 'Call the dentist' })).toBeVisible();

  // Today's slot: Today; tapped again, Upcoming, and the slot says so; again, Today.
  await slot(1).tap();
  await expect(a).toHaveURL(/\/today$/);
  await slot(1).tap();
  await expect(a).toHaveURL(/\/upcoming$/);
  await expect(slot(1)).toHaveAccessibleName('Upcoming');
  await expect(slot(1)).toHaveAttribute('aria-current', 'page');
  await slot(1).tap();
  await expect(a).toHaveURL(/\/today$/);
  await expect(slot(1)).toHaveAccessibleName('Today');

  // A slot slid right: the places no slot opens take the bar; let go on Upcoming, it opens, and
  // the slots stay as they were (reached this way, the pill doesn't show it).
  const inbox = await centre(slot(0));
  await f.down(inbox);
  for (let i = 1; i <= 6; i++) await f.move({ x: inbox.x + i * 8, y: inbox.y });
  const places = a.getByTestId('nav-places-strip');
  await expect(places).toBeVisible();
  await expect(places.locator('[data-recent]').filter({ hasText: 'Inbox' })).toHaveCount(0);
  const upcoming = places.locator('[data-recent]').filter({ hasText: 'Upcoming' });
  await f.move({ x: (await centre(upcoming)).x, y: inbox.y });
  await expect(upcoming).toHaveAttribute('data-hot', 'true');
  await f.up();
  await expect(a).toHaveURL(/\/upcoming$/);
  await expect(places).toHaveCount(0);
  await expect(slot(0)).toHaveAccessibleName('Inbox');
  await expect(slot(1)).toHaveAccessibleName('Today');

  // Search slid left: the recent lists in the bar; let go on Groceries, it opens.
  const go = a.getByTestId('fab-go');
  const from = await centre(go);
  await f.down(from);
  for (let i = 1; i <= 6; i++) await f.move({ x: from.x - i * 8, y: from.y });
  const strip = a.getByTestId('nav-recent-strip');
  await expect(strip).toBeVisible();
  const chip = strip.locator('[data-recent]').filter({ hasText: 'Groceries' });
  const at = await centre(chip);
  await f.move({ x: at.x, y: from.y });
  await expect(chip).toHaveAttribute('data-hot', 'true');
  await f.up();
  await expect(a).toHaveURL(new RegExp(`${groceries}$`));
  await expect(strip).toHaveCount(0);

  // Search held: the place picker, as a slot's (Search lit in it); let go, it stays open.
  await f.down(from);
  const searchPicker = a.getByTestId('nav-menu-slot');
  await expect(searchPicker).toBeVisible();
  await expect(searchPicker.locator('[data-nav-item="slot-pick:search"]')).toHaveAttribute(
    'aria-current',
    /.+/,
  );
  await f.up();
  await a.keyboard.press('Escape');
  await expect(searchPicker).toBeHidden();

  // Search tapped: its card, the search bar at its top (no sections: the jump menu has them,
  // Te60Nzzu); tapped again, the floating search.
  await expect(go).toHaveAccessibleName('Search');
  const card = a.getByTestId('nav-menu-go');
  await go.tap();
  await expect(card).toBeVisible();
  await expect(card.getByTestId('nav-search')).toBeVisible();
  await expect(card.getByTestId('fs-section')).toHaveCount(0);
  await go.tap();
  // (The floating search: e2e/float-search.spec.ts)
  await expect(a.getByTestId('fs-float')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('fs-float')).toBeHidden();

  // A slot held: its card; Work picked there, the slot opens Work from now on.
  await f.down(await centre(slot(0)));
  const picker = a.getByTestId('nav-menu-slot');
  await expect(picker).toBeVisible();
  await f.up();
  await picker.getByText('Work', { exact: true }).tap();
  await expect(picker).toBeHidden();
  await expect(slot(0)).toHaveAccessibleName('Work');
  await slot(0).tap();
  await expect(a).toHaveURL(new RegExp(`${work}$`));

  // View: beside the list's ⋯, as on the desktop; a normal sheet, not one of the bar's cards
  // (IcyrKPKB).
  await a.getByTestId('view-options').tap();
  await expect(a.getByTestId('view-sheet')).toBeVisible();
  await expect(a.locator('[data-testid^=nav-menu-]')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('view-sheet')).toBeHidden();

  // Browse: the desktop's sidebar, its head with Updates and Settings; a list picked there opens.
  await a.getByTestId('fab-places').tap();
  const browse = a.getByTestId('nav-menu-places');
  await expect(browse).toBeVisible();
  await expect(browse.getByTestId('browse-updates')).toBeVisible();
  await expect(browse.getByTestId('browse-settings')).toBeVisible();
  await expect(browse.getByTestId('sidebar-add')).toHaveCount(0);
  // Support Ensydo at its bottom, as on the desktop (a server without billing).
  await expect(browse.getByTestId('sidebar-support')).toHaveText('Support Ensydo');
  // Its row: the tool the pill lacks (Calendar) and four grey favourites (browse-row.spec.ts).
  const tools = browse.getByTestId('tools');
  await expect(tools.getByTestId(/^tool-/)).toHaveCount(1);
  await expect(tools.getByTestId('tool-calendar')).toBeVisible();
  await expect(tools.getByTestId('browse-cell-empty')).toHaveCount(4);
  // New is the last row of the lists, not fixed under them (more room for the lists).
  await expect(browse.getByTestId('all-lists-box').getByTestId('sidebar-new')).toHaveCount(1);
  // New and the name open sheets, not dropdowns.
  await browse.getByTestId('sidebar-new').tap();
  await expect(a.getByTestId('new-sheet')).toBeVisible();
  await expect(browse).toBeHidden();
  await expect(a.getByTestId('new-sheet').getByTestId('new-area')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('new-sheet')).toBeHidden();
  await a.getByTestId('fab-places').tap();
  await browse.getByTestId('sidebar-account').tap();
  await expect(a.getByTestId('account-sheet')).toBeVisible();
  await expect(browse).toBeHidden();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('account-sheet')).toBeHidden();
  await a.getByTestId('fab-places').tap();
  await browse.getByTestId('list-name').filter({ hasText: 'Groceries' }).tap();
  await expect(browse).toBeHidden();
  await expect(a).toHaveURL(new RegExp(`${groceries}$`));

  // Browse slid left: the list's sections take the bar; let go on Pantry, no card opens.
  const browseAt = await centre(a.getByTestId('fab-places'));
  await f.down(browseAt);
  for (let i = 1; i <= 6; i++) await f.move({ x: browseAt.x - i * 8, y: browseAt.y });
  const sectionStrip = a.getByTestId('nav-sections-strip');
  await expect(sectionStrip).toBeVisible();
  await expect(sectionStrip.locator('[data-recent]')).toHaveText([/Fridge/, /Pantry/]);
  const pantryChip = sectionStrip.locator('[data-recent]').filter({ hasText: 'Pantry' });
  await f.move({ x: (await centre(pantryChip)).x, y: browseAt.y });
  await expect(pantryChip).toHaveAttribute('data-hot', 'true');
  await f.up();
  await expect(sectionStrip).toHaveCount(0);
  await expect(browse).toBeHidden();

  await ctx.close();
});

// @feature:views.phone-bar
test('phones: Browse opens on the list you are in, at its top while that shows there; lists flush', async ({
  browser,
}) => {
  // (vIl5nC53: it opened on the list you were in, in the middle of its box, and kept where it
  // was scrolled to between opens. qvCM9l7U: a list far down didn't show at all, and the lists
  // were indented under their areas' headings.)
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  const names = Array.from({ length: 30 }, (_, i) => `List ${String(i + 1).padStart(2, '0')}`);
  await setUp(a, `e2e-browse-top-${Date.now()}`, async (s) => {
    // (Two areas of their own, Home with the lists and Work with the last: areas show with their
    // headings.)
    await s.set(await s.list('Home'), { kind: 'area' });
    let last;
    for (const n of names) last = await s.list(n);
    const work = await s.list('Work');
    await s.set(work, { kind: 'area' });
    await s.set(last!, { parent: work.id });
    s.open(last!);
  });
  await a.setViewportSize({ width: 390, height: 800 });
  await touchAgain(a);
  const box = a.getByTestId('all-lists-box');
  const inbox = box.getByRole('link', { name: /^Inbox/ }).first();
  const row = (name: string) => box.getByRole('link', { name, exact: true });
  /** Every scroller in Browse's box, at its top */
  const atTop = () =>
    box.evaluate((el) =>
      [el, ...el.querySelectorAll<HTMLElement>('*')]
        .filter(
          (e) =>
            e.scrollHeight > e.clientHeight && /auto|scroll/.test(getComputedStyle(e).overflowY),
        )
        .every((e) => e.scrollTop === 0),
    );
  /** The open place's row shows whole, with a row's room under it (the edge's fade) */
  const litShows = () =>
    box.evaluate((el) => {
      const lit = el.querySelector<HTMLElement>('[aria-current=page]')!;
      const r = lit.getBoundingClientRect();
      const s = lit.closest<HTMLElement>('[data-slot=sidebar-content]')!.getBoundingClientRect();
      return r.top >= s.top - 0.5 && r.bottom + r.height <= s.bottom + 1;
    });
  const open = async () => {
    await a.getByTestId('fab-places').tap();
    await expect(a.getByTestId('nav-menu-places')).toBeVisible();
  };
  const close = async () => {
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('nav-menu-places')).toHaveCount(0);
  };

  // In the last of 30 lists: Browse opens scrolled down to it.
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('List 30');
  await open();
  await expect(row('List 30')).toHaveAttribute('aria-current', 'page');
  await expect.poll(litShows).toBe(true);
  await expect.poll(atTop).toBe(false);
  // The lists and their areas' headings flush with the places above them: their icons centred on
  // the Inbox's.
  const iconX = (l: Locator) =>
    l
      .locator('svg')
      .first()
      .evaluate((e) => {
        const r = e.getBoundingClientRect();
        return Math.round(r.left + r.width / 2);
      });
  const work = box.getByTestId('area').filter({ hasText: 'Work' });
  const x = await iconX(inbox);
  expect(await iconX(row('List 30'))).toBe(x);
  expect(await iconX(work.getByTestId('area-name'))).toBe(x);
  // Work folded, List 30 hidden in it: Browse opens scrolled to Work's heading.
  await work.getByTestId('fold-area').tap();
  await expect(row('List 30')).toHaveCount(0);
  await close();
  await open();
  await expect.poll(atTop).toBe(false);
  await expect(work).toBeInViewport({ ratio: 1 });
  await work.getByTestId('fold-area').tap();
  await expect(row('List 30')).toBeVisible();

  // In the Inbox, which shows at the top: Browse opens at its top, the Inbox in sight, even
  // after it was scrolled down and closed. (The Inbox: since Browse opens at half the screen,
  // n16jmtsq, the first list under the places is out of sight at its top on this screen.)
  await inbox.tap();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Inbox');
  await open();
  await expect.poll(atTop).toBe(true);
  await expect(inbox).toBeInViewport({ ratio: 1 });
  await box.evaluate((el) => {
    for (const e of [el, ...el.querySelectorAll<HTMLElement>('*')])
      if (/auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight;
  });
  await expect.poll(atTop).toBe(false);
  await close();
  await open();
  await expect.poll(atTop).toBe(true);
  await expect(inbox).toBeInViewport({ ratio: 1 });
  // The same opened again while the last close still shrinks the card.
  await box.evaluate((el) => {
    for (const e of [el, ...el.querySelectorAll<HTMLElement>('*')])
      if (/auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight;
  });
  await expect.poll(atTop).toBe(false);
  await a.keyboard.press('Escape');
  await open();
  await expect.poll(atTop).toBe(true);
  await ctx.close();
});

// @feature:views.phone-bar
test('phones: Today tapped while Search or Browse is open over it closes the card, stays on Today', async ({
  browser,
}) => {
  // (It goes on to Upcoming, as Today tapped again does.)
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-today-card-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  await a.setViewportSize({ width: 390, height: 844 });
  await touchAgain(a);
  const bar = a.getByTestId('nav-bar');
  const today = a.getByTestId('fab-slot-1');
  await today.tap();
  await expect(a).toHaveURL(/\/today$/);
  for (const card of ['fab-go', 'fab-places']) {
    await a.getByTestId(card).tap();
    await expect(bar).toHaveAttribute('data-card', '');
    await today.tap();
    await expect(bar).not.toHaveAttribute('data-card');
    await expect(a).toHaveURL(/\/today$/);
    await expect(today).toHaveAccessibleName('Today');
  }
  // Today itself, tapped again with no card: Upcoming, as before.
  await today.tap();
  await expect(a).toHaveURL(/\/upcoming$/);
  await ctx.close();
});
