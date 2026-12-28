import { expect, type Browser, type Page } from '@playwright/test';
import { headerMore, NOT_WARM, openSettings, settled, setUp, tasks, test } from './helpers';

/**
 * Control sizes follow the pointer (YizmQ0qO, kit.css "Control sizes"): on a touch screen every
 * button, field, select, tab and menu item is a finger's size (44 px, the small ones at least
 * 36), with a mouse none is, however narrow the window. Measured on what the main screens show,
 * so a call site that sizes a control again by the width shows up here.
 */

/** The ui components' controls (their own data-slot), as shown */
const CONTROLS = [
  '[data-slot=button]',
  '[data-slot=input]',
  '[data-slot=select-trigger]',
  '[data-slot=tabs-trigger]',
  '[data-slot=dropdown-menu-item]',
  '[data-slot=sidebar-menu-button]',
]
  .map((s) => `${s}${NOT_WARM}`)
  .join(', ');

type Control = { what: string; size: string | null; height: number };

/** Every visible control: what it is, its size prop, its height */
const controls = (page: Page): Promise<Control[]> =>
  page.locator(CONTROLS).evaluateAll((els) =>
    els
      .filter((el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      .map((el) => ({
        what: `${el.dataset.slot} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}"`,
        size: el.dataset.size ?? null,
        // Its own height, not as drawn (a sheet scales the page behind it)
        height: (el as HTMLElement).offsetHeight,
      }))
      .filter((c) => c.height > 0),
  );

/** Small sizes may stay under a finger's 44 px, never under 36 */
const SMALL = new Set([
  'xs',
  'sm',
  'icon-xs',
  'icon-sm',
  'icon-xs-round',
  'save',
  'save-touch',
  'back',
]);

async function touch(page: Page, screen: string) {
  await settled(page);
  const all = await controls(page);
  expect(all.length, screen).toBeGreaterThan(0);
  const small = all.filter((c) => c.height < (c.size && SMALL.has(c.size) ? 36 : 44));
  expect(small, `${screen}: controls too small for a finger`).toEqual([]);
}

async function mouse(page: Page, screen: string) {
  await settled(page);
  const all = await controls(page);
  expect(all.length, screen).toBeGreaterThan(0);
  // The biggest with a mouse is lg's 36 (a 40 would be a touch size picked by the width). Not an
  // open task's place: as tall as its list's icon tile and its two lines, not a control's size
  // (fIfRS3I6).
  const big = all.filter((c) => c.height >= 40 && !c.what.startsWith('button "Move to"'));
  expect(big, `${screen}: touch-sized controls with a mouse`).toEqual([]);
}

const seed = (s: import('./seed').Seeder) => s.tasks(s.inbox, ['Water the plants', 'Call mum']);

async function context(browser: Browser, phone: boolean, touchScreen: boolean) {
  return browser.newContext({
    viewport: phone ? { width: 412, height: 915 } : { width: 1280, height: 800 },
    hasTouch: touchScreen,
    isMobile: touchScreen,
  });
}

test('touch phone: every control is finger-sized', { tag: '@visual' }, async ({ browser }) => {
  const ctx = await context(browser, true, true);
  const a = await ctx.newPage();
  await setUp(a, `e2e-control-touch-${Date.now()}`, seed);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  await touch(a, 'list');

  // Taps: a mouse click would switch the app to mouse sizes (lib/pointer.ts)
  await headerMore(a).tap();
  await expect(a.getByTestId('list-sheet-add')).toBeVisible();
  await touch(a, 'list sheet');
  await a.keyboard.press('Escape');

  await tasks(a).filter({ hasText: 'Water the plants' }).tap();
  await expect(a.getByTestId('task-sheet')).toBeVisible();
  await touch(a, 'task');
  await ctx.close();
});

test(
  'touch, wide screen (a tablet): controls stay finger-sized',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      hasTouch: true,
      isMobile: true,
    });
    const a = await ctx.newPage();
    await setUp(a, `e2e-control-tablet-${Date.now()}`, seed);
    await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
    await touch(a, 'list');

    await a.getByTestId('sidebar-account').tap();
    await a.getByTestId('open-settings').tap();
    await expect(a.getByRole('dialog').locator('[data-settings]')).toBeVisible();
    await touch(a, 'settings');
    await ctx.close();
  },
);

for (const phone of [true, false]) {
  test(
    `mouse, ${phone ? 'narrow' : 'wide'} window: no control is touch-sized`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await context(browser, phone, false);
      const a = await ctx.newPage();
      await setUp(a, `e2e-control-mouse-${phone}-${Date.now()}`, seed);
      await expect(a.locator('html')).toHaveAttribute('data-pointer', 'mouse');
      await mouse(a, 'list');

      await tasks(a).getByRole('button', { name: 'Water the plants' }).click();
      await expect(
        a
          .locator(`[data-testid=task-detail]${NOT_WARM}:visible, [data-testid=task-sheet]:visible`)
          .first(),
      ).toBeVisible();
      await mouse(a, 'task');
      await a.keyboard.press('Escape');

      if (!phone) {
        await openSettings(a);
        await expect(a.getByRole('dialog').locator('[data-settings]')).toBeVisible();
        await mouse(a, 'settings');
      }
      await ctx.close();
    },
  );
}
