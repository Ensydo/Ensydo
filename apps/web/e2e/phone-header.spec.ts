import { expect, type Page } from '@playwright/test';
import {
  headerMore,
  holdFab,
  inNewList,
  openViewSheet,
  phoneView,
  setUp,
  tasks,
  test,
  touchAgain,
} from './helpers';

// Phones and touch screens (5SmQWt3w, iDxDy60T, Pg20egZv, KC1gRcmG): the header holds the title
// and one ⋯, the list's own sheet (Add in it; no sync state, how it's shown is the bar's View);
// only the blue + adds, held for a note or a habit; nothing shows keyboard letters or says
// "Click" on a touch screen.

/** A touch-only phone (`<html data-pointer=touch>`), in a new list named `name` */
async function phone(browser: import('@playwright/test').Browser, user: string, name: string) {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => {
    if (sessionStorage.getItem('e2e-set')) return;
    sessionStorage.setItem('e2e-set', '1');
    localStorage.setItem('ensydo:phone-details', '"inline"');
  });
  await setUp(a, `${user}-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await inNewList(a, name);
  await touchAgain(a);
  return { ctx, a };
}

/** SHOTS=<dir>: a screenshot of the page there, once what moves has settled */
async function shot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}

/**
 * A note just added opens in place (it's to be written in): Back closes it, a note's row is there.
 * Its entry comes with the URL's `goto` a moment after the card shows: goBack waits for it
 * (`data-writing`, helpers' afterBack; Y5DYz1ES, H07TB7fT).
 */
async function closeNote(page: Page, title: string) {
  await expect(page.getByTestId('inline-detail')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('inline-detail')).toHaveCount(0);
  await expect(
    tasks(page).filter({ hasText: title }).first().getByTestId('note-icon'),
  ).toBeVisible();
}

test('phone header: the whole title and ⋯ with the list itself (Add inside), no sync state', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'e2e-phone-header', 'Weekend trip');
  const header = a.locator('header').filter({ has: a.getByRole('heading', { level: 1 }) });
  const title = a.getByRole('heading', { level: 1 });
  await expect(title).toHaveText('Weekend trip');
  // Nothing else in it but View beside ⋯ (as on the desktop): no drawer button (Browse has the
  // lists), no +, no sync state.
  await expect(header.getByRole('button', { name: 'Open menu' })).toBeHidden();
  await expect(header.getByTestId('header-add')).toBeHidden();
  await expect(header.getByTestId('view-options')).toBeVisible();
  await expect(header.getByTestId('sync-status')).toHaveCount(0);
  await expect(header.getByRole('button')).toHaveCount(2);
  // The name fits whole (it was "Weeke…" beside four icons).
  expect(await title.evaluate((h) => h.scrollWidth > h.clientWidth)).toBe(false);
  // ⋯: the list's own sheet, each row with its state; Add among them.
  await a.getByRole('button', { name: 'List menu' }).tap();
  const sheet = a.getByTestId('list-sheet');
  await expect(sheet.getByTestId('list-sheet-notes')).toContainText('Add description');
  await expect(sheet.getByTestId('list-sheet-edit')).toBeVisible();

  // Add: Note, Habit and Section (a task is the bar's +).
  await shot(a, 'phone-header');
  await sheet.getByTestId('list-sheet-add').tap();
  await expect(sheet.getByTestId('list-sheet-add-section')).toBeVisible();
  await shot(a, 'phone-header-add');
  await expect(sheet.getByTestId('list-sheet-add-note')).toHaveText('Note');
  await expect(sheet.getByTestId('list-sheet-add-habit')).toHaveText('Routine');
  await sheet.getByTestId('list-sheet-add-note').tap();
  const card = a.getByTestId('new-task-card');
  await expect(card.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Door code');
  await a.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await closeNote(a, 'Door code');

  // How it's shown and its filter: the header's View opens the View sheet.
  const view = await openViewSheet(a);
  await expect(view.getByTestId('view-card-options')).toBeVisible();
  await view.getByTestId('view-sheet-view-filter').tap();
  await expect(view).toBeHidden();
  await expect(a.getByTestId('filter-input')).toBeFocused();
  await a.getByTestId('filter-input').fill('door');
  await expect(tasks(a).filter({ hasText: 'Door code' })).toBeVisible();
  await a.getByTestId('filter-close').tap();

  // Smart views have the ⋯ too (Add, nothing about a list).
  await phoneView(a, 'Today');
  await expect(title).toHaveText('Today');
  await headerMore(a).tap();
  await expect(sheet.getByTestId('list-sheet-add')).toBeVisible();
  await expect(sheet.getByTestId('list-sheet-edit')).toHaveCount(0);
  await a.goBack();
  await expect(sheet).toBeHidden();

  // A name too long for the row: smaller, down to 20 px, then cut with an ellipsis.
  await phoneView(a, 'Weekend trip');
  await a.getByRole('button', { name: 'List menu' }).tap();
  await sheet.getByTestId('list-sheet-edit').tap();
  const editor = a.getByTestId('list-editor');
  await editor
    .getByLabel('Name', { exact: true })
    .fill('Weekend trip to the mountains with everyone');
  await editor.getByLabel('Name', { exact: true }).press('Enter');
  await expect(title).toHaveText('Weekend trip to the mountains with everyone');
  await ctx.close();
});

test('phone: only the blue + adds; held, its menu offers Note and Routine; the new card has no kind switch', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'e2e-phone-fab', 'Home');
  const card = a.getByTestId('new-task-card');
  /** The Task · Note · Habit switch once put at the card's top, removed again (JnEiUT7B) */
  const kinds = card.getByRole('radio', { name: /^(Task|Note|Routine)$/ });

  // A tap: a new task, as before, its title first in the card.
  await a.getByTestId('fab-add').tap();
  await expect(card.getByLabel('Title')).toBeFocused();
  await expect(kinds).toHaveCount(0);
  await expect(card.getByTestId('kind-switch')).toHaveCount(0);
  await shot(a, 'phone-new-card');
  await a.keyboard.type('Stretch');
  await a.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'Stretch' })).toHaveCount(1);

  // Held: its menu above + (FFDjCKKn); nothing else happens (no task, no drag, and the finger
  // lifting over + doesn't pick what came up, however long it was held).
  await expect(a.getByTestId('fab-add')).toHaveAttribute('aria-haspopup', 'menu');
  await holdFab(a, 1600);
  const sheet = a.getByTestId('hold-menu');
  await expect(sheet).toBeVisible();
  await shot(a, 'phone-fab-hold');
  await expect(sheet.getByTestId('hold-note')).toHaveText('Note');
  await expect(sheet.getByTestId('hold-habit')).toHaveText('Routine');
  await expect(card).toHaveCount(0);
  await a.getByTestId('hold-note').tap();
  await expect(sheet).toBeHidden();
  await expect(card.getByLabel('Title')).toBeFocused();
  await expect(kinds).toHaveCount(0);
  await a.keyboard.type('Door code');
  await a.keyboard.press('Enter');
  await closeNote(a, 'Door code');

  await holdFab(a, 700);
  await a.getByTestId('hold-habit').tap();
  const habit = a.getByTestId('habit-editor');
  await expect(habit).toBeVisible();
  await expect(habit.getByLabel('Name', { exact: true })).toHaveValue('');
  await expect(habit.getByTestId('habit-row-list')).toContainText('Home');
  await a.goBack();

  // A short press is still a tap: a task.
  await holdFab(a, 80);
  await expect(card.getByLabel('Title')).toBeFocused();
  await expect(a.getByTestId('hold-menu')).toBeHidden();
  await ctx.close();
});

test('touch screens: the empty sidebar points at New below, no T beside Add a task (Pg20egZv)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-touch-words-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await touchAgain(a);
  // (The drawer: a phone on its side, 640–767 px; upright, Browse has the lists.)
  await a.setViewportSize({ width: 700, height: 390 });
  await a.getByRole('button', { name: 'Open menu' }).tap();
  const drawer = a.locator('[data-sidebar="sidebar"][data-drawer="open"]');
  await expect(drawer.getByText('No lists yet. Tap New below to add one.')).toBeVisible();
  await expect(drawer.getByText(/Click/)).toHaveCount(0);
  await ctx.close();

  // A tablet with a desktop layout, touch only: its Add a task rows show no T either.
  const tab = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 1280, height: 900 },
  });
  const b = await tab.newPage();
  await setUp(b, `e2e-touch-words-tab-${Date.now()}`, async (s) =>
    s.open(await s.list('Home', { tasks: ['One'] })),
  );
  await touchAgain(b);
  await expect(b.getByTestId('add-row').first()).toBeVisible();
  await expect(b.getByTestId('add-row').first().locator('kbd')).toBeHidden();
  await tab.close();
});

test(
  'desktop sidebar: a long list name stays on one line, the ⋯ goes over its end on hover',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-sidebar-names-${Date.now()}`, async (s) =>
      s.open(await s.list('Weekend trip to the mountains')),
    );
    const row = a.getByTestId('list').filter({ hasText: 'Weekend trip' });
    const name = row.getByTestId('list-name');
    const line = async () =>
      name.evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        width: el.getBoundingClientRect().width,
        lineHeight: parseFloat(getComputedStyle(el).lineHeight) || 20,
      }));
    await a.mouse.move(900, 600);
    const rest = await line();
    expect(rest.height).toBeLessThanOrEqual(rest.lineHeight + 1);
    await expect(row.getByRole('link')).toHaveAttribute('title', 'Weekend trip to the mountains');
    // Hovered (and selected: it is), the ⋯ comes and the name keeps its size: no wrap, no jump.
    await row.hover();
    await expect(row.getByRole('button', { name: 'List menu' })).toBeVisible();
    await shot(a, 'desktop-sidebar-hover');
    expect(await line()).toEqual(rest);
    await ctx.close();
  },
);

test(
  "Today's date starts where its title does, at every width",
  { tag: '@visual' },
  async ({ browser }) => {
    // (nBrV7WgH: on phones it sat a sidebar button's width to the right of the title; the button
    // is only there between 640 and 767 px.)
    const ctx = await browser.newContext();
    const a = await ctx.newPage();
    await setUp(a, `e2e-today-date-${Date.now()}`);
    await a.goto('/today');
    const title = a.locator('[data-page-title]');
    const date = a.getByTestId('today-date');
    for (const width of [390, 700, 1280]) {
      await a.setViewportSize({ width, height: 800 });
      await expect(title).toHaveText('Today');
      await expect(date).toBeVisible();
      // The text's own left edge: the title's glyphs, the date's padding box (it fills the line).
      // (Polled: resized, the header's title glides to its new place.)
      const left = (l: typeof title) =>
        l.evaluate((el) => {
          const r = document.createRange();
          r.selectNodeContents(el);
          return Math.round(r.getBoundingClientRect().left);
        });
      await expect
        .poll(async () => Math.abs((await left(date)) - (await left(title))), {
          message: `${width} px: the date starts where the title does`,
        })
        .toBeLessThan(2);
    }
    await ctx.close();
  },
);
