import { expect, type Page } from '@playwright/test';
import { setUp, test } from './helpers';

/**
 * Folded to the icon strip, the sidebar's head shows the current tool where the Tasks · Habits ·
 * Calendar switcher was: its icon alone, under the account's picture (FOuGMSLj: the strip had an empty gap there). Unfolded, the switcher is back and the strip's
 * icon is gone.
 */

/** What the strip's tool shows: its opacity, where it sits, which icon, and the picture's middle */
const strip = (a: Page) =>
  a.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-testid=tools-strip]')!;
    const r = el.getBoundingClientRect();
    const pic = document.querySelector('[data-testid=sidebar-account] > span')!;
    const p = pic.getBoundingClientRect();
    const zone = document.querySelector('[data-testid=sidebar-peek-zone]')?.getBoundingClientRect();
    return {
      opacity: Number(getComputedStyle(el).opacity),
      left: r.left,
      right: r.right,
      middle: r.left + r.width / 2,
      picMiddle: p.left + p.width / 2,
      stripRight: zone?.right ?? null,
      icon: el.querySelector('svg')?.getAttribute('class') ?? '',
      switcher: Number(
        getComputedStyle(document.querySelector('[data-testid=sidebar-head] [data-testid=tools]')!)
          .opacity,
      ),
    };
  });

// @feature:views.tools
test('folded to the strip, the sidebar shows the current tool under the picture', async ({
  page: a,
}) => {
  await setUp(a, `e2e-strip-tool-${Date.now()}`);
  await expect(a.getByTestId('tools')).toBeVisible();
  // Out: the switcher, not the strip's icon
  await expect.poll(async () => (await strip(a)).opacity).toBe(0);

  await a.getByTestId('sidebar-close').click();
  await expect(a.locator('[data-state=collapsed] [data-probe=sidebar]')).toHaveCount(1);
  await a.mouse.move(800, 400);
  await expect.poll(async () => (await strip(a)).opacity).toBe(1);
  const s = await strip(a);
  expect(s.icon, JSON.stringify(s)).toContain('lucide-list-todo');
  // Inside the strip (not cut at its edge) and under the picture
  expect(s.stripRight).not.toBeNull();
  expect(s.left).toBeGreaterThanOrEqual(0);
  expect(s.right, JSON.stringify(s)).toBeLessThanOrEqual(s.stripRight!);
  expect(Math.abs(s.middle - s.picMiddle), JSON.stringify(s)).toBeLessThanOrEqual(2);

  // Another tool, picked from the sidebar peeking out over the strip: the strip shows it
  await a.mouse.move(20, 400);
  await expect(a.locator('[data-probe=sidebar][data-peek]')).toHaveCount(1);
  await expect.poll(async () => (await strip(a)).opacity).toBe(0);
  await a.getByTestId('tool-habits').click();
  await a.mouse.move(800, 400);
  await expect(a.locator('[data-probe=sidebar][data-peek]')).toHaveCount(0);
  await expect.poll(async () => (await strip(a)).opacity).toBe(1);
  expect((await strip(a)).icon).toContain('lucide-repeat');
  // (In its place: the switcher faded)
  await expect.poll(async () => (await strip(a)).switcher).toBe(0);

  // A tool the switcher doesn't hold: Updates, the bell's
  await a.mouse.move(20, 400);
  await expect(a.locator('[data-probe=sidebar][data-peek]')).toHaveCount(1);
  await a.getByTestId('sidebar-updates').click();
  await a.mouse.move(800, 400);
  await expect(a.locator('[data-probe=sidebar][data-peek]')).toHaveCount(0);
  await expect.poll(async () => (await strip(a)).icon).toContain('lucide-bell');
  await expect.poll(async () => (await strip(a)).opacity).toBe(1);

  // Unfolded: the switcher again
  await a.keyboard.press('Control+\\');
  await expect(a.locator('[data-state=expanded] [data-probe=sidebar]')).toHaveCount(1);
  await expect.poll(async () => (await strip(a)).opacity).toBe(0);
  await expect(a.getByTestId('tool-habits')).toBeVisible();
});
