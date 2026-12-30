/**
 * The phone's floating new task's card with the real on-screen keyboard (AdUlO6IO): it sits right
 * above the keyboard, the first time once the page has resized for it, the next time at once
 * (where the keyboard ended before), without moving when it's up. The motion itself is the motion
 * lab's `phone-new-floating-keyboard` (a simulated keyboard, every frame judged); this is what the
 * simulation can't tell: that the keyboard really comes, really resizes the page, and where.
 *
 * Only on an Android emulator (MOTION_ANDROID=<adb serial>, its AVD with `hw.keyboard = no`, so
 * the soft keyboard shows) in its Brave (MOTION_ANDROID_PKG, as the release gate's `android`
 * part plays it, dev/android-smoke.sh).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { _android, expect, test, type Page } from './fixtures';
import { openStage, type Stage } from './stage';
import { fabAt, writeNew } from './perform';
import { PHONE_ARGS, closePhone, launchPhone, within } from './phone-browser';

const ANDROID = process.env.MOTION_ANDROID;
const OUT = resolve('motion-results/keyboard-card');

const adb = (...args: string[]) =>
  execFileSync('adb', ['-s', ANDROID!, ...args], { timeout: 20_000, encoding: 'utf8' });
/** The soft keyboard is meant to show (Android's own word for it, not the page's guess) */
const keyboardShown = () => /mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'));
/** The keyboard's window is on screen (has a surface): what `mInputShown` alone doesn't say */
const keyboardDrawn = () =>
  /mHasSurface=true/.test(adb('shell', 'dumpsys', 'window', 'InputMethod'));
/**
 * The phone's network, on or off, once Android says so (`svc` returns before). Only while no page
 * loads: the browser drops its open requests when the network changes, those through adb too.
 */
async function network(on: boolean) {
  for (const what of ['wifi', 'data']) adb('shell', 'svc', what, on ? 'enable' : 'disable');
  await expect
    .poll(
      () => /Active default network: (\S+)/.exec(adb('shell', 'dumpsys', 'connectivity'))?.[1],
      {
        message: `the phone's network ${on ? 'on' : 'off'}`,
        timeout: 30_000,
      },
    )
    .toMatch(on ? /^\d+$/ : /^none$/);
}

/** The lines of `adb shell dumpsys <what>` that match `keep` */
function dumpsys(what: string, keep: RegExp) {
  try {
    return adb('shell', 'dumpsys', what)
      .split('\n')
      .filter((l) => keep.test(l))
      .map((l) => l.trim())
      .join('\n');
  } catch (e) {
    return `dumpsys ${what} failed: ${String(e)}`;
  }
}

/**
 * Android never took the keyboard's show (`mInputShown=false`) although the card's title had the
 * focus. On CI's emulator its input method then had no view to serve (`mServedView=null`), for
 * every test on that emulator and on the retry from its snapshot too (zm7bSIdc): as if Brave's
 * window didn't have the input focus. What has it, and the screen, go to the log and the results.
 */
function noShowSeen(name: string) {
  console.log(
    `Android never took the keyboard's show. The focus:\n${dumpsys('window', /mCurrentFocus|mFocusedApp|mFocusedWindow|imeInputTarget|imeLayeringTarget|imeControlTarget/)}\nThe input method:\n${dumpsys('input_method', /mCurFocusedWindow|mCurClient|mServedView|mInputShown|mShowRequested|hardKeyboard|mCurMethodId/)}`,
  );
  try {
    writeFileSync(
      resolve(OUT, `${name}-no-show.png`),
      execFileSync('adb', ['-s', ANDROID!, 'exec-out', 'screencap', '-p'], {
        maxBuffer: 64 << 20,
      }),
    );
  } catch (e) {
    console.log(`no screenshot: ${String(e)}`);
  }
}

