import { expect, type Page } from '@playwright/test';
import { setUp, swipeCard, swipeFull, tasks, test, withMotion } from './helpers';

// A new task's card closes into its row as an open task's does: it lands lit and the row's light
// only fades from there (0gxeVdzP, jQ8HJTLY). Its row was lit a second time by the add itself
// (revealTask on a timer), which started dark under the card or after it: a flash.

/** Every light a row got from here on: its title and whether it started lit */
const watchLights = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { lights: { title: string; lit: boolean }[] };
    w.lights = [];
    new MutationObserver((ms) => {
      for (const m of ms)
        for (const n of m.addedNodes) {
          if (!(n instanceof HTMLElement)) continue;
          const found = n.matches('[data-testid=row-flash]')
            ? [n]
            : [...n.querySelectorAll<HTMLElement>('[data-testid=row-flash]')];
          for (const f of found)
            if (!f.closest('[data-float-card]'))
              w.lights.push({
                title:
                  f
                    .closest('[data-task-id]')
                    ?.querySelector('[data-testid=task-title]')
                    ?.textContent?.trim() ?? '',
                lit: f.hasAttribute('data-lit'),
              });
        }
    }).observe(document.body, { childList: true, subtree: true });
  });
const lights = (page: Page, title: string) =>
  page.evaluate(
    (title) =>
      (window as unknown as { lights: { title: string; lit: boolean }[] }).lights.filter(
        (l) => l.title === title,
      ),
    title,
  );

for (const phone of [false, true])
  test(
    `${phone ? 'phone' : 'desktop'}: a new task's row lights up once, as an open task's does`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        ...withMotion,
        ...(phone
          ? { hasTouch: true, isMobile: true, viewport: { width: 412, height: 915 } }
          : { viewport: { width: 1280, height: 800 } }),
      });
      const page = await ctx.newPage();
      await page.addInitScript(() => {
        localStorage.setItem('ensydo:task-details', '"inline"');
        localStorage.setItem('ensydo:phone-details', '"inline"');
      });
      await setUp(page, `e2e-add-lit-${phone}-${Date.now()}`, async (s) => {
        await s.tasks(s.inbox, ['Water the plants', 'Call the bank']);
      });
      await watchLights(page);

      // An open task closing: one light, landing lit.
      const open = tasks(page).filter({ hasText: 'Water the plants' });
      await open.getByTestId('task-title').click();
      await expect(page.getByTestId('inline-detail')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-float-card]')).toHaveCount(0);
      await expect
        .poll(() => lights(page, 'Water the plants'))
        .toEqual([{ title: 'Water the plants', lit: true }]);

      // A new one, added with Enter and with a tap beside it: the same.
      for (const [title, how] of [
        ['Buy stamps', 'enter'],
        ['Fix the bike', 'beside'],
      ] as const) {
        if (phone) await page.getByTestId('fab-add').click();
        else {
          await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
          await page.keyboard.press('t');
        }
        const card = page.getByTestId('new-task-card');
        await expect(card.getByLabel('Title')).toBeFocused();
        await card.getByLabel('Title').fill(title);
        if (how === 'enter') await card.getByLabel('Title').press('Enter');
        else await page.mouse.click(phone ? 200 : 900, phone ? 120 : 700);
        await expect(card).toHaveCount(0);
        await expect(tasks(page).filter({ hasText: title })).toHaveCount(1);
        // (Long enough for a late second light: the add's own came up to a morph later.)
        await page.waitForTimeout(1200);
        expect(await lights(page, title), how).toEqual([{ title, lit: true }]);
      }
      await ctx.close();
    },
  );

test("phone: a new task's card goes full screen and back as an open task's, by swipes (no enlarge button, VBFnoNnj)", async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    ...withMotion,
    hasTouch: true,
    isMobile: true,
    viewport: { width: 412, height: 915 },
  });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(page, `e2e-add-expand-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, ['Water the plants']);
  });
  await page.getByTestId('fab-add').tap();
  const card = page.getByTestId('new-task-card');
  await card.getByLabel('Title').fill('Buy stamps');
  await expect(card.getByTestId('detail-expand')).toHaveCount(0);
  await swipeFull(page, card);
  await expect(card.getByLabel('Title')).toHaveValue('Buy stamps');
  await swipeCard(page, card);
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  await expect(tasks(page).filter({ hasText: 'Buy stamps' })).toHaveCount(1);
  await ctx.close();
});
