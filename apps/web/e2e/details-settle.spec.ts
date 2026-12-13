import { expect } from '@playwright/test';
import { test, setUp, tasks } from './helpers';

// A row's details go beside its title when they fit there, else below it (lib/details-place.ts),
// measured again whenever the row changes size. On a phone a row whose measurement came out
// differently in its two places moved its details there and back on every frame, and every row
// below it jumped with them (QDlAsd7F, a screen recording from Android). Made so here on purpose:
// the details are wider beside the title than below it, so each place measures for the other.
test(
  'phone: details that measure differently in their two places settle below the title',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 412, height: 915 },
      hasTouch: true,
      isMobile: true,
    });
    const a = await ctx.newPage();
    await setUp(a, `e2e-details-settle-${Date.now()}`, (s) =>
      s.tasks(s.inbox, [{ title: 'Try the picnic place', body: 'Notes' }]),
    );
    const row = tasks(a).filter({ hasText: 'Try the picnic place' });
    const paragraph = row.locator('[data-details-place]');
    await expect(row.getByTestId('notes-mark')).toBeVisible();
    // It fits beside, as it is.
    await expect(paragraph).not.toHaveAttribute('data-details-below', '');

    const moves = await paragraph.evaluate(async (p) => {
      let n = 0;
      new MutationObserver((rs) => (n += rs.length)).observe(p, {
        attributes: true,
        attributeFilter: ['data-details-below'],
      });
      const style = document.createElement('style');
      style.textContent = `[data-details-place]:not([data-details-below]) > [data-testid='task-meta'] { padding-right: 200px }`;
      style.id = 'loop';
      document.head.append(style);
      const frames = (k: number) =>
        new Promise<void>((done) => {
          const step = () => (--k ? requestAnimationFrame(step) : done());
          requestAnimationFrame(step);
        });
      await frames(30);
      const first = n;
      await frames(30);
      return { first, later: n - first };
    });
    // At most there and back once, then it stays below, where it fits either way.
    expect(moves.first).toBeLessThanOrEqual(3);
    expect(moves.later).toBe(0);
    await expect(paragraph).toHaveAttribute('data-details-below', '');

    // Held only for the width it looped at: measuring the same again, a new width lets them back.
    await a.evaluate(() => document.getElementById('loop')!.remove());
    await a.setViewportSize({ width: 420, height: 915 });
    await expect(paragraph).not.toHaveAttribute('data-details-below', '');
    await ctx.close();
  },
);
