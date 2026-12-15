import { expect, type CDPSession, type Locator, type Page } from '@playwright/test';
import { reload, settled, setUp, test, touchAgain } from './helpers';

/**
 * Browse's bottom row on phones: five cells right over the pill's buttons. The tools the pill
 * doesn't have (Calendar by default) on the right, the other cells favourites, grey until one is
 * picked (a tap on a grey cell opens its picker). Held, a cell's picker: picking what another
 * cell holds swaps the two, so a tool moves; a favourite put where a tool is sends the tool to
 * the rightmost grey cell. Tools can't be removed; what the pill opens can't be picked.
 */

async function hold(cdp: CDPSession, l: Locator) {
  // (Not while the card still slides in: the finger would land beside the cell)
  await settled(l.page());
  const b = (await l.boundingBox())!;
  const p = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
  await l.page().waitForTimeout(700);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** What each cell opens, left to right: a tool's ID, a favourite's name, or '' (grey) */
async function cells(page: Page) {
  const row = page.getByTestId('nav-menu-places').locator('[data-browse-row] [data-cell]');
  return row.evaluateAll((els) =>
    els.map((el) => {
      const id = (el as HTMLElement).dataset.testid ?? '';
      if (id === 'browse-cell-empty') return '';
      if (id.startsWith('tool-')) return id.slice(5);
      return el.textContent?.trim() ?? '';
    }),
  );
}

// @feature:views.phone-bar
test('phone Browse row: tools the pill lacks, favourites, swaps', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  let groceries = '';
  await setUp(
    a,
    `e2e-browse-row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      await s.tasks(s.inbox, ['Call the dentist']);
      groceries = (await s.list('Groceries', { tasks: ['Milk'] })).path;
    },
  );
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  const cdp = await ctx.newCDPSession(a);
  const browse = a.getByTestId('nav-menu-places');
  const cell = (i: number) => browse.locator(`[data-browse-row] [data-cell="${i}"]`);

  // The pill has Search and Routines (Inbox · Today · Search · Routines): Calendar alone, right.
  await a.getByTestId('fab-places').tap();
  await expect(browse).toBeVisible();
  await expect.poll(() => cells(a)).toEqual(['', '', '', '', 'calendar']);
  await expect(browse.getByTestId('tool-tasks')).toHaveCount(0);

  // Each cell right over a pill button: Browse's own (the fifth) under Calendar.
  const pill = a.locator('[data-nav-button]');
  await expect(pill).toHaveCount(5);
  await expect(async () => {
    for (let i = 0; i < 5; i++) {
      const c = (await cell(i).boundingBox())!;
      const b = (await pill.nth(i).boundingBox())!;
      expect(Math.abs(c.x + c.width / 2 - (b.x + b.width / 2))).toBeLessThan(1.5);
    }
  }).toPass();

  // A grey cell: one tap, its picker. What the pill opens can't be picked; Groceries can.
  await cell(0).tap();
  const picker = a.getByTestId('nav-menu-cell');
  await expect(picker).toBeVisible();
  for (const id of ['today', 'search', 'habits'])
    await expect(picker.locator(`[data-nav-item="cell-pick:${id}"]`)).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  await picker.locator('[data-nav-item="cell-pick:today"]').tap({ force: true });
  await expect(picker).toBeVisible();
  await picker.getByRole('menuitem', { name: 'Groceries' }).tap();
  // Picked, Browse again, the cell filled.
  await expect(browse).toBeVisible();
  await expect.poll(() => cells(a)).toEqual(['Groceries', '', '', '', 'calendar']);

  // A favourite opens its place.
  await cell(0).tap();
  await expect(browse).toBeHidden();
  await expect(a).toHaveURL(new RegExp(`${groceries}$`));

  // Held, Groceries' cell picks Calendar: the two swap (a tool moves).
  await a.getByTestId('fab-places').tap();
  await hold(cdp, cell(0));
  await expect(picker).toBeVisible();
  await picker.locator('[data-nav-item="cell-pick:calendar"]').tap();
  await expect.poll(() => cells(a)).toEqual(['calendar', '', '', '', 'Groceries']);

  // A tool can't be emptied; a favourite put in its place sends it to the rightmost grey cell.
  await expect(picker).toBeHidden();
  await hold(cdp, cell(0));
  await expect(picker).toBeVisible();
  await expect(picker.locator('[data-nav-item="cell-pick:"]')).toHaveCount(0);
  await picker.locator('[data-nav-item="cell-pick:upcoming"]').tap();
  await expect.poll(() => cells(a)).toEqual(['Upcoming', '', '', 'calendar', 'Groceries']);

  // A favourite can go grey again.
  await expect(picker).toBeHidden();
  await hold(cdp, cell(0));
  await picker.locator('[data-nav-item="cell-pick:"]').tap();
  await expect.poll(() => cells(a)).toEqual(['', '', '', 'calendar', 'Groceries']);

  // Kept on this device.
  await a.keyboard.press('Escape');
  await expect(browse).toBeHidden();
  await reload(a);
  await a.getByTestId('fab-places').tap();
  await expect.poll(() => cells(a)).toEqual(['', '', '', 'calendar', 'Groceries']);
  await a.keyboard.press('Escape');
  await expect(browse).toBeHidden();

  // Calendar put in the pill (Routines' slot, held): it leaves the row, and Routines, out of the
  // pill, takes the row's rightmost grey cell.
  await hold(cdp, a.locator('[data-nav-button="slot-3"]'));
  await a.getByTestId('nav-menu-slot').locator('[data-nav-item="slot-pick:calendar"]').tap();
  await a.getByTestId('fab-places').tap();
  await expect.poll(() => cells(a)).toEqual(['', '', '', 'habits', 'Groceries']);
});
