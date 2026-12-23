/**
 * What the eye sees of a card in place opening and closing on a phone, frame by frame (part of
 * `pnpm motion:check`). The probe (motion.spec.ts) reads the page on the main thread, where the
 * animations always hold; a phone draws on the compositor, and that's where the "flash" came
 * from three times (wIUz2uPa): a frame of the card empty, the shade through it.
 *
 * Full Chromium (not the headless shell), a phone's viewport, the CPU slowed down 4× and the main
 * thread blocked for 150 ms in the middle of each motion, as on a real phone (frames of
 * 100–225 ms in the frame spans). For each action:
 *
 * - **frames:** every frame the compositor sends (CDP screencast) of the card's box; fails when
 *   one frame dips or peaks against the two around it (seen: the card's area
 *   218 → 165 → 217, one frame).
 * - **layers:** no compositor layer inside the card goes while it stays open. When the parts that
 *   moved fold back into the card's layer, the phone draws the whole card again, and showed that
 *   frame before it was drawn (docs/motion.md, "Layers that end with the motion…"). Desktop
 *   Chromium draws fast enough to hide that, so this is the check that holds it.
 *
 * - **sheets** (`SHEETS`): the same two checks on a sheet whose content changes while it stays
 *   up (Move to's levels, the date sheet's panels), instead of the card under it.
 *
 * - **bar cards** (`MENUS`): the same on the phone bar's cards (Browse, Search, View, a slot's, the sections), with the
 *   layers looked for in the whole bar (its surface grows into the card).
 *
 * - **drawer:** the closed sidebar stays out of sight on every frame (a floating card's unfold moved
 *   it in and out, SP0QQXys), and + writes the new task in place unless the scenario floats it.
 *
 * Results (a strip of the frames' brightness per action) in motion-results/card-frames/.
 *
 * MOTION_ANDROID=<adb serial>: the same in the Chrome of an Android emulator (its compositor
 * draws like a phone's), through Playwright's `_android`; the device reaches MOTION_BASE_URL on
 * its own localhost (adb reverse). The release gate's `android` part (dev/android-smoke.sh). The
 * emulator draws a few frames a second, so there the layers are what tell a blank frame coming.
 * MOTION_ANDROID_PKG: another Chromium there instead of its Chrome (e.g. `com.brave.browser`, what
 * the user browses with; the image's Chrome is 133, which plays clip-paths on the main thread).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  _android,
  expect,
  test,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from './fixtures';
import { ALL_SCENARIOS, VIEWPORTS, type MotionAction } from '../src/lib/motion-lab/scenarios';
import type { Gesture } from '../src/lib/motion-lab/stage';
import { spikes } from '../src/lib/motion-lab/frame-spikes';
import { layersGone } from './card-layers';
import { perform, touchOnlyPhone } from './perform';
import { openStage, PHONE } from './stage';

const OUT = resolve('motion-results/card-frames');
const ONLY = process.env.MOTION_ONLY?.split(',');
/** The adb serial of an emulator to run it on instead of desktop Chromium */
const ANDROID = process.env.MOTION_ANDROID;

/**
 * One scenario for each way a card opens or closes on a phone: every closing (Back, a tap
 * outside, Save, reopen, open-close, close-switch), switching, a new task (added, dropped), a
 * board, Upcoming, a note, the + dragged in, dark and light.
 */
const PATHS = [
  'path-phone-one',
  'path-long-dark',
  'path-long-low-cold',
  'path-long-new',
  'phone-new',
  'phone-card-bar',
  // (phone-board and phone-fab-drag open no card here since 2c: back once they do, 0qDjyUi9.)
  'phone-upcoming-up',
  'phone-note',
  'phone-new-long-section',
  'phone-new-floating',
];
/**
 * Sheets whose content changes in them (levels, panels sliding in and out): there the sheet is
 * what's checked, not the card under it. Their parts slide on layers made only for that; when
 * those ended, Chrome folded them back into the sheet's and a phone showed it blank for a frame
 * (the date sheet's Back, aZ8gNxiF; Move to's levels, MonerayY).
 */
