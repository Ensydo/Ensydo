/**
 * Part of `pnpm motion:check`: a phone's new task's card with an on-screen keyboard that is slow to
 * come. On the emulator (keyboard-card.spec.ts, card-frames.spec.ts) the keyboard resized the page
 * 0.6–4 s after the tap, once 6 s with the page held up for 5 s of it; Brave on a phone takes
 * 300–450 ms. Every frame from the tap, as drawn:
 *
 * - **floating** (https://app.ensydo.com/t/4h9L291X): the card starts where the keyboard ended last
 *   time (`keyboardTopGuess`) and stays there until the page resizes for it; if the page never
 *   does (a hardware keyboard), it goes down to the screen's bottom in the end. It gave up on the
 *   keyboard 1.2 s after it came, by a plain timer: it went down behind the keyboard to come and
 *   back up when the page resized (keyboard-card.spec red 2 of 10 on the emulator). Late: the page
 *   resizes 1.7 s after the tap; held up: the page is held up for 3 s first; none: it never does.
 * - **in place** (https://app.ensydo.com/t/BMJAjSK8): the first + (no keyboard seen yet), the page
 *   resized 1.3 s after the tap, once the card has unfolded: it comes up into view above the
 *   keyboard. It stayed behind it (its top 662 px down a 500 px window; on the emulator after 9 of
 *   12 first +s, where card-frames then measured a sliver of it and saw dips).
 */
import { expect, test, type Page } from './fixtures';
import { KEYBOARD_TOP, VIEWPORTS } from '../src/lib/motion-lab/scenarios';
import { touchOnlyPhone } from './perform';
import { openStage, PHONE, type Stage } from './stage';

test.use({ channel: 'chromium', ...PHONE });

const SCENARIO = 'phone-new-floating-keyboard';

interface Frame {
  t: number;
  h: number;
  bottom: number | null;
}

/** + tapped; `keyboard` makes the page resize for the keyboard (or not). Every frame until `until` ms. */
async function add(page: Page, stage: Stage, keyboard: () => Promise<void>, until: number) {
  await page.evaluate(() => {
    const w = window as unknown as { frames_: Frame[]; on: boolean };
    w.frames_ = [];
    w.on = true;
    let t0: number | null = null;
    addEventListener('click', () => (t0 ??= performance.now()), { capture: true, once: true });
    // As each frame is drawn: after its animation frame callbacks and its layout, where a
    // ResizeObserver's callbacks run (e2e/link-start.spec.ts).
    const tick = document.createElement('div');
    tick.style.cssText = 'position:fixed;top:0;left:0;height:1px;width:1px;visibility:hidden';
    document.documentElement.append(tick);
    new ResizeObserver(() => {
      if (t0 === null) return;
      const el = document.querySelector<HTMLElement>(
        '[data-testid=new-task-card]:not([data-leaving])',
      );
      // While it grows out of the + it was tapped on (icAxsGKK, plus-grow.spec) it's drawn from
      // the +'s box, its place already the one it rests in: that place, its layout box.
      const growing = !!document.querySelector('[data-plus-ghost]');
      const bottom = !el
        ? null
        : growing
          ? el.offsetTop + el.offsetHeight
          : el.getBoundingClientRect().bottom;
      w.frames_.push({
        t: Math.round(performance.now() - t0),
        h: innerHeight,
        bottom: bottom === null ? null : Math.round(bottom),
      });
    }).observe(tick);
    requestAnimationFrame(function f() {
      tick.style.width = tick.style.width === '1px' ? '2px' : '1px';
      if (w.on) requestAnimationFrame(f);
    });
  });
  const g = await stage.gesture('new');
  if (g?.type !== 'tap') throw new Error('no + to tap');
  const t0 = Date.now();
  await page.touchscreen.tap(g.x, g.y);
  await keyboard();
  await page.waitForTimeout(Math.max(0, until - (Date.now() - t0)));
  return page.evaluate(() => {
    const w = window as unknown as { frames_: Frame[]; on: boolean };
    w.on = false;
    return w.frames_;
  });
}

/** The page resized for the keyboard `after` ms after the tap */
const resize = (page: Page, after: number) => async () => {
  await page.waitForTimeout(after);
  await page.setViewportSize({ width: VIEWPORTS.phone.width, height: KEYBOARD_TOP });
};

/** Escape drops the card, the keyboard goes */
async function drop(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('new-task-card')).toHaveCount(0);
  await page.setViewportSize(VIEWPORTS.phone);
  await page.waitForTimeout(800);
}

