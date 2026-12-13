import { expect, type Locator } from '@playwright/test';
import { phoneTool, reload, setUp, test, touchAgain } from './helpers';

/**
 * The tool you're in stands out (zSQMs5AG: the selected tool is highlighted more strongly, maybe in the highlight color): drawn unlike the others, in the desktop sidebar's
 * and in the phone's Browse (its icon's chip there, as the bar's own buttons). Its colours are chosen design values: the visual gate's screenshots show
 * them.
 */

const paint = (el: Locator) =>
  el.evaluate((e) => {
    const s = getComputedStyle(e);
    return { text: s.color, tint: s.backgroundColor };
  });

test(
  "desktop: the sidebar's current tool stands out from the others",
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-selected-tool-d-${Date.now()}`);
    const tasks = a.getByTestId('tool-tasks');
    await expect(tasks).toHaveAttribute('aria-current', 'page');
    const other = await paint(a.getByTestId('tool-habits'));
    await expect.poll(async () => (await paint(tasks)).text).not.toBe(other.text);
    expect((await paint(tasks)).tint).not.toBe(other.tint);
    await ctx.close();
  },
);

test(
  "phone: the pill's current tool stands out from the others",
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: 800 },
    });
    const a = await ctx.newPage();
    await setUp(a, `e2e-selected-tool-p-${Date.now()}`);
    // (A favourite in Browse's row beside Calendar: Upcoming in its first cell)
    await a.evaluate(() => localStorage.setItem('ensydo:browse-row', JSON.stringify(['upcoming'])));
    await reload(a);
    await touchAgain(a);
    await phoneTool(a, 'calendar');
    // (The tools are Browse's row, at its foot.)
    await a.getByTestId('nav-bar').getByTestId('fab-places').tap();
    const card = a.getByTestId('nav-menu-places');
    const calendar = card.getByTestId('tool-calendar');
    await expect(calendar).toHaveAttribute('aria-current', 'page');
    // (Drawn as the bar's buttons, iaCy6q3W: the current one's grey is behind its icon)
    const chip = (tool: Locator) => tool.locator(':scope > :first-child');
    const other = card.locator('[data-cell="0"]');
    await expect(other).toHaveText('Upcoming');
    const otherText = (await paint(other)).text;
    await expect.poll(async () => (await paint(calendar)).text).not.toBe(otherText);
    expect((await paint(chip(calendar))).tint).not.toBe((await paint(chip(other))).tint);
    await ctx.close();
  },
);
