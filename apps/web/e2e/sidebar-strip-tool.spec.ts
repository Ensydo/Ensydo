import { expect, type Page } from '@playwright/test';
import { setUp, test } from './helpers';

/**
 * Folded to the icon strip, the sidebar's head shows search and, where the Tasks · Habits · Calendar
 * switcher was, the current tool, as icons under the account's picture (FOuGMSLj, pozF2KcF). Search
 * is one click; the tool's icon brings the sidebar out, where the switcher is as ever.
 */

const folded = (a: Page) => a.locator('[data-state=collapsed] [data-probe=sidebar]');
const out = (a: Page) => a.locator('[data-probe=sidebar][data-peek]');
const strip = (a: Page) => a.getByTestId('tools-strip');

/** Where the middle of something in the sidebar is */
const middle = (a: Page, selector: string) =>
  a
    .locator(`[data-probe=sidebar] ${selector}`)
    .first()
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
const PICTURE = '[data-testid=sidebar-account] > span';
const SEARCH = '[data-testid=sidebar-search] svg';
const TOOL = '[data-testid=tools-strip] svg';
const INBOX = '[data-testid=view] svg';

/** The pointer away from the sidebar, and only the strip there */
async function toStrip(a: Page) {
  await a.mouse.move(800, 400);
  await expect(out(a)).toHaveCount(0);
  await expect(strip(a)).toBeVisible();
  await expect(a.getByTestId('tools')).toBeHidden();
}
async function fold(a: Page) {
  await a.getByTestId('sidebar-close').click();
  await expect(folded(a)).toHaveCount(1);
  await toStrip(a);
}

// @feature:views.tools
test('folded to the strip: search and the current tool on one line, nothing moves as it comes out', async ({
  page: a,
}) => {
  await setUp(a, `e2e-strip-tool-${Date.now()}`);
  await expect(a.getByTestId('tools')).toBeVisible();
  await expect(strip(a)).toBeHidden();
  const open = {
    search: await middle(a, SEARCH),
    tools: await middle(a, '[data-testid=tool-tasks] svg'),
    inbox: await middle(a, INBOX),
  };

  await fold(a);
  await expect(strip(a).locator('.lucide-list-todo')).toBeVisible();
  const line = (await middle(a, PICTURE)).x;
  for (const what of [SEARCH, TOOL, INBOX])
    expect(Math.abs((await middle(a, what)).x - line), what).toBeLessThanOrEqual(1);
  // The rows where the open sidebar has them
  expect(await middle(a, SEARCH)).toEqual(open.search);
  expect((await middle(a, TOOL)).y).toBeCloseTo(open.tools.y, 0);
  expect(await middle(a, INBOX)).toEqual(open.inbox);

  // Out under the pointer: the switcher, nothing moved
  await a.mouse.move(20, 600);
  await expect(out(a)).toHaveCount(1);
  await expect(a.getByTestId('tools')).toBeVisible();
  await expect(strip(a)).toBeHidden();
  expect(await middle(a, SEARCH)).toEqual(open.search);
  expect(await middle(a, INBOX)).toEqual(open.inbox);

  // A tool the switcher doesn't hold: Updates, the bell's
  await a.getByTestId('sidebar-updates').click();
  await toStrip(a);
  await expect(strip(a).locator('.lucide-bell')).toBeVisible();

  // Search, from the strip
  const search = await middle(a, SEARCH);
  await a.mouse.click(search.x, search.y);
  await expect(a.getByTestId('search-dialog')).toBeVisible();
  // (The sidebar the pointer brought out goes back meanwhile)
  await expect(out(a)).toHaveCount(0);
});

// @feature:views.tools
test('a click on the current tool as the sidebar comes out does not change the tool', async ({
  page: a,
}) => {
  await setUp(a, `e2e-strip-click-${Date.now()}`);
  for (const [tool, url] of [
    ['habits', /\/routines/],
    ['calendar', /\/calendar/],
  ] as const) {
    await a.getByTestId(`tool-${tool}`).click();
    await expect(a).toHaveURL(url);
    // (The calendar keeps its own folded or open)
    if (await a.locator('[data-state=expanded] [data-probe=sidebar]').count()) await fold(a);
    else await toStrip(a);

    // Straight to it and pressed, before the sidebar is out: Lists has come under the pointer
    const at = await middle(a, TOOL);
    await a.mouse.click(at.x, at.y);
    await expect(out(a)).toHaveCount(1);
    await expect(a.getByTestId('tool-tasks')).toBeVisible();
    await expect(strip(a)).toBeHidden();
    await expect(a).toHaveURL(url);

    // The sidebar out, the same place is Lists
    await a.mouse.click(at.x, at.y);
    await expect(a.getByTestId('tool-tasks')).toHaveAttribute('aria-current', 'page');
    await expect(a).not.toHaveURL(url);
  }
});

