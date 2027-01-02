import { expect, type Locator } from '@playwright/test';
import {
  clipRide,
  test,
  frames,
  phoneTool,
  openNavMenu,
  phoneView,
  allLists,
  settled,
  setUp,
  tasks,
  toast,
  newList,
  addTask,
  openSettings,
  settingsTab,
  withMotion,
  withServiceWorker,
  reload,
  viewOptions,
} from './helpers';
import { STRIP } from '../src/lib/redesign-shell.svelte';

/**
 * The Tour opens once its lists, sections and tasks are written, one record after another: on a
 * busy runner that took longer than the 5 s expect default (layout.spec:853, Z8eNLuTu: ~2.5 s
 * at CPU throttle 4 beside 2 other workers, over 5 s in 2 of 4 runs).
 */
const TOUR = { timeout: 15_000 };

/**
 * The sidebar folded to its icon strip (the redesign's G2): in place at the window's left, the
 * row's icon within the strip (the pointer over it brings the sidebar out: the peek zone); right
 * of the strip, past the icons, the page, not the sidebar. (In the centred layout the folded
 * sidebar slid off the window, an empty strip.)
 */
const folded = (el: Locator) =>
  expect
    .poll(() =>
      el.evaluate((row, STRIP) => {
        const box = row.closest('[data-slot=sidebar-container]')!.getBoundingClientRect();
        const icon = row.querySelector('svg')!.getBoundingClientRect();
        const past = document.elementFromPoint(STRIP + 24, icon.y + icon.height / 2);
        return (
          box.x > -1 &&
          icon.x >= 0 &&
          icon.right <= STRIP &&
          !past?.closest('[data-slot=sidebar-container]')
        );
      }, STRIP),
    )
    .toBe(true);

// @feature:views.sidebar @feature:keys.global
test('the sidebar folds away from its foot, peeks out at the edge, the pin, shortcut and reload agree', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-fold-${Date.now()}`);
  const column = a.getByTestId('view').first();
  const close = a.getByTestId('sidebar-close');
  const open = a.getByTestId('sidebar-open');
  const pin = a.getByTestId('sidebar-pin');
  const collapsed = a.locator('[data-state=collapsed] [data-probe=sidebar]');

  // The toggle sits at the sidebar's foot; folded, the sidebar keeps a strip of its icons (the
  // redesign's G2), the strip is the way back (the round button at the bottom left is gone).
  await expect(column).toBeVisible();
  await expect(close).toHaveAttribute('aria-label', 'Hide sidebar');
  await expect(open).toHaveCount(0);
  await expect(pin).toHaveCount(0);
  await close.click();
  await folded(column);
  await expect(open).toBeHidden();

  // At the window's left edge it slides out over the page, and back once the pointer moves on.
  const edge = async () => {
    const b = (await a.getByTestId('sidebar-peek-zone').boundingBox())!;
    return b.x + b.width / 2;
  };
  await a.mouse.move(1000, 400);
  let x = await edge();
  await a.mouse.move(x, 400);
  await expect(column).toBeInViewport();
  await expect(pin).toBeVisible();
  // (It slides out, --motion-panel even with reduced motion: its New is uncovered once it's out.)
  await settled(a);
  // Its foot's left (New, back there since UgFUVoOw), over the folded sidebar's way back
  // (FEwNMsBC: also there)
  const add = a.getByTestId('sidebar-foot-new');
  const at = (await add.boundingBox())!;
  expect(
    await a.evaluate(
      ({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-testid=sidebar-foot-new]'),
      { x: at.x + 8, y: at.y + at.height / 2 },
    ),
  ).toBe(true);
  await a.mouse.move(x + 80, 400);
  await expect(column).toBeInViewport();
  await a.mouse.move(1100, 400);
  await folded(column);
  // The pin keeps it open.
  x = await edge();
  await a.mouse.move(x, 400);
  await pin.click();
  await a.mouse.move(1100, 400);
  await expect(column).toBeInViewport();
  await expect(pin).toHaveCount(0);
  await expect(close).toBeVisible();

  // Folded survives a reload; over the strip, its pin opens it again.
  await close.click();
  await a.reload();
  await expect(collapsed).toHaveCount(1);
  await folded(column);
  await a.mouse.move(await edge(), 400);
  await pin.click();
  await a.mouse.move(1100, 400);
  await expect(collapsed).toHaveCount(0);
  await expect(column).toBeInViewport();

  // The shortcut still works both ways.
  await a.keyboard.press('Control+\\');
  await expect(collapsed).toHaveCount(1);
  await a.keyboard.press('Control+\\');
  await expect(collapsed).toHaveCount(0);
  await expect(column).toBeInViewport();
  await ctx.close();
});

// @feature:views.url-links
test('the URL follows the view and the open task: bookmarks, Back, links to lists you lack', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-url-${Date.now()}`);
  await expect(a).toHaveURL(/\/$/);
  await newList(a);
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Groceries');
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(a).toHaveURL(/\/l\/[0-9A-Za-z]{8}$/);
  const listUrl = a.url();
  await addTask(a, 'Milk');

  // Opening a task puts it in the URL without a new history entry: in its own list, its link.
  await tasks(a).filter({ hasText: 'Milk' }).getByTestId('task-title').click();
  await expect(a).toHaveURL(/\/t\/[0-9A-Za-z]{8}$/);
  const taskUrl = a.url();
  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  await expect(a).toHaveURL(/\/today$/);
  await a.goBack();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Groceries');
  await expect(a).toHaveURL(taskUrl);
  await a.goBack();
  await expect(a).toHaveURL(/\/$/);
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Inbox');

  // A bookmark opens the list with the task.
  await a.goto(taskUrl);
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Groceries');
  await expect(a.getByTestId('task-detail').getByLabel('Title', { exact: true })).toHaveValue(
    'Milk',
  );
  await a.goto(listUrl);
  await expect(a.getByTestId('task-detail')).toHaveCount(0);

  // A list or task this user doesn't have: said so, and the Inbox instead.
  for (const unknown of ['/l/AAAAAAAA', '/t/AAAAAAAA']) {
    await a.goto(unknown);
    await expect(toast(a, "That list or task isn't shared with you")).toBeVisible();
    await expect(a.getByRole('heading', { level: 1 })).toHaveText('Inbox');
    await expect(a).toHaveURL(/\/$/);
  }
  await ctx.close();
});

