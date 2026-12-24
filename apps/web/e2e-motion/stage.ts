/**
 * What every motion spec does to get the motion lab's stage up and drive it: the real app on demo
 * data (src/lib/motion-lab/stage.ts), no API server. A spec is then only what it checks:
 *
 * ```ts
 * test.use(PHONE);
 * test('…', async ({ page }) => {
 *   const stage = await openStage(page, 'phone-card-bar');
 *   await stage.act('open');
 *   const seen = await stage.watch(() => document.querySelector('[data-closing]') !== null);
 *   …
 *   expect((await seen()).some(Boolean)).toBe(false);
 * });
 * ```
 */
import { test, watchHotPaths, type CDPSession, type Page } from './fixtures';
import { ALL_SCENARIOS, VIEWPORTS, type MotionAction } from '../src/lib/motion-lab/scenarios';
import type { Recording } from '../src/lib/motion-lab/probe';
import type { Gesture } from '../src/lib/motion-lab/stage';
import type { StageConfig } from '../src/lib/motion-lab/stage-env';
import { perform } from './perform';

/** A phone's browser context (`test.use(PHONE)`, `browser.newContext(PHONE)`) */
export const PHONE = {
  viewport: VIEWPORTS.phone,
  // (A phone's screen is as wide as its page: what's sized by it before it's laid out, gKHkGl2Q.)
  screen: VIEWPORTS.phone,
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
};

/** A desktop's */
export const DESKTOP = { viewport: VIEWPORTS.desktop };

export interface StageOptions extends Omit<StageConfig, 'scenario'> {
  /**
   * Runs in the page before the app starts (an init script, so self-contained), e.g. to wrap
   * `Element.prototype.animate`. `arg` is passed to it.
   */
  init?: (arg: never) => void;
  arg?: unknown;
  /** How long to let the stage rest once it's ready, in ms (300: its first frames are drawn) */
  rest?: number;
  /** Does the scenario's `setup` actions first, as motion.spec.ts does */
  setup?: boolean;
}

export type Stage = Awaited<ReturnType<typeof openStage>>;