/** A stage on which the keyboard has come once: where it ends is remembered. */
async function seen(page: Page) {
  const stage = await openStage(page, SCENARIO, { init: touchOnlyPhone });
  await add(page, stage, resize(page, 150), 1500);
  await drop(page);
  return stage;
}

const shown = (frames: Frame[]) => JSON.stringify(frames.map((f) => [f.t, f.h, f.bottom]));
/** The frames from a little before the first of `these` to a little after the last */
const around = (frames: Frame[], these: Frame[]) =>
  shown(
    frames.slice(Math.max(0, frames.indexOf(these[0]!) - 3), frames.indexOf(these.at(-1)!) + 3),
  );

/** The most the card may move in one frame (a glide's steps are up to ~50 px, new-keyboard.spec) */
const STEP = 80;

/** On every frame with the card: on the keyboard's top to come, never further down. */
function onKeyboard(frames: Frame[]) {
  const withCard = frames.filter((f) => f.bottom !== null);
  expect(withCard.length, `the card came: ${shown(frames)}`).toBeGreaterThan(10);
  const off = withCard.filter((f) => f.bottom! > KEYBOARD_TOP || f.bottom! < KEYBOARD_TOP - 32);
  expect(
    off.length,
    `frames off the keyboard's top (ms, window, card's bottom): ${off.length ? around(frames, off) : ''}`,
  ).toBe(0);
}

test('phone: a floating new task waits for a slow keyboard (late)', async ({ page }) => {
  const stage = await seen(page);
  const frames = await add(page, stage, resize(page, 1700), 2700);
  expect(frames.at(-1)!.h, 'the page resized').toBe(KEYBOARD_TOP);
  onKeyboard(frames);
});

test('phone: a floating new task waits for a slow keyboard (held up)', async ({ page }) => {
  const stage = await seen(page);
  const frames = await add(
    page,
    stage,
    async () => {
      // (Once the card is there: held up before it came, it would only start waiting after.)
      await expect(page.getByTestId('new-task-card')).toHaveCount(1);
      await page.evaluate(() =>
        setTimeout(() => {
          const until = performance.now() + 3000;
          while (performance.now() < until);
        }),
      );
      await page.waitForTimeout(3500);
      await page.setViewportSize({ width: VIEWPORTS.phone.width, height: KEYBOARD_TOP });
    },
    4600,
  );
  expect(frames.at(-1)!.h, 'the page resized').toBe(KEYBOARD_TOP);
  onKeyboard(frames);
});

test('phone: a floating new task goes down without a keyboard (none)', async ({ page }) => {
  const stage = await seen(page);
  const frames = await add(page, stage, async () => {}, 4500);
  const withCard = frames.filter((f) => f.bottom !== null);
  // Where the keyboard ended at first, then at the screen's bottom (above its 12 px margin).
  expect(withCard[0]!.bottom, `first frame: ${shown(frames)}`).toBeLessThanOrEqual(KEYBOARD_TOP);
  expect(withCard.at(-1)!.bottom, `last frame: ${shown(frames)}`).toBeGreaterThan(
    VIEWPORTS.phone.height - 40,
  );
});

for (const scenario of ['phone-new', 'phone-new-long-section'])
  test(`phone: the first new task in place comes up over a slow keyboard (${scenario})`, async ({
    page,
  }) => {
    const stage = await openStage(page, scenario, { init: touchOnlyPhone });
    const frames = await add(page, stage, resize(page, 1300), 3000);
    const last = frames.at(-1)!;
    expect(last.h, 'the page resized').toBe(KEYBOARD_TOP);
    expect(last.bottom, `in view above the keyboard: ${shown(frames)}`).toBeLessThanOrEqual(
      KEYBOARD_TOP,
    );
    // A step further than a frame's glide that then keeps going the same way is a glide whose
    // clock ran on through a dropped frame (busy runner: 830 → 642 → 620 → 600 after a 91 ms
    // frame); one that lands, turns back or stops there is a jump.
    const jumps = frames.filter((f, i) => {
      const before = frames[i - 1]?.bottom;
      if (f.bottom === null || before == null || Math.abs(f.bottom - before) <= STEP) return false;
      const after = frames[i + 1]?.bottom;
      return after == null || Math.sign(after - f.bottom) !== Math.sign(f.bottom - before);
    });
    expect(jumps.length, `moved in one frame: ${jumps.length ? around(frames, jumps) : ''}`).toBe(
      0,
    );
  });