const SHEETS = ['phone-move', 'phone-due-panels', 'phone-routine-pages', 'phone-routine-resize'];
/**
 * The card open on a phone: a task's over its row and a new task's over the list (FloatTaskCard,
 * since 2c and L2LOsbUH), or one in place in the list (PlaceCard: a floating new task's). Only
 * PlaceCard's was once looked for in the wrong place, so every frame check of a phone's card
 * found no card and passed (D2q51B1W).
 */
const CARD =
  ':is([data-place-card][data-phone], [data-float-card]:not([data-side-of-card])):not([data-leaving], [data-closing])';
const SHEET = '[data-sheet]';
/**
 * The phone bar's cards (Browse, Search, View, a slot's, the sections): the menu shown in the bar's grown surface. Its
 * layers are looked for in the whole bar, what the card's grow and shrink moves (the surface, its
 * fill and shadow, the card's items, the bar's buttons dimming): those layers went as Places
 * finished opening, and a phone showed one frame of the card with its fill gone above a
 * line, the list through it (Iy2s83ov).
 */
const MENUS = ['phone-menus'];
const MENU = '[data-testid^=nav-menu-]';
const BAR = '[data-testid=nav-bar]';
/** Steps of a scenario left out here */
const NOT_HERE: Record<string, number[]> = {};
/**
 * Where + can't write the new task in place, and its card floats over the page (a scenario, or
 * one step of it): Inbox, and since HsQVRTru (the list scrolls there only
 * once the task is added) a first + from a list's top whose end is out of sight. Once added, the
 * list is at its new row, so the next + writes in place.
 */
const FLOATS = ['phone-new-floating', 'phone-new/01-new', 'phone-new-long-section/01-new'];

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Diagnostics only: what input the page got, and what the screen held after a step */
const PROBE_ON = `(() => {
  const w = window; w.probeLog = [];
  const what = (t) => { const e = t && t.closest ? t.closest('[data-testid]') : null; return e ? e.getAttribute('data-testid') : (t && t.tagName) || '?'; };
  for (const t of ['touchstart','touchend','touchcancel','pointerdown','pointerup','pointercancel','click','contextmenu'])
    addEventListener(t, (e) => { const p = e.touches ? (e.changedTouches[0] || {}) : e; w.probeLog.push(t + '@' + Math.round(e.timeStamp) + '/' + Math.round(performance.now()) + ' ' + Math.round(p.clientX) + ',' + Math.round(p.clientY) + ' ' + what(e.target)); }, { capture: true, passive: true });
  let lastScroll = 0; addEventListener('scroll', (e) => { const n = Math.round(performance.now()); if (n - lastScroll < 60) return; lastScroll = n; w.probeLog.push('scroll ' + Math.round(e.target.scrollTop ?? -1) + ' inner ' + innerHeight + '@' + n + (window.probeStack ? '' : '')); }, { capture: true, passive: true });
  addEventListener('resize', () => w.probeLog.push('resize ' + innerHeight + '@' + Math.round(performance.now())));
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) { if (n.nodeType !== 1) continue; for (const e of [n, ...n.querySelectorAll('[data-testid=hold-task],[data-testid=batch-bar],[data-float-card],[data-sheet]')]) if (e.matches('[data-testid=hold-task],[data-testid=batch-bar],[data-float-card],[data-sheet]')) w.probeLog.push('+' + (e.getAttribute('data-testid') || (e.hasAttribute('data-sheet') ? 'sheet' : 'card')) + '@' + Math.round(performance.now())); } }).observe(document.body, { childList: true, subtree: true });
})()`;
const PROBE_READ = `(() => {
  const w = window; const log = w.probeLog.join(' | '); w.probeLog = [];
  const q = (s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length);
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); };
  const rows = q('main [data-testid=task]');
  const sc = rows[0] && (() => { let e = rows[0]; while (e && !(e.scrollHeight > e.clientHeight + 4 && getComputedStyle(e).overflowY !== 'visible')) e = e.parentElement; return e; })();
  return JSON.stringify({ log, inner: [innerWidth, innerHeight], cards: q('[data-float-card]').map(box), hold: q('[data-testid=hold-task]').length, batch: q('[data-testid=batch-bar]').length, sheets: q('[data-sheet]').length, html: { ...document.documentElement.dataset }, scroll: sc ? [Math.round(sc.scrollTop), sc.scrollHeight, sc.clientHeight] : null, secs: q('main h2, main h3').map((h) => h.textContent.trim().slice(0, 12) + '@' + Math.round(h.getBoundingClientRect().top)), kb: localStorage.getItem('ensydo:keyboard-resized-top'), rows: rows.length, first: box(rows[0]), last: box(rows.at(-1)), mark: box(document.querySelector('[data-new-task-mark]')) });
})()`;

