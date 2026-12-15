import { expect, type Locator } from '@playwright/test';
import { localDay, openNavMenu, setLayout, setUp, tasks, test, touchAgain } from './helpers';

/**
 * Phones (Te60Nzzu, lib/scroll-chrome.ts): while a finger moves the list, the header's pill, the
 * bar with + and the jump menu's button fade to mostly see-through, stay so while the finger is on
 * the screen and come back once it's up; a tap's own scrolls (a task opening in place) fade
 * nothing. The jump menu (JumpMenu.svelte): one button in place of "to the top" and "to the
 * bottom", with both and the list's sections (a board's columns, ← and →) in its card.
 */

const many = Array.from({ length: 40 }, (_, i) => `Task ${i + 1}`);

test(
  'phone: the header and the bar fade while a finger scrolls, and come back',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: 800 },
    });
    const a = await ctx.newPage();
    await setUp(a, `e2e-scroll-chrome-${Date.now()}`, async (s) => {
      s.open(await s.list('Long', { tasks: many }));
    });
    await touchAgain(a);
    const html = a.locator('html');
    await expect(tasks(a).first()).toBeVisible();
    // Every time the chrome went (the attribute coming on), from here
    await a.evaluate(() => {
      const w = window as unknown as { faded: number };
      w.faded = 0;
      new MutationObserver(() => {
        if (document.documentElement.hasAttribute('data-chrome-moving')) w.faded++;
      }).observe(document.documentElement, { attributeFilter: ['data-chrome-moving'] });
    });
    const faded = () => a.evaluate(() => (window as unknown as { faded: number }).faded);
    const opacity = (sel: string) =>
      a
        .locator(sel)
        .first()
        .evaluate((e) => +getComputedStyle(e).opacity);
    const header = '[data-list-pane] > [data-page-top] > header';
    const pill = '[data-testid=nav-bar] > .pill-row';

    // A finger drags the list up, slowly, and holds
    const cdp = await ctx.newCDPSession(a);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: y === undefined ? [] : [{ x: 200, y }],
      });
    await touch('touchStart', 650);
    for (let i = 1; i <= 20; i++) {
      await touch('touchMove', 650 - i * 15);
      await a.waitForTimeout(16);
    }
    await expect(html).toHaveAttribute('data-chrome-moving', '');
    await expect.poll(() => opacity(header)).toBeLessThan(0.5);
    await expect.poll(() => opacity(pill)).toBeLessThan(0.5);
    const filter = () =>
      a.getByTestId('jump-menu-button').evaluate((e) => getComputedStyle(e).filter);
    await expect.poll(filter).toBe('opacity(0.4)');
    // The finger holds still, well past the hold: still away
    await a.waitForTimeout(300);
    await expect(html).toHaveAttribute('data-chrome-moving', '');
    // Let go: back
    await touch('touchEnd');
    await expect(html).not.toHaveAttribute('data-chrome-moving');
    await expect.poll(() => opacity(header)).toBe(1);
    await expect.poll(() => opacity(pill)).toBe(1);
    await expect.poll(filter).toBe('none');
    expect(await faded()).toBe(1);

    // A tap on a row opens it in place: the list scrolls for it, the chrome stays
    await tasks(a).filter({ hasText: 'Task 12' }).getByText('Task 12', { exact: true }).tap();
    await expect(a.getByRole('dialog', { name: 'Task details' })).toBeVisible();
    await a.waitForTimeout(400);
    expect(await faded()).toBe(1);
    await ctx.close();
  },
);

