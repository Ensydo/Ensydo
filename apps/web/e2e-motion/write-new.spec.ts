/**
 * perform.ts's `writeNew`: it writes once the new card's title has the focus, however late a slow
 * phone draws the card, and still fails on a title that doesn't get it (5Pc6Ajlu).
 */
import { expect, test } from './fixtures';
import { writeNew } from './perform';

/** The new task's card, as far as `writeNew` looks at it */
const CARD =
  '<div data-testid="new-task-card"><textarea data-detail-title style="width:200px"></textarea></div>';

test('the title that has the focus as the wait ends is written in', async ({ page }) => {
  await page.setContent('<main></main>');
  // The page stands still until after both waits are over, then shows the card, its title focused:
  // the emulator's page on a busy runner.
  await page.evaluate(
    (card) =>
      setTimeout(() => {
        const until = performance.now() + 13_500;
        while (performance.now() < until);
        document.querySelector('main')!.innerHTML = card;
        document.querySelector<HTMLElement>('[data-detail-title]')!.focus();
      }, 200),
    CARD,
  );
  await page.waitForTimeout(400);
  await writeNew(page, 'Tahini');
  await expect(page.locator('[data-detail-title]')).toHaveValue('Tahini');
});

test("a title that can't take the focus fails, saying why", async ({ page }) => {
  await page.setContent(CARD.replace('<div ', '<div inert '));
  await expect(writeNew(page, 'Tahini')).rejects.toThrow(
    /the new card's title didn't take the focus: .*"inert":true/,
  );
  await expect(page.locator('[data-detail-title]')).toHaveValue('');
});
