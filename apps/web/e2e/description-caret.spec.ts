import { expect, type Page } from '@playwright/test';
import { setUp, tasks, test } from './helpers';

/**
 * Typing at the bottom of a long description (XdFsTp1R): the line written in stays whole above the
 * bottom fade of the details' scroller. The browser scrolls a caret just into the scroller's box,
 * which is where the fade (a mask, scroll-fade.ts) hides it.
 */

const BODY = Array.from({ length: 40 }, (_, i) => `- line ${i + 1}`).join('\n');

/** How far the line the caret is on lies into the scroller's bottom fade (≤ 0: clear of it) */
const intoFade = (page: Page) =>
  page.evaluate(() => {
    const node = getSelection()!.focusNode!;
    const line = (node instanceof Element ? node : node.parentElement)!.closest(
      'p, li, h1, h2, h3',
    )!;
    const scroller = line.closest<HTMLElement>('[data-fade]')!;
    const style = getComputedStyle(scroller);
    const size = style.getPropertyValue('--fade').trim();
    const fade =
      parseFloat(size) *
      (size.endsWith('rem') ? parseFloat(getComputedStyle(document.documentElement).fontSize) : 1);
    const clear =
      scroller.getBoundingClientRect().bottom -
      parseFloat(style.getPropertyValue('--fade-bottom-at'));
    return {
      over:
        line.getBoundingClientRect().bottom -
        (clear - (scroller.hasAttribute('data-fade-bottom') ? fade : 0)),
      fading: scroller.hasAttribute('data-fade-bottom'),
    };
  });

for (const phone of [false, true])
  test(
    `${phone ? 'phone' : 'desktop'}: the line typed at the end of a long description stays above the bottom fade`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext(phone ? { hasTouch: true, isMobile: true } : {});
      const page = await ctx.newPage();
      await setUp(page, `e2e-caret-${phone ? 'p' : 'd'}-${Date.now()}`, (s) =>
        s.tasks(s.inbox, [{ title: 'Long', body: BODY }]),
      );
      if (phone) await page.setViewportSize({ width: 390, height: 600 });
      else await page.setViewportSize({ width: 1280, height: 600 });
      const row = tasks(page).filter({ hasText: 'Long' }).getByTestId('task-title');
      if (phone) await row.tap();
      else await row.click();
      const description = page.getByTestId('task-detail').getByLabel('Description');
      await expect(description).toBeVisible();
      await description.locator('li').first().click();
      await expect(description).toBeFocused();
      // (Keys don't take the caret there: ProseMirror's selection follows the page's.)
      await description.evaluate((el) => {
        const r = document.createRange();
        r.selectNodeContents([...el.querySelectorAll('li')].pop()!);
        r.collapse(false);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(r);
      });
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Enter');
        await page.keyboard.type(`typed ${i}`);
        // (The scroll to the caret and the fade's measuring are a frame each.)
        await expect
          .poll(async () => (await intoFade(page)).over, { message: `after line ${i}` })
          .toBeLessThanOrEqual(3);
      }
      await ctx.close();
    },
  );
