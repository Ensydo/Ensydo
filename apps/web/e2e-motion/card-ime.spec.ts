/**
 * A phone's task card and the keyboard of an app around the page (VmUyOShd, AVLE4wce, j0Fs50AU, bVTloLMN), with
 * the app's keyboard played in Chromium (the stage's `appKeyboard`/`ime`): the app hears where the
 * keyboard ends, how long it takes and its curve as it starts (the old Android app told it so), and its WebView
 * shrinks to the end at once unless something holds the keyboard over the page (`holdOverlay`).
 * Every frame, as drawn:
 *
 * - The card stays put until the keyboard moves, then rides with it: on each frame as far along
 *   its way as the keyboard is along its own. It went there at the tap, on where the keyboard had
 *   ended last time, 0.3–0.6 s before the keyboard came.
 * - Nothing behind changes: the page isn't shrunk (a black band under the card while the keyboard
 *   rose, where the window's background showed) and the list's rows stay where they are.
 * - Its field focused as it unfolds: it never moves more than a glide's step in a frame (it snapped
 *   225 px onto the keyboard's place as its opening ended, on the emulator).
 * - A checklist added: its bottom edge comes out over several frames, never jumping (bVTloLMN: it
 *   dropped by the checklist's height in one frame).
 * - A sheet with a field (iwQpKEu7) rides the keyboard too, the page never shrunk: it jumped onto
 *   the keyboard's end in one frame as the keyboard started.
 * - + in place (kvTrJycN): the room made below the list for the keyboard goes with the keyboard,
 *   the list coming back down with it (the list jumped down half a second after it had gone).
 */
import { expect, test, type Page } from './fixtures';
import { KEYBOARD_TOP, VIEWPORTS } from '../src/lib/motion-lab/scenarios';
import { touchOnlyPhone } from './perform';
import { openStage, PHONE, type Stage } from './stage';

test.use({ channel: 'chromium', ...PHONE });

const SCENARIO = 'phone-card-keyboard';
const TASK = 'Plan the move';
const BEHIND = 'Hardware store';
const SHORT = 'Bank';
/** A short task high on the screen */
const HIGH = 'Pharmacy';

interface Frame {
  t: number;
  h: number;
  /** The card's top and its bottom as seen (its clip taken off, or its stand-in's while one draws it) */
  top: number | null;
  bottom: number | null;
  /** The stage's keyboard's top */
  kb: number;
  /** A row behind the card */
  row: number | null;
  /** How far the ride's stand-in (the surface and shadow under the card) reaches past the card */
  out: number;
}

/**
 * From now on what `on` animates (the open card and its stand-in, unless given) goes on by a 60 Hz
 * frame with every frame drawn, however long that took: on a busy machine a frame after 100 ms is
 * half a glide on, which is no jump of the card's. Held as it's made: one stalled right then was
 * over before the next frame. What moves without an animation still shows as one.
 */