test('narrower desktop window: the task opens in a side panel with the desktop layout', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-side-${Date.now()}`, (s) => s.tasks(s.inbox, ['In the panel']));
  await tasks(a).filter({ hasText: 'In the panel' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await expect(detail).toBeVisible();
  // Desktop menus (Move to from the place and in ⋯, tags in a popover), not the phone's sheets.
  await detail.getByTestId('detail-place').click();
  await expect(a.getByTestId('move-menu')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('move-menu')).toHaveCount(0);
  await detail.getByTestId('detail-more').click();
  await a.getByTestId('more-move').click();
  await expect(a.getByRole('menuitem', { name: 'Inbox' })).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByRole('menu')).toHaveCount(0);
  // Escape closed only the menu, not the panel.
  await expect(detail).toBeVisible();
  await detail.getByTestId('detail-more').click();
  await a.getByTestId('more-tags').click();
  await expect(a.getByTestId('tag-sheet')).toHaveCount(0);
  await expect(a.getByTestId('tag-dialog')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(detail).toBeVisible();
  // Nothing in it scrolls sideways.
  expect(
    await detail.evaluate(
      (el) =>
        [el, ...el.querySelectorAll('*')].filter(
          (e) =>
            ['auto', 'scroll'].includes(getComputedStyle(e).overflowX) &&
            e.scrollWidth > e.clientWidth + 1,
        ).length,
    ),
  ).toBe(0);
  // Escape closes the panel, also from the title field (what's typed there is kept).
  await detail.getByRole('textbox', { name: 'Title' }).fill('Panel, renamed');
  await a.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Panel, renamed' }).getByTestId('task-title').click();
  await expect(detail).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await ctx.close();
});

test('desktop list: the scroll area spans the pane; the wheel beside the list scrolls it', async ({
  browser,
}) => {
  // (Wide enough for the list in the middle: 200 px left of the island, gjwzs0xU)
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 600 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => {
    localStorage.setItem('ensydo:task-details', '"inline"');
  });
  await setUp(a, `e2e-scroll-${Date.now()}`, (s) =>
    s.tasks(
      s.inbox,
      Array.from({ length: 25 }, (_, i) => `Row ${i + 1}`),
    ),
  );
  await expect(tasks(a)).toHaveCount(25);
  const scroller = a.locator('main > div.overflow-y-auto');
  const main = await a.locator('main:has(> div.overflow-y-auto)').boundingBox();
  const box = await scroller.boundingBox();
  // The scrollbar is at the pane's right edge, not beside the column.
  expect(box!.x).toBeCloseTo(main!.x, 0);
  expect(box!.width).toBeCloseTo(main!.width, 0);
  const row = (await tasks(a).first().boundingBox())!;
  // The wheel over the empty side (between the sidebar island and the list) scrolls the list.
  await a.mouse.move(row.x - 16, main!.y + 300);
  await a.mouse.wheel(0, 400);
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
});

// @feature:views.sidebar
test("layout: the sidebar's tools, tasks open in place or in the side panel, phone Tasks tab", async ({
  browser,
}) => {
  // (With motion: it checks an animation.)
  const ctx = await browser.newContext({ ...withMotion, viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => {
    localStorage.setItem('ensydo:task-details', '"inline"');
  });
  await setUp(a, `e2e-layout-${Date.now()}`);
  const heading = a.getByRole('heading', { level: 1 });
  for (const t of ['Second', 'First']) {
    await addTask(a, t);
  }

  // Inline: a card over the row (2c: its title where the row's is). It rises from the row as one
  // piece (azenI0jP): opaque from the first frame, only the row's strip showing, grown to its full
  // size; Escape folds it back down into the row. Both are animated.
  await settled(a);
  const rowTitle = (await tasks(a)
    .filter({ hasText: 'First' })
    .getByTestId('task-title')
    .boundingBox())!;
  const grow = await frames(a, '[data-float-card]', () =>
    tasks(a).filter({ hasText: 'First' }).getByTestId('task-title').click(),
  );
  expect(grow[0]!.height).toBeLessThan(70);
  expect(grow.at(-1)!.height).toBeGreaterThan(100);
  expect(Math.min(...grow.map((f) => f.opacity))).toBeGreaterThan(0.95);
  const card = a.getByTestId('inline-detail');
  const field = (await card.getByRole('textbox', { name: 'Title' }).boundingBox())!;
  expect(Math.abs(field.y - rowTitle.y)).toBeLessThan(8);
  await expect(card).toBeVisible();
  await expect(card.getByRole('textbox', { name: 'Title' })).toHaveValue('First');
  await expect(a.getByTestId('detail-panel')).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'Second' })).toBeVisible();
  // It folds down into its row: the clip animation Escape starts on the card (the runtime's ride;
  // not one left over from its opening) shrinks it to the row's strip. Read from the animation,
  // not from the frames drawn: on a busy runner the last frame drawn before it went could be one
  // from early in the fold (JyStn75A), and frame timing proves nothing there.
  const folding = await clipRide(a, '[data-float-card]', () => a.keyboard.press('Escape'));
  expect(folding, 'the card folds, not gone at once').not.toBeNull();
  expect(folding!.duration).toBeGreaterThan(100);
  expect(folding!.from).toBeGreaterThan(folding!.to);
  expect(folding!.to).toBeLessThan(70);
  await expect(card).toHaveCount(0);
  // The fold's last frames still draw the card (its details already gone): sampled from here on
  // a busy runner, they were the "first frame" of the next open.
  await expect(a.locator('[data-float-card]')).toHaveCount(0);
  // Reduced motion: no rising, the card is just there.
  await a.emulateMedia({ reducedMotion: 'reduce' });
  const still = await frames(a, '[data-float-card]', () =>
    tasks(a).filter({ hasText: 'First' }).getByTestId('task-title').click(),
  );
  expect(still[0]!.opacity).toBe(1);
  expect(still[0]!.height).toBeGreaterThan(100);
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await a.emulateMedia({ reducedMotion: 'no-preference' });

  // A press outside the card folds it back too and keeps what was typed; a menu inside doesn't.
  await tasks(a).filter({ hasText: 'First' }).getByTestId('task-title').click();
  await card.getByRole('textbox', { name: 'Title' }).fill('First!');
  await card.getByTestId('detail-more').click();
  await expect(a.getByRole('menu')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(card).toBeVisible();
  await heading.click();
  await expect(card).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'First!' })).toBeVisible();
  await tasks(a).filter({ hasText: 'First!' }).getByTestId('task-title').click();
  await card.getByRole('textbox', { name: 'Title' }).fill('First');
  await a.keyboard.press('Escape');
  await expect(tasks(a).filter({ hasText: 'First' })).toBeVisible();

  // ⤢ opens the task in the panel apart (the redesign's G2, 1Gbh2nbZ: the one task panel, a
  // sheet of its own beside the list's): the card goes; another task clicked opens there too, and
  // so does one found by search; the list keeps its width beside it.
  const panel = a.getByTestId('detail-panel');
  const rested = () =>
    expect.poll(() => card.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  await tasks(a).filter({ hasText: 'First' }).getByTestId('task-title').click();
  await rested();
  await card.getByTestId('detail-expand').click();
  await expect(card).toHaveCount(0);
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue('First');
  await expect.poll(async () => (await panel.boundingBox())!.x).toBeGreaterThan(1440 / 2);
  const listWidth = (await a.getByTestId('section-tasks').boundingBox())!.width;
  await tasks(a).filter({ hasText: 'Second' }).getByTestId('task-title').click();
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue('Second');
  await expect(card).toHaveCount(0);
  await a.keyboard.press('Control+k');
  await a.keyboard.type('First');
  await a.getByTestId('search-task').filter({ hasText: 'First' }).click();
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue('First');
  await expect(card).toHaveCount(0);
  expect((await a.getByTestId('section-tasks').boundingBox())!.width).toBeCloseTo(listWidth, 0);
  // Closed, the panel goes; the next task opens over its row again.
  await a.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Second' }).getByTestId('task-title').click();
  await expect(card.getByRole('textbox', { name: 'Title' })).toHaveValue('Second');
  await expect(panel).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(a.locator('[data-float-card]')).toHaveCount(0);
  // A completed task found by search shows where it is: Completed is chosen for it.
  await tasks(a).filter({ hasText: 'First' }).getByRole('checkbox').click();
  await expect(a.getByTestId('done-filter-chip')).toHaveText(/Completed\s*1/);
  await expect(a.getByTestId('done-filter-chip')).toHaveAttribute('aria-pressed', 'false');
  await a.keyboard.press('Control+k');
  await a.keyboard.type('First');
  await a.getByTestId('search-task').filter({ hasText: 'First' }).click();
  // Open in place there.
  await expect(a.getByTestId('inline-detail')).toBeVisible();
  await expect(a.getByTestId('done-filter-chip')).toHaveAttribute('aria-pressed', 'true');
  await expect(a.getByTestId('search-dialog')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('inline-detail')).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Second' }).getByTestId('task-title').click();
  await expect(a.getByTestId('inline-detail').getByRole('textbox', { name: 'Title' })).toHaveValue(
    'Second',
  );
  await expect(panel).toHaveCount(0);

  // The view menu switches for good; Back to inline switches back. (Opening it is a press
  // outside the card, which folds the card; the task is opened again afterwards.)
  await viewOptions(a);
  await a
    .getByRole('radiogroup', { name: 'Tasks open' })
    .getByRole('radio', { name: 'Side panel' })
    .click();
  await a.keyboard.press('Escape');
  await tasks(a).filter({ hasText: 'Second' }).getByTestId('task-title').click();
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue('Second');
  await panel.getByTestId('detail-inline').click();
  await expect(a.getByTestId('inline-detail')).toBeVisible();
  await expect(panel).toHaveCount(0);
  await a.keyboard.press('Escape');

  // The sidebar's tools: Habits shows its own in the sidebar (New habit, no Tasks views), Tasks
  // goes back to the view shown last.
  await a.getByTestId('view').filter({ hasText: 'Upcoming' }).click();
  await expect(heading).toHaveText('Upcoming');
  await a.getByTestId('tool-habits').click();
  await expect(heading).toHaveText('Routines');
  await expect(a.getByRole('button', { name: 'New routine' }).first()).toBeVisible();
  await expect(a.getByTestId('view')).toHaveCount(0);
  await expect(a.getByTestId('tool-habits')).toHaveAttribute('aria-current', 'page');
  await a.getByTestId('tool-tasks').click();
  await expect(heading).toHaveText('Upcoming');
  await expect(a.getByTestId('view').first()).toBeInViewport();
  // The account's sync state: no badge while synced, only problems show one.
  const sync = a.getByTestId('sidebar-account').getByTestId('sync-status');
  await expect(sync).toHaveAttribute('data-state', 'synced');
  await expect(a.getByTestId('sidebar-account').getByTestId('sync-badge')).toHaveCount(0);

  // Phone: Calendar in Browse's row, marked while it's shown; History is in Browse's head.
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneTool(a, 'calendar');
  const places = await openNavMenu(a, 'places');
  await expect(places.getByTestId('tool-calendar')).toHaveAttribute('aria-current', 'page');
  await a.keyboard.press('Escape');
  await expect(places).toHaveCount(0);
  await a.getByTestId('fab-slot-0').click();
  await expect(heading).toHaveText('Inbox');
  await phoneView(a, 'Today');
  await expect(heading).toHaveText('Today');
  await phoneTool(a, 'history');
  await expect(heading).toHaveText('Archive');
  // It opens on Completed, its first tab (Activity is under Updates since RDDu4kBq).
  await expect(a.getByRole('tab', { name: 'Completed', selected: true })).toBeVisible();
  await ctx.close();
});

test(
  'in place in a short window: an opened card comes into view, a closed one leaves its row in view and lit',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 520 } });
    const a = await ctx.newPage();
    await a.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
    await setUp(a, `e2e-in-view-${Date.now()}`, (s) =>
      s.tasks(
        s.inbox,
        Array.from({ length: 30 }, (_, i) => `Task ${30 - i}`),
      ),
    );
    const card = a.getByTestId('inline-detail');
    const row = (n: number) =>
      tasks(a).filter({ has: a.getByTestId('task-title').getByText(`Task ${n}`, { exact: true }) });

    // Opened at the window's bottom edge: the whole card shows (2c: it rises to fit, over the list).
    // (The newest is on top: the n-th row from the top is Task 31 - n.)
    await settled(a);
    const inView = await tasks(a).evaluateAll(
      (els) => els.filter((e) => e.getBoundingClientRect().bottom <= innerHeight).length,
    );
    const lowN = 31 - inView;
    const low = row(lowN);
    await expect(low).toBeInViewport({ ratio: 1 });
    expect((await low.boundingBox())!.y).toBeGreaterThan(400);
    await low.getByTestId('task-title').click();
    await expect(card).toBeInViewport({ ratio: 1 });

    // Tall, and the list scrolled past its top: once closed, its row is back in view, lit for a
    // moment.
    const body = card.locator('[contenteditable=true]').first();
    await body.click();
    for (let i = 0; i < 20; i++) await a.keyboard.press('Enter');
    // However tall, it fits in the list; scrolled inside, its title (stuck at the top, cut to its
    // first line) and its bottom row stay.
    await expect(card).toBeInViewport({ ratio: 1 });
    const scroller = (await a
      .getByTestId('section-tasks')
      .first()
      .evaluate((el) => el.closest('.overflow-y-auto')!.getBoundingClientRect().top))!;
    await expect.poll(async () => (await card.boundingBox())!.y).toBeGreaterThanOrEqual(scroller);
    await card.getByTestId('inline-scroll').evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(card.getByRole('textbox', { name: 'Title' })).toBeInViewport();
    await expect(card.getByTestId('detail-more')).toBeInViewport({ ratio: 1 });
    await a.getByTestId('section-tasks').evaluate((el) => {
      const list = el.closest<HTMLElement>('.overflow-y-auto')!;
      list.scrollTop = list.scrollHeight;
    });
    await a.getByRole('heading', { level: 1 }).click();
    await expect(card).toHaveCount(0);
    await expect(row(lowN).getByTestId('row-flash')).toBeVisible();
    await expect(row(lowN)).toBeInViewport({ ratio: 1 });
    await expect(row(lowN).getByTestId('row-flash')).toHaveCount(0);
    await ctx.close();
  },
);

test(
  'in place: a card closing lights its own row only, not the rows below that close the gap',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext();
    const a = await ctx.newPage();
    await a.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
    await setUp(a, `e2e-lit-${Date.now()}`, (s) => s.tasks(s.inbox, ['Gamma', 'Beta', 'Alpha']));
    await settled(a);
    // Every row lit from now on, by title.
    const watchLit = () =>
      a.evaluate(() => {
        const w = window as unknown as { lit: Set<string> };
        w.lit = new Set();
        const look = () => {
          for (const f of document.querySelectorAll('main [data-testid=row-flash]'))
            w.lit.add(
              f
                .closest('[data-testid=task]')!
                .querySelector('[data-testid=task-title]')!
                .textContent!.trim(),
            );
        };
        new MutationObserver(look).observe(document.querySelector('main')!, {
          childList: true,
          subtree: true,
        });
      });
    const lit = () => a.evaluate(() => [...(window as unknown as { lit: Set<string> }).lit].sort());

    // A new task written between Beta and Alpha (N over Beta): only it is lit, not Alpha, which
    // the card pushed far down and which slides back up as it shrinks into its row
    // (YLUHeiCU).
    await tasks(a).filter({ hasText: 'Beta' }).hover();
    await a.keyboard.press('t');
    const card = a.getByTestId('new-task-card');
    await card.getByLabel('Title').fill('Delta');
    await a.mouse.move(1, 1);
    await settled(a);
    await watchLit();
    await card.getByLabel('Title').press('Enter');
    await expect(card).toHaveCount(0);
    await expect(tasks(a).getByTestId('task-title')).toHaveText([
      'Gamma',
      'Beta',
      'Delta',
      'Alpha',
    ]);
    await expect.poll(lit).toEqual(['Delta']);
    await a.waitForTimeout(1500);
    expect(await lit()).toEqual(['Delta']);

    // A task's card closing: its row is lit, the two below it aren't.
    await tasks(a).filter({ hasText: 'Beta' }).getByTestId('task-title').click();
    await expect(a.getByTestId('inline-detail')).toBeVisible();
    await settled(a);
    await watchLit();
    await a.getByRole('heading', { level: 1 }).click();
    await expect(a.getByTestId('inline-detail')).toHaveCount(0);
    await expect.poll(lit).toEqual(['Beta']);
    await a.waitForTimeout(1500);
    expect(await lit()).toEqual(['Beta']);

    // A task open while a new one is added: its card gives way to the new task's, unlit, and only
    // the new task is lit once it's added.
    await tasks(a).filter({ hasText: 'Gamma' }).getByTestId('task-title').click();
    await expect(a.getByTestId('inline-detail')).toBeVisible();
    await settled(a);
    await watchLit();
    // Its card's close slowed down, so the new task is added and gone before it lands, as on a
    // busy machine: still unlit (jG4rVvFl, release 7080).
    const cdp = await ctx.newCDPSession(a);
    await cdp.send('Animation.enable');
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.1 });
    // (From the header's + Task: the open card's bottom row lies over the list's own Add row.)
    await a.getByTestId('header-add').click();
    await card.getByLabel('Title').fill('Epsilon');
    await card.getByLabel('Title').press('Enter');
    await expect(card).toHaveCount(0);
    await expect(a.getByTestId('inline-detail')).toHaveCount(0, { timeout: 15_000 });
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
    await expect.poll(lit).toEqual(['Epsilon']);
    await a.waitForTimeout(1500);
    expect(await lit()).toEqual(['Epsilon']);

    // A press on a checkbox beside a card open in place only closes the card: nothing is ticked.
    // With nothing open, it ticks as usual.
    await tasks(a).filter({ hasText: 'Alpha' }).getByTestId('task-title').click();
    await expect(a.getByTestId('inline-detail')).toBeVisible();
    const other = tasks(a).filter({ hasText: 'Gamma' }).getByRole('checkbox');
    await other.click();
    await expect(a.getByTestId('inline-detail')).toHaveCount(0);
    await expect(other).toHaveAttribute('aria-checked', 'false');
    await other.click();
    await expect(other).toHaveAttribute('aria-checked', 'true');
    await ctx.close();
  },
);

test(
  'a reload shows the tasks without an empty list in between, long lists in full',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext();
    const a = await ctx.newPage();
    // More than the first screen renders before it's painted (FIRST_ROWS).
    await setUp(a, `e2e-load-${Date.now()}`, (s) =>
      s.tasks(
        s.inbox,
        Array.from({ length: 30 }, (_, i) => `Task ${i}`),
      ),
    );
    await expect(tasks(a)).toHaveCount(30);
    await a.addInitScript(() => {
      const w = window as unknown as { sawEmpty: boolean };
      w.sawEmpty = false;
      new MutationObserver(() => {
        if (document.querySelector('[data-testid=empty-list]')) w.sawEmpty = true;
      }).observe(document, { childList: true, subtree: true, characterData: true });
    });
    await a.reload();
    await expect(tasks(a)).toHaveCount(30);
    expect(await a.evaluate(() => (window as unknown as { sawEmpty: boolean }).sawEmpty)).toBe(
      false,
    );
    await ctx.close();
  },
);

// @feature:views.url-links
test("a task's link opens it in place in the middle of the screen, wherever it is in the list", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 700 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
  await setUp(a, `e2e-linkmid-${Date.now()}`, (s) =>
    s.tasks(
      s.inbox,
      Array.from({ length: 60 }, (_, i) => `Task ${i}`),
    ),
  );
  await expect(tasks(a)).toHaveCount(60);
  // One far down the list (with room below it to be centered), its link taken.
  const far = tasks(a).nth(30);
  const title = (await far.getByTestId('task-title').textContent())!.trim();
  await far.getByTestId('task-title').click();
  await expect(a).toHaveURL(/\/t\/[0-9A-Za-z]{8}$/);
  const link = a.url();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('inline-detail')).toHaveCount(0);

  const centered = async () => {
    const card = a.getByTestId('inline-detail');
    await expect(card.getByLabel('Title', { exact: true })).toHaveValue(title);
    // (Where the list was left, the card would only come into view at an edge.) Its row in the
    // middle, the card over it (2c: its title where the row's is).
    const row = tasks(a).filter({
      has: a.getByTestId('task-title').getByText(title, { exact: true }),
    });
    await expect
      .poll(() =>
        row.evaluate((el) => {
          // (What's in view of it: below the glass header laid over its top.)
          const scroller = el.closest('.overflow-y-auto')!;
          const list = scroller.getBoundingClientRect();
          const top = list.top + (parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0);
          const r = el.getBoundingClientRect();
          return Math.abs(r.top + r.height / 2 - (top + list.bottom) / 2);
        }),
      )
      .toBeLessThan(40);
    await expect
      .poll(async () => {
        const field = (await card.getByLabel('Title', { exact: true }).boundingBox())!;
        const at = (await row.getByTestId('task-title').boundingBox())!;
        return Math.abs(field.y - at.y);
      })
      .toBeLessThan(8);
  };
  // Opened on start (a bookmark, a link from elsewhere).
  await a.goto(link);
  await centered();
  // And coming back to it with Back from another view.
  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  await expect(a).toHaveURL(/\/today$/);
  await a.goBack();
  await centered();
  await ctx.close();
});

test("phone, details in a sheet: a task's link or search result shows its row above the sheet", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"sheet"'));
  await setUp(a, `e2e-sheetmid-${Date.now()}`, (s) =>
    s.tasks(
      s.inbox,
      Array.from({ length: 30 }, (_, i) => `Task ${i}`),
    ),
  );
  await expect(tasks(a)).toHaveCount(30);
  await a.setViewportSize({ width: 390, height: 800 });
  const sheet = a.getByTestId('task-sheet');
  const rowOf = (title: string) =>
    tasks(a).filter({ has: a.getByTestId('task-title').getByText(title, { exact: true }) });
  // Its row in sight between the list's top and the half-open sheet, near the middle of that.
  const above = async (title: string) => {
    await expect(sheet.getByLabel('Title', { exact: true })).toHaveValue(title);
    const row = rowOf(title);
    await expect
      .poll(async () => {
        const r = (await row.boundingBox())!;
        const s = (await sheet.boundingBox())!;
        const list = await row.evaluate(
          (el) => el.closest('.overflow-y-auto')!.getBoundingClientRect().top,
        );
        const mid = (list + s.y) / 2;
        return r.y >= list && r.y + r.height <= s.y && Math.abs(r.y + r.height / 2 - mid) < 60;
      })
      .toBe(true);
  };
  // A link far down the list, opened on start.
  await rowOf('Task 20').getByTestId('task-title').tap();
  await expect(a).toHaveURL(/\/t\/[0-9A-Za-z]{8}$/);
  const link = a.url();
  await a.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await a.goto(link);
  await above('Task 20');
  await a.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  // A search result.
  await a.getByTestId('fab-go').tap();
  await a.getByTestId('nav-search').tap();
  await a.getByTestId('fs-input').fill('Task 8');
  await a
    .getByTestId('fs-float')
    .locator('[data-testid="fs-result"][data-fs-kind="task"]')
    .getByText('Task 8', { exact: true })
    .tap();
  await above('Task 8');
  await ctx.close();
});

test('the app opens from the service worker cache, without asking the server for the page', async ({
  browser,
}) => {
  const ctx = await browser.newContext(withServiceWorker);
  const a = await ctx.newPage();
  await setUp(a, `e2e-shell-sw-${Date.now()}`, (s) => s.tasks(s.inbox, ['Cached']));
  await expect(tasks(a)).toHaveCount(1);
  await a.waitForFunction(() => !!navigator.serviceWorker.controller);
  let pageRequests = 0;
  // The worker's own requests to the server for the page (it answers from its cache instead).
  ctx.on('request', (r) => {
    if (r.serviceWorker() && !new URL(r.url()).pathname.startsWith('/api/')) {
      if (!/\.\w+$/.test(new URL(r.url()).pathname)) pageRequests++;
    }
  });
  const res = await a.reload();
  expect(res?.fromServiceWorker()).toBe(true);
  await expect(tasks(a)).toHaveCount(1);
  expect(pageRequests).toBe(0);
  // From its static route: the browser answers from the cache without starting the worker, so
  // the page's navigation never reached its fetch handler (that would set workerStart).
  expect(
    await a.evaluate(
      () =>
        (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).workerStart,
    ),
  ).toBe(0);
  await ctx.close();
});

test('a tab reopened at an address it showed opens from the cache too, others from the worker', async ({
  browser,
}) => {
  const ctx = await browser.newContext(withServiceWorker);
  const a = await ctx.newPage();
  await setUp(a, `e2e-shell-addr-${Date.now()}`, (s) => s.tasks(s.inbox, ['Cached']));
  await a.waitForFunction(() => !!navigator.serviceWorker.controller);
  const workerStart = () =>
    a.evaluate(
      () =>
        (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).workerStart,
    );
  // Opened at /today once: from the worker's handler, which remembers the address.
  let res = await a.goto('/today');
  expect(res?.fromServiceWorker()).toBe(true);
  expect(await workerStart()).toBeGreaterThan(0);
  // A version installing (here: the same one again; its registration dropped, its caches kept)
  // gives the remembered address a route.
  await a.goto('/browser-outdated.html');
  await (
    await ctx.newCDPSession(a)
  ).send('Storage.clearDataForOrigin', {
    origin: new URL(a.url()).origin,
    storageTypes: 'service_workers',
  });
  await a.goto('/');
  await a.waitForFunction(() => !!navigator.serviceWorker.controller);
  let pageRequests = 0;
  ctx.on('request', (r) => {
    const { pathname } = new URL(r.url());
    if (r.serviceWorker() && !pathname.startsWith('/api/') && !/\.\w+$/.test(pathname))
      pageRequests++;
  });
  res = await a.goto('/today');
  expect(res?.fromServiceWorker()).toBe(true);
  expect(await workerStart()).toBe(0);
  await expect(a).toHaveURL(/\/today$/);
  // An address it never showed: the handler, from its cache (so it opens offline too), not the
  // network as a static route's miss would.
  res = await a.goto('/anytime');
  expect(res?.fromServiceWorker()).toBe(true);
  expect(await workerStart()).toBeGreaterThan(0);
  expect(pageRequests).toBe(0);
  await ctx.close();
});

test('a task found by search is scrolled to the middle of the list', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 560 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-center-${Date.now()}`, (s) =>
    s.tasks(
      s.inbox,
      Array.from({ length: 20 }, (_, i) => (i === 10 ? 'Needle' : `Hay ${20 - i}`)),
    ),
  );
  await expect(tasks(a)).toHaveCount(20);
  await a.keyboard.press('Control+k');
  await a.keyboard.type('Needle');
  await a.getByTestId('search-task').filter({ hasText: 'Needle' }).click();
  const row = tasks(a).filter({ hasText: 'Needle' });
  const list = a.locator('main .overflow-y-auto').first();
  await expect
    .poll(async () => {
      const [r, l] = await Promise.all([row.boundingBox(), list.boundingBox()]);
      return Math.abs(r!.y + r!.height / 2 - (l!.y + l!.height / 2));
    })
    .toBeLessThan(60);
  await ctx.close();
});

