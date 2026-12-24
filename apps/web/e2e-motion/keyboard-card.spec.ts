/**
 * The phone's floating new task's card with the real on-screen keyboard (AdUlO6IO): it sits right
 * above the keyboard, the first time once the page has resized for it, the next time at once
 * (where the keyboard ended before) without moving when it's up. The motion itself is the motion
 * lab's `phone-new-floating-keyboard` (a simulated keyboard, every frame judged); this is what the
 * simulation can't tell: that the keyboard really comes, really resizes the page, and where.
 *
 * Only on an Android emulator (MOTION_ANDROID=<adb serial>, its AVD with `hw.keyboard = no`, so
 * the soft keyboard shows): in its Brave (MOTION_ANDROID_PKG, as the release gate's `android`
 * part plays it, dev/android-smoke.sh), or in the app's own WebView (MOTION_ANDROID_WEBVIEW=<the
 * app's package>, a debug APK: release builds can't be inspected), which resizes itself natively.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { _android, expect, test, type AndroidDevice, type Page } from './fixtures';
import { openStage, type Stage } from './stage';
import { fabAt, writeNew } from './perform';

const ANDROID = process.env.MOTION_ANDROID;
const WEBVIEW = process.env.MOTION_ANDROID_WEBVIEW;
const OUT = resolve('motion-results/keyboard-card');

const adb = (...args: string[]) =>
  execFileSync('adb', ['-s', ANDROID!, ...args], { timeout: 20_000, encoding: 'utf8' });
/** The soft keyboard is meant to show (Android's own word for it, not the page's guess) */
const keyboardShown = () => /mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'));
/** The keyboard's window is on screen (has a surface): what `mInputShown` alone doesn't say */
const keyboardDrawn = () =>
  /mHasSurface=true/.test(adb('shell', 'dumpsys', 'window', 'InputMethod'));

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

/** The page on the phone: the browser's, or the app's WebView */
async function phonePage(): Promise<{ page: Page; done: () => Promise<void> }> {
  const port = Number(process.env.ANDROID_ADB_SERVER_PORT) || undefined;
  const device = (await _android.devices({ port })).find((d) => d.serial() === ANDROID);
  if (!device) throw new Error(`no Android device ${ANDROID} (adb devices)`);
  const reverse = process.env.MOTION_ANDROID_REVERSE;
  if (reverse) adb('reverse', `tcp:${reverse}`, `tcp:${reverse}`);
  if (WEBVIEW) return inWebView(device, WEBVIEW);
  const pkg = process.env.MOTION_ANDROID_PKG;
  const launch = () =>
    device.launchBrowser({ hasTouch: true, isMobile: true, ...(pkg ? { pkg } : {}) });
  // Again once, the browser stopped: its start on a busy emulator failed now and then
  // (`launchBrowser: FAIL`, and fine on the next try; bX2Xckz4).
  const context = await launch().catch(async (e: unknown) => {
    console.log(`launchBrowser failed, once more: ${String(e)}`);
    adb('shell', 'am', 'force-stop', pkg ?? 'com.android.chrome');
    return launch();
  });
  const page = context.pages()[0] ?? (await context.newPage());
  return {
    page,
    done: async () => {
      await context.close();
      await device.close();
    },
  };
}

