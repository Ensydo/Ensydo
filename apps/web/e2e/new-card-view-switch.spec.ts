import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, withMotion } from './helpers';

/**
 * A new task being written in place, and another view chosen in the sidebar (a tool: Habits, the
 * calendar; another list): its card goes with the list it was written in, what's written kept
 * for the next new task ("Draft restored"), and the next view takes the page at once. The card
 * stayed open over the next view, and the list's page stayed under the calendar or the habits
 * for as long as the new task's place folded away.
 */

/** Watches, from now, for a moment with the old list's rows and the next view both in the page */
const watchOverlap = (page: Page, next: string) =>
  page.evaluate((next) => {
    const w = window as unknown as { overlap: boolean };
    w.overlap = false;
    const look = () => {
      const old = [...document.querySelectorAll('main [data-testid=task-title]')].some((t) =>
        t.textContent?.includes('Water the plants'),
      );
      if (old && document.querySelector(next)) w.overlap = true;
    };
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
    const frame = () => {
      look();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, next);

// One page, each view in turn: the draft is the same mechanism each time.
test("desktop: switching to habits, calendar or list with a new task written in place closes its card and keeps what's written", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ ...withMotion, viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await setUp(page, `e2e-new-switch-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, ['Water the plants']);
    await s.list('Errands');
  });
  const card = page.getByTestId('new-task-card');
  for (const [to, next] of [
    ['habits', '[data-testid=habits]'],
    // (The calendar opens on Month the first time: calendar-pass.spec.ts)
    ['calendar', '[data-testid=calendar-page]'],
    ['list', ''],
  ] as const)
    await test.step(`desktop: switching to ${to} with a new task written in place closes its card and keeps what's written`, async () => {
      // (After the first view, the card is still open with the restored draft.)
      if (to === 'habits') {
        await page.mouse.move(5, 5);
        await page.keyboard.press('t');
        await card.getByLabel('Title').fill('Half written');
      }

      if (to !== 'list') await watchOverlap(page, next);
      if (to === 'list')
        await page.locator('[data-sidebar=menu-button]').filter({ hasText: 'Errands' }).click();
      else await page.getByTestId(`tool-${to}`).click();
      await expect(card).toHaveCount(0);
      if (to === 'list') await expect(page.locator('main h1')).toHaveText(/Errands/);
      else await expect(page.locator(next)).toBeVisible();
      await expect(tasks(page).filter({ hasText: 'Water the plants' })).toHaveCount(0);
      if (to !== 'list')
        expect(await page.evaluate(() => (window as unknown as { overlap: boolean }).overlap)).toBe(
          false,
        );

      // Not added anywhere: kept for the next new task.
      await page.getByTestId('tool-tasks').click();
      await page.locator('[data-sidebar=menu-button]').filter({ hasText: 'Inbox' }).click();
      await expect(tasks(page)).toHaveText([/Water the plants/]);
      await page.mouse.move(5, 5);
      await page.keyboard.press('t');
      await expect(card.getByLabel('Title')).toHaveValue('Half written');
      await expect(card.getByTestId('draft-restored')).toBeVisible();
    });
  await ctx.close();
});