test("buttons show a styled in-app tooltip quickly, with their shortcut as keys, and no native title; the sidebar head's tooltips open below; the account menu and ? open the keyboard shortcuts overview", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-shortcuts-${Date.now()}`);
  const tip = a.getByTestId('tip');
  const add = a.getByTestId('header-add');
  await expect(add).not.toHaveAttribute('title', /.+/);

  // + Task says what it does and its key; the arrow beside it opens a menu, and has none.
  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  await a.mouse.move(700, 600);
  await add.hover();
  // Very short delay: it is there well within half a second.
  await expect(tip).toBeVisible({ timeout: 500 });
  await expect(tip).toContainText('New task');
  await expect(tip.locator('kbd')).toHaveText('T');
  await a.getByTestId('header-add-more').hover();
  await expect(tip).toHaveText('Add something else');
  await expect(tip.locator('kbd')).toHaveCount(0);

  // Several keys are separate chips; it goes away with the pointer. (Search is a sidebar row now,
  // its keys beside it; the fold button at the foot has a two-key tooltip.)
  const fold = a.getByTestId('sidebar-close');
  await fold.hover();
  await expect(tip.locator('kbd')).toHaveCount(2);
  await expect(tip).toContainText('Hide sidebar');
  await a.mouse.move(700, 600);
  await expect(tip).toHaveCount(0);

  // The account menu at the top of the sidebar holds what Help had.
  await a.mouse.move(700, 600);
  await a.getByTestId('sidebar-account').click();
  // The account card (WGVEIh9K): the sync state with Sync now, Light / Dark / System.
  const card = a.getByTestId('account-card');
  await expect(card.getByTestId('sync-card')).toHaveAttribute('data-state', 'synced');
  await card.getByTestId('sync-now').click();
  await expect(card.getByTestId('sync-card')).toContainText('Last synced');
  await expect(card.getByRole('menuitemradio', { name: 'System' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  // The theme row's icon sits in the menu items' icon column (uoFJ9Acp).
  const [themeIcon, settingsIcon] = await Promise.all([
    a.getByTestId('account-theme').locator('..').locator('svg').first().boundingBox(),
    a.getByTestId('open-settings').locator('svg').first().boundingBox(),
  ]);
  expect(Math.abs(themeIcon!.x - settingsIcon!.x)).toBeLessThan(1);
  await a.getByTestId('menu-help-more').click();
  await a.getByTestId('open-shortcuts').click();
  const overview = a.getByTestId('shortcuts');
  await expect(overview).toBeVisible();
  await expect(overview).toContainText('Keyboard shortcuts');
  await expect(overview.locator('kbd').first()).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(overview).toHaveCount(0);

  // ? opens it too.
  await a.keyboard.press('?');
  await expect(overview).toBeVisible();

  await ctx.close();
});

test('the command palette goes to a view and completes the open task; T sets today, M finds a list', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-palette-${Date.now()}`, (s) => s.tasks(s.inbox, ['Palette task']));
  await expect(tasks(a)).toHaveCount(1);

  // ">" lists commands only; Go to a view.
  await a.keyboard.press('Control+k');
  await a.keyboard.type('>go to upcoming');
  await expect(a.getByTestId('search-task')).toHaveCount(0);
  await a.keyboard.press('Enter');
  await expect(a.getByRole('heading', { name: 'Upcoming' })).toBeVisible();
  await expect(tasks(a)).toHaveCount(0);

  // A task found by search is open without the cursor in its title: S gives it today's date.
  await a.keyboard.press('Control+k');
  await a.keyboard.type('Palette task');
  await a.getByTestId('search-task').first().click();
  await expect(a.getByTestId('task-detail').getByRole('textbox', { name: 'Title' })).toBeVisible();
  await expect(a.getByTestId('search-dialog')).toHaveCount(0);
  await a.keyboard.press('s');
  await a.keyboard.press('Control+k');
  await a.keyboard.type('>go to today');
  await a.keyboard.press('Enter');
  await expect(tasks(a)).toHaveCount(1);

  // The open task's actions are in the palette, with their keys; Enter completes it.
  await a.keyboard.press('Control+k');
  await a.keyboard.type('Palette task');
  await a.getByTestId('search-task').first().click();
  await a.keyboard.press('Control+k');
  await a.keyboard.type('>complete');
  const command = a.getByTestId('search-command').first();
  await expect(command).toContainText('Mark as done');
  await expect(command.locator('kbd')).toHaveText('C');
  await a.keyboard.press('Enter');
  await expect(tasks(a)).toHaveCount(0);

  await ctx.close();
});

