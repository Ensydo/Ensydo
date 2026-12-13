import { expect } from '@playwright/test';
import { setUp, tasks, test, withMotion } from './helpers';

/**
 * A card closing in place rides down into its row. Scrolled right after closing, while it rides
 * (BVQ0NtXZ: quickly scrolling after closing a task interrupted the animation), it
 * landed where its row had been when the close began, not on the row, and the row's title then
 * showed elsewhere: a jump at the end.
 *
 * The close is slowed down, the list scrolled during it, and the ride held at its end: the card's
 * title must be on its row's title there.
 */

const target = 'Pick up the parcel';
const names = Array.from({ length: 40 }, (_, i) => (i === 7 ? target : `Errand number ${i + 1}`));

for (const device of ['desktop', 'phone'] as const) {
  test(
    `${device}: a card closing while its list scrolls lands on its row`,
    { tag: '@visual' },
    async ({ browser }) => {
      test.setTimeout(120_000);
      const phone = device === 'phone';
      const ctx = await browser.newContext({
        ...withMotion,
        viewport: phone ? { width: 412, height: 915 } : { width: 1280, height: 800 },
        ...(phone ? { hasTouch: true, isMobile: true } : {}),
        colorScheme: 'light',
      });
      await ctx.addInitScript(() => {
        localStorage.setItem('ensydo:task-details', '"inline"');
        localStorage.setItem('ensydo:phone-details', '"inline"');
        // Slowed down 20 times (Settings › Animation speed): the ride takes seconds
        localStorage.setItem('ensydo:animation-speed', '"0.05"');
      });
      const a = await ctx.newPage();
      await setUp(a, `e2e-close-scroll-${device}-${Date.now()}`, async (s) => {
        s.open(await s.list('Errands', { tasks: names }));
      });
      const row = tasks(a).filter({ hasText: target }).first();
      const rowTitle = row.getByTestId('task-title');
      await expect(rowTitle).toBeVisible();
      await rowTitle.click();
      await expect(a.locator('[data-float-card] [data-detail-title]')).toBeVisible();
      await expect(a.locator('[data-ride-shadow]')).toHaveCount(0, { timeout: 30_000 });
      await a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

      await a.keyboard.press('Escape');
      await expect(a.locator('[data-ride-shadow]')).toBeAttached();
      // Scrolled by hand as it rides, the way a wheel or a finger does: the list's own scroll
      const moved = await rowTitle.evaluate((t) => {
        let l: HTMLElement | null = t.parentElement;
        while (l && !/auto|scroll/.test(getComputedStyle(l).overflowY)) l = l.parentElement;
        if (!l) return 0;
        const before = l.scrollTop;
        l.scrollTop = before + 150;
        return l.scrollTop - before;
      });
      expect(moved, 'the list scrolled').toBeGreaterThan(100);
      const held = await a.evaluate(
        (name) =>
          new Promise<{ card: number; row: number } | null>((done) => {
            const look = () => {
              // (Its shadow's strength: the layer it's cast on, s4KzDBsE)
              const l = document.querySelector('[data-ride-shadow] [data-stand-cast]');
              if (!l) return done(null);
              const k = l.getAnimations()[0]?.effect?.getComputedTiming().progress ?? 0;
              if (k < 0.995) return requestAnimationFrame(look);
              for (const x of document.getAnimations()) x.pause();
              const mid = (r: DOMRect) => r.top + r.height / 2;
              const field = document.querySelector('[data-float-card] [data-detail-title]')!;
              const title = [...document.querySelectorAll('[data-testid=task-title]')].find(
                (t) => t.textContent?.trim() === name && !t.closest('[data-float-card]'),
              )!;
              done({
                card: mid(field.getBoundingClientRect()),
                row: mid(title.getBoundingClientRect()),
              });
            };
            look();
          }),
        target,
      );
      expect(held, 'held at the end of the close').not.toBeNull();
      expect(
        Math.abs(held!.card - held!.row),
        `card's title ${held!.card} vs its row's ${held!.row}`,
      ).toBeLessThanOrEqual(2);
      await a.evaluate(() => {
        for (const x of document.getAnimations()) x.play();
      });
      await expect(a.locator('[data-float-card]')).toHaveCount(0, { timeout: 30_000 });
      await ctx.close();
    },
  );
}