/** The page on the phone: the browser's */
async function phonePage(): Promise<{ page: Page; done: () => Promise<void> }> {
  const port = Number(process.env.ANDROID_ADB_SERVER_PORT) || undefined;
  const devices = await within('_android.devices', 60_000, _android.devices({ port }));
  const device = devices.find((d) => d.serial() === ANDROID);
  if (!device) throw new Error(`no Android device ${ANDROID} (adb devices)`);
  const reverse = process.env.MOTION_ANDROID_REVERSE;
  if (reverse) adb('reverse', `tcp:${reverse}`, `tcp:${reverse}`);
  const pkg = process.env.MOTION_ANDROID_PKG;
  const stop = () => void adb('shell', 'am', 'force-stop', pkg ?? 'com.android.chrome');
  const context = await launchPhone(
    () =>
      device.launchBrowser({
        hasTouch: true,
        isMobile: true,
        args: PHONE_ARGS,
        ...(pkg ? { pkg } : {}),
      }),
    stop,
  );
  const page = context.pages()[0] ?? (await within('newPage', 60_000, context.newPage()));
  return {
    page,
    done: () => closePhone([() => context.close(), () => device.close()], stop),
  };
}

/**
 * The window's height, the card's bottom (CSS px; null: no card), as the next frame draws them: in
 * a frame callback, after that frame's resize events. Read straight away, a slow phone showed the
 * page already shorter but the card not yet told (its bottom 276 px too high, never drawn; CI's
 * emulator, 2uhJkMQM). `guess`: where the keyboard's top is remembered, for failure messages.
 */
const look = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ h: number; bottom: number | null; top: number | null; guess: string | null }>(
        (done) =>
          requestAnimationFrame(() => {
            const r = document
              .querySelector('[data-testid=new-task-card]')
              ?.getBoundingClientRect();
            done({
              h: innerHeight,
              bottom: r ? r.bottom : null,
              top: r ? r.top : null,
              guess: localStorage.getItem('ensydo:keyboard-resized-top'),
            });
          }),
      ),
  );

/** [ms since the recording began, the window's height, the card's bottom (null: no card)] */
type Frame = [number, number, number | null];

/**
 * Records every frame's window height and card bottom (rounded CSS px) from now on, until
 * `recordedFrames` or the next `recordFrames` (null: no card yet, or still hidden, not at its
 * place: it waits a moment for the motion that grows it out of the +). While it grows it's drawn
 * from the +'s box, its place already the one it rests in: that place, its layout box (as
 * keyboard-late.spec.ts).
 */
const recordFrames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { kbFrames_?: Frame[] };
    const frames: Frame[] = (w.kbFrames_ = []);
    const t0 = performance.now();
    const loop = () => {
      if (w.kbFrames_ !== frames) return;
      const el = document.querySelector<HTMLElement>('[data-testid=new-task-card]');
      const bottom =
        !el || el.style.visibility === 'hidden'
          ? null
          : document.querySelector('[data-plus-ghost]')
            ? el.offsetTop + el.offsetHeight
            : el.getBoundingClientRect().bottom;
      frames.push([
        Math.round(performance.now() - t0),
        innerHeight,
        bottom === null ? null : Math.round(bottom),
      ]);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });

/** The frames `recordFrames` saw; it stops */
const recordedFrames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { kbFrames_?: Frame[] };
    const frames = w.kbFrames_ ?? [];
    w.kbFrames_ = undefined;
    return frames;
  });

/** What the page knows about the keyboard, for failure messages */
const why = (page: Page) =>
  page.evaluate(() => {
    const vk = (
      navigator as Navigator & {
        virtualKeyboard?: { overlaysContent: boolean; boundingRect: DOMRect };
      }
    ).virtualKeyboard;
    const a = document.activeElement;
    return JSON.stringify({
      h: innerHeight,
      vv: visualViewport?.height,
      overlays: vk?.overlaysContent,
      vk: vk && [vk.boundingRect.y, vk.boundingRect.height],
      focus:
        a &&
        `${a.tagName} ${a.getAttribute('aria-label') ?? ''} ${a.getAttribute('aria-hidden') ?? ''}`,
    });
  });