test('Settings › Help adds the showcase project: a list with lists inside, sections and tasks for Today', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-showcase-${Date.now()}`);

  await openSettings(a);
  await settingsTab(a, 'Help');
  // Above the tip cards.
  const add = a.getByTestId('settings-add-showcase');
  const above = await add.evaluate(
    (b) =>
      !!(
        b.compareDocumentPosition(document.querySelector('[data-testid=help-card]')!) &
        Node.DOCUMENT_POSITION_FOLLOWING
      ),
  );
  expect(above).toBe(true);
  await add.click();

  // It opens on the Tour list, first in the area Tour with the other lists, on its start section.
  await expect(a.getByRole('heading', { name: 'Tour', exact: true })).toBeVisible(TOUR);
  // No toast: the banner's "End the tour" is the way out (YT0oTGRH).
  await expect(toast(a, 'Tour started')).toHaveCount(0);
  await expect(a.getByTestId('section-name').first()).toHaveText('Start here');
  await expect(tasks(a).first()).toContainText('Open this task to read its description');
  const lists = a.getByTestId('list');
  await expect(lists.filter({ hasText: 'Dates & reminders' })).toBeVisible();
  await expect(lists.getByText('Board', { exact: true })).toBeVisible();

  // Today lists the tasks planned for today.
  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  await expect(tasks(a).filter({ hasText: 'Planned for today' })).toBeVisible();

  // It removes itself in one tap: the project, its lists and its filter go; Undo brings them all
  // back. (The empty Inbox's offer of it is Get started's: get-started.spec.)
  await lists.filter({ hasText: 'Tour' }).first().click();
  await expect(a.getByRole('heading', { name: 'Tour', exact: true })).toBeVisible();
  const banner = a.getByTestId('showcase-banner');
  const filter = a.getByTestId('saved-filter').filter({ hasText: 'Tour: high priority' });
  const nested = lists.filter({ hasText: 'Dates & reminders' });
  await expect(filter).toBeVisible();
  await banner.getByTestId('showcase-remove').click();
  await expect(a.getByRole('heading', { name: 'Tour', exact: true })).toHaveCount(0);
  await expect(toast(a, 'Tour ended')).toBeVisible();
  await expect(filter).toHaveCount(0);
  await expect(nested).toHaveCount(0);
  await toast(a, 'Tour ended').getByRole('button', { name: 'Undo' }).click();
  await expect(a.getByRole('heading', { name: 'Tour', exact: true })).toBeVisible();
  await expect(filter).toBeVisible();
  await expect(nested).toBeVisible();
  await banner.getByTestId('showcase-remove').click();
  await expect(toast(a, 'Tour ended')).toBeVisible();
  await expect(a.getByTestId('empty-list')).toBeVisible();
  await ctx.close();
});

test(
  'list progress pies: off by default; switched on, they sit on whole pixels in one column, lists under an area heading too',
  { tag: '@visual' },
  async ({ browser }) => {
    // Loads the showcase: past 60 s on a loaded runner (twice in full e2e runs).
    test.slow();
    /** Each pie's box beside its row's, and whether all lie on whole pixels in one column. */
    const check = async (pies: Locator, row: string) => {
      const boxes = await pies.evaluateAll(
        (els, row) =>
          els.map((el) => {
            const p = el.getBoundingClientRect();
            const r = el.closest(row)!.getBoundingClientRect();
            return {
              x: p.x,
              y: p.y,
              w: p.width,
              h: p.height,
              top: p.y - r.y,
              bottom: r.bottom - p.bottom,
              // The list's own icon (the row's first) and how far the pie's centre is off its line.
              ...((i) => ({ ix: i.x, iy: i.y, mid: p.y + p.height / 2 - (i.y + i.height / 2) }))(
                el.closest(row)!.querySelector('svg')!.getBoundingClientRect(),
              ),
            };
          }),
        row,
      );
      expect(boxes.length).toBeGreaterThan(5);
      for (const b of boxes) {
        for (const v of [b.x, b.y, b.w, b.h, b.ix, b.iy]) expect(v % 1).toBe(0);
        expect(b.mid).toBe(0);
        // Centred in its row.
        expect(Math.abs(b.top - b.bottom)).toBeLessThanOrEqual(1);
      }
      // One column: the pies of the lists under an area heading line up with the others.
      expect(new Set(boxes.map((b) => b.x + b.w)).size).toBe(1);
    };

    for (const deviceScaleFactor of [1, 2]) {
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor,
      });
      const a = await ctx.newPage();
      await setUp(a, `e2e-pies-${deviceScaleFactor}-${Date.now()}`);
      await openSettings(a);
      await settingsTab(a, 'Help');
      await a.getByTestId('settings-add-showcase').click();
      await expect(a.getByRole('heading', { name: 'Tour', exact: true })).toBeVisible(TOUR);
      const lists = a.getByTestId('list');
      const pies = lists.getByTestId('list-progress');
      await expect(lists.filter({ hasText: 'Dates & reminders' })).toBeVisible();
      if (deviceScaleFactor === 1) {
        // Off by default; Settings › Appearance › Sidebar shows them.
        await expect(pies).toHaveCount(0);
        await openSettings(a);
        await settingsTab(a, 'Appearance');
        const toggle = a.getByLabel('Show list progress in the sidebar');
        await expect(toggle).not.toBeChecked();
        await toggle.click();
        await a.keyboard.press('Escape');
        // (Their address goes a moment after: a reload before that opens them again.)
        await expect(a).not.toHaveURL(/settings/);
      } else {
        await a.evaluate(() => localStorage.setItem('ensydo:show-progress', 'true'));
        await a.reload();
      }
      for (const size of ['xsmall', 'small', 'normal', 'large', 'xlarge']) {
        await a.setViewportSize({ width: 1440, height: 900 });
        await a.evaluate((s) => localStorage.setItem('ensydo:text-size', JSON.stringify(s)), size);
        // (Once Browse, closed just before, has left its entry: its Back cancelled the reload.)
        await reload(a);
        await expect(lists.filter({ hasText: 'Dates & reminders' })).toBeVisible();
        await expect(pies).not.toHaveCount(0);
        await settled(a);
        await check(pies, '[data-testid=list]');

        // The phone's Browse.
        await a.setViewportSize({ width: 390, height: 800 });
        const quick = await allLists(a);
        await expect(
          quick.getByTestId('list').filter({ hasText: 'Dates & reminders' }),
        ).toBeVisible();
        await settled(a);
        await check(quick.getByTestId('list-progress'), '[data-testid=list]');
        await a.keyboard.press('Escape');
      }
      await ctx.close();
    }
  },
);

test(
  'whole pixels at rest at every text size: the header, the sticky bars and a row scrolled under them',
  { tag: '@visual' },
  async ({ browser }) => {
    // Rem sizes at 14/15/17/18 px text land on quarter pixels: the header, the sticky headings
    // and the rows have to rest on whole ones anyway, so a row scrolled up to a sticky edge meets it
    // exactly (ENQAlKFk, docs/motion.md).
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-whole-px-${Date.now()}`, async (s) =>
      s.open(
        await s.list('Sections', {
          sections: ['One', 'Two'],
          tasks: ['One', 'Two'].flatMap((section) =>
            Array.from({ length: 8 }, (_, i) => ({ title: `${section} ${i + 1}`, section })),
          ),
        }),
      ),
    );
    await expect(tasks(a)).toHaveCount(16);

    for (const size of ['xsmall', 'small', 'normal', 'large', 'xlarge']) {
      // Desktop: nothing sticks over the rows (the outline is in the margin, B6UPcQs4); phones:
      // each section's heading over its rows.
      for (const viewport of [
        { width: 1280, height: 420 },
        { width: 390, height: 480 },
      ]) {
        await a.setViewportSize(viewport);
        await a.evaluate((s) => localStorage.setItem('ensydo:text-size', JSON.stringify(s)), size);
        // (Once Browse, closed just before, has left its entry: its Back cancelled the reload.)
        await reload(a);
        await expect(tasks(a)).toHaveCount(16);
        await settled(a);
        const at = `${size} at ${viewport.width} px`;
        for (const n of [0, 1, 4]) {
          const rest = await a.evaluate((n) => {
            const rows = [...document.querySelectorAll<HTMLElement>('[data-testid=task]')];
            const list = rows[0]!.closest<HTMLElement>('.overflow-y-auto')!;
            // (Phones' headings don't stick under the islands' header pill, BOuZt1bm)
            const first = document.querySelector('[data-sticky-heading]');
            const heading = first && getComputedStyle(first).position === 'sticky' ? first : null;
            // Row n of the first section up to the sticky edge (n = 0: the list at its top).
            // (Where its view starts: below the glass header laid over it, lib/glass.ts.)
            const view =
              list.getBoundingClientRect().top +
              (parseFloat(getComputedStyle(list).scrollPaddingTop) || 0);
            if (n) {
              const edge = view + (heading?.getBoundingClientRect().height ?? 0);
              list.scrollTop += rows[n]!.getBoundingClientRect().top - edge;
            }
            const box = (el: Element | null) => {
              if (!el) return null;
              const r = el.getBoundingClientRect();
              return { top: r.top, bottom: r.bottom };
            };
            // Scrolled, the islands' header pill moves the header up by its translate (BOuZt1bm):
            // the view starts below the header as drawn (phones, lib/glass.ts measures it there) or
            // where it rests (desktops).
            const header = document.querySelector('main header');
            const lift = header
              ? parseFloat(getComputedStyle(header).translate.split(' ')[1] ?? '')
              : 0;
            return {
              header: box(header),
              rests: lift ? (box(header)?.bottom ?? 0) - lift : null,
              list: { top: view, bottom: list.getBoundingClientRect().bottom },
              sticky: box(heading),
              row: box(rows[n]!),
              rows: rows.map(box),
              headings: [...document.querySelectorAll('[data-section-heading]')].map(box),
            };
          }, n);
          // (Not the header while the pill moves it: it glides there)
          const fractions = [
            rest.rests === null ? rest.header : null,
            rest.list,
            rest.sticky,
            ...rest.rows,
            ...rest.headings,
          ]
            .filter((b) => b && (b.top % 1 || b.bottom % 1))
            .map((b) => `${b!.top}..${b!.bottom}`);
          expect(fractions, `${at}, row ${n} at the top`).toEqual([]);
          expect([rest.header!.bottom, rest.rests ?? rest.header!.bottom], at).toContain(
            rest.list!.top,
          );
          if (n && rest.sticky) {
            // Stuck at the list's top, and the row right under it: none of it hidden.
            expect(rest.sticky.top, at).toBe(rest.list!.top);
            expect(rest.row!.top, `${at}, row ${n}`).toBe(rest.sticky.bottom);
          } else if (n) expect(rest.row!.top, `${at}, row ${n}`).toBe(rest.list!.top);
          // Nothing sticky (desktop: B6UPcQs4; phones: the islands' pill, BOuZt1bm).
          expect(!!rest.sticky, at).toBe(false);
        }
      }
    }
    await ctx.close();
  },
);

