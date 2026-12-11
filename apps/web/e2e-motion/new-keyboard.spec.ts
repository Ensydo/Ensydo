/**
 * Part of `pnpm motion:check`: + on a phone with the on-screen keyboard coming (YHRwKuaI). The keyboard + primes resizes the page
 * about 150 ms after the tap (the Android app as it starts to rise, Brave once it's up), while
 * the list may still be gliding to where the new task goes. Every frame from the tap, as drawn:
 *
 * - the new task's card, once there, has its title above the page's bottom. On the old code the
 *   list glided as if the screen stayed tall: the card opened where the keyboard went (156 px
 *   under the page's bottom) and the list scrolled a second time to bring it back up.
 * - the card never moves more than a glide's step in one frame. On the old code a card unfolding
 *   at the end of a list went up 347 px in the frame the page resized. (A step is judged by the
 *   time between the two frames: a runner that stalls 40-80 ms between two frames draws a glide's
 *   three or four steps as one, rJm5FpjS.)
 * - the bar's pill isn't drawn once the page has resized: on the old code it went up with the
 *   page's bottom to the keyboard's top at full opacity and faded out there over 160 ms.
 *
 * A phone has seen its keyboard before: one + first, so where it ends is remembered
 * (`keyboardTopGuess`).
 */
import { expect, test, type Page } from './fixtures';
import { VIEWPORTS, KEYBOARD_TOP } from '../src/lib/motion-lab/scenarios';
import { touchOnlyPhone } from './perform';
import { openStage, PHONE, type Stage } from './stage';

test.use({ channel: 'chromium', ...PHONE });

/** How long after the tap the keyboard resizes the page (the user's phone: ~160 ms) */
const KEYBOARD_AFTER = 150;
/** The most a card may move in one frame (a glide's steps on a 60 Hz screen are up to ~50 px) */
const STEP = 80;
/** A glide's biggest step in a 60 Hz frame, px, and that frame, ms */
const GLIDE = 50;
const FRAME = 1000 / 60;

interface Frame {
  t: number;
  h: number;
  card: { top: number; bottom: number } | null;
  /** The pill's opacity as drawn (its own and its bar's), and its top */
  pill: { opacity: number; top: number } | null;
}

/** + with the keyboard coming; every frame from the tap until it has settled */
async function add(page: Page, stage: Stage): Promise<Frame[]> {
  await page.evaluate(() => {
    const w = window as unknown as { frames_: Frame[]; on: boolean };
    w.frames_ = [];
    w.on = true;
    let t0: number | null = null;
    addEventListener('click', () => (t0 ??= performance.now()), { capture: true, once: true });
    const opacity = (el: Element | null) => {
      let o = 1;
      for (; el; el = el.parentElement) o *= parseFloat(getComputedStyle(el).opacity);
      return o;
    };
    // As each frame is drawn: after its animation frame callbacks (the card follows in one) and
    // its layout, where a ResizeObserver's callbacks run (e2e/link-start.spec.ts).
    const tick = document.createElement('div');
    tick.style.cssText = 'position:fixed;top:0;left:0;height:1px;width:1px;visibility:hidden';
    document.documentElement.append(tick);
    new ResizeObserver(() => {
      if (t0 === null) return;
      const card = document
        .querySelector('[data-testid=new-task-card]:not([data-leaving])')
        ?.getBoundingClientRect();
      const bar = document.querySelector('[data-testid=nav-bar]');
      const visible = bar && getComputedStyle(bar).visibility !== 'hidden';
      w.frames_.push({
        t: Math.round(performance.now() - t0),
        h: innerHeight,
        card: card ? { top: Math.round(card.top), bottom: Math.round(card.bottom) } : null,
        pill: bar
          ? {
              opacity: visible ? Math.round(opacity(bar) * 100) / 100 : 0,
              top: Math.round(bar.getBoundingClientRect().top),
            }
          : null,
      });
    }).observe(tick);
    requestAnimationFrame(function f() {
      tick.style.width = tick.style.width === '1px' ? '2px' : '1px';
      if (w.on) requestAnimationFrame(f);
    });
  });
  const g = await stage.gesture('new');
  if (g?.type !== 'tap') throw new Error('no + to tap');
  await page.touchscreen.tap(g.x, g.y);
  await page.waitForTimeout(KEYBOARD_AFTER);
  await page.setViewportSize({ width: VIEWPORTS.phone.width, height: KEYBOARD_TOP });
  await page.waitForTimeout(1500);
  return page.evaluate(() => {
    const w = window as unknown as { frames_: Frame[]; on: boolean };
    w.on = false;
    return w.frames_;
  });
}

/** Back closes the card, the keyboard goes */
async function close(page: Page) {
  await page.goBack({ waitUntil: 'commit' }).catch(() => {});
  await page.waitForTimeout(100);
  await page.setViewportSize(VIEWPORTS.phone);
  await page.waitForTimeout(1200);
}

function check(frames: Frame[]) {
  const shown = (f: Frame) => JSON.stringify(f);
  const withCard = frames.filter((f) => f.card);
  expect(withCard.length, 'the card came').toBeGreaterThan(10);
  // The keyboard came while the list glided or the card opened (not after it had settled).
  expect(withCard[0]!.t, 'the card came after the keyboard (not testing the race)').toBeLessThan(
    KEYBOARD_AFTER + 600,
  );
  let last: Frame | null = null;
  for (const f of frames) {
    if (f.card) {
      // Its title (the card's first ~40 px) in sight.
      expect(f.card.top, `the card under the page's bottom: ${shown(f)}`).toBeLessThan(f.h - 40);
      // (Per frame's worth of time since the last one drawn: a stalled renderer isn't a jump)
      if (last?.card)
        expect(
          Math.abs(f.card.top - last.card.top),
          `the card jumped: ${shown(last)} → ${shown(f)}`,
        ).toBeLessThanOrEqual(Math.max(STEP, (GLIDE * (f.t - last.t)) / FRAME));
    }
    if (f.h < VIEWPORTS.phone.height - 80 && f.pill)
      expect(f.pill.opacity, `the pill over the list as the page resized: ${shown(f)}`).toBe(0);
    last = f;
  }
}

for (const [scenario, from] of [
  // A long section's end far below, the list at its top.
  ['phone-new-long-section', 'top'],
  // A short list from its top: it can't glide that far until the keyboard is up.
  ['phone-new', 'top'],
  // A list at its end (the last task added): its card unfolds right away.
  ['phone-new', 'end'],
] as const)
  test(`phone: + with the keyboard coming (${scenario}, from its ${from})`, async ({ page }) => {
    const stage = await openStage(page, scenario, { init: touchOnlyPhone });
    // Seen once: where the keyboard ends.
    await add(page, stage);
    await close(page);
    await page.evaluate((top) => {
      const list = document
        .querySelector('main [data-testid=section-tasks]')
        ?.closest<HTMLElement>('.overflow-y-auto');
      list?.scrollTo({ top: top ? 0 : list.scrollHeight, behavior: 'instant' });
    }, from === 'top');
    await page.waitForTimeout(300);
    check(await add(page, stage));
  });