/** What a card that doesn't go is waiting for: errors, frames drawn in a second, its animations */
const closingNow = (page: Page) =>
  page.evaluate(async () => {
    const t0 = Number(document.timeline.currentTime);
    let frames = 0;
    let counting = true;
    const count = () => {
      if (!counting) return;
      frames++;
      requestAnimationFrame(count);
    };
    requestAnimationFrame(count);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    counting = false;
    const card = document.querySelector('[data-testid=new-task-card]');
    const animations = document.getAnimations().map((a) => {
      const el = (a.effect as KeyframeEffect | null)?.target;
      const where = el && card?.contains(el) ? 'card' : 'elsewhere';
      return `${a.id || 'unnamed'} in ${where}: ${a.playState}${a.pending ? ' pending' : ''} at ${String(a.currentTime)} of ${String(a.effect?.getComputedTiming().endTime)}, from ${String(a.startTime)}`;
    });
    return `closing: ${JSON.stringify({
      errors: (window as unknown as { kbErrors_: string[] }).kbErrors_,
      visible: document.visibilityState,
      frames,
      timeline: [t0, Number(document.timeline.currentTime)],
      animations,
    })}`;
  });

/**
 * Enter in the new task's title: adds it, and the card goes. Now and then it stays on the emulator
 * (Et2q7WQj): then the message says which keys the page got, as what, and where the focus was.
 * Seen once already closing (`data-closing`), for 5 s: also what failed in the page since, whether
 * it still draws frames, and where the card's animations are.
 */
async function enterAdds(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { kbKeys_: string[]; kbErrors_: string[] };
    w.kbKeys_ = [];
    w.kbErrors_ = [];
    addEventListener('error', (e) => w.kbErrors_.push(e.message));
    addEventListener('unhandledrejection', (e) =>
      w.kbErrors_.push(String((e.reason as Error | undefined)?.stack ?? e.reason)),
    );
    const note = (e: Event) => {
      const k = e as KeyboardEvent;
      const t = e.target as HTMLElement;
      w.kbKeys_.push(
        `${e.type} ${k.key} ${k.keyCode} composing=${k.isComposing} on ${t.tagName} ${t.getAttribute('aria-label') ?? ''}`,
      );
    };
    addEventListener('keydown', note, { capture: true });
    for (const type of ['compositionstart', 'compositionend', 'focusout'])
      addEventListener(type, note, { capture: true });
  });
  const before = await why(page);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('new-task-card'))
    .toHaveCount(0)
    .catch(async (e: Error) => {
      const keys = await page.evaluate(() => (window as unknown as { kbKeys_: string[] }).kbKeys_);
      const card = await page.getByTestId('new-task-card').evaluateAll((cards) =>
        cards.map((c) => {
          const title = c.querySelector<HTMLTextAreaElement>('[data-detail-title]');
          return `${c.getAttributeNames().join(' ')}; title ${JSON.stringify(title?.value ?? title?.textContent)}`;
        }),
      );
      const closing = await closingNow(page);
      throw new Error(
        `the card stayed after Enter: before ${before}, now ${await why(page)}, the page got ${JSON.stringify(keys)}, the card ${JSON.stringify(card)}, ${closing}\n${e.message}`,
      );
    });
}

/**
 * + tapped by a finger, then the scenario's next title written, as the stage's `new` does. The
 * browser makes the whole tap itself (a 50 ms press, CDP's synthesizeTapGesture; a WebView's
 * context has no `hasTouch` for Playwright's touchscreen): sent as a touchStart and a touchEnd,
 * each through adb, the press lasted past +'s hold on a busy emulator, so it was a hold, its menu
 * opened and no card (zm7bSIdc).
 */