test.use({ channel: 'chromium' });

for (const id of [...PATHS, ...SHEETS, ...MENUS]) {
  const scenario = ALL_SCENARIOS.find((s) => s.id === id);
  if (!scenario || (ONLY && !ONLY.includes(id))) continue;
  /** What's watched: the card, or the sheet over it */
  const root = SHEETS.includes(id) ? SHEET : MENUS.includes(id) ? MENU : CARD;
  test(`frames ${id}`, async ({ browser }) => {
    test.setTimeout(6 * 60_000);
    const errors: string[] = [];
    const { done, page, stage } = await onPhone(browser, async (page) => {
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript(() => {
        const w = window as unknown as { startLog: string[] };
        w.startLog = [];
        const say = (x: string) => {
          if (w.startLog.length < 60) w.startLog.push(`@${Math.round(performance.now())} ${x} inner ${innerHeight} vv ${Math.round(visualViewport?.height ?? 0)}`);
        };
        const who = () => (new Error().stack ?? '').split('\n').slice(3, 7).map((l) => l.trim().replace(/https?:\/\/[^/]+/, '').slice(0, 90)).join(' < ');
        const into = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = function (a) {
          const l = this.closest('.overflow-y-auto');
          const st = () => `row ${Math.round(this.getBoundingClientRect().top)} top ${Math.round(l?.scrollTop ?? -1)} of ${l?.scrollHeight}/${l?.clientHeight}`;
          const b = st();
          into.call(this, a);
          say(`into ${JSON.stringify(a)} ${b} -> ${st()} by ${who()}`);
        };
        for (const k of ['scrollTo', 'scrollBy'] as const) {
          const o = Element.prototype[k] as (...a: unknown[]) => void;
          (Element.prototype as unknown as Record<string, unknown>)[k] = function (this: Element, ...a: unknown[]) {
            say(`${k} ${JSON.stringify(a)} by ${who()}`);
            return o.apply(this, a);
          };
        }
        const d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
        Object.defineProperty(Element.prototype, 'scrollTop', {
          ...d,
          set(this: Element, v: number) {
            say(`scrollTop = ${v} by ${who()}`);
            d.set!.call(this, v);
          },
        });
        addEventListener('scroll', (e) => say(`scroll ${Math.round((e.target as Element).scrollTop ?? -1)} of ${(e.target as Element).scrollHeight}`), { capture: true, passive: true });
        addEventListener('resize', () => say('resize'));
        addEventListener('focusin', (e) => say(`focus ${(e.target as Element).tagName}`), { capture: true });
      });
      // (Touch only, as a phone: without it the page took the first pointer for a mouse, and +
      // dragged into the list opened no card.)
      return openStage(page, id, {
        rest: 0,
        setup: true,
        ...(ANDROID ? {} : { init: touchOnlyPhone }),
      });
    });
    console.log(`PROBE ${id} START ${await page.evaluate(() => JSON.stringify((window as unknown as { startLog: string[] }).startLog))}`);
    await page.evaluate(PROBE_ON);
    console.log(`PROBE ${id} 00-start ${String(await page.evaluate(PROBE_READ))}`);
    const cdp = await stage.cdp();
    await cdp.send('DOM.enable');
    await cdp.send('LayerTree.enable');
    // Decodes the frames: a page as wide as the stage (brightness() scales by its width), in a
    // context of its own: a blank page in the phone's (isMobile) is 980 px wide, so every box was
    // read shrunk to 40 % near the top left, the header, not the card (MonerayY).
    const width = await page.evaluate(() => innerWidth);
    const decoderContext = await browser.newContext({
      viewport: { width, height: VIEWPORTS.phone.height },
    });
    const decoder = await decoderContext.newPage();
    const dir = join(OUT, id);
    mkdirSync(dir, { recursive: true });
    const found: string[] = [];
    /** Actions whose card (or sheet) was found and its frames checked */
    let measured = 0;
    /** Steps the stage couldn't do then (no row to tap, nothing for Back to close) */
    const skipped: string[] = [];
    for (const [i, action] of scenario.sequence.entries()) {
      if (NOT_HERE[id]?.includes(i)) continue;
      const gesture = await stage.gesture(action);
      const name = `${String(i + 1).padStart(2, '0')}-${action}`;
      if (!gesture) {
        skipped.push(name);
        continue;
      }
      const before = await boxOf(page, root);
      const rec = await record(page, cdp, gesture);
      const after = await boxOf(page, root);
      console.log(`PROBE ${id} ${name} gesture=${JSON.stringify(gesture)} ${await page.evaluate(PROBE_READ)}`);
      for (const m of rec.missed) skipped.push(`${name} (its ${m})`);
      // A sheet coming or going isn't a change in it: the shade darkens as it rises.
      const box = root === SHEET ? before && after : (after ?? before);
      if (box) {
        measured++;
        const lumas = await brightness(decoder, rec.frames, box);
        writeFileSync(join(dir, `${name}.json`), JSON.stringify({ box, lumas }));
        const sorted = rec.frames.toSorted((a, b) => a.t - b.t);
        for (const s of spikes(lumas)) {
          found.push(
            `${name}: frame ${s.i} of ${lumas.length} (${s.t} ms) ${s.from} → ${s.at} → ${s.to} (ms:brightness ${s.around})`,
          );
          // The frame and the two around it, to look at.
          for (const k of [s.i - 1, s.i, s.i + 1])
            writeFileSync(
              join(dir, `${name}-frame-${k}.png`),
              Buffer.from(sorted[k]!.data, 'base64'),
            );
        }
      }
      if (rec.drawer > 0.5)
        found.push(`${name}: the closed sidebar came ${Math.round(rec.drawer)} px into the screen`);
      if (action === 'new') {
        const floats = await page.evaluate(
          () =>
            !document.querySelector('main :is([data-testid=new-task-card], [data-new-task-mark])'),
        );
        if (floats !== (FLOATS.includes(id) || FLOATS.includes(`${id}/${name}`)))
          found.push(
            `${name}: the new task's card ${floats ? 'floats over the page' : 'is in place'}`,
          );
      }
      if (after)
        for (const l of await layersGone(cdp, rec.layers, MENUS.includes(id) ? BAR : root))
          found.push(
            `${name}: the ${root === CARD ? 'card' : root === MENU ? 'bar' : 'sheet'}'s layer of ${l} went as its motion ended`,
          );
      await settle(page, action);
    }
    await decoderContext.close();
    await done();
    expect(errors, 'errors on the page').toEqual([]);
    // (A card that's no longer what CARD finds: nothing checked, and it passed, D2q51B1W.)
    expect(
      measured,
      `${id}: no ${root === CARD ? 'card' : root === MENU ? 'bar card' : 'sheet'} found on any action`,
    ).toBeGreaterThan(0);
    // Every step played: a path that only partly played passed without checking the rest
    // (path-phone-one's open-close went Back before its card had an entry, so it only opened and
    // the open after it had no row to tap, fl41i2A0).
    expect(found, `${id}: card frames (motion-results/card-frames/${id})`).toEqual([]);
    expect(skipped, `${id}: steps that couldn't be done`).toEqual([]);
  });
}