async function byFrame(page: Page, on = '[data-float-card], [data-morph-layer]') {
  await page.evaluate((on) => {
    const held = new Set<Animation>();
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const a = animate.apply(this, args);
      // (Where it starts: once whoever made it has set that)
      queueMicrotask(() => {
        if (a.playState !== 'running' || !this.closest(on)) return;
        const at = a.currentTime ?? 0;
        a.pause();
        a.currentTime = at;
        held.add(a);
      });
      return a;
    };
    const step = () => {
      for (const a of held) {
        const at = Number(a.currentTime) + 1000 / 60;
        if (a.playState === 'paused' && at < Number(a.effect!.getComputedTiming().endTime)) {
          a.currentTime = at;
          continue;
        }
        held.delete(a);
        if (a.playState === 'paused') a.finish();
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, on);
}

/** Records every frame from now on; the returned function stops and gives them */
async function record(page: Page) {
  await page.evaluate((behind) => {
    const w = window as unknown as { frames_: Frame[]; on_: boolean; run_: number };
    w.frames_ = [];
    w.on_ = true;
    // (One recording at a time: an earlier one's loop ends here.)
    const run = (w.run_ = (w.run_ ?? 0) + 1);
    const t0 = performance.now();
    // As each frame is drawn: after its animation frame callbacks, its layout and the app's own
    // ResizeObservers (keyboard-late.spec), not before them in a frame callback.
    const tick = document.createElement('div');
    tick.style.cssText = 'position:fixed;top:0;left:0;height:1px;width:1px;visibility:hidden';
    document.documentElement.append(tick);
    const look = () => {
      const c = document.querySelector<HTMLElement>(
        ':is([data-float-card], [data-testid=new-task-card]):not([data-leaving])',
      );
      const r = c?.getBoundingClientRect();
      const inset = c
        ? /^inset\(([-\d.]+)px ([-\d.]+)px ([-\d.]+)px/.exec(getComputedStyle(c).clipPath)
        : null;
      const cut = inset ? Math.max(0, parseFloat(inset[3]!)) : 0;
      // Its height gliding (FloatTaskCard's glideResize, fIfRS3I6), its box has the new height at
      // once and its stand-in draws it: its surface's bottom is where it's seen to end.
      const surface = c?.parentElement?.querySelector(
        ':scope > [data-morph-layer] > :not([data-morph-shadow])',
      );
      const drawn = surface?.firstElementChild
        ? Math.min(
            surface.getBoundingClientRect().bottom,
            surface.firstElementChild.getBoundingClientRect().bottom,
          )
        : null;
      const kb = document.querySelector('[data-stage-keyboard]')?.getBoundingClientRect().top;
      const row = [...document.querySelectorAll('main [data-testid=task-title]')].find(
        (e) => e.textContent?.trim() === behind,
      );
      // (Its surfaces: the stand-in's leaves, one under the shadow, one over it.)
      const out = r
        ? Math.max(
            0,
            ...[...document.querySelectorAll('[data-ride-shadow] div:empty')].map((s) => {
              const b = s.getBoundingClientRect();
              return Math.max(r.top - b.top, b.bottom - r.bottom);
            }),
          )
        : 0;
      w.frames_.push({
        t: Math.round(performance.now() - t0),
        h: innerHeight,
        top: r ? Math.round(r.top * 10) / 10 : null,
        bottom: r ? Math.round((drawn ?? r.bottom - cut) * 10) / 10 : null,
        kb: Math.round(kb ?? innerHeight),
        row: row ? Math.round(row.getBoundingClientRect().top) : null,
        out: Math.round(out),
      });
    };
    const ro = new ResizeObserver(() => {
      if (w.run_ !== run || !w.on_) return ro.disconnect();
      look();
    });
    ro.observe(tick);
    requestAnimationFrame(function f() {
      if (w.run_ !== run || !w.on_) return tick.remove();
      tick.style.width = tick.style.width === '1px' ? '2px' : '1px';
      requestAnimationFrame(f);
    });
  }, BEHIND);
  return () =>
    page.evaluate(() => {
      const w = window as unknown as { frames_: Frame[]; on_: boolean };
      w.on_ = false;
      return w.frames_;
    });
}

const shown = (frames: Frame[]): string =>
  frames
    .map(
      (f) =>
        `${f.t}:${f.h}/${f.top}-${f.bottom}/kb${f.kb}/row${f.row}${f.out ? `/out${f.out}` : ''}`,
    )
    .join(' ');

/** The app's keyboard moves to `top`: the WebView shrinks with it unless the page holds it over */
async function ime(page: Page, top: number | null) {
  const overlaid = await page.evaluate((top) => window.motionStage!.ime(top), top);
  if (!overlaid)
    await page.setViewportSize({
      width: VIEWPORTS.phone.width,
      height: top ?? VIEWPORTS.phone.height,
    });
}

/** The stage with the app's keyboard, the keyboard seen once before (where it ended remembered) */
async function appStage(page: Page) {
  const stage = await openStage(page, SCENARIO, { init: touchOnlyPhone });
  await page.evaluate((top) => {
    window.motionStage!.appKeyboard();
    localStorage.setItem(
      'ensydo:keyboard-resized-top',
      JSON.stringify({ width: innerWidth, height: innerHeight, top }),
    );
  }, KEYBOARD_TOP);
  return stage;
}

async function tapTitle(page: Page) {
  const b = (await page.locator('[data-float-card] [data-detail-title]').first().boundingBox())!;
  await page.touchscreen.tap(b.x + b.width - 12, b.y + b.height / 2);
}

/** How far along from `a` to `b` `x` is (0–1) */
const along = (x: number, a: number, b: number) => (b === a ? 1 : (x - a) / (b - a));

test('phone app: the card waits for the keyboard to move', async ({ page }) => {
  const stage = await appStage(page);
  await stage.run('open');
  const stop = await record(page);
  await tapTitle(page);
  // The keyboard takes its time to come (the emulator: 0.6 s and more).
  await page.waitForTimeout(600);
  const waiting = await stop();
  const rest = waiting[0]!;
  const moved = waiting.filter((f) => f.top !== rest.top || f.bottom !== rest.bottom);
  expect(moved.length, `moved before the keyboard did: ${shown(waiting)}`).toBe(0);
});

test('phone app: the card rides the keyboard up and stays as it goes, nothing behind it changes', async ({
  page,
}) => {
  const stage = await appStage(page);
  await stage.run('open');
  const before = await record(page);
  await page.waitForTimeout(100);
  const rest = (await before())[0]!;
  await tapTitle(page);
  const stop2 = await record(page);
  await ime(page, KEYBOARD_TOP);
  await page.waitForTimeout(700);
  const up = await stop2();
  const end = up.at(-1)!;
  expect(end.bottom!, `on the keyboard: ${shown(up)}`).toBeLessThanOrEqual(KEYBOARD_TOP);
  expect(end.bottom!, `on the keyboard: ${shown(up)}`).toBeGreaterThan(KEYBOARD_TOP - 40);
  // Nothing behind: the page as tall as the screen, the row where it was.
  const changed = up.filter((f) => f.h !== VIEWPORTS.phone.height || f.row !== rest.row);
  expect(changed.length, `the page or the list behind changed: ${shown(up)}`).toBe(0);
  // With the keyboard: as far along its way as the keyboard on every frame.
  const off = up.filter((f) => {
    const card = along(f.top!, rest.top!, end.top!);
    const kb = along(f.kb, VIEWPORTS.phone.height, KEYBOARD_TOP);
    return Math.abs(card - kb) > 0.15;
  });
  expect(off.length, `off the keyboard's pace: ${shown(up)}`).toBe(0);

  // The field let go, the keyboard goes and the card stays where it is: it doesn't slide back
  // down to where it rested (hfoio4mw).
  const stop3 = await record(page);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await ime(page, null);
  await page.waitForTimeout(700);
  const down = await stop3();
  const moved = down.filter((f) => f.top === null || Math.abs(f.top - end.top!) > 1);
  expect(moved.length, `moved as the keyboard went: ${shown(down)}`).toBe(0);
});

test('phone app: ⋯ tapped while writing, its sheet never stands on the going keyboard', async ({
  page,
}) => {
  // A recording (hfoio4mw): ⋯ tapped with the keyboard up for
  // the card's title, the sheet stood on that keyboard at once (high, in the screen's middle),
  // then slid down with it as the title let go: "slides in from the top". It comes up from the
  // bottom to where it rests, only up.
  const stage = await appStage(page);
  await stage.run('open');
  await tapTitle(page);
  await ime(page, KEYBOARD_TOP);
  await page.waitForTimeout(700);
  const stop = await recordSheet(page, 'more-sheet');
  const more = (await page.locator('[data-float-card] [data-testid=detail-more]').boundingBox())!;
  await page.touchscreen.tap(more.x + more.width / 2, more.y + more.height / 2);
  await page.waitForFunction(
    () => !document.activeElement?.matches('input, textarea, [contenteditable="true"]'),
  );
  await ime(page, null);
  await page.waitForTimeout(900);
  const frames = (await stop()).filter((f) => f.bottom !== null);
  const rest = frames.at(-1)!;
  expect(rest.bottom, `at the screen's bottom: ${shownSheet(frames)}`).toBeGreaterThan(
    VIEWPORTS.phone.height - 40,
  );
  const above = frames.filter((f) => f.bottom! < rest.bottom! - 3);
  expect(above.length, `above where it rests: ${shownSheet(frames)}`).toBe(0);
});

/** The most a card moves in one frame of a glide here (a 285 ms ride of ~330 px: ~45 px) */
const STEP = 70;

test('phone app: a field focused as the card unfolds, it never jumps', async ({ page }) => {
  const stage: Stage = await appStage(page);
  const row = page.locator('main [data-testid=task-title]', { hasText: TASK });
  const b = (await row.boundingBox())!;
  const stop = await record(page);
  await page.touchscreen.tap(b.x + 40, b.y + b.height / 2);
  await tapTitle(page);
  await page.waitForTimeout(400);
  await ime(page, KEYBOARD_TOP);
  await page.waitForTimeout(1200);
  const frames = (await stop()).filter((f) => f.top !== null);
  // (Riding the keyboard it moves as fast as the keyboard does: Android's curve starts steep.)
  const jumps = frames.filter((f, i) => {
    const prev = frames[i - 1];
    if (!prev) return false;
    return Math.abs(f.top! - prev.top!) > Math.max(STEP, Math.abs(f.kb - prev.kb) + 10);
  });
  expect(jumps.length, `moved in one frame: ${shown(frames)}`).toBe(0);
  expect(frames.at(-1)!.bottom!, `on the keyboard: ${shown(frames)}`).toBeLessThanOrEqual(
    KEYBOARD_TOP,
  );
  await stage.settled();
});

/**
 * The keyboard comes while the card is still riding open (BVQ0NtXZ: on a
 * phone a ride's animations can wait a long time to start, and its end comes a second after the
 * tap). The card rides onto the keyboard; the ride's stand-in, the surface of its colour under it,
 * stayed where the card had opened, an empty card over its row until the ride ended.
 */
for (const app of [true, false])
  test(`phone${app ? ' app' : ''}: the keyboard while the card still opens, nothing stays behind`, async ({
    page,
  }) => {
    // (In a browser the page shrinks for the keyboard: the card goes onto it as it does.)
    if (app) await appStage(page);
    else await openStage(page, SCENARIO, { init: touchOnlyPhone });
    // (High on the screen and short: it rides down onto the keyboard, as in the video.)
    const row = page.locator('main [data-testid=task-title]', { hasText: HIGH });
    const b = (await row.boundingBox())!;
    const stop = await record(page);
    await page.touchscreen.tap(b.x + 40, b.y + b.height / 2);
    // The ride under way: the keyboard starts to move.
    await page.locator('[data-ride-shadow]').waitFor({ state: 'attached' });
    // (Still riding as the keyboard comes: what this is about, not a ride over before.)
    const riding = await page.evaluate(
      () => !!document.querySelector('[data-float-card] [data-moving-title]'),
    );
    expect(riding, 'still riding as the keyboard comes').toBe(true);
    await ime(page, KEYBOARD_TOP);
    await page.waitForTimeout(1000);
    const frames = (await stop()).filter((f) => f.top !== null);
    const first = frames[0]!;
    const end = frames.at(-1)!;
    expect(end.bottom!, `on the keyboard: ${shown(frames)}`).toBeLessThanOrEqual(KEYBOARD_TOP);
    expect(end.top! - first.top!, `it rode down: ${shown(frames)}`).toBeGreaterThan(40);
    const behind = frames.filter((f) => f.out > 2);
    expect(behind.length, `its stand-in past it: ${shown(frames)}`).toBe(0);
  });

test('phone: a checklist added, the card’s bottom edge comes out, never jumps', async ({
  page,
}) => {
  const stage = await openStage(page, SCENARIO, { init: touchOnlyPhone });
  // (A short task: the tall one is as high as it may be already.)
  const row = page.locator('main [data-testid=task-title]', { hasText: SHORT });
  const b = (await row.boundingBox())!;
  await page.touchscreen.tap(b.x + 40, b.y + b.height / 2);
  await stage.settled();
  await byFrame(page);
  const stop = await record(page);
  await page.locator('[data-float-card] [data-testid=checklist-toggle]').click();
  // (By its frames, not by the clock: it's there once the card is on its own again)
  await page.waitForTimeout(800);
  await stage.settled();
  const frames = (await stop()).filter((f) => f.bottom !== null);
  const first = frames[0]!.bottom!;
  const last = frames.at(-1)!.bottom!;
  expect(Math.abs(last - first), `it grew: ${shown(frames)}`).toBeGreaterThan(20);
  const steps = frames.slice(1).map((f, i) => f.bottom! - frames[i]!.bottom!);
  const biggest = Math.max(...steps.map(Math.abs));
  expect(biggest, `its bottom edge in one frame: ${shown(frames)}`).toBeLessThan(
    Math.abs(last - first) * 0.5,
  );
  // One way: never past its end and back.
  const back = steps.filter((d) => Math.sign(d) === -Math.sign(last - first) && Math.abs(d) > 1);
  expect(back.length, `its bottom edge turned back: ${shown(frames)}`).toBe(0);
});

test('phone app: a new task opens on the keyboard to come, nothing moves as it comes', async ({
  page,
}) => {
  const stage = await openStage(page, 'phone-new', { init: touchOnlyPhone });
  await page.evaluate(() => window.motionStage!.appKeyboard());
  const plus = async () => {
    const g = await stage.gesture('new');
    if (g?.type !== 'tap') throw new Error('no + to tap');
    await page.touchscreen.tap(g.x, g.y);
    await expect(page.getByTestId('new-task-card')).toHaveCount(1);
  };
  // The keyboard came once (where it ends is known), then went with the card.
  await plus();
  await ime(page, KEYBOARD_TOP);
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('new-task-card')).toHaveCount(0);
  await ime(page, null);
  await page.waitForTimeout(800);

  await plus();
  await page.waitForTimeout(600);
  const stop = await record(page);
  await ime(page, KEYBOARD_TOP);
  await page.waitForTimeout(700);
  const frames = (await stop()).filter((f) => f.bottom !== null);
  const first = frames[0]!;
  expect(first.bottom!, `on the keyboard's place: ${shown(frames)}`).toBeLessThanOrEqual(
    KEYBOARD_TOP,
  );
  expect(first.bottom!, `on the keyboard's place: ${shown(frames)}`).toBeGreaterThan(
    KEYBOARD_TOP - 40,
  );
  const moved = frames.filter(
    (f) => Math.abs(f.top! - first.top!) > 1 || f.h !== VIEWPORTS.phone.height,
  );
  expect(moved.length, `moved, or the page shrank, as the keyboard came: ${shown(frames)}`).toBe(0);
});

/** A new task's card opened by +, its title written, the app's keyboard up; returns its title */
async function newOnKeyboard(page: Page, scenario: string) {
  const stage = await openStage(page, scenario, { init: touchOnlyPhone });
  await page.evaluate(() => window.motionStage!.appKeyboard());
  const g = await stage.gesture('new');
  if (g?.type !== 'tap') throw new Error('no + to tap');
  await page.touchscreen.tap(g.x, g.y);
  const title = page.locator('[data-testid=new-task-card] [data-detail-title]');
  await expect(title).toHaveCount(1);
  // (Focused by the app once the card shows: typed before, the text went nowhere, KDpJFjf2.)
  await expect(title).toBeFocused();
  await page.keyboard.type('Saffron');
  await ime(page, KEYBOARD_TOP);
  await page.waitForTimeout(700);
  return title;
}

/** The field let go, the keyboard gone: the frames as it went */
async function keyboardGoes(page: Page) {
  const stop = await record(page);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await ime(page, null);
  await page.waitForTimeout(800);
  return (await stop()).filter((f) => f.top !== null);
}

test('phone app: a floating new task stays where it is as the keyboard goes', async ({ page }) => {
  // A recording (hfoio4mw): it slid back down to the screen's
  // bottom.
  await newOnKeyboard(page, 'phone-new-floating-keyboard');
  const down = await keyboardGoes(page);
  const on = down[0]!;
  expect(on.bottom!, `on the keyboard: ${shown(down)}`).toBeLessThanOrEqual(KEYBOARD_TOP + 1);
  const moved = down.filter((f) => Math.abs(f.top! - on.top!) > 1);
  expect(moved.length, `moved as the keyboard went: ${shown(down)}`).toBe(0);
});

test('phone app: a new task’s title tapped again, the card waits for the keyboard to move', async ({
  page,
}) => {
  // A recording (hfoio4mw): tapped into again, it glided up to
  // where the keyboard would end at once, 0.2 s ahead of the keyboard, which came in under it. In
  // its place in the list, it goes back down with the keyboard, so it has the way to go up again.
  const title = await newOnKeyboard(page, 'phone-new');
  await keyboardGoes(page);
  const stop = await record(page);
  const b = (await title.boundingBox())!;
  await page.touchscreen.tap(b.x + b.width - 12, b.y + b.height / 2);
  // The keyboard takes its time to come (the emulator: 0.6 s and more).
  await page.waitForTimeout(600);
  const waiting = (await stop()).filter((f) => f.top !== null);
  const rest = waiting[0]!;
  const early = waiting.filter((f) => Math.abs(f.top! - rest.top!) > 1);
  expect(early.length, `moved before the keyboard did: ${shown(waiting)}`).toBe(0);
});

interface SheetFrame {
  t: number;
  h: number;
  /** The top sheet's bottom edge, and its field's */
  bottom: number | null;
  field: number | null;
  kb: number;
}

/** Records the top sheet every frame as drawn (as `record`); the returned function stops */
async function recordSheet(page: Page, testid: string) {
  await page.evaluate((testid) => {
    const w = window as unknown as { sheet_: SheetFrame[]; sheetOn_: boolean };
    w.sheet_ = [];
    w.sheetOn_ = true;
    const t0 = performance.now();
    const tick = document.createElement('div');
    tick.style.cssText = 'position:fixed;top:0;left:0;height:1px;width:1px;visibility:hidden';
    document.documentElement.append(tick);
    const ro = new ResizeObserver(() => {
      if (!w.sheetOn_) return ro.disconnect();
      const s = document.querySelector(`[data-testid="${testid}"]`)?.getBoundingClientRect();
      const f = document.activeElement?.matches('input, textarea, [contenteditable="true"]')
        ? document.activeElement.getBoundingClientRect()
        : null;
      const kb = document.querySelector('[data-stage-keyboard]')?.getBoundingClientRect().top;
      w.sheet_.push({
        t: Math.round(performance.now() - t0),
        h: innerHeight,
        bottom: s ? Math.round(s.bottom) : null,
        field: f ? Math.round(f.bottom) : null,
        kb: Math.round(kb ?? innerHeight),
      });
    });
    ro.observe(tick);
    requestAnimationFrame(function f() {
      if (!w.sheetOn_) return tick.remove();
      tick.style.width = tick.style.width === '1px' ? '2px' : '1px';
      requestAnimationFrame(f);
    });
  }, testid);
  return () =>
    page.evaluate(() => {
      const w = window as unknown as { sheet_: SheetFrame[]; sheetOn_: boolean };
      w.sheetOn_ = false;
      return w.sheet_;
    });
}

const shownSheet = (frames: SheetFrame[]): string =>
  frames.map((f) => `${f.t}:${f.h}/${f.bottom}/f${f.field}/kb${f.kb}`).join(' ');

/**
 * A sheet's field focused, the app's keyboard comes and goes (iwQpKEu7): the page is never shrunk
 * (it was, at the keyboard's start, to its end: the sheet jumped there in one frame, over a band of
 * the window's background until the keyboard had covered it), the sheet's bottom goes up and down
 * with the keyboard, frame by frame, and the field ends above it.
 */
async function sheetRides(page: Page, testid: string, field: () => Promise<void>) {
  const sheet = page.getByTestId(testid);
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(500);
  await field();
  // (Where it rests with the field focused: a half-open sheet goes all the way up first.)
  await page.waitForTimeout(500);
  const rest = (await sheet.boundingBox())!;
  const restBottom = Math.round(rest.y + rest.height);
  const stop = await recordSheet(page, testid);
  await ime(page, KEYBOARD_TOP);
  await page.waitForTimeout(700);
  const up = await stop();
  const end = up.at(-1)!;
  expect(end.field!, `the field above the keyboard: ${shownSheet(up)}`).toBeLessThanOrEqual(
    KEYBOARD_TOP,
  );
  const shrunk = up.filter((f) => f.h !== VIEWPORTS.phone.height);
  expect(shrunk.length, `the page shrank: ${shownSheet(up)}`).toBe(0);
  const off = (frames: SheetFrame[], a: number, b: number, ka: number, kb: number) =>
    frames.filter(
      (f) => Math.abs(along(f.bottom!, a, b) - along(f.kb, ka, kb)) > 0.15 || f.bottom! > f.kb + 1,
    );
  const offUp = off(up, restBottom, end.bottom!, VIEWPORTS.phone.height, KEYBOARD_TOP);
  expect(offUp.length, `off the keyboard's pace: ${shownSheet(up)}`).toBe(0);
  expect(end.bottom!, `on the keyboard: ${shownSheet(up)}`).toBeLessThan(restBottom - 100);

  const stop2 = await recordSheet(page, testid);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await ime(page, null);
  await page.waitForTimeout(700);
  const down = await stop2();
  expect(down.at(-1)!.bottom, `back where it rested: ${shownSheet(down)}`).toBe(restBottom);
  const offDown = down.filter(
    (f) =>
      Math.abs(
        along(f.bottom!, end.bottom!, restBottom) -
          along(f.kb, KEYBOARD_TOP, VIEWPORTS.phone.height),
      ) > 0.15,
  );
  expect(offDown.length, `off the keyboard's pace going down: ${shownSheet(down)}`).toBe(0);
}

test('phone app: a sheet with a field over the card rides the keyboard', async ({ page }) => {
  const stage = await appStage(page);
  await stage.run('open');
  // Its tags' sheet: a field (the card holds the keyboard over the page).
  await page.locator('[data-float-card] [data-testid=detail-tags]').click();
  await sheetRides(page, 'tag-sheet', () =>
    page.getByTestId('tag-sheet').locator('input').first().click(),
  );
});

test('phone app: the task sheet rides the keyboard', async ({ page }) => {
  const stage = await openStage(page, SCENARIO, {
    init: touchOnlyPhone,
    prefs: { 'ensydo:phone-details': '"sheet"' },
  });
  await page.evaluate(() => window.motionStage!.appKeyboard());
  await stage.run('open');
  await sheetRides(page, 'task-sheet', async () => {
    const title = page.getByTestId('task-sheet').locator('[data-detail-title]').first();
    const b = (await title.boundingBox())!;
    await page.touchscreen.tap(b.x + b.width - 12, b.y + b.height / 2);
    // (Expanded on the focus: all the way up before the keyboard comes.)
    await stage.settled();
  });
});

for (const late of [0, 600])
  test(`phone app: + in place, the list comes back down with the keyboard, never jumps${late ? ', the keyboard going a moment after the card' : ''}`, async ({
    page,
  }) => {
    // (kvTrJycN: the room made below the list for the keyboard outlived it, the keyboard over the
    // page: half a second after it had gone the list jumped down by its height in one frame.
    // eZLsZ4zG: the card closes a moment before the keyboard starts to go, and the room was
    // dropped in one frame when the check for a closed card came in that moment.)
    await plusInPlace(page, late);
  });

async function plusInPlace(page: Page, late: number) {
  const stage = await openStage(page, 'phone-new', { init: touchOnlyPhone });
  await page.evaluate((top) => {
    window.motionStage!.appKeyboard();
    localStorage.setItem(
      'ensydo:keyboard-resized-top',
      JSON.stringify({ width: innerWidth, height: innerHeight, top }),
    );
    // The list at its end: its last task low on the screen, where the keyboard will come.
    for (const el of document.querySelectorAll<HTMLElement>('main *'))
      if (el.scrollHeight > el.clientHeight + 10 && getComputedStyle(el).overflowY !== 'visible')
        el.scrollTop = el.scrollHeight;
  }, KEYBOARD_TOP);
  await page.waitForTimeout(300);
  const last = page.locator('main [data-testid=task-title]').last();
  const before = (await last.boundingBox())!.y;
  await page.evaluate(() => {
    const w = window as unknown as { rows_: [number, number][]; rowsOn_: boolean };
    w.rows_ = [];
    w.rowsOn_ = true;
    // As drawn (as `recordSheet`): after the frame's callbacks, the list's own scroll step among
    // them. Read in one of them, the list was a frame behind the keyboard.
    const tick = document.createElement('div');
    tick.style.cssText = 'position:fixed;top:0;left:0;height:1px;width:1px;visibility:hidden';
    document.documentElement.append(tick);
    const ro = new ResizeObserver(() => {
      if (!w.rowsOn_) return ro.disconnect();
      const r = [...document.querySelectorAll('main [data-testid=task-title]')].at(-1);
      const kb = document.querySelector('[data-stage-keyboard]')?.getBoundingClientRect().top;
      if (r)
        w.rows_.push([Math.round(r.getBoundingClientRect().top), Math.round(kb ?? innerHeight)]);
    });
    ro.observe(tick);
    requestAnimationFrame(function look() {
      if (!w.rowsOn_) return tick.remove();
      tick.style.width = tick.style.width === '1px' ? '2px' : '1px';
      requestAnimationFrame(look);
    });
  });
  // (The list making the room: its glide's clock is an animation on the scroller, glideScroll.)
  await byFrame(page, '[data-keyboard-room]');
  const g = await stage.gesture('new');
  if (g?.type !== 'tap') throw new Error('no + to tap');
  await page.touchscreen.tap(g.x, g.y);
  await page.waitForTimeout(500);
  // (By its frames, not by the clock: the keyboard comes once the list is there)
  await stage.settled();
  await ime(page, KEYBOARD_TOP);
  await page.waitForTimeout(800);
  await page.keyboard.press('Escape');
  if (late) await page.waitForTimeout(late);
  await ime(page, null);
  await page.waitForTimeout(1500);
  const rows = await page.evaluate(() => {
    const w = window as unknown as { rows_: [number, number][]; rowsOn_: boolean };
    w.rowsOn_ = false;
    return w.rows_;
  });
  const shownRows = rows.map(([y, kb]) => `${y}/kb${kb}`).join(' ');
  const up = Math.min(...rows.map(([y]) => y));
  expect(up, `the list made the card's room: ${shownRows}`).toBeLessThan(before - 100);
  expect(rows.at(-1)![0], `back where it was: ${shownRows}`).toBeCloseTo(before, -1);
  const upAt = rows.findIndex(([, kb]) => kb === KEYBOARD_TOP);
  expect(upAt, `the keyboard was seen up: ${shownRows}`).toBeGreaterThan(0);
  // Making the room: not in one step.
  const steps = rows.slice(1, upAt + 1).map(([y], i) => Math.abs(y - rows[i]![0]));
  expect(Math.max(...steps), `moved in one frame: ${shownRows}`).toBeLessThan((before - up) / 2);
  // Coming back down with the keyboard, at its pace in every frame: not before it (the room dropped
  // as the card closed) nor after it (half a second after it had gone). Not judged by the step: a
  // busy runner draws few frames, and then the keyboard's own steps are as large.
  const off = rows.slice(upAt + 1).filter(([y, kb]) => {
    const list = along(y, up, rows.at(-1)![0]);
    return Math.abs(list - along(kb, KEYBOARD_TOP, VIEWPORTS.phone.height)) > 0.15;
  });
  expect(off, `off the keyboard's pace: ${shownRows}`).toEqual([]);
  const gone = rows.findIndex(([, kb], i) => i > upAt && kb === VIEWPORTS.phone.height);
  expect(gone, `the keyboard went: ${shownRows}`).toBeGreaterThan(upAt);
  const down = rows[Math.min(rows.length - 1, gone + 3)]![0];
  expect(down, `down with the keyboard: ${shownRows}`).toBeGreaterThan(before - 20);
}

/** What the page notes of the sheet's slide, frame by frame */
interface Slide {
  tops_: (number | null)[];
  topsOn_: boolean;
  last_: number | null;
  /** How long the slide takes, on its own clock (ms) */
  ms_: number;
}

test('phone app: the task sheet closed with the keyboard up goes all the way', async ({ page }) => {
  // (Standing on the keyboard, which goes as it closes, it grows by the keyboard's height: gone by
  // its height alone, a band of it stayed at the screen's bottom until it was taken away.)
  const stage = await openStage(page, SCENARIO, {
    init: touchOnlyPhone,
    prefs: { 'ensydo:phone-details': '"sheet"' },
  });
  await page.evaluate(() => window.motionStage!.appKeyboard());
  await stage.run('open');
  const title = page.getByTestId('task-sheet').locator('[data-detail-title]').first();
  const b = (await title.boundingBox())!;
  await page.touchscreen.tap(b.x + b.width - 12, b.y + b.height / 2);
  await stage.settled();
  await ime(page, KEYBOARD_TOP);
  await stage.settled();
  // Each frame: where the sheet is, and where its slide's last frame puts it, on the slide's own
  // clock (the last one a runner drew before the sheet went is whichever it got to: a busy one's
  // 841, the slide not done). By the page itself and in one go: asked for after the Escape, the
  // sheet was often gone already, and one that's gone measures 0 (xDzlhfj8).
  await page.evaluate(() => {
    const w = window as unknown as Slide;
    w.tops_ = [];
    w.last_ = null;
    w.ms_ = 0;
    w.topsOn_ = true;
    const endOf = (a: Animation) => {
      const end = a.effect?.getComputedTiming().endTime;
      return typeof end === 'number' && isFinite(end) ? end : null;
    };
    requestAnimationFrame(function look() {
      if (!w.topsOn_) return;
      requestAnimationFrame(look);
      const sheet = document.querySelector('[data-testid="task-sheet"]');
      w.tops_.push(sheet ? Math.round(sheet.getBoundingClientRect().top) : null);
      const ends = (sheet?.getAnimations({ subtree: true }) ?? [])
        .map(endOf)
        .filter((e) => e !== null);
      if (!sheet || !ends.length) return;
      // (Each then goes on from where it was.)
      const all = document.getAnimations().filter((a) => endOf(a) !== null);
      const was = all.map((a) => a.currentTime);
      w.ms_ = Math.max(...ends);
      for (const a of all) a.currentTime = Math.min(w.ms_ - 1, endOf(a)!);
      w.last_ = sheet.getBoundingClientRect().top;
      all.forEach((a, i) => (a.currentTime = was[i]!));
    });
  });
  await page.keyboard.press('Escape');
  await ime(page, null);
  await expect(page.getByTestId('task-sheet')).toHaveCount(0);
  const { tops, last, ms } = await page.evaluate(() => {
    const w = window as unknown as Slide;
    w.topsOn_ = false;
    return { tops: w.tops_, last: w.last_, ms: w.ms_ };
  });
  expect(last, 'it slides away').not.toBeNull();
  expect(ms, `it slid away over several frames: ${tops.join(' ')}`).toBeGreaterThan(60);
  expect(last!, `out of sight before it went: ${tops.join(' ')}`).toBeGreaterThanOrEqual(
    VIEWPORTS.phone.height - 2,
  );
});