/** The app started afresh, its WebView's page */
async function inWebView(device: AndroidDevice, pkg: string) {
  await device.shell(`am force-stop ${pkg}`);
  await device.shell(`monkey -p ${pkg} -c android.intent.category.LAUNCHER 1`);
  const view = await device.webView({ pkg }, { timeout: 60_000 });
  const page = await view.page();
  return {
    page,
    done: async () => {
      await device.shell(`am force-stop ${pkg}`);
      await device.close();
    },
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

/**
 * Records every frame's window height and card bottom (rounded CSS px) from now on, until
 * `recordedFrames`; frames without the card are left out.
 */
const recordFrames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { kbFrames_: number[][]; kbStop_?: boolean };
    w.kbFrames_ = [];
    w.kbStop_ = false;
    const t0 = performance.now();
    const loop = () => {
      const r = document.querySelector('[data-testid=new-task-card]')?.getBoundingClientRect();
      if (r)
        w.kbFrames_.push([Math.round(performance.now() - t0), innerHeight, Math.round(r.bottom)]);
      if (!w.kbStop_) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });

/** The frames `recordFrames` saw: [ms since it started, window height, card bottom] */
const recordedFrames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { kbFrames_: number[][]; kbStop_?: boolean };
    w.kbStop_ = true;
    return w.kbFrames_ as [number, number, number][];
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

/**
 * Enter in the new task's title: adds it, and the card goes. Now and then it stays on the emulator
 * (Et2q7WQj): then the message says which keys the page got, as what, and where the focus was.
 */
async function enterAdds(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { kbKeys_: string[] };
    w.kbKeys_ = [];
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
      throw new Error(
        `the card stayed after Enter: before ${before}, now ${await why(page)}, the page got ${JSON.stringify(keys)}, the card ${JSON.stringify(card)}\n${e.message}`,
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
 * + tapped (`after` runs right after each tap), until the keyboard really shows. The emulator's
 * Android now and then drops the show: `mInputShown=true`, but the keyboard's window never gets
 * a surface (ImeTracker: show `setFinished … STATUS_TIMEOUT`), and the page never resizes; then
 * the card is dropped and + tapped once more (LSwyUVvL, 3 of ~60 runs on a 1.5 GB emulator).
 * Or Android never takes the show at all (`mInputShown=false`): what has the focus is logged
 * first (`noShowSeen`, zm7bSIdc).
 */
async function tapUntilKeyboard(
  page: Page,
  stage: Stage,
  full: number,
  after: () => Promise<void>,
) {
  for (let i = 0; ; i++) {
    await tapNew(page, stage);
    await expect(page.getByTestId('new-task-card')).toHaveAttribute('data-floating');
    await after();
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
      noShowSeen(WEBVIEW ? 'webview' : 'browser');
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
        resolve(OUT, `${WEBVIEW ? 'webview' : 'browser'}-${name}.png`),
        execFileSync('adb', ['-s', ANDROID!, 'exec-out', 'screencap', '-p'], {
          maxBuffer: 64 << 20,
        }),
      );

    // + taps: the card floats; the keyboard comes and the page resizes for it.
    await tapUntilKeyboard(page, stage, full, async () => {});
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
    const up = (await look(page)).h;
    await page.waitForTimeout(800);
    shot('first');
    const first = await look(page);
    expect(first.bottom!).toBeLessThanOrEqual(up);
    expect(first.bottom!).toBeGreaterThan(up - 32);

    // Added; the keyboard goes.
    await enterAdds(page);
    await keyboardDown(page, full);
    // (The added task's card landing in its row played out first, as after a dropped show: + tapped
    // while it still played opened no card.)
    await stage.settled();

    // Next time: right where the keyboard ended, before the page has resized; nothing moves
    // once it has. Every frame is judged, not one look: Brave's resize events come at its own
    // pace (one with nothing changed sent the card behind the keyboard and back, LSwyUVvL).
    let early!: Awaited<ReturnType<typeof look>>;
    await tapUntilKeyboard(page, stage, full, async () => {
      await recordFrames(page);
      early = await look(page);
      const told = `next time, before the resize: ${JSON.stringify({ up, full, early })}`;
      expect(early.bottom!, told).toBeLessThanOrEqual(up);
      expect(early.bottom!, told).toBeGreaterThan(up - 32);
    });
    expect(keyboardShown()).toBe(true);
    await expect
      .poll(async () => (await look(page)).h, { timeout: 10_000 })
      .toBe(up)
      .catch(async (e: Error) => {
        throw new Error(`next time, the page didn't resize: ${await why(page)}\n${e.message}`);
      });
    await page.waitForTimeout(800);
    shot('again');
    const again = await look(page);
    const frames = await recordedFrames(page);
    expect(
      Math.abs(again.bottom! - early.bottom!),
      `next time, moved: ${JSON.stringify({ up, early, again, frames })}`,
    ).toBeLessThan(3);
    const off = frames.filter(([, , b]) => b > up + 1 || b <= up - 32);
    expect(
      off,
      `next time, frames [ms, window, bottom] off the keyboard: ${JSON.stringify(frames)}`,
    ).toEqual([]);
    // Escape: it's dropped, the keyboard goes.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('new-task-card')).toHaveCount(0);
    await keyboardDown(page, full);
  } finally {
    await done();
  }
});