test(
  "a phone opening a list with a description: the tasks don't move when the editor has loaded",
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
    const a = await ctx.newPage();
    // Every layout shift without input, from the page's start (CLS counts these).
    await a.addInitScript(() => {
      const w = window as unknown as { shifts: number[] };
      w.shifts = [];
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as (PerformanceEntry & { value: number })[])
          w.shifts.push(e.value);
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await setUp(a, `e2e-description-shift-${Date.now()}`, async (s) =>
      s.open(await s.list('Described', { tasks: ['One', 'Two', 'Three'] })),
    );
    // The list's description, a few paragraphs and a list (typed in, as people do).
    await a.getByLabel('List description').click();
    await a.keyboard.type(
      'A long description with a link to https://example.com/docs/notes.md and more.\n\nA second paragraph, long enough to wrap over a few lines on a phone.\n\n- one\n- two\n\nThe last paragraph.',
    );
    await a.waitForTimeout(800);
    const url = a.url();
    await a.setViewportSize({ width: 412, height: 840 });
    // Opened afresh, the description shows as the editor will before the editor has loaded.
    await a.goto(url);
    await expect(tasks(a).first()).toBeVisible();
    await expect(a.getByRole('textbox', { name: 'List description' })).toBeVisible();
    await a.waitForTimeout(1500);
    const total = await a.evaluate(() =>
      (window as unknown as { shifts: number[] }).shifts.reduce((n, v) => n + v, 0),
    );
    expect(total).toBeLessThan(0.01);
    await ctx.close();
  },
);

