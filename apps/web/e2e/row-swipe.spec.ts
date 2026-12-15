import { expect, type Locator, type Page } from '@playwright/test';
import { test, localDay, setUp, tasks, touchAgain, withMotion } from './helpers';

/** Real touches (CDP), so the browser's own pointer events, capture and scrolling are in play. */
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  return {
    /**
     * Puts the finger on `row` and moves it `dx` sideways in 5 px steps; doesn't let go. The
     * start and the first 10 px go in one batch: a finger that stays within 5 px for 250 ms is a
     * long press, which picks the row up to drag (dnd.ts), and on a busy runner the awaited steps
     * took that long, so the swipe became a drag (N0TWKQp6).
     */
    async press(row: Locator, dx: number) {
      const box = (await row.boundingBox())!;
      const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const step = Math.sign(dx) * 5;
      await Promise.all([
        send('touchStart', at.x, at.y),
        send('touchMove', at.x + step, at.y),
        send('touchMove', at.x + 2 * step, at.y),
      ]);
      await page.waitForTimeout(16);
      for (let i = 3; i <= Math.abs(dx) / 5; i++) {
        await send('touchMove', at.x + Math.sign(dx) * 5 * i, at.y);
        await page.waitForTimeout(16);
      }
      return at;
    },
    move: (x: number, y: number) => send('touchMove', x, y),
    lift: () => send('touchEnd'),
  };
}

/** How far a row is moved sideways by its swipe ('' at rest) */
const offset = (row: Locator) =>
  row.evaluate(
    (li) =>
      (li.querySelector(':scope > div:not([data-testid])') as HTMLElement | null)?.style
        .transform ?? '?',
  );

// @feature:tasks.swipe-actions
test('phone: a row swiped while the list changes under it springs back and swipes again (CNUNel4v)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    ...withMotion,
    viewport: { width: 412, height: 860 },
    hasTouch: true,
    isMobile: true,
  });
  // Swiping right marks a task as done (the default since U7GCY2G4).
  const a = await ctx.newPage();
  // Today with Overdue above Today, as on a real phone.
  await setUp(a, `e2e-row-swipe-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Alpha', start: { date: localDay(-6), time: null } },
      { title: 'Bravo', start: { date: localDay(-5), time: null } },
      { title: 'Charlie', start: { date: localDay(0), time: null } },
    ]);
    s.open('/today');
  });
  await touchAgain(a);
  const row = (title: string) => tasks(a).filter({ hasText: title });
  const f = await finger(a);

  // Alpha swiped done: the list changes for a while (the tick, the row leaving, the counts).
  await expect(row('Alpha')).toBeVisible();
  await f.press(row('Alpha'), 160);
  await f.lift();
  await expect(row('Alpha')).toHaveCount(0);
  // Meanwhile Bravo is pulled a little (not far enough to act) and held.
  await a.waitForTimeout(50);
  const at = await f.press(row('Bravo'), 50);
  await expect.poll(() => offset(row('Bravo'))).toBe('translateX(50px)');
  await a.waitForTimeout(1000);
  // It still follows the finger after the list changed: back past its start.
  for (let i = 1; i <= 6; i++) {
    await f.move(at.x + 50 - 10 * i, at.y);
    await a.waitForTimeout(16);
  }
  await expect.poll(() => offset(row('Bravo'))).toBe('translateX(-10px)');
  // Let go short of acting: back in its place, not done.
  await f.lift();
  await expect.poll(() => offset(row('Bravo'))).toBe('');
  await a.waitForTimeout(400);
  await expect(row('Bravo').getByRole('checkbox')).not.toBeChecked();
  // And the next swipe works: Bravo is done.
  await f.press(row('Bravo'), 160);
  await f.lift();
  await expect(row('Bravo')).toHaveCount(0);
  await expect(row('Charlie')).toBeVisible();
  await expect(a.locator('[data-testid=swipe-action]')).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.swipe-actions
test('tablet: swiped to "Pick date…" the row\'s date editor opens, to "Menu" its menu (U7GCY2G4)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  await ctx.addInitScript(() => {
    localStorage.setItem('ensydo:swipe-right', '"date"');
    localStorage.setItem('ensydo:swipe-left', '"menu"');
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-row-swipe-tablet-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [{ title: 'Alpha' }]);
  });
  await touchAgain(a);
  const row = tasks(a).filter({ hasText: 'Alpha' });
  await expect(row).toBeVisible();
  const f = await finger(a);

  await f.press(row, 160);
  await f.lift();
  await expect(a.getByTestId('due-editor')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('due-editor')).toHaveCount(0);

  await f.press(row, -160);
  await f.lift();
  await expect(a.getByTestId('task-menu')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('task-menu')).toHaveCount(0);
  await expect(row).toBeVisible();
  await ctx.close();
});
