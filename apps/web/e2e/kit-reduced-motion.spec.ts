import { expect, type Page } from '@playwright/test';
import { setUp, test, withMotion } from './helpers';

/**
 * Reduced motion: the UI kit's dialogs and menus only fade (docs/motion.md), no zoom or slide
 * (eCzIJd9X). They come in through the motion runtime (`motionIn`, the `pop`
 * preset), which plays only a fade with reduced motion: what each enter animates is recorded as
 * it starts (it may have ended by the time the menu is visible).
 */
const record = () => {
  const w = window as unknown as { __enters: { slot: string; props: string[] }[] };
  w.__enters = [];
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (this: Element, keyframes, options) {
    const slot = (this as HTMLElement).dataset?.slot;
    const frames = Array.isArray(keyframes) ? keyframes : keyframes ? [keyframes] : [];
    // (What changes: a property whose value isn't its rest, `none` or 1.)
    const props = frames.flatMap((f) =>
      Object.entries(f as Record<string, unknown>)
        .filter(
          ([k, v]) =>
            !['offset', 'easing', 'composite'].includes(k) && v !== 'none' && String(v) !== '1',
        )
        .map(([k]) => k),
    );
    if (slot) w.__enters.push({ slot, props });
    return animate.call(this, keyframes, options);
  };
};
const enter = (page: Page, slot: string) =>
  page.evaluate((slot) => {
    const w = window as unknown as { __enters: { slot: string; props: string[] }[] };
    const props = new Set(w.__enters.filter((e) => e.slot === slot).flatMap((e) => e.props));
    return { zoom: props.has('transform') || props.has('scale'), fades: props.has('opacity') };
  }, slot);

async function openBoth(page: Page) {
  await page.getByRole('button', { name: 'Account' }).first().click();
  await expect(page.locator('[data-slot=dropdown-menu-content][data-state=open]')).toBeVisible();
  const menu = await enter(page, 'dropdown-menu-content');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-slot=dropdown-menu-content]')).toHaveCount(0);
  await page.keyboard.press('?');
  await expect(page.locator('[data-slot=dialog-content][data-state=open]')).toBeVisible();
  const dialog = await enter(page, 'dialog-content');
  return { menu, dialog };
}

test(
  'reduced motion: the kit’s dialogs and menus fade without zoom or slide',
  { tag: '@visual' },
  async ({ page }) => {
    await page.addInitScript(record);
    await setUp(page, `e2e-kit-reduced-${Date.now()}`);
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced');
    const { menu, dialog } = await openBoth(page);
    expect(menu).toEqual({ zoom: false, fades: true });
    expect(dialog).toEqual({ zoom: false, fades: true });
  },
);

test(
  'full motion: the kit’s dialogs and menus still zoom in',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext(withMotion);
    const page = await ctx.newPage();
    await page.addInitScript(record);
    await setUp(page, `e2e-kit-full-${Date.now()}`);
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'full');
    const { menu, dialog } = await openBoth(page);
    expect(menu).toEqual({ zoom: true, fades: true });
    expect(dialog).toEqual({ zoom: true, fades: true });
    await ctx.close();
  },
);
