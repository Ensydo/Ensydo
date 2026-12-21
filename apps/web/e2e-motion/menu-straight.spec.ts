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
      await stage.act(which);
      // Each frame of the rise on its animations' own clock (paused, then stepped a 60 Hz frame
      // at a time): sampled as the runner drew it, a busy one (two workers, the lab's own checks
      // each frame) drew 3 of the rise's last 30 % on the first open, 9–10 here.
      const until = await page.evaluate(async () => {
        const timed = () =>
          document.getAnimations().filter((a) => {
            const stop = a.effect?.getComputedTiming().endTime;
            return typeof a.currentTime === 'number' && typeof stop === 'number' && isFinite(stop);
          });
        const pause = () => {
          for (const a of timed()) {
            a.pause();
            a.currentTime = 0;
          }
        };
        pause();
        // (What starts a frame later, from its start too)
        await new Promise((r) => requestAnimationFrame(r));
        pause();
        return Math.max(...timed().map((a) => a.effect!.getComputedTiming().endTime as number));
      });
      expect(until, 'the card rises').toBeGreaterThan(100);
      const frames: Frame[] = [];
      for (let t = 0; t < until + 1000 / 60; t += 1000 / 60) {
        frames.push(
          await page.evaluate(
            async (t) => {
              for (const a of document.getAnimations())
                if (a.playState === 'paused') a.currentTime = t;
              await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
              const edge = document.querySelector<HTMLElement>('[data-testid=nav-bar] .pill-edge');
              const m =
                edge && getComputedStyle(edge).clipPath.match(/inset\(([^)]*?)(?: round|\))/);
              const [top = 0, r = top, , l = r] = (m?.[1] ?? '0px').split(' ').map(parseFloat);
              const b = edge!.getBoundingClientRect();
              // The card's own sides and top on the screen
              return { l: b.left + l!, r: b.right - r!, t: b.top + top };
            },
            Math.min(t, until),
          ),
        );
      }
      await page.evaluate(() => {
        // (Sampled to their ends: `play()` there would start them over.)
        for (const a of document.getAnimations()) if (a.playState === 'paused') a.finish();
      });
      await stage.settled();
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
