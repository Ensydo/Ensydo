import { expect, type Browser, type Page } from '@playwright/test';
import { inNewList, setUp, tasks, test, touchAgain } from './helpers';

/**
 * + held (FFDjCKKn): a card right above + with, top to bottom, Section (where the list can get
 * one), Ask, Routine, Note and Task. The finger that held it slides onto one and lets go; let go
 * without sliding, the picks stay for a tap. A tap on + still adds a task.
 */

async function phone(browser: Browser, user: string) {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => {
    if (sessionStorage.getItem('e2e-set')) return;
    sessionStorage.setItem('e2e-set', '1');
    localStorage.setItem('ensydo:phone-details', '"inline"');
  });
  await setUp(a, `${user}-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await inNewList(a, 'Home');
  await touchAgain(a);
  return { ctx, a };
}

/** A finger on + held still past the hold, then slid to `to` (or not) and lifted there */
async function holdAndSlide(a: Page, to?: { x: number; y: number }) {
  // (The last one gone first: while it shrinks back into + it's still "visible")
  await expect(a.getByTestId('hold-menu')).toHaveCount(0);
  const cdp = await a.context().newCDPSession(a);
  const box = (await a.getByTestId('fab-add').boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  await expect(a.getByTestId('hold-menu')).toBeVisible();
  if (to)
    for (let i = 1; i <= 10; i++) {
      const at = { x: from.x + (to.x - from.x) * (i / 10), y: from.y + (to.y - from.y) * (i / 10) };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at] });
    }
  return {
    lift: async () => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    },
  };
}

const middle = async (a: Page, testid: string) => {
  const r = (await a.getByTestId(testid).boundingBox())!;
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};

// @feature:tasks.add-hold-menu
test('phone, hold menu: held + slides onto Note and lets go: a note; Task; Routine; Section; Ask is a stub (FFDjCKKn)', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'e2e-hold-menu');
  const menu = a.getByTestId('hold-menu');
  const card = a.getByTestId('new-task-card');

  // A tap still adds a task.
  await a.getByTestId('fab-add').tap();
  await expect(card.getByLabel('Title')).toBeFocused();
  await expect(menu).toHaveCount(0);
  await a.keyboard.type('Stretch');
  await a.keyboard.press('Enter');
  await expect(card).toHaveCount(0);

  // Held: the picks in one card above + (top to bottom Section, Ask, Routine, Note, Task: Task
  // nearest it), with the list's own checkbox and note mark; no sheet, no task card.
  const fab = (await a.getByTestId('fab-add').boundingBox())!;
  let finger = await holdAndSlide(a);
  const KINDS = ['task', 'note', 'habit', 'ask', 'section'];
  await expect(menu.locator('[data-hold-kind]')).toHaveCount(KINDS.length);
  for (const k of KINDS) await expect(menu.getByTestId(`hold-${k}`)).toBeVisible();
  await expect(menu.getByTestId('hold-task')).toHaveText('Task');
  await expect(menu.getByTestId('hold-note')).toHaveText('Note');
  await expect(menu.getByTestId('hold-habit')).toHaveText('Routine');
  await expect(menu.getByTestId('hold-ask')).toHaveText('Ask');
  await expect(menu.getByTestId('hold-section')).toHaveText('Section');
  await expect(menu.getByTestId('hold-task').locator('[data-slot=checkbox]')).toHaveCount(1);
  await expect(menu.getByTestId('hold-note').locator('svg')).toHaveCount(1);
  const ys: number[] = [];
  for (const k of KINDS) ys.push((await menu.getByTestId(`hold-${k}`).boundingBox())!.y);
  expect(ys).toEqual([...ys].sort((p, q) => q - p));
  const island = (await menu.boundingBox())!;
  expect(island.y + island.height).toBeLessThanOrEqual(fab.y);
  expect(Math.round(island.x + island.width)).toBe(Math.round(fab.x + fab.width));
  await expect(a.getByTestId('fab-kinds')).toHaveCount(0);
  await expect(card).toHaveCount(0);
  await finger.lift();
  // Let go over +: it stays for a tap.
  await expect(menu).toBeVisible();
  await menu.getByTestId('hold-note').tap();
  await expect(menu).toHaveCount(0);
  await expect(card.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Door code');
  await a.keyboard.press('Enter');
  await expect(a.getByTestId('inline-detail')).toBeVisible();
  await a.goBack();
  await expect(tasks(a).filter({ hasText: 'Door code' }).getByTestId('note-icon')).toBeVisible();

  // Slid onto Routine (lit under the finger) and let go there: the routine's editor.
  finger = await holdAndSlide(a);
  const routine = await middle(a, 'hold-habit');
  await finger.lift();
  await a.getByTestId('hold-menu-scrim').click({ position: { x: 20, y: 20 } });
  await expect(menu).toHaveCount(0);
  finger = await holdAndSlide(a, { x: routine.x - 30, y: routine.y });
  await expect(menu.getByTestId('hold-habit')).toHaveAttribute('data-on');
  await expect(menu.getByTestId('hold-note')).not.toHaveAttribute('data-on');
  await finger.lift();
  await expect(menu).toHaveCount(0);
  await expect(a.getByTestId('habit-editor')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('habit-editor')).toBeHidden();

  // Slid onto Task and let go: the new task's card, as a tap.
  finger = await holdAndSlide(a);
  const taskRow = await middle(a, 'hold-task');
  await finger.lift();
  await a.getByTestId('hold-menu-scrim').click({ position: { x: 20, y: 20 } });
  await expect(menu).toHaveCount(0);
  finger = await holdAndSlide(a, { x: taskRow.x - 30, y: taskRow.y });
  await expect(menu.getByTestId('hold-task')).toHaveAttribute('data-on');
  await finger.lift();
  await expect(menu).toHaveCount(0);
  await expect(card.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Water plants');
  await a.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'Water plants' })).toHaveCount(1);

  // Slid onto Section and let go: a new section at the list's end, its name to type (as the list's
  // sheet adds one).
  finger = await holdAndSlide(a);
  const sectionRow = await middle(a, 'hold-section');
  await finger.lift();
  await a.getByTestId('hold-menu-scrim').click({ position: { x: 20, y: 20 } });
  await expect(menu).toHaveCount(0);
  finger = await holdAndSlide(a, { x: sectionRow.x - 30, y: sectionRow.y });
  await expect(menu.getByTestId('hold-section')).toHaveAttribute('data-on');
  await finger.lift();
  await expect(menu).toHaveCount(0);
  const name = a.getByLabel('Section name');
  await expect(name).toBeFocused();
  await a.keyboard.type('Garden');
  await a.keyboard.press('Enter');
  await expect(name).toHaveCount(0);
  await expect(a.getByTestId('section-name').filter({ hasText: 'Garden' })).toHaveCount(1);

  // Ask: a stub sheet until Settings › Assist & search.
  finger = await holdAndSlide(a);
  await finger.lift();
  await menu.getByTestId('hold-ask').tap();
  await expect(a.getByTestId('hold-ask-soon')).toBeVisible();
  await expect(a.getByTestId('hold-ask-soon')).toContainText('Settings › Assist & search');
  await a.goBack();
  await expect(a.getByTestId('hold-ask-soon')).toBeHidden();

  // Slid away to nothing and let go: it closes, nothing added.
  finger = await holdAndSlide(a, { x: 40, y: 300 });
  await finger.lift();
  await expect(menu).toHaveCount(0);
  await expect(card).toHaveCount(0);
  await expect(tasks(a)).toHaveCount(3);
  await ctx.close();
});

// @feature:tasks.add-hold-menu
test('phone, hold menu: + opens the picks without a long press too (keys, a screen reader) (FFDjCKKn)', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'e2e-hold-keys');
  const menu = a.getByTestId('hold-menu');
  const fab = a.getByTestId('fab-add');
  await expect(fab).toHaveAttribute('aria-haspopup', 'menu');
  await expect(fab).toHaveAttribute('aria-expanded', 'false');
  await fab.focus();
  await a.keyboard.press('ArrowUp');
  await expect(menu).toBeVisible();
  await expect(fab).toHaveAttribute('aria-expanded', 'true');
  // The nearest pick first; Arrow up goes away from +.
  await expect(menu.getByTestId('hold-task')).toBeFocused();
  await a.keyboard.press('ArrowUp');
  await expect(menu.getByTestId('hold-note')).toBeFocused();
  await a.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(fab).toBeFocused();
  // A menu is one stop: Tab leaves it, closed.
  await a.keyboard.press('ArrowUp');
  await expect(menu.getByTestId('hold-task')).toBeFocused();
  await a.keyboard.press('Tab');
  await expect(menu).toHaveCount(0);
  // A screen reader's long press is a context menu on +.
  await fab.dispatchEvent('contextmenu');
  await expect(menu).toBeVisible();
  await ctx.close();
});

// @feature:tasks.add-hold-menu
test('phone, hold menu: the first tap after the hold counts, also when the lifted finger sends no click (12z7u6T7)', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'e2e-hold-tap');
  const menu = a.getByTestId('hold-menu');
  // As a browser that sends no click for a lift after a hold: one that comes before the next press
  // is dropped here, ahead of the app's own listeners.
  await a.evaluate(() => {
    let presses = 0;
    addEventListener('pointerdown', () => presses++, true);
    addEventListener(
      'click',
      (e) => {
        if (presses < 2) e.stopImmediatePropagation();
      },
      true,
    );
  });
  const finger = await holdAndSlide(a);
  const note = await middle(a, 'hold-note');
  await finger.lift();
  // At once, as Playwright's own tap would first wait for the pick to be still.
  await a.touchscreen.tap(note.x, note.y);
  await expect(menu).toHaveCount(0);
  await expect(a.getByTestId('new-task-card').getByLabel('Title')).toBeFocused();
  await ctx.close();
});

/**
 * On a busy phone the lift of a quick tap reached the page after the hold's timer: the menu opened
 * and nothing was added (9qxqPXkC). The lift's own time says it was a tap.
 */
// @feature:tasks.add-hold-menu
test('phone, hold menu: a quick tap on + adds a task when its lift is heard of late (9qxqPXkC)', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'e2e-hold-late');
  const menu = a.getByTestId('hold-menu');
  const card = a.getByTestId('new-task-card');
  const cdp = await ctx.newCDPSession(a);
  const at = await middle(a, 'fab-add');
  // The page hears of the lift once the menu is open; by its own time it came after 50 ms.
  const t0 = Date.now() / 1000;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [at],
    timestamp: t0,
  });
  await expect(menu).toBeVisible();
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
    timestamp: t0 + 0.05,
  });
  await expect(card.getByLabel('Title')).toBeFocused();
  await expect(menu).toHaveCount(0);
  await a.keyboard.type('Stretch');
  await a.keyboard.press('Enter');
  await expect(tasks(a).filter({ hasText: 'Stretch' })).toHaveCount(1);
  await ctx.close();
});