// @feature:views.tools
test('the strip by keyboard: search, and the other tools through the current one', async ({
  page: a,
}) => {
  await setUp(a, `e2e-strip-keys-${Date.now()}`);
  await fold(a);
  await a.getByTestId('sidebar-account').focus();
  await a.keyboard.press('Tab');
  await a.keyboard.press('Tab');
  await expect(a.getByTestId('sidebar-search')).toBeFocused();
  await expect(a.getByTestId('tip')).toContainText('Search');
  await a.keyboard.press('Tab');
  await expect(strip(a)).toBeFocused();
  await expect(a.getByTestId('tip')).toContainText('Lists');
  await expect(out(a)).toHaveCount(0);

  // Out, with the focus on the switcher; Escape puts both back
  await a.keyboard.press('Enter');
  await expect(out(a)).toHaveCount(1);
  await expect(a.getByTestId('tool-tasks')).toBeFocused();
  await a.keyboard.press('Escape');
  await expect(out(a)).toHaveCount(0);
  await expect(strip(a)).toBeFocused();

  await a.keyboard.press('Enter');
  await expect(a.getByTestId('tool-tasks')).toBeFocused();
  await a.keyboard.press('Tab');
  await expect(a.getByTestId('tool-habits')).toBeFocused();
  await a.keyboard.press('Enter');
  await expect(a).toHaveURL(/\/routines/);
  await a.keyboard.press('Escape');
  await expect(strip(a).locator('.lucide-repeat')).toBeVisible();

  await a.getByTestId('sidebar-search').focus();
  await a.keyboard.press('Enter');
  await expect(a.getByTestId('search-dialog')).toBeVisible();
});

// @feature:views.tools
test('the strip by touch: the current tool brings the sidebar out, another is the next tap', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-strip-touch-${Date.now()}`);
  await a.getByTestId('tool-habits').tap();
  await expect(a).toHaveURL(/\/routines/);
  await a.keyboard.press('Control+\\');
  await expect(strip(a)).toBeVisible();
  await strip(a).tap();
  await expect(out(a)).toHaveCount(1);
  await expect(strip(a)).toBeHidden();
  await expect(a).toHaveURL(/\/routines/);
  await a.getByTestId('tool-calendar').tap();
  await expect(a).toHaveURL(/\/calendar/);
  await ctx.close();
});

// @feature:views.tools
test('a board slid under the sidebar: the same strip, out by a click and by keyboard', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-strip-board-${Date.now()}`, async (s) => {
    s.open(
      await s.list('Wide', {
        layout: 'board',
        sections: ['One', 'Two', 'Three', 'Four', 'Five', 'Six'],
        tasks: [{ title: 'A card', section: 'One' }],
      }),
    );
  });
  const board = a.getByTestId('board');
  await expect(board).toBeVisible();
  await a.mouse.move(800, 400);
  await expect(strip(a)).toBeHidden();
  const search = await middle(a, SEARCH);
  await board.evaluate((el) => el.scrollBy({ left: 400 }));
  await expect(strip(a)).toBeVisible();
  await expect(a.getByTestId('tools')).toHaveCSS('opacity', '0');
  expect(await middle(a, SEARCH)).toEqual(search);

  const at = await middle(a, TOOL);
  await a.mouse.click(at.x, at.y);
  await expect(a.getByTestId('tools')).toBeVisible();
  await expect(strip(a)).toBeHidden();
  await expect(board).toBeVisible();

  // By keyboard: out with the focus, and it stays on the switcher, its open tool too
  await a.mouse.move(800, 400);
  await a.mouse.click(1270, 790);
  await expect(strip(a)).toBeVisible();
  await expect(a.getByTestId('tools')).toHaveCSS('opacity', '0');
  await a.getByTestId('sidebar-search').focus();
  await a.keyboard.press('Tab');
  await expect(a.getByTestId('tool-tasks')).toBeFocused();
  await expect(strip(a)).toBeHidden();
  await expect(a.getByTestId('tool-tasks')).toBeFocused();
  await a.keyboard.press('Tab');
  await a.keyboard.press('Tab');
  await expect(a.getByTestId('tool-calendar')).toBeFocused();
  await a.keyboard.press('Enter');
  await expect(a).toHaveURL(/\/calendar/);
  await ctx.close();
});
