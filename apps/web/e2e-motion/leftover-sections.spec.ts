/**
 * Part of `pnpm motion:check`: another view shown while a card opens or is open in a list with
 * sections leaves none of them behind, even when the old view's animations never end. Svelte keeps
 * all the sections an update removes until the last outro in them has ended: once one
 * that didn't left a list's sections under another one (https://app.ensydo.com/t/z4Rz12VF).
 */
import { expect, test, type Page } from './fixtures';
import { openStage } from './stage';

/** While `stallSections`: what starts to animate in a section never ends (a stuck outro). */
const stage = (page: Page) =>
  openStage(page, 'list-switch', {
    init: () => {
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        const a = animate.apply(this, args);
        if (
          (window as { stallSections?: boolean }).stallSections &&
          this.closest('[data-section-of]')
        )
          a.pause();
        return a;
      };
    },
  });

for (const how of ['sidebar', 'back'] as const)
  for (const when of ['opening', 'open', 'closing'] as const)
    test(`${how} while a card is ${when}: no sections left behind`, async ({ page }) => {
      await stage(page);
      // To Launch plan (sections), from Groceries (none): Back goes there again.
      await page.evaluate(() => window.motionStage!.act('other-list'));
      await page.waitForTimeout(800);
      await page
        .locator('main [data-testid=task]', { hasText: 'Build the sync API' })
        .getByTestId('task-title')
        .click();
      if (when !== 'opening') await page.waitForTimeout(900);
      if (when === 'closing') await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
      await page.evaluate(() => ((window as { stallSections?: boolean }).stallSections = true));
      if (how === 'back') await page.evaluate(() => history.back());
      else
        await page
          .locator(
            '[data-testid=list][data-list-id] [data-sidebar=menu-button]:not([aria-current=page])',
          )
          .first()
          .click();
      await page.waitForTimeout(300);
      await page.evaluate(() => ((window as { stallSections?: boolean }).stallSections = false));
      await expect(page.locator('main [data-testid=task-title]').first()).not.toHaveText(
        'Build the sync API',
      );
      await expect(page.locator('[data-section-of]')).toHaveCount(0, { timeout: 2000 });
    });