// @feature:views.jump-menu
test('phone: the jump menu, one button for up, down and the sections', async ({ browser }) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 640 },
  });
  const a = await ctx.newPage();
  const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];
  await setUp(a, `e2e-jump-menu-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Launch', {
        sections: names,
        tasks: names.flatMap((section) =>
          [1, 2, 3].map((n) => ({ title: `${section} ${n}`, section })),
        ),
      }),
    ),
  );
  await touchAgain(a);
  await expect(tasks(a).first()).toBeVisible();
  const button = a.getByTestId('jump-menu-button');
  const menu = a.getByTestId('jump-menu');
  const rows = menu.getByTestId('jump-section');
  const scroller = a.locator('[data-list-pane] [data-glass-scroller]');
  /** A section's heading sits at the list's top (under its header), once the list has stopped */
  const atTop = async (name: string) => {
    const heading = a.getByTestId('section').filter({ hasText: name });
    let last = -1;
    await expect
      .poll(async () => {
        const now = await scroller.evaluate((el) => el.scrollTop);
        const still = now === last;
        last = now;
        return still;
      })
      .toBe(true);
    const top = (await heading.boundingBox())!.y;
    expect(top).toBeGreaterThan(0);
    expect(top).toBeLessThan(200);
  };

  // At the top with a lot below: the one button, not the two
  await expect(button).toBeVisible();
  await expect(a.getByTestId('to-top')).toBeHidden();
  await expect(a.getByTestId('to-bottom')).toBeHidden();

  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: x === undefined || y === undefined ? [] : [{ x, y }],
    });
  /** Holds the button, slides onto `to` in the open card (lit by then) and lets go there */
  const slide = async (to: Locator) => {
    const from = (await button.boundingBox())!;
    const x0 = from.x + from.width / 2;
    const y0 = from.y + from.height / 2;
    await touch('touchStart', x0, y0);
    await expect(menu).toBeVisible();
    // (Measured once the card has grown in: it scales up from the button)
    await expect
      .poll(() => menu.evaluate((el) => getComputedStyle(el).transform))
      .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
    const box = (await to.boundingBox())!;
    const x1 = box.x + box.width / 2;
    const y1 = box.y + box.height / 2;
    for (let i = 1; i <= 10; i++) {
      await touch('touchMove', x0 + ((x1 - x0) * i) / 10, y0 + ((y1 - y0) * i) / 10);
      await a.waitForTimeout(16);
    }
  };

  // At the top, a slide onto the greyed ↑ lights nothing, and letting go there picks nothing
  await slide(menu.getByTestId('jump-top'));
  await expect(menu.getByTestId('jump-top')).toBeDisabled();
  await expect(menu.getByTestId('jump-top')).not.toHaveClass(/bg-primary/);
  await touch('touchEnd');
  await expect(menu).toHaveCount(0);
  await a.waitForTimeout(300);
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(0);

  // A tap opens it: the sections stacked, up and down at its foot; a tap on one jumps there.
  // Pressed, it ticks as the bar's buttons do (IERFw8LO).
  await a.evaluate(() => {
    const w = window as unknown as { __buzzes: number };
    w.__buzzes = 0;
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: () => (w.__buzzes++, true),
    });
  });
  await button.tap();
  expect(await a.evaluate(() => (window as unknown as { __buzzes: number }).__buzzes)).toBe(1);
  await expect(rows).toHaveText(names.map((n) => new RegExp(`^\\s*${n}\\b`)));
  // (At the top: up greyed, down not)
  await expect(menu.getByTestId('jump-top')).toBeDisabled();
  await expect(menu.getByTestId('jump-bottom')).toBeEnabled();
  // (Kept up to date while it's open)
  await scroller.evaluate((el) => (el.scrollTop = 200));
  await expect(menu.getByTestId('jump-top')).toBeEnabled();
  await scroller.evaluate((el) => (el.scrollTop = 0));
  await expect(menu.getByTestId('jump-top')).toBeDisabled();
  await rows.filter({ hasText: 'Delta' }).tap();
  await expect(menu).toHaveCount(0);
  await atTop('Delta');
  // Scrolled: still not the two
  await expect(button).toBeVisible();
  await expect(a.getByTestId('to-top')).toBeHidden();
  await expect(a.getByTestId('to-bottom')).toBeHidden();

  // Open again: Delta is where the list is. A tap elsewhere closes it, and opens nothing there
  await button.tap();
  await expect(rows.filter({ hasText: 'Delta' })).toHaveAttribute('aria-current', 'location');
  await tasks(a).filter({ hasText: 'Delta 2' }).getByText('Delta 2', { exact: true }).tap();
  await expect(menu).toHaveCount(0);
  await a.waitForTimeout(300);
  await expect(a.getByRole('dialog', { name: 'Task details' })).toHaveCount(0);

  // Hold the button and slide onto Bravo, let go there: the list goes to Bravo
  await slide(rows.filter({ hasText: 'Bravo' }));
  await expect(rows.filter({ hasText: 'Bravo' })).toHaveClass(/bg-primary/);
  await touch('touchEnd');
  await expect(menu).toHaveCount(0);
  await atTop('Bravo');

  // Down at its foot: the list's end
  await button.tap();
  await menu.getByTestId('jump-bottom').tap();
  await expect
    .poll(() => scroller.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
    .toBeLessThan(2);
  // There, down is greyed and up isn't
  await button.tap();
  await expect(menu.getByTestId('jump-bottom')).toBeDisabled();
  await expect(menu.getByTestId('jump-top')).toBeEnabled();
  await a.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // Go to leaves the sections out: they're in the menu
  const go = await openNavMenu(a, 'go');
  await expect(go.getByTestId('fs-sections')).toHaveCount(0);
  await ctx.close();
});

// @feature:views.jump-menu
test('phone: the jump menu in a view of tasks from several lists, its groups (uiGXiAgG)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 640 },
  });
  const a = await ctx.newPage();
  // Upcoming: a group per day, five days of six tasks each
  const days = [1, 2, 3, 4, 5];
  await setUp(a, `e2e-jump-smart-${Date.now()}`, async (s) => {
    await s.tasks(
      s.inbox,
      days.flatMap((d) =>
        [1, 2, 3, 4, 5, 6].map((n) => ({
          title: `Day ${d} task ${n}`,
          start: { date: localDay(d), time: null },
        })),
      ),
    );
    s.open('/upcoming');
  });
  await touchAgain(a);
  await expect(a.getByTestId('smart-view')).toBeVisible();
  await expect(tasks(a).first()).toBeVisible();
  const headings = a.getByTestId('smart-view').getByTestId('group');
  await expect(headings).toHaveCount(days.length);
  const labels = (await headings.locator('[data-section-label]').allTextContents()).map((t) =>
    t.trim(),
  );
  const button = a.getByTestId('jump-menu-button');
  const menu = a.getByTestId('jump-menu');
  const rows = menu.getByTestId('jump-section');
  const scroller = a.locator('[data-list-pane] [data-glass-scroller]');
  /** A day's heading sits at the view's top (under its header), once the view has stopped */
  const atTop = async (i: number) => {
    let last = -1;
    await expect
      .poll(async () => {
        const now = await scroller.evaluate((el) => el.scrollTop);
        const still = now === last;
        last = now;
        return still;
      })
      .toBe(true);
    const top = (await headings.nth(i).boundingBox())!.y;
    expect(top).toBeGreaterThan(0);
    expect(top).toBeLessThan(200);
    // (And the one before it is out of sight above, not stuck there in its place)
    if (i > 0) expect((await headings.nth(i - 1).boundingBox())!.y).toBeLessThan(top);
  };

  // The menu lists the days, as their headings say; a tap on one jumps there
  await button.tap();
  await expect(rows).toHaveText(labels.map((l) => new RegExp(`^\\s*${l}`)));
  await rows.nth(3).tap();
  await expect(menu).toHaveCount(0);
  await atTop(3);
  // Open again: that day is where the view is; a day above it goes back up
  await button.tap();
  await expect(rows.nth(3)).toHaveAttribute('aria-current', 'location');
  await rows.nth(1).tap();
  await atTop(1);
  // Scrolled by hand, where the view is comes from where each day starts: the third one's
  // heading brought up where the first one's is now
  const y = async (i: number) => (await headings.nth(i).boundingBox())!.y;
  const by = (await y(3)) - (await y(1));
  await scroller.evaluate((el, d) => (el.scrollTop += d), by);
  await atTop(3);
  await button.tap();
  await expect(rows.nth(3)).toHaveAttribute('aria-current', 'location');
  await a.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // As a board: its columns, and a tap brings one into sight
  await setLayout(a, 'Board');
  const board = a.getByTestId('board');
  await button.tap();
  await expect(rows).toHaveText(labels.map((l) => new RegExp(`^\\s*${l}`)));
  await rows.nth(days.length - 1).tap();
  await expect
    .poll(() => board.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft))
    .toBeLessThan(2);
  await ctx.close();
});

// @feature:views.jump-menu
test('phone: the jump menu on a board, the columns and to the first and the last', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 640 },
  });
  const a = await ctx.newPage();
  const names = ['Alpha', 'Bravo', 'Charlie', 'Delta'];
  await setUp(a, `e2e-jump-board-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Launch', {
        sections: names,
        tasks: names.map((section) => ({ title: `${section} 1`, section })),
      }),
    ),
  );
  await touchAgain(a);
  await expect(tasks(a).first()).toBeVisible();
  await setLayout(a, 'Board');
  const board = a.getByTestId('board');
  const button = a.getByTestId('jump-menu-button');
  const menu = a.getByTestId('jump-menu');
  const left = () => board.evaluate((el) => el.scrollLeft);
  const end = () => board.evaluate((el) => el.scrollWidth - el.clientWidth);

  // Wider than the screen: the button's there before any scroll; columns, and ← → (← greyed)
  await expect(button).toBeVisible();
  await button.tap();
  await expect(menu.getByTestId('jump-section')).toHaveText(
    names.map((n) => new RegExp(`^\\s*${n}\\b`)),
  );
  await expect(menu.getByTestId('jump-top')).toHaveCount(0);
  await expect(menu.getByTestId('jump-first')).toBeDisabled();
  await menu.getByTestId('jump-last').tap();
  // (Within a pixel, as the menu tells the end: a scroll can end on a fraction)
  await expect.poll(async () => (await end()) - (await left())).toBeLessThanOrEqual(1);

  await button.tap();
  await expect(menu.getByTestId('jump-last')).toBeDisabled();
  await menu.getByTestId('jump-first').tap();
  await expect.poll(left).toBeLessThanOrEqual(1);
  await ctx.close();
});
