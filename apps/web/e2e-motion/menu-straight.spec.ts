/**
 * Part of `pnpm motion:check`: Browse and Search come straight up out of the bar (qAzRdl9g: it animated slightly from the left too). With + beside the pill the card is
 * wider than the pill; its right edge swept over + for the whole open, so the card seemed to come
 * in from the left. Now the card takes its width in the first moments: most of the way up, its sides
 * stand still and only its top moves.
 */
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';

test.use({ ...PHONE, channel: 'chromium' });

type Frame = { l: number; r: number; t: number };

for (const which of ['menu-places', 'menu-go'] as const) {
  test(`phone: ${which === 'menu-go' ? 'Search' : 'Browse'} rises straight out of the bar`, async ({
    page,
  }) => {
    const stage = await openStage(page, 'phone-menus');
    // (Twice: the first open builds the card, the second is the warm one most taps get)
    for (let round = 0; round < 2; round++) {
      await page.evaluate(() => {
        const w = window as unknown as { frames: Frame[] };
        w.frames = [];
        const tick = () => {
          const edge = document.querySelector<HTMLElement>('[data-testid=nav-bar] .pill-edge');
          const m = edge && getComputedStyle(edge).clipPath.match(/inset\(([^)]*?)(?: round|\))/);
          const [t = 0, r = t, , l = r] = (m?.[1] ?? '0px').split(' ').map(parseFloat);
          const b = edge!.getBoundingClientRect();
          w.frames.push({
            // The card's own sides and top on the screen
            l: b.left + l!,
            r: b.right - r!,
            t: b.top + t,
          });
          if (w.frames.length < 45) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      await stage.act(which);
      await stage.settled();
      const frames = await page.evaluate(() => (window as unknown as { frames: Frame[] }).frames);
      const end = frames.at(-1)!;
      // Most of the way up (the curve moves most at the start): from there only its top moves.
      const t0 = frames[0]!.t;
      const up = frames.filter((f) => (t0 - f.t) / (t0 - end.t) >= 0.7 && f.t > end.t + 0.5);
      expect(up.length, 'frames still rising, most of the way up').toBeGreaterThan(3);
      const off = up.map((f) => Math.max(Math.abs(f.l - end.l), Math.abs(f.r - end.r)));
      expect(
        Math.max(...off),
        "the card's sides while it rises on (px off their end)",
      ).toBeLessThan(1);
      await page.keyboard.press('Escape');
      await stage.settled();
    }
  });
}