// @feature:views.url-links
test("the sidebar's tools, views and lists are links: Ctrl+click and the list's Open in new tab open a tab, a click stays", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-links-${Date.now()}`, async (s) => s.open(await s.list('Errands')));
  const heading = a.getByRole('main').getByRole('heading', { level: 1 });
  await expect(a.getByTestId('tool-habits')).toHaveAttribute('href', '/routines');
  await expect(a.getByTestId('sidebar-search')).not.toHaveAttribute('href');
  const today = a.getByTestId('view').filter({ hasText: 'Today' }).getByRole('link');
  await expect(today).toHaveAttribute('href', '/today');
  const errands = a.getByTestId('list').filter({ hasText: 'Errands' }).getByRole('link');
  await expect(errands).toHaveAttribute('href', /^\/l\/[^/]+$/);
  const listHref = (await errands.getAttribute('href'))!;

  // A plain click: in this tab, no new one.
  let opened = 0;
  ctx.on('page', () => opened++);
  await today.click();
  await expect(heading).toHaveText('Today');
  await expect(a).toHaveURL(/\/today$/);
  await a.getByTestId('tool-habits').click();
  await expect(heading).toHaveText('Routines');
  await a.getByTestId('tool-tasks').click();
  await expect(heading).toHaveText('Today');

  // Ctrl+click: a new tab with the list, this one stays.
  const [tab] = await Promise.all([
    ctx.waitForEvent('page'),
    errands.click({ modifiers: ['ControlOrMeta'] }),
  ]);
  await tab.waitForLoadState();
  expect(new URL(tab.url()).pathname).toBe(listHref);
  await expect(tab.getByRole('main').getByRole('heading', { level: 1 })).toHaveText('Errands');
  await expect(heading).toHaveText('Today');
  await tab.close();

  // The right-click menu is ours (the list's): its Open in new tab.
  await errands.click({ button: 'right' });
  const [tab2] = await Promise.all([
    ctx.waitForEvent('page'),
    a.getByRole('menuitem', { name: 'Open in new tab' }).click(),
  ]);
  await tab2.waitForLoadState();
  expect(new URL(tab2.url()).pathname).toBe(listHref);
  await tab2.close();
  await expect(heading).toHaveText('Today');
  expect(opened).toBe(2);
});

test(
  "a sectioned list opened afresh holds still: the sections below don't move down as the rest of the rows come in, the list doesn't move aside for the details card",
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1461 } });
    const a = await ctx.newPage();
    // Every layout shift without input, from the page's start (CLS counts these), with what moved.
    // The first rows came 25 for all sections together (lib/first-rows.ts), short of a desktop's
    // window: the next section's header showed below them, then went down when the rest came in.
    // And the details card was drawn at its narrowest in the first frame, then at a third of the
    // pane, so the list beside it moved 96 px aside (BFgYhAQH, CLS up to 0.46 in telemetry).
    await a.addInitScript(() => {
      const w = window as unknown as { shifts: number[]; moved: string[] };
      w.shifts = [];
      w.moved = [];
      const name = (n: Node | null) => {
        const path: string[] = [];
        for (let el = n as Element | null; el && path.length < 4; el = el.parentElement)
          path.unshift(
            el.tagName.toLowerCase() +
              (el.getAttribute('data-testid') ? `#${el.getAttribute('data-testid')}` : ''),
          );
        return path.join('>');
      };
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as (PerformanceEntry & {
          value: number;
          hadRecentInput: boolean;
          sources: { node: Node | null; previousRect: DOMRect; currentRect: DOMRect }[];
        })[]) {
          if (e.hadRecentInput) continue;
          w.shifts.push(e.value);
          for (const s of e.sources)
            w.moved.push(
              `${Math.round(e.startTime)}ms ${e.value.toFixed(3)} ${name(s.node)} x ${s.previousRect.x}→${s.currentRect.x} w ${s.previousRect.width}→${s.currentRect.width} y ${s.previousRect.y}→${s.currentRect.y} h ${s.previousRect.height}→${s.currentRect.height}`,
            );
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    let url = '';
    await setUp(a, `e2e-sections-shift-${Date.now()}`, async (s) => {
      const list = await s.list('Projects', {
        sections: ['Backlog', 'Todo'],
        tasks: (
          [
            ['Backlog', 40],
            ['Todo', 5],
          ] as const
        ).flatMap(([section, n]) =>
          Array.from({ length: n }, (_, i) => ({ title: `${section} ${i + 1}`, section })),
        ),
      });
      url = list.path;
      s.open(list);
    });
    await expect(tasks(a)).toHaveCount(45);
    for (const size of [
      { width: 1920, height: 1461 },
      { width: 432, height: 936 },
    ]) {
      await a.setViewportSize(size);
      await a.goto(url);
      await expect(tasks(a)).toHaveCount(45);
      await a.waitForTimeout(1500);
      const total = await a.evaluate(() =>
        (window as unknown as { shifts: number[] }).shifts.reduce((n, v) => n + v, 0),
      );
      const moved = await a.evaluate(() => (window as unknown as { moved: string[] }).moved);
      expect(total, `${size.width}x${size.height}: ${moved.join('\n')}`).toBeLessThan(0.01);
    }
    await ctx.close();
  },
);
