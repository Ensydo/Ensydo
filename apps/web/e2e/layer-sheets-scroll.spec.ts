import { expect, type Locator, type Page } from '@playwright/test';
import { createHabit } from '@ensydo/kernel';
import { localDay, phoneTool, setUp, test, touchAgain, touchDrag } from './helpers';

// Phones (WR5VGfHi): the calendar's and Habits' "what shows" sheets held more rows than fit, and a
// finger on them couldn't scroll: the sheet took every touch for its own drag, as it does outside
// a part marked `data-sheet-scroll`. Now the rows scroll under a title that stays put; in the
// calendar's, Configure under it goes to Settings › Calendars. Real touch drags by CDP.

/** Where to put screenshots of the sheets, scrolled (for a look by eye) */
const SHOTS = process.env.LAYER_SHOTS;

async function phone(browser: import('@playwright/test').Browser) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 700 },
  });
  return { ctx, a: await ctx.newPage() };
}

/**
 * A finger drags the sheet's rows up from near its bottom: the rows scroll (the last one, cut off
 * by the sheet's max height, comes into sight), the sheet stays open and its head where it was.
 */
async function scrollsByTouch(a: Page, sheet: Locator, last: Locator, head: Locator) {
  await expect(sheet).toHaveAttribute('data-state', 'open');
  await expect
    .poll(() => sheet.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);
  // More rows than fit: the last is out of sight below the sheet's end.
  await expect(last).not.toBeInViewport();
  const headY = (await head.boundingBox())!.y;
  const box = (await sheet.boundingBox())!;
  const x = box.x + box.width / 2;
  for (let i = 0; i < 3; i++) await touchDrag(a, x, box.y + box.height - 40, box.y + 120, 400);
  await expect(last).toBeInViewport();
  await expect(sheet).toHaveAttribute('data-state', 'open');
  expect((await head.boundingBox())!.y).toBeCloseTo(headY, 0);
}

// @feature:calendar.layers
test('phones: the calendar\'s "Show in calendar" sheet scrolls under its title and Configure', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser);
  await setUp(a, `e2e-layers-scroll-cal-${Date.now()}`, async (s) => {
    for (let i = 1; i <= 24; i++) await s.list(`List ${String(i).padStart(2, '0')}`);
  });
  await touchAgain(a);
  await phoneTool(a, 'calendar');
  await a.getByTestId('calendar-layers-button').tap();
  const sheet = a.getByTestId('calendar-layers-sheet');
  await scrollsByTouch(
    a,
    sheet,
    sheet.getByTestId('calendar-layer').filter({ hasText: 'List 24' }),
    sheet.getByRole('heading', { name: 'Show in calendar' }),
  );
  // Configure stays in sight at the top, however far the rows scrolled.
  const configure = sheet.getByRole('button', { name: 'Configure' });
  await expect(configure).toBeInViewport();
  // The rows fade out under it, not cut off.
  await expect(sheet.getByTestId('calendar-layers-scroll')).toHaveAttribute('data-fade-top');
  // It's a row as the others are: its icon and name start where theirs do.
  const row = sheet.getByTestId('calendar-layer').first().getByRole('switch');
  const start = async (l: Locator) => (await l.locator('svg').first().boundingBox())!.x;
  expect(await start(configure)).toBeCloseTo(await start(row), 0);
  // So does Done, which only closes it (9Y3J7A58).
  await sheet.getByTestId('sheet-done').tap();
  await expect(sheet).toHaveCount(0);
  await a.getByTestId('calendar-layers-button').tap();
  await expect(configure).toBeVisible();
  if (SHOTS) await a.screenshot({ path: `${SHOTS}/calendar-layers.png` });

  // Configure: the sheet goes, Settings › Calendars opens.
  await configure.tap();
  await expect(sheet).toHaveCount(0);
  await expect(a.getByRole('button', { name: 'Add calendar' })).toBeVisible();
  await ctx.close();
});

test('phones: the Routines "Show on the page" menu scrolls in its place', async ({ browser }) => {
  const { ctx, a } = await phone(browser);
  await setUp(a, `e2e-layers-scroll-habits-${Date.now()}`, async (s) => {
    // Its rows are the lists that have habits: one each.
    for (let i = 1; i <= 24; i++) {
      const n = String(i).padStart(2, '0');
      const list = await s.list(`List ${n}`);
      await createHabit(
        s.engine,
        { name: `Habit ${n}`, order: 'a0', startDate: localDay(-7) },
        list.id,
      );
    }
    s.open('/routines');
  });
  await touchAgain(a);
  await a.getByTestId('habits-layers-button').tap();
  const sheet = a.getByTestId('habits-layers-sheet');
  await scrollsByTouch(
    a,
    sheet,
    sheet.getByRole('switch', { name: 'List 24' }),
    // (A menu under its button since Xt2CW60h, no title: the menu itself stays put)
    sheet,
  );
  if (SHOTS) await a.screenshot({ path: `${SHOTS}/habits-layers.png` });
  await ctx.close();
});