/** Opens `scenario` on the stage in `page` and waits for it to be ready (and its setup done). */
export async function openStage(page: Page, scenario: string, options: StageOptions = {}) {
  const { init, arg, rest = 300, setup = false, ...config } = options;
  // The dev service worker reports its own errors; there's no API behind the stage.
  await page.route('**/api/**', (r) => r.fulfill({ status: 204 }));
  // (Its reports fail the test: fixtures.ts)
  watchHotPaths(page);
  await page.addInitScript(
    (config) => {
      window.name = 'motion-stage';
      window.motionLabConfig = config;
      // The motion runtime's self-checks (report only; motion.spec collects them per scenario).
      (window as unknown as { __motionChecks: string }).__motionChecks = 'report';
      // The hot-path guard (lib/hot-path.ts): builders of the whole account in a tap's first frame.
      (window as unknown as { __hotPath: string }).__hotPath = 'report';
    },
    { speed: 1, theme: 'light' as const, ...config, scenario },
  );
  if (init) await page.addInitScript(init, arg as never);
  // (Absolute: an Android device's context has no baseURL, card-frames.spec.ts.)
  await page.goto(new URL('/?motion-stage', test.info().project.use.baseURL).href);
  await page.waitForFunction(() => !!window.motionStage, null, { timeout: 60_000 });
  await page.evaluate(() => window.motionStage!.ready);
  // Touch where the context has it (a phone): taps, not clicks.
  const phone = await page.evaluate(() => navigator.maxTouchPoints > 0);
  let cdp: CDPSession | undefined;
  const session = async () => (cdp ??= await page.context().newCDPSession(page));
  if (rest) {
    await page.waitForTimeout(rest);
    // Search's warm-up done too: a 20 000-task account's first pass outlasted the rest on a busy
    // runner and its pieces ran in the measured check (scale phone-check, fQ0FOJLl).
    await page.waitForFunction(() => !window.motionStage!.searchWarming(), null, {
      timeout: 60_000,
    });
  }

  const stage = {
    page,
    phone,
    /** How `action` is done on the screen now (where to tap, which key), or null if it can't be */
    gesture: async (action: MotionAction) => {
      // Back only once what opened has its entry (as e2e's `afterBack`, helpers.ts): a new task's
      // card pushes its own a frame after it shows (`data-pushing`, back.svelte.ts). Asked before
      // that, there was no entry to go Back to: close-back was skipped, the card stayed open and
      // the next + was under it (motion-cost phone-new on CI, VZbYkqFI).
      if (action === 'close-back')
        await page.waitForFunction(
          () =>
            !document.querySelector(
              'html[data-backing], html[data-linking], html[data-stepping], html[data-writing], html[data-pushing]',
            ),
          null,
          { polling: 'raf', timeout: 10_000 },
        );
      // And an open card's: a slow phone wrote it after its motion was over (as `then`'s `until:
      // 'entry'`, fl41i2A0; card-frames phone-note skipped its Back, on the emulator). A card that
      // never gets one is still a step that can't be done: `gesture` says so.
      if (action === 'close-back')
        await page
          .waitForFunction(
            () =>
              !document.querySelector(
                '[data-place-card][data-phone], [data-float-card], [data-testid=new-task-card]',
              ) || window.motionStage!.entered(),
            null,
            { polling: 'raf', timeout: 10_000 },
          )
          .catch(() => {});
      return page.evaluate(
        (a) => window.motionStage!.gesture(a),
        action,
      ) as Promise<Gesture | null>;
    },
    /** Does `action` with real input (mouse, touch, keys, Back) */
    async act(action: MotionAction) {
      const g = await stage.gesture(action);
      if (!g) throw new Error(`${scenario}: nothing to ${action} on`);
      await perform(page, g, phone);
    },
    /**
     * Does `action` with real input, recorded frame by frame by the probe (probe.ts); null if
     * there's nothing to do it on
     */
    async record(action: MotionAction): Promise<Recording | null> {
      const g = await stage.gesture(action);
      if (!g) return null;
      await page.evaluate((a) => window.motionStage!.probe.start(a), action);
      await perform(page, g, phone);
      return page.evaluate(() => window.motionStage!.probe.stop());
    },
    /** Does `action` through the stage's own code (no input), and waits for it to settle */
    async run(action: MotionAction) {
      await page.evaluate((a) => window.motionStage!.act(a), action);
      await stage.settled();
    },
    /** Until every animation on the stage has ended */
    settled: () => page.evaluate(() => window.motionStage!.settled()),
    /** The CDP session of the page (one, made on first use) */
    cdp: session,
    /** The CPU slowed down `rate` times, like a phone's (1: back to normal) */
    cpu: async (rate: number) => (await session()).send('Emulation.setCPUThrottlingRate', { rate }),
    /**
     * Reads `look` on every frame from now on (in the page: self-contained), until the function
     * this returns is called; that one returns every frame's value.
     */
    async watch<T>(look: () => T): Promise<() => Promise<T[]>> {
      const fn = await page.evaluateHandle(`(${look.toString()})`);
      const handle = await page.evaluateHandle((fn) => {
        const w = { seen: [] as unknown[], on: true };
        requestAnimationFrame(function frame() {
          if (!w.on) return;
          w.seen.push((fn as () => unknown)());
          requestAnimationFrame(frame);
        });
        return w;
      }, fn);
      return async () => {
        const seen = await handle.evaluate((w) => {
          w.on = false;
          return w.seen;
        });
        await handle.dispose();
        await fn.dispose();
        return seen as T[];
      };
    },
    /** A finger on the screen, moved by CDP touch events (a step a frame, as a real one) */
    finger: async () => touch(await session(), page),
  };
  if (setup)
    for (const action of ALL_SCENARIOS.find((s) => s.id === scenario)?.setup ?? [])
      await stage.run(action);
  return stage;
}

/** A finger dragged by CDP touch events, each move followed by a frame */
function touch(cdp: CDPSession, page: Page) {
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  return {
    down: (x: number, y: number) => send('touchStart', x, y),
    /** Moves it to x, y and waits for the next frame */
    async move(x: number, y: number) {
      await send('touchMove', x, y);
      await page.evaluate(() => new Promise(requestAnimationFrame));
    },
    up: () => send('touchEnd'),
  };
}