async function tapNew(page: Page, stage: Stage) {
  const g = await stage.gesture('new');
  if (g?.type !== 'tap') throw new Error(`no + to tap: ${JSON.stringify(g)}`);
  const cdp = await stage.cdp();
  const point = await fabAt(page);
  await cdp.send('Input.synthesizeTapGesture', {
    ...point,
    duration: 50,
    gestureSourceType: 'touch',
  });
  await writeNew(page, g.text!);
}

/**
 * Lets the keyboard go: the field loses its focus (not Back: in the app's WebView a Back the
 * keyboard was already leaving for goes back in the WebView's history)
 */
async function keyboardDown(page: Page, full: number) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect.poll(() => keyboardShown(), { timeout: 10_000 }).toBe(false);
  await expect.poll(async () => (await look(page)).h, { timeout: 10_000 }).toBe(full);
  // Its window gone too: a show that comes while the hide still plays can be dropped by Android.
  await expect.poll(() => keyboardDrawn(), { timeout: 10_000 }).toBe(false);
}

/**
 * + tapped, until the keyboard really shows; every frame from before the tap is recorded
 * (`recordFrames`). The emulator's Android now and then drops the show: `mInputShown=true`, but
 * the keyboard's window never gets a surface (ImeTracker: show `setFinished … STATUS_TIMEOUT`),
 * and the page never resizes; then the card is dropped and + tapped once more (LSwyUVvL, 3 of ~60
 * runs on a 1.5 GB emulator).
 * Or Android never takes the show at all (`mInputShown=false`): what has the focus is logged
 * first (`noShowSeen`, zm7bSIdc).
 */
async function tapUntilKeyboard(page: Page, stage: Stage, full: number) {
  for (let i = 0; ; i++) {
    // (From before the tap: once the title is written, the page has long resized.)
    await recordFrames(page);
    await tapNew(page, stage);
    await expect(page.getByTestId('new-task-card')).toHaveAttribute('data-floating');
    const drawn = await expect
      .poll(() => keyboardDrawn(), { timeout: 8000 })
      .toBe(true)
      .then(() => true)
      .catch(() => false);
    if (drawn) return;
    if (i > 0) throw new Error(`the keyboard didn't show twice: ${await why(page)}`);
    const asked = keyboardShown();
    console.log(`Android dropped the keyboard's show (mInputShown=${asked}), once more`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('new-task-card')).toHaveCount(0);
    await keyboardDown(page, full);
    if (!asked) {
      noShowSeen('browser');
      // (A system dialog over the browser, if that's what took the focus: closed.)
      try {
        adb('shell', 'am', 'broadcast', '-a', 'android.intent.action.CLOSE_SYSTEM_DIALOGS');
      } catch (e) {
        console.log(`couldn't close the system dialogs: ${String(e)}`);
      }
    }
    // (The card's close and the page's resize played out first: + tapped while they still
    // played opened no card twice, its title never had the focus.)
    await stage.settled();
  }
}

test.skip(!ANDROID, 'MOTION_ANDROID: an emulator with a soft keyboard');
test.setTimeout(6 * 60_000);

