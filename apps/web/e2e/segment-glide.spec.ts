import { expect, type Page } from '@playwright/test';
import { setUp, test, withMotion } from './helpers';

/**
 * Switchers glide (lib/segment-glide.ts): picking another choice of a
 * segmented control slides its raised fill there instead of jumping, and at rest the choice draws
 * itself again (no thumb left behind). Plan's priority filter stands for the segmented controls
 * (the same attachment is on the others; the calendar's Day · Week · Month it used went into the
 * View menu, vIohy5ee). The desktop sidebar's tools have their own
 * chip since the redesign (ToolSwitcher.svelte `glideTools`, MrRTWvmA): one box over both places,
 * cut by a clip that moves from the old choice to the new one.
 */

/**
 * Clicks `target` and records, each frame until the thumb is gone (or 1.5 s), the left edge of what
 * is seen of the thumb (its box, less a clip's left inset)
 */
const pick = (page: Page, scope: string, target: string, thumbSel: string) =>
  page.evaluate(
    async ({ scope, target, thumbSel }) => {
      const nav = document.querySelector<HTMLElement>(scope)!;
      const lefts: number[] = [];
      nav.querySelector<HTMLElement>(target)!.click();
      const t0 = performance.now();
      const seenLeft = (el: Element) => {
        const clip = getComputedStyle(el).clipPath;
        const m = /^inset\(([^)]*?)(?:\s+round\b[^)]*)?\)$/.exec(clip.trim());
        const v = m ? m[1]!.split(/\s+/).map(parseFloat) : [];
        // inset(top right bottom left), with the usual shorthands
        const cut = v.length === 4 ? v[3]! : v.length >= 2 ? v[1]! : (v[0] ?? 0);
        return el.getBoundingClientRect().left + cut;
      };
      await new Promise<void>((done) => {
        const frame = () => {
          const thumb = nav.querySelector(thumbSel);
          if (thumb) lefts.push(seenLeft(thumb));
          if ((thumb || !lefts.length) && performance.now() - t0 < 1500)
            requestAnimationFrame(frame);
          else done();
        };
        requestAnimationFrame(frame);
      });
      const on = nav.querySelector<HTMLElement>('[aria-current=page], [aria-checked=true]')!;
      return {
        lefts,
        on: on.dataset.testid ?? on.textContent?.trim(),
        onLeft: on.getBoundingClientRect().left,
        thumbs: nav.querySelectorAll(thumbSel).length,
        fill: getComputedStyle(on).backgroundColor,
      };
    },
    { scope, target, thumbSel },
  );

test(
  'a switcher’s raised choice glides to the one picked',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ ...withMotion, viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await setUp(page, `e2e-segment-glide-${Date.now()}`);
    await page.getByTestId('tool-calendar').click();
    await page.getByTestId('calendar-plan').click();
    await page.getByTestId('tray-filters').click();
    const SCOPE = '[data-slot=popover-content] [role=radiogroup]';
    const ranges = page.locator(SCOPE);
    const radios = ranges.getByRole('radio');
    // From the first range to the last, so there is a way between them
    await radios.first().click();
    await expect(radios.first()).toHaveAttribute('aria-checked', 'true');
    await expect(ranges.locator('[data-segment-thumb]')).toHaveCount(0);
    const from = await radios.first().evaluate((el) => el.getBoundingClientRect().left);
    const last = (await radios.count()) - 1;

    const r = await pick(
      page,
      SCOPE,
      `[role=radio]:nth-of-type(${last + 1})`,
      '[data-segment-thumb]',
    );
    await expect(radios.nth(last)).toHaveAttribute('aria-checked', 'true');
    // On its way: somewhere between the two, not only at either end
    expect(r.lefts.some((x) => x > from + 2 && x < r.onLeft - 2)).toBe(true);
    // At rest: no thumb, the choice draws its own fill where the thumb stopped
    expect(r.thumbs).toBe(0);
    expect(r.fill).not.toBe('rgba(0, 0, 0, 0)');
    await ctx.close();
  },
);

test(
  'desktop: the current tool’s chip glides to the one picked',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ ...withMotion, viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await setUp(page, `e2e-tool-glide-${Date.now()}`);
    const from = await page
      .getByTestId('tool-tasks')
      .evaluate((el) => el.getBoundingClientRect().left);

    const r = await pick(
      page,
      '[data-testid=tools]',
      '[data-testid=tool-calendar]',
      '[data-tool-thumb]',
    );
    expect(r.on).toBe('tool-calendar');
    expect(r.lefts.some((x) => x > from + 2 && x < r.onLeft - 2)).toBe(true);
    expect(r.thumbs).toBe(0);
    expect(r.fill).not.toBe('rgba(0, 0, 0, 0)');
    await ctx.close();
  },
);

test('with reduced motion the choice just changes', { tag: '@visual' }, async ({ page }) => {
  await setUp(page, `e2e-segment-still-${Date.now()}`);
  const r = await pick(
    page,
    '[data-testid=tools]',
    '[data-testid=tool-habits]',
    '[data-tool-thumb]',
  );
  expect(r.on).toBe('tool-habits');
  expect(r.lefts).toEqual([]);
  expect(r.fill).not.toBe('rgba(0, 0, 0, 0)');
});
