import { expect, type Locator, type Page } from '@playwright/test';
import { test, addTask, clippedEdges, setUp, shifted, tasks } from './helpers';

/**
 * The When menu's month fills its first and last week rows with the neighbouring months' days
 * (76fMxaa1): quieter than the month's own days, but pickable. The clock is pinned to
 * 10 September 2026: the 1st is a Tuesday and the 30th a Wednesday, so both rows have
 * neighbours whether weeks start on Sunday or Monday.
 */

/**
 * How far a day's number stands out from its cell, from a screenshot (what the user sees): the
 * largest difference in luminance between any pixel and the cell's corner.
 */
async function ink(page: Page, day: Locator) {
  const png = (await day.screenshot()).toString('base64');
  return page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    const lum = (i: number) => 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
    const ground = lum(0);
    let most = 0;
    for (let i = 0; i < d.length; i += 4) most = Math.max(most, Math.abs(lum(i) - ground));
    return most;
  }, png);
}

// The desktop's: a phone's When sheet shows the same grid.
for (const phone of [false])
  for (const scheme of ['light', 'dark'] as const)
    test(`date grid: neighbouring months' days, quieter and pickable (${phone ? 'phone' : 'desktop'}, ${scheme})`, async ({
      browser,
    }) => {
      test.skip(shifted, 'pins its own clock');
      const ctx = await browser.newContext(
        phone ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } } : {},
      );
      const a = await ctx.newPage();
      await a.clock.install({ time: new Date(2026, 8, 10, 10, 0) });
      await a.emulateMedia({ colorScheme: scheme });
      await setUp(a, `e2e-grid-${phone ? 'p' : 'd'}-${scheme}-${Date.now()}`);
      if (phone) {
        await a.getByRole('button', { name: 'Add a task' }).click();
        await a.getByTestId('new-task-sheet').getByLabel('Title').fill('Dentist');
        await a.getByTestId('new-task-sheet').getByLabel('Title').press('Enter');
      } else await addTask(a, 'Dentist');
      await tasks(a).filter({ hasText: 'Dentist' }).getByTestId('task-title').click();
      const when = a
        .getByTestId(phone ? 'task-sheet' : 'task-detail')
        .getByRole('button', { name: 'When', exact: true });
      const menu = a.getByTestId('due-editor');
      await when.click();

      const days = menu.locator('[data-bits-day]');
      const before = menu.locator('[data-bits-day][data-outside-month][data-value^="2026-08"]');
      const after = menu.locator('[data-bits-day][data-outside-month][data-value^="2026-10"]');
      // Every week row is full: August's last days lead, October's first ones close it.
      await expect(days.first()).toHaveAttribute('data-value', /^2026-08-/);
      await expect(days.last()).toHaveAttribute('data-value', /^2026-10-/);
      expect((await days.count()) % 7).toBe(0);
      await expect(before.first()).toBeVisible();
      await expect(after.last()).toBeVisible();
      await expect(after.first()).toHaveText('1');
      // Not disabled: they're tabbable dates like the rest.
      await expect(menu.locator('[data-bits-day][data-disabled]')).toHaveCount(0);
      await expect(menu.locator('[role=gridcell][aria-disabled=true]')).toHaveCount(0);

      // Quieter: their numbers stand out less than the month's own, but still readable.
      const own = await ink(a, menu.locator('[data-bits-day][data-value="2026-09-16"]'));
      const quiet = await ink(a, after.first());
      expect(quiet).toBeLessThan(own * 0.85);
      expect(quiet).toBeGreaterThan(own * 0.3);

      expect(await clippedEdges(a, '[data-testid=due-editor]')).toEqual([]);

      // A tap on 1 October picks it, filled like any picked day (not left quiet), right where it is.
      await (phone ? after.first().tap() : after.first().click());
      const picked = menu.locator('[data-bits-day][data-value="2026-10-01"]');
      const done = menu.getByRole('button', { name: 'Done', exact: true });
      if (await done.isVisible()) {
        await expect(picked).toHaveAttribute('data-selected', '');
        const colors = await picked.evaluate((el) => {
          const probe = document.createElement('div');
          probe.style.color = 'var(--state-foreground)';
          el.append(probe);
          const want = getComputedStyle(probe).color;
          probe.remove();
          return { have: getComputedStyle(el).color, want };
        });
        expect(colors.have).toBe(colors.want);
        await done.click();
      }
      await expect(menu).toBeHidden();
      await expect(when).toContainText(/Oct/);
      await when.click();
      await expect(picked).toHaveAttribute('data-selected', '');
      await ctx.close();
    });

// @feature:tasks.due-date
test('date grid: the arrows move between days and Enter picks one (6qxV6akX)', async ({
  browser,
}) => {
  test.skip(shifted, 'pins its own clock');
  // (Its days are plain cells since 6qxV6akX; bits-ui's Calendar root still takes the keys.)
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await a.clock.install({ time: new Date(2026, 8, 10, 10, 0) });
  await setUp(a, `e2e-grid-keys-${Date.now()}`);
  await addTask(a, 'Dentist');
  await tasks(a).filter({ hasText: 'Dentist' }).getByTestId('task-title').click();
  const when = a.getByTestId('task-detail').getByRole('button', { name: 'When', exact: true });
  const menu = a.getByTestId('due-editor');
  await when.click();
  const day = (d: string) => menu.locator(`[data-bits-day][data-value="2026-09-${d}"]`);
  // Today's the one Tab reaches.
  await expect(day('10')).toHaveAttribute('tabindex', '0');
  await day('10').focus();
  await a.keyboard.press('ArrowRight');
  await expect(day('11')).toBeFocused();
  await a.keyboard.press('ArrowDown');
  await expect(day('18')).toBeFocused();
  await expect(day('18')).toHaveAttribute('tabindex', '0');
  await a.keyboard.press('Enter');
  await expect(day('18')).toHaveAttribute('data-selected', '');
  // Past the month's last day: the next month, its 1st focused.
  await day('30').focus();
  await a.keyboard.press('ArrowRight');
  const oct1 = menu.locator('[data-bits-day][data-value="2026-10-01"]:not([data-outside-month])');
  await expect(oct1).toBeFocused();
  await expect(menu.locator('[data-calendar-heading]')).toContainText('October');
  await ctx.close();
});