test('phone, real keyboard: the floating new task sits right above it', async () => {
  mkdirSync(OUT, { recursive: true });
  const { page, done } = await phonePage();
  try {
    // Never on this phone before: no place of the keyboard remembered.
    const stage = await openStage(page, 'phone-new-floating-keyboard', {
      init: () => localStorage.removeItem('ensydo:keyboard-resized-top'),
      rest: 1000,
    });
    const full = (await look(page)).h;
    const shot = (name: string) =>
      writeFileSync(
        resolve(OUT, `browser-${name}.png`),
        execFileSync('adb', ['-s', ANDROID!, 'exec-out', 'screencap', '-p'], {
          maxBuffer: 64 << 20,
        }),
      );

    // + taps: the card floats; the keyboard comes and the page resizes for it.
    await tapUntilKeyboard(page, stage, full);
    expect(keyboardShown()).toBe(true);
    await expect
      .poll(async () => (await look(page)).h, { timeout: 10_000 })
      .toBeLessThan(full - 150);
    // Then it has glided onto it: its bottom a few px above the keyboard's top (the window's
    // end now), all of it in sight.
    await expect
      .poll(
        async () => {
          const { h, bottom, top } = await look(page);
          return bottom !== null && top! >= 0 && bottom <= h && bottom > h - 32;
        },
        { timeout: 10_000 },
      )
      .toBe(true);
    await page.waitForTimeout(800);
    shot('first');
    // Where the keyboard ended, and the card on it: read once both have come to rest.
    const first = await look(page);
    const up = first.h;
    const firstFrames = await recordedFrames(page);
    const toldFirst = JSON.stringify({ full, first, firstFrames });
    expect(first.bottom!, toldFirst).toBeLessThanOrEqual(up);
    expect(first.bottom!, toldFirst).toBeGreaterThan(up - 32);

    // Added; the keyboard goes.
    await enterAdds(page);
    await keyboardDown(page, full);
    // (The added task's card landing in its row played out first, as after a dropped show: + tapped
    // while it still played opened no card.)
    await stage.settled();

    // Next time: right where the keyboard ended, before the page has resized; nothing moves
    // once it has. Every frame is judged, not one look: Brave's resize events come at its own
    // pace (one with nothing changed sent the card behind the keyboard and back, LSwyUVvL).
    await tapUntilKeyboard(page, stage, full);
    expect(keyboardShown()).toBe(true);
    await expect
      .poll(async () => (await look(page)).h, { timeout: 10_000 })
      .toBeLessThan(full - 150)
      .catch(async (e: Error) => {
        throw new Error(`next time, the page didn't resize: ${await why(page)}\n${e.message}`);
      });
    await page.waitForTimeout(800);
    shot('again');
    const again = await look(page);
    const frames = await recordedFrames(page);
    const told = `next time: ${JSON.stringify({ full, up, first, again })}, frames [ms, window, bottom] ${JSON.stringify(frames)}, the first time's ${JSON.stringify(firstFrames)}`;
    // The page resizes once, to where it did before. (Seen in the frames without the card too: on
    // a slow phone the keyboard can have resized it before the card's first frame.)
    const heights = frames.map(([, h]) => h);
    expect(
      heights.filter((h, i) => h !== heights[i - 1]),
      told,
    ).toEqual([full, up]);
    // The card is where it was the first time, in every frame, before the resize and after.
    expect(Math.abs(again.bottom! - first.bottom!), `moved; ${told}`).toBeLessThan(3);
    expect(
      frames.filter(([, , b]) => b !== null && Math.abs(b - first.bottom!) >= 3),
      `off the keyboard; ${told}`,
    ).toEqual([]);
    // Escape: it's dropped, the keyboard goes.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('new-task-card')).toHaveCount(0);
    await keyboardDown(page, full);
  } finally {
    await done();
  }
});

// The browser's own bar for it took 21 px off the page some 11 s after the network went, so the
// page above the keyboard was shorter than the time before (PHONE_ARGS, AGvzrtMO).
test('phone: the page keeps its height when the phone goes offline', async () => {
  const { page, done } = await phonePage();
  try {
    await openStage(page, 'phone-new-floating-keyboard', { rest: 1000 });
    const full = (await look(page)).h;
    await recordFrames(page);
    await network(false);
    await page.waitForTimeout(25_000);
    const heights = (await recordedFrames(page)).map(([, h]) => h);
    expect([...new Set(heights)]).toEqual([full]);
  } finally {
    try {
      await done();
    } finally {
      // (Logged only: a dead emulator's adb error mustn't replace the test's own.)
      await network(true).catch((e: unknown) => console.log(`no network again: ${String(e)}`));
    }
  }
});
