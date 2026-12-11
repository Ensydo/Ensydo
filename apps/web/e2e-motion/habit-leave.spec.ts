/**
 * Part of `pnpm motion:check`: a habit open beside the Habits page's cards, then Tasks in the
 * sidebar. The habit closes with the page; nothing else may come over the list. Its id stayed set
 * for a frame after the view changed, with no card beside the list to show it, so HabitLayer's
 * sheet from the right opened (its dark overlay over the whole window) and slid away again ..
 */
import { expect, test } from './fixtures';
import { DESKTOP, openStage } from './stage';

test.use(DESKTOP);

test('leaving the Habits page with a habit open shows no sheet over the list', async ({ page }) => {
  const stage = await openStage(page, 'habits');
  await stage.act('habit-open');
  await expect(page.getByTestId('habit-panel')).toBeVisible();
  await stage.settled();
  // Every sheet part added from now on, however briefly it stays.
  await page.evaluate(() => {
    const sheet = '[data-testid=habit-side-sheet], [data-slot=sheet-overlay]';
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    new MutationObserver((records) => {
      for (const r of records)
        for (const n of r.addedNodes)
          if (n instanceof Element)
            for (const el of [n, ...n.querySelectorAll('*')])
              if (el.matches(sheet))
                seen.push(el.getAttribute('data-testid') ?? el.getAttribute('data-slot') ?? '');
    }).observe(document.body, { childList: true, subtree: true });
  });
  await stage.act('sidebar-tool');
  await expect(page.getByRole('heading', { level: 1, name: 'Routines' })).toHaveCount(0);
  await stage.settled();
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
});