/** A phone's browser context: desktop Chromium as a phone, or the emulator's Chrome */
async function phone(
  browser: Browser,
): Promise<{ context: BrowserContext; done: () => Promise<void> }> {
  if (!ANDROID) {
    const context = await browser.newContext(PHONE);
    return { context, done: () => context.close() };
  }
  // (ANDROID_ADB_SERVER_PORT: an adb server of its own, as dev/android-smoke.sh's on a shared box.)
  const adbPort = Number(process.env.ANDROID_ADB_SERVER_PORT) || undefined;
  // (Looked for until it's there: launched again after its browser closed, adb didn't list the
  // emulator yet, release 0.623.0, w7KCMvKf.)
  let found: Awaited<ReturnType<typeof _android.devices>>[number] | undefined;
  for (const until = Date.now() + 30_000; !found && Date.now() < until;) {
    found = (await _android.devices({ port: adbPort })).find((d) => d.serial() === ANDROID);
    if (!found) await new Promise((r) => setTimeout(r, 1000));
  }
  if (!found) throw new Error(`no Android device ${ANDROID} (adb devices)`);
  const device = found;
  // The phone's way to the app, set again for each test (MOTION_ANDROID_REVERSE=<port>): in run
  // 3909 it went 10 s into a shard's first test, and the four after it found no app.
  const port = process.env.MOTION_ANDROID_REVERSE;
  if (port)
    execFileSync('adb', ['-s', ANDROID, 'reverse', `tcp:${port}`, `tcp:${port}`], {
      timeout: 20_000,
    });
  const context = await device.launchBrowser({
    hasTouch: true,
    isMobile: true,
    ...(process.env.MOTION_ANDROID_PKG ? { pkg: process.env.MOTION_ANDROID_PKG } : {}),
  });
  return {
    context,
    done: async () => {
      await context.close();
      await device.close();
    },
  };
}

