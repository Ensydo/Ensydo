import { expect, type Locator } from '@playwright/test';
import { createHabit } from '@ensydo/kernel';
import { test, setUp, localDay } from './helpers';

// EZxWvPi1 (reported more than once: the Routines page's Year · Week · Month · Table showed the
// picked view as a pill, not the rounded rectangle the shared switchers have). The page header's
// rule rounding its tool buttons to pills caught the switcher's choices too. A header's view
// switcher (ViewSwitch) keeps rounded rectangles: each choice's corners well under half its height,
// as its track's.

/** Each choice's corner radius against its height, and its track's */
const shapes = (sw: Locator) =>
  sw.evaluate((el) => {
    const px = (e: Element) => parseFloat(getComputedStyle(e).borderTopLeftRadius);
    return {
      track: px(el) < el.getBoundingClientRect().height / 3,
      choices: [...el.querySelectorAll('[role=radio]')].map(
        (c) => px(c) < c.getBoundingClientRect().height / 3,
      ),
    };
  });

test(
  "the Routines page's view switcher: rounded rectangles, not pills, also once another is picked",
  { tag: '@visual' },
  async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await setUp(page, `e2e-view-switch-${Date.now()}`, async (s) => {
      await createHabit(s.engine, { name: 'Drink water', order: 'a0', startDate: localDay(-3) });
      s.open('/routines');
    });
    const sw = page.getByTestId('habits-view-switch');
    await expect(sw.getByRole('radio')).toHaveCount(4);
    expect(await shapes(sw)).toEqual({ track: true, choices: [true, true, true, true] });
    await sw.getByRole('radio', { name: 'Week' }).click();
    await expect(sw.getByRole('radio', { name: 'Week' })).toHaveAttribute('aria-checked', 'true');
    expect(await shapes(sw)).toEqual({ track: true, choices: [true, true, true, true] });

    // The calendar's ranges are the same switcher.
    await page.getByTestId('tool-calendar').click();
    const ranges = page.getByTestId('calendar-range-switch');
    await expect(ranges).toBeVisible();
    expect((await shapes(ranges)).choices.every(Boolean)).toBe(true);
  },
);

// Beside a routine's details the page is narrower than its window: the switcher kept its icons and
// the title was cut to "Routi…".
test(
  'the Routines page beside a routine’s details: its title shows whole',
  { tag: '@visual' },
  async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setUp(page, `e2e-view-switch-title-${Date.now()}`, async (s) => {
      await createHabit(s.engine, { name: 'Drink water', order: 'a0', startDate: localDay(-3) });
      s.open('/routines');
    });
    const sw = page.getByTestId('habits-view-switch');
    await expect(sw.locator('svg').first()).toBeVisible();
    await page.getByText('Drink water').first().click();
    await expect(sw.locator('svg').first()).toBeHidden();
    const title = page.getByRole('heading', { level: 1, name: 'Routines' });
    await expect
      .poll(() => title.evaluate((h) => h.scrollWidth - h.clientWidth))
      .toBeLessThanOrEqual(0);
  },
);
