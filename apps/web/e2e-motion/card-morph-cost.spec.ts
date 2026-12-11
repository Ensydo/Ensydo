/**
 * Part of `pnpm motion:check`: the phone card's ride out of its row, its grow to full screen, its
 * shrink back and its close leave nothing to the main thread (s4KzDBsE). The user's S23 drew the
 * swipe up to full screen in 2 frames over 390 ms, the swipe down and the close in frames of
 * 100–243 ms, where every other frame took 8 ms.
 *
 * From a Chrome trace of each step (frame-cost.ts), at 4× CPU:
 *
 * - **On the compositor:** no animation of what moves is played on the main thread. The morph's
 *   clip went there when its corners went from 12 px to a phone's square full screen (play.ts
 *   `clipKeyframes`), and the ride's shadow faded by its drop-shadow's colour, a filter Chrome
 *   can't hand over (grow-shadow.ts `cast`). Each then painted again on every frame and waited for
 *   a main thread busy with the gesture's own work.
 * - **No paint per frame:** once the finger is lifted, the grow and the shrink paint as they start
 *   and as they end, not in between: the middle half between the first and the last paint has
 *   none (before: ~20 of ~45). Counted, not timed, so a slow box doesn't change it.
 * - **Drawn once, then moved** (jlmcOMlQ): under the finger and once it's lifted, no tile of any
 *   layer is drawn (rastered) more than twice. The morph cut the card by a clip-path, which the
 *   compositor plays but draws its mask again on every frame, on a phone the whole screen's: the
 *   user's S23 dropped a third to half of the frames at 120 Hz, and here a tile was drawn 13–17
 *   times under the finger and 5–8 times after it. On phones it's moved instead (morph.ts
 *   `moves`). Counted, not timed.
 *
 * Each step's numbers are logged (main thread by kind, the longest tasks and what was in them).
 */
import { expect, test } from './fixtures';
import { costLine, drawnOnMain, frameCost, quiet, type FrameCost } from './frame-cost';
import { openStage, PHONE } from './stage';

test.use({ channel: 'chromium', ...PHONE });

const CPU = 4;
/** Paints the morph may cost midway once the finger is lifted (it was ~20 of ~45) */
const MID_PAINTS = 2;
/** Times one tile may be drawn in a drag or in what its lift sets off (it was 5–17) */
const REDRAWN = 2;

test('phone: the card grows to full screen, shrinks and closes on the compositor, drawn once', async ({
  page,
}) => {
  const stage = await openStage(page, 'phone-full-swipe-up', {
    rest: 600,
    // (Without the runtime's self-checks: a production page runs none.)
    init: () => {
      (window as unknown as { __motionChecks?: string }).__motionChecks = undefined;
    },
  });
  const finger = await stage.finger();
  const card = async () => {
    const c = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-float-card]:not([data-closing])');
      const r = el?.getBoundingClientRect();
      return r && { top: r.top, bottom: r.bottom, left: r.left, state: el!.dataset.state };
    });
    expect(c, 'a card open').toBeTruthy();
    return c!;
  };
  /**
   * A finger from (x, y) by `by` px, 8 px a frame, then lifted: the drag and what the lift sets
   * off (the morph) are traced on their own
   */
  const drag = async (x: number, y: number, by: number) => {
    await finger.down(x, y);
    for (const d of [2, 4, 6, 8]) await finger.move(x, y + Math.sign(by) * d);
    const steps = Math.ceil(Math.abs(by) / 8);
    const held = await frameCost(stage, async () => {
      for (let i = 1; i <= steps; i++) await finger.move(x, y + (by * i) / steps);
    });
    const lift = await frameCost(stage, async () => {
      await finger.up();
      await quiet(stage);
    });
    return { held, lift };
  };
  const check = (step: string, c: FrameCost, run: number) => {
    console.log(costLine(`run ${run}, ${step}`, c));
    expect.soft(drawnOnMain(c), `run ${run}, ${step}: animations on the main thread`).toEqual([]);
  };
  const paints = (step: string, c: FrameCost, run: number) =>
    expect
      .soft(c.midPaints, `run ${run}, ${step}: paints midway after the lift (of ${c.paints})`)
      .toBeLessThanOrEqual(MID_PAINTS);
  const drawnOnce = (step: string, c: FrameCost, run: number) =>
    expect
      .soft(c.redrawn, `run ${run}, ${step}: the most times one tile was drawn`)
      .toBeLessThanOrEqual(REDRAWN);
  /** The drag's checks and the lift's */
  const dragged = (step: string, d: { held: FrameCost; lift: FrameCost }, run: number) => {
    console.log(costLine(`run ${run}, ${step}, held`, d.held));
    drawnOnce(`${step}, held`, d.held, run);
    check(step, d.lift, run);
    paints(step, d.lift, run);
    drawnOnce(step, d.lift, run);
  };

  for (const run of [1, 2]) {
    await stage.cpu(CPU);
    const open = await frameCost(stage, async () => {
      await stage.act('open');
      await quiet(stage);
    });
    check('open', open, run);

    const c = await card();
    expect(c.state, 'the card open in place').toBe('card');
    dragged('grow', await drag(c.left + 40, c.bottom - 24, -Math.max(200, c.top)), run);

    const f = await card();
    expect(f.state, 'full screen').toBe('full');
    // (Down 40 % of the way to the card's place and more: back to the card, float-card.ts)
    dragged('shrink', await drag(f.left + 40, f.top + 60, page.viewportSize()!.height * 0.45), run);

    expect((await card()).state, 'back to the card').toBe('card');
    await stage.settled();
    const close = await frameCost(stage, async () => {
      await stage.act('close-back');
      await quiet(stage);
    });
    check('close', close, run);
    await stage.cpu(1);
    await stage.settled();
  }
});