/**
 * A phone's context with the stage open in a page of it. On the emulator the browser can close
 * itself while it starts (nrAz3rgy, in a release run: Brave restarted from its crash recovery a
 * shard's first goto after the snapshot boot, "Target page, context or browser has been closed"):
 * launched once more then, as the gate would do on a fresh emulator.
 */
async function onPhone<T>(
  browser: Browser,
  open: (page: Page) => Promise<T>,
): Promise<{ context: BrowserContext; done: () => Promise<void>; page: Page; stage: T }> {
  for (let attempt = 1; ; attempt++) {
    const { context, done } = await phone(browser);
    try {
      const page = await context.newPage();
      return { context, done, page, stage: await open(page) };
    } catch (err) {
      const closed = /has been closed/.test(String(err));
      if (!ANDROID || !closed || attempt > 1) throw err;
      console.log(`card-frames: the browser closed while the stage loaded, launching it again`);
      await done().catch(() => {});
    }
  }
}

/** The card open in place (or a new task's), or the sheet over it: where it is now */
async function boxOf(page: Page, root: string): Promise<Box | null> {
  return page.evaluate((root) => {
    const r = document.querySelector<HTMLElement>(root)?.getBoundingClientRect();
    // (Inside its edges: its round corners and shadow aren't what's checked.)
    return r && r.height > 40
      ? {
          x: r.x + 12,
          y: Math.max(0, r.y) + 12,
          w: r.width - 24,
          h: Math.min(r.height, innerHeight - r.y) - 24,
        }
      : null;
  }, root);
}

interface Frame {
  t: number;
  data: string;
}

/** Does the gesture and records the frames the compositor sends and the layer trees, until it's quiet */
async function record(page: Page, cdp: CDPSession, gesture: Gesture) {
  const frames: Frame[] = [];
  const layers: { backendNodeId?: number; layerId: string }[][] = [];
  const onFrame = (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
    frames.push({ t: (f.metadata.timestamp ?? 0) * 1000, data: f.data });
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  };
  const onLayers = (e: { layers?: { backendNodeId?: number; layerId: string }[] }) =>
    layers.push(e.layers ?? []);
  cdp.on('Page.screencastFrame', onFrame);
  cdp.on('LayerTree.layerTreeDidChange', onLayers);
  await cdp.send('Page.startScreencast', {
    format: 'png',
    everyNthFrame: 1,
    maxWidth: VIEWPORTS.phone.width,
    maxHeight: VIEWPORTS.phone.height,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  // The main thread held up for 150 ms a little into the motion, as a busy phone's is.
  await page.evaluate(() =>
    setTimeout(() => {
      const until = performance.now() + 150;
      while (performance.now() < until);
    }, 80),
  );
  // How far the closed drawer's right edge comes into the screen, on every frame.
  await page.evaluate(() => {
    const w = window as { drawerIn?: number; drawerWatch?: boolean };
    w.drawerIn = 0;
    w.drawerWatch = true;
    requestAnimationFrame(function frame() {
      const el = document.querySelector('[data-slot=sidebar][data-mobile][data-drawer=closed]');
      if (el) w.drawerIn = Math.max(w.drawerIn!, el.getBoundingClientRect().right);
      if (w.drawerWatch) requestAnimationFrame(frame);
    });
  });
  const missed = await perform(page, gesture, true);
  await page.waitForTimeout(2500);
  const drawer = await page.evaluate(() => {
    const w = window as { drawerIn?: number; drawerWatch?: boolean };
    w.drawerWatch = false;
    return w.drawerIn ?? 0;
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await cdp.send('Page.stopScreencast');
  cdp.off('Page.screencastFrame', onFrame);
  cdp.off('LayerTree.layerTreeDidChange', onLayers);
  return { frames, layers, drawer, missed };
}

/**
 * Each frame's mean brightness (0–255) inside the box, with its time from the first, in the order
 * they were drawn (the emulator's screencast sends some out of it: 542, 468, 570 ms, which read as
 * a frame standing out, t77mdMut)
 */
async function brightness(decoder: Page, frames: Frame[], box: Box) {
  const t0 = Math.min(...frames.map((f) => f.t));
  const out: { t: number; l: number }[] = [];
  for (const f of frames.toSorted((a, b) => a.t - b.t)) {
    const l = await decoder.evaluate(
      async ([data, b]) => {
        const img = await createImageBitmap(
          await (await fetch(`data:image/png;base64,${data}`)).blob(),
        );
        const canvas = new OffscreenCanvas(img.width, img.height);
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        const s = img.width / innerWidth;
        const w = Math.max(1, Math.round(b.w * s));
        const h = Math.max(1, Math.round(Math.min(b.h, img.height / s - b.y) * s));
        const px = ctx.getImageData(Math.round(b.x * s), Math.round(b.y * s), w, h).data;
        let sum = 0;
        for (let k = 0; k < px.length; k += 4)
          sum += px[k]! * 0.299 + px[k + 1]! * 0.587 + px[k + 2]! * 0.114;
        return sum / (px.length / 4);
      },
      [f.data, box] as const,
    );
    out.push({ t: Math.round(f.t - t0), l: Math.round(l * 10) / 10 });
  }
  return out;
}

/** Waits until what the action started is over, as motion.spec.ts's next action would */
async function settle(page: Page, action: MotionAction) {
  await page.evaluate(() => window.motionStage!.settled());
  if (action === 'new' || action === 'open') await page.waitForTimeout(200);
}
