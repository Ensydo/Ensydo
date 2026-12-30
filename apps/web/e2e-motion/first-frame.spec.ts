/**
 * Part of `pnpm motion:check` (y8zXnYox): what an interaction costs before its motion's first
 * frame, held to a budget. A real phone did all of a tap's work before its card moved (300–1500
 * ms at 4× CPU on long tasks and big lists, EgLKdD4K): every element restyled or built there is a
 * frame it waits for.
 *
 * Each case plays its scenario's sequence up to its action and does that one with real input at 4×
 * CPU under a Chrome trace (first-frame.ts): from the input to the end of the frame its motion
 * begins in, the elements restyled and the elements built, and that it begins in the first frame
 * (or by `frames`). Counted, not timed, so a loaded runner gives the same restyles and builds (the
 * frame a Back begins in moves with the runner).
 *
 * A new interaction to guard: a line in `BUDGETS` (the scenario's id, the action, its counts as
 * measured, rounded up by about a tenth; `why` says what it is). Over budget: find what it
 * restyles or builds with the survey below (FIRST_FRAME_WHY=1 names the read that forced each
 * restyle); lower a budget when a change brings its interaction down.
 *
 * MOTION_FIRST_FRAME=1: a survey instead, of any scenarios (MOTION_ONLY=<ids|all>), every action's
 * counts in the log (FIRST_FRAME_ACTIONS=n: only the first n of each), nothing checked.
 * FIRST_FRAME_TASKS=n: with that many more tasks in other lists (StageConfig `bulk`; the first size only).
 *
 * MOTION_TAP_FIRST=1: the tap-first survey (vqIA5OV6): every interaction in `TAP_FIRST`, on an
 * account of 300 and of 20,000 tasks (FIRST_FRAME_TASKS=300,20000), with our script's ms from the
 * input to the first frame and the functions it spent them in (CPU profile); the lines in the log,
 * all of it as JSON, `tap-first-<scenario>-<size>.json` in the directory FIRST_FRAME_OUT (default: each test's output directory). Report
 * only, nothing checked. Names need a build without minifying: `MINIFY=0 pnpm build`, then
 * MOTION_BASE_URL on its preview.
 */
import type { Page } from '@playwright/test';
import { expect, test, type Browser } from './fixtures';
import { ALL_SCENARIOS, VIEWPORTS, type MotionAction } from '../src/lib/motion-lab/scenarios';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { firstFrame, firstFrameLine, type FirstFrame } from './first-frame';
import { openStage, PHONE } from './stage';
import { scaleVerdict } from '../src/lib/motion-lab/scale-verdict';

const SURVEY = !!process.env.MOTION_FIRST_FRAME;
const TAP_SURVEY = !!process.env.MOTION_TAP_FIRST;
/** More tasks in other lists for the surveys (one size each run of a scenario) */
const SIZES = (process.env.FIRST_FRAME_TASKS ?? (TAP_SURVEY ? '300,20000' : '0'))
  .split(',')
  .map(Number);
const WHY = !!process.env.FIRST_FRAME_WHY;
const ONLY = process.env.MOTION_ONLY;
const CPU = 4;
const ACTIONS = Number(process.env.FIRST_FRAME_ACTIONS ?? Infinity);
/** The open task's card (FloatTaskCard) */
const CARD = '[data-float-card]';
/** A habit's details on a phone (HabitLayer's BottomSheet) */
const HABIT_SHEET = '[data-testid=habit-sheet]';

interface Budget {
  scenario: string;
  /** Its first time in the scenario's sequence (the ones before are played, not counted) */
  action: MotionAction;
  /** Elements restyled, at most (each time counted: one restyled twice is two) */
  restyled: number;
  /** Elements built, at most */
  built: number;
  /** The frame its motion begins in, at the latest (1: the first after the input) */
  frames?: number;
  /** Its motion animates this or what's in it (a selector; default: the open task's card) */
  within?: string;
  /** With this many more tasks in other lists (and the stage's 40 more lists: `bulk`) */
  tasks?: number;
  /**
   * What moves is a close that may be over by the time it's looked at (two frames on): not checked
   * as drawn then. A phone's link switch builds the next card in the frame after the tap, and on a
   * loaded runner the open card's 280 ms close was gone by then (MheUqVbd).
   */
  ends?: boolean;
  why: string;
}

/**
 * Measured on a production build at 4× CPU (y8zXnYox; the same in every run, 3 workers),
 * about a tenth on top. Main before y8zXnYox, opening: 408, 672, 815, 769, 361,
 * 403 restyled. path-long-*: 21 more in every action since 2026-12-02's phone changes
 * (two nightlies: 346 open, 242 beside it, 241 Back; then 368, 263, 262), what the
 * page holds, not a motion's: their budgets moved by as much (ytho9ybm). 2026-12-04 (ABX7CmlI):
 * phone-board-open's open builds 80 → 86 (the title's twins for the ride's ends, card-title-jump),
 * phone-rich-open's Escape restyles 268 → 283 (each comment's link button, SK0cHicE; the twins).
 * 2026-12-05 (c4lRGimY): phone-board-open's open restyles 326 → 332, the jump button stepping aside
 * with the bar (2wG5UzbB), and its budget had only 4 to spare: 365, a tenth on top again.
 */
const BUDGETS: Budget[] = [
  // Opening a task on a phone: its card rises from its row (2c). (Built: 107 and 110 since its
  // place sits on the band at the bottom (fIfRS3I6): the place's chip, the box that cuts what
  // scrolls at the bottom row and the stuck title's backdrop and tap target; 96 and 95 before.)
  {
    scenario: 'path-long-middle',
    action: 'open',
    restyled: 400,
    built: 118,
    why: 'a long list',
  },
  {
    scenario: 'phone-rich-open',
    action: 'open',
    restyled: 495,
    built: 195,
    why: 'a formatted description',
  },
  {
    scenario: 'phone-rich-below',
    action: 'open',
    restyled: 620,
    built: 255,
    why: 'its details below',
  },
  { scenario: 'phone-rich-board', action: 'open', restyled: 600, built: 195, why: 'on a board' },
  { scenario: 'phone-board-open', action: 'open', restyled: 365, built: 95, why: 'a board card' },
  {
    scenario: 'path-long-low-cold',
    action: 'open',
    restyled: 395,
    built: 121,
    why: 'low, no editor yet',
  },
  // Closing it, every way.
  { scenario: 'phone-rich-open', action: 'close-escape', restyled: 310, built: 30, why: 'Escape' },
  {
    scenario: 'path-long-middle',
    action: 'close-outside',
    restyled: 285,
    built: 25,
    why: 'a tap beside it',
  },
  // (Back: the card starts closing in the popstate itself. Once the route had changed, it began
  // 1 to 5 frames after it on the runners for the same code, as SvelteKit awaited its route's
  // modules: c4lRGimY, eZLsZ4zG.)
  {
    scenario: 'path-long-middle',
    action: 'close-back',
    restyled: 280,
    built: 25,
    why: 'Back',
  },
  // A list's habit opened on a phone: its details slide up in a sheet (gKHkGl2Q; main before it:
  // 1710 restyled, 424 built, 974 ms at 4×; then 648, 447, ~480 ms; eoAHOVCm: its year and month
  // built after the first frame, 212, 187). Closed by Back: the sheet's data-state restyles all of
  // it (left for later).
  {
    scenario: 'phone-list-habit',
    action: 'list-habit-open',
    restyled: 235,
    built: 210,
    within: HABIT_SHEET,
    why: 'a habit’s sheet',
  },
  // Move to on a phone, with 40 more lists: only the rows a screen shows are built before it
  // moves, the rest after its first frame (eoAHOVCm: 546 restyled, 514 built before; now 247, 215).
  {
    scenario: 'phone-move',
    action: 'move-open',
    restyled: 275,
    built: 240,
    within: '[data-testid=place-sheet]',
    tasks: 300,
    why: 'Move to, 40 more lists',
  },
  {
    scenario: 'phone-list-habit',
    action: 'close-back',
    restyled: 1140,
    built: 10,
    frames: 3,
    within: HABIT_SHEET,
    why: 'a habit’s sheet, Back',
  }, // A task's link followed on a phone, to a task far below in its list, and Back to the one it was
  // in: the open card goes and the list jumps in the tap, the next card is made and opens from
  // the frame after (MheUqVbd; main before it: 950 restyled, 222 built; Back 843, 173).
  {
    scenario: 'phone-link-switch',
    action: 'follow-link',
    restyled: 590,
    built: 30,
    ends: true,
    why: 'a task’s link to one far below',
  },
  // (Back follows in the popstate itself; once the route had changed, 3–5 frames after it on the
  // runners, eZLsZ4zG.)
  {
    scenario: 'phone-link-switch',
    action: 'list-back',
    restyled: 565,
    built: 30,
    ends: true,
    why: 'Back to the task the link was in',
  },
];

/**
 * The scale budget (qG079enN): nothing a tap does before its first frame may grow with the account
 * (docs/development.md#a-tap-does-only-its-first-frame, rule 2). Each interaction here is measured
 * on an account of SMALL and of BIG tasks in the same test, alternating, ROUNDS times each (twice
 * as many when that's over budget), at 4× CPU: a ratio within one run, so a slow or busy runner
 * slows both sides. Two checks on the fastest rounds (a busy box only adds time):
 * - our whole script before the first frame with V8's collections in it, as the page's thread
 *   worked it: BIG's at most SCALE_FACTOR × SMALL's + SCALE_SLACK;
 * - each function's time by the clock (with what it called): BIG's in every round at most FN_FACTOR × its most
 *   at SMALL + FN_SLACK ms. A walk over every task shows here long before it moves the whole tap
 *   (C1's `dueNow` took 9 ms of a 120 ms check-off at 20,000 tasks, hcelZL42).
 * (Both sizes have the same 40 more lists, lib/motion-lab/bulk.ts: what grows with the lists, a
 * sidebar's rows, isn't measured here.) The browser runs without V8's inlining, so each function
 * is in the profile wherever it ran, and V8's JS↔WASM wrappers count as one (`wasmWrapper`).
 * Each tap starts from a heap just collected, so garbage left from before it doesn't count
 * (`collected`).
 */
const SCALE: { scenario: string; action: MotionAction; why: string }[] = [
  { scenario: 'path-long-middle', action: 'open', why: 'opening a task on a phone' },
  { scenario: 'phone-check', action: 'check', why: 'checking one off on a phone' },
  { scenario: 'check', action: 'check', why: 'checking one off on a desktop' },
  { scenario: 'phone-new', action: 'add-enter', why: 'adding one on a phone' },
  { scenario: 'phone-list-switch', action: 'places-list', why: 'a list from Places on a phone' },
  { scenario: 'list-switch', action: 'sidebar-list', why: 'a list from the sidebar' },
];
const SMALL = 300;
const BIG = 20_000;
const ROUNDS = 3;
/**
 * Over budget after those, as many again, and the verdict is over all of them: a runner busy for
 * a while (its script took 2 to 3 times as long) slowed all three rounds of one size, and what
 * was named had nothing to do with the account (xDzlhfj8). Load only ever adds time, so work
 * that does grow with the account is still there in the quietest of six.
 */
const MOST_ROUNDS = 2 * ROUNDS;
const SCALE_FACTOR = 1.5;
/** ms of our script at 4× CPU */
const SCALE_SLACK = 30;
const FN_FACTOR = 1.5;
/** ms of a function's time at 4× CPU */
const FN_SLACK = 5;

/**
 * The tap-first survey's interactions (vqIA5OV6): each scenario's sequence is played, these of its
 * actions measured (their first time), the rest only done. Phones first: Android is where taps
 * are slow.
 */
const TAP_FIRST: { scenario: string; actions: MotionAction[] }[] = [
  { scenario: 'path-long-middle', actions: ['open', 'close-back', 'close-outside'] },
  { scenario: 'phone-rich-open', actions: ['open', 'close-escape'] },
  { scenario: 'phone-board-open', actions: ['open'] },
  { scenario: 'phone-check', actions: ['check'] },
  { scenario: 'phone-new', actions: ['new', 'add-enter'] },
  { scenario: 'phone-list-switch', actions: ['menu-places', 'places-list', 'menu-go'] },
  { scenario: 'phone-header-menu', actions: ['header-more'] },
  { scenario: 'phone-due-panels', actions: ['due-open'] },
  { scenario: 'phone-move', actions: ['move-open'] },
  { scenario: 'phone-list-habit', actions: ['list-habit-open', 'close-back'] },
  { scenario: 'phone-fab-hold', actions: ['fab-hold'] },
  { scenario: 'path-long-desktop', actions: ['open', 'close-escape'] },
  { scenario: 'list-switch', actions: ['sidebar-list', 'list-back'] },
  { scenario: 'check', actions: ['check'] },
  { scenario: 'new', actions: ['new'] },
  { scenario: 'filter', actions: ['filter-tag'] },
];

/** The scenario on the stage at 4× CPU, as production runs it (no self-checks) */
async function stageFor(browser: Browser, id: string, bulk = 0, rest = bulk > 1000 ? 4000 : 600) {
  const scenario = ALL_SCENARIOS.find((s) => s.id === id);
  if (!scenario) throw new Error(`no scenario ${id}`);
  const phone = scenario.viewport === 'phone';
  const context = await browser.newContext({
    viewport: scenario.size ?? VIEWPORTS[scenario.viewport],
    ...(phone ? PHONE : {}),
  });
  const page = await context.newPage();
  const stage = await openStage(page, scenario.id, {
    // (A big account's idle work done before the first tap: the reads, prefetches, warm cards.)
    rest,
    setup: true,
    ...(bulk ? { bulk } : {}),
    // (The runtime's self-checks read every element it plays on every frame: ~130 restyled in
    // an open's first frame that production doesn't.)
    init: () => {
      (window as unknown as { __motionChecks?: string }).__motionChecks = undefined;
    },
  });
  await stage.cpu(CPU);
  return { scenario, stage, context };
}

/**
 * Collects the page's heap, so a tap measured next starts the same at every size: what a full heap
 * adds to every call into the DOM grew with the account, an insertion's time doubled with nothing
 * more inserted, and read as a walk (E15yVxkj).
 */
async function collected(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.detach();
}

if (TAP_SURVEY) {
  for (const { scenario: id, actions } of TAP_FIRST.filter(
    (t) => !ONLY || ONLY.split(',').includes(t.scenario),
  ))
    for (const size of SIZES)
      test(`tap first: ${id} at ${size} tasks`, async ({ browser }) => {
        test.setTimeout(10 * 60_000);
        const { scenario, stage, context } = await stageFor(browser, id, size);
        const results: (FirstFrame & {
          scenario: string;
          action: string;
          tasks: number;
          hot: string[];
        })[] = [];
        const left = new Set(actions);
        for (const action of scenario.sequence) {
          if (!left.size) break;
          if (!left.delete(action)) {
            await stage.act(action);
            await stage.settled();
            continue;
          }
          await stage.page.evaluate(() => window.__hotPathReports?.splice(0));
          await collected(stage.page);
          const c = await firstFrame(stage, action, { profile: true });
          // (What the hot-path guard saw in its window: lib/hot-path.ts)
          const hot = await stage.page.evaluate(() =>
            (window.__hotPathReports?.splice(0) ?? []).map((r) => `${r.name} (${r.interaction})`),
          );
          console.log(
            firstFrameLine(`${id} ${action} @${size}`, c) +
              (hot.length ? `\n    hot path: ${hot.join(', ')}` : ''),
          );
          results.push({ ...c, scenario: id, action, tasks: size, hot });
          await stage.settled();
        }
        await context.close();
        // (A renamed action or a typo would leave its row out without a word.)
        expect([...left], `${id}: actions not in its sequence`).toEqual([]);
        const name = `tap-first-${id}-${size}.json`;
        const dir = process.env.FIRST_FRAME_OUT;
        if (dir) mkdirSync(dir, { recursive: true });
        const out = dir ? join(dir, name) : test.info().outputPath(name);
        writeFileSync(out, JSON.stringify(results, null, 1));
        console.log(`tap first: ${id} @${size} → ${out}`);
      });
} else if (SURVEY) {
  const surveyed =
    ONLY === 'all'
      ? ALL_SCENARIOS
      : ALL_SCENARIOS.filter((s) => (ONLY ?? '').split(',').includes(s.id));
  for (const { id } of surveyed)
    test(`first frame survey: ${id}`, async ({ browser }) => {
      const { scenario, stage, context } = await stageFor(browser, id, SIZES[0]);
      for (const [i, action] of scenario.sequence.slice(0, ACTIONS).entries()) {
        if (!(await stage.gesture(action))) continue;
        const c = await firstFrame(stage, action, { why: WHY });
        console.log(firstFrameLine(`${id} ${i + 1} ${action}`, c));
        await stage.settled();
      }
      await context.close();
    });
} else {
  for (const c of SCALE.filter((c) => !ONLY || ONLY.split(',').includes(c.scenario)))
    test(`scale: ${c.scenario} ${c.action} at ${SMALL} and ${BIG} tasks (${c.why})`, async ({
      playwright,
    }) => {
      test.setTimeout(15 * 60_000);
      // (Without V8's inlining, a function is on the stack wherever it ran: inlined into its
      // caller, it vanished from the profile in some rounds, which depends on what was hot
      // before the tap. Svelte's `execute_derived` was in no round at 300 tasks and in every one
      // at 20,000, with the deriveds under it the same, eZLsZ4zG.)
      const browser = await playwright.chromium.launch({
        ...test.info().project.use.launchOptions,
        args: [
          ...(test.info().project.use.launchOptions?.args ?? []),
          '--js-flags=--no-turbo-inlining --no-maglev-inlining',
        ],
      });
      const runs: Record<number, FirstFrame[]> = { [SMALL]: [], [BIG]: [] };
      const verdict = () =>
        scaleVerdict(runs[SMALL]!, runs[BIG]!, { fnFactor: FN_FACTOR, fnSlack: FN_SLACK });
      const budget = (v: ReturnType<typeof verdict>) => SCALE_FACTOR * v.small + SCALE_SLACK;
      const within = (v: ReturnType<typeof verdict>) => !v.grown.length && v.big <= budget(v);
      // (Closed however the rounds end: skipped, failed or timed out)
      try {
        for (let round = 0; round < MOST_ROUNDS; round++) {
          if (round === ROUNDS && within(verdict())) break;
          // (Alternating which goes first: a runner getting busier hits both.)
          for (const size of round % 2 ? [BIG, SMALL] : [SMALL, BIG]) {
            // (The same rest at both sizes: late timers, the search's warm-up, land in neither tap.)
            const { scenario, stage, context } = await stageFor(browser, c.scenario, size, 4000);
            const dev = await stage.page.evaluate(
              () => !!document.querySelector('script[src*="/@vite/client"]'),
            );
            test.skip(dev, 'budgets are for a production build (MOTION_BASE_URL)');
            const at = scenario.sequence.indexOf(c.action);
            expect(at, `${c.action} in ${c.scenario}'s sequence`).toBeGreaterThanOrEqual(0);
            for (const action of scenario.sequence.slice(0, at)) {
              await stage.act(action);
              await stage.settled();
            }
            await collected(stage.page);
            const r = await firstFrame(stage, c.action, { profile: true });
            console.log(firstFrameLine(`${c.scenario} ${c.action} @${size} #${round + 1}`, r));
            // (What a tap throws away shows in the collections only.)
            runs[size].push({ ...r, script: r.script + r.gc });
            await context.close();
          }
        }
      } finally {
        await browser.close();
      }
      const v = verdict();
      console.log(
        `scale ${c.scenario} ${c.action}: script ${v.small.toFixed(0)} → ${v.big.toFixed(0)} ms` +
          (runs[BIG]!.length > ROUNDS ? ` (${runs[BIG]!.length} rounds)` : '') +
          (v.grown.length ? `\n    grown: ${v.grown.join(', ')}` : ''),
      );
      expect(v.grown, 'functions that grow with the account (rule 2)').toEqual([]);
      expect(v.big, `script at ${BIG} tasks, ms`).toBeLessThanOrEqual(budget(v));
    });

  for (const b of BUDGETS.filter((b) => !ONLY || ONLY.split(',').includes(b.scenario)))
    test(`first frame: ${b.scenario} ${b.action} (${b.why})`, async ({ browser }) => {
      const { scenario, stage, context } = await stageFor(browser, b.scenario, b.tasks);
      // (A dev build restyles more: its self-checks read what moves on every frame. The counts
      // are a production build's: motion:check on the runners, or MOTION_BASE_URL on one.)
      const dev = await stage.page.evaluate(
        () => !!document.querySelector('script[src*="/@vite/client"]'),
      );
      test.skip(dev, 'budgets are for a production build (MOTION_BASE_URL)');
      const at = scenario.sequence.indexOf(b.action);
      expect(at, `${b.action} in ${b.scenario}'s sequence`).toBeGreaterThanOrEqual(0);
      for (const action of scenario.sequence.slice(0, at)) {
        await stage.act(action);
        await stage.settled();
      }
      const c = await firstFrame(stage, b.action, { within: b.within ?? CARD });
      console.log(firstFrameLine(`${b.scenario} ${b.action}`, c));
      await context.close();
      expect(c.moving, 'a motion began').toBe(true);
      if (!b.ends) expect(c.visible, 'what it moves is drawn').toBe(true);
      expect(c.frames, 'the frame it began in').toBeLessThanOrEqual(b.frames ?? 1);
      expect(c.restyled, 'elements restyled before it').toBeLessThanOrEqual(b.restyled);
      expect(c.built, 'elements built before it').toBeLessThanOrEqual(b.built);
    });

  // The parts of the app loaded ahead (lazy.svelte.ts) each put a `<link>` in the head: on a slow
  // runner one came between the tap and its first frame and counted as built (96 of 95, AGvzrtMO).
  if (!ONLY)
    test('first frame: a part loaded ahead during the tap is not what it built', async ({
      browser,
    }) => {
      const built: number[] = [];
      for (const loads of [false, true]) {
        const { stage, context } = await stageFor(browser, 'phone-board-open');
        const dev = await stage.page.evaluate(
          () => !!document.querySelector('script[src*="/@vite/client"]'),
        );
        test.skip(dev, 'a dev build has no such links (MOTION_BASE_URL)');
        if (loads)
          await stage.page.evaluate(() =>
            addEventListener(
              'touchstart',
              () => {
                const link = document.createElement('link');
                link.rel = 'modulepreload';
                link.href =
                  document.querySelector<HTMLLinkElement>('link[rel=modulepreload]')!.href;
                link.dataset.ahead = '';
                document.head.append(link);
              },
              { capture: true, once: true },
            ),
          );
        built.push((await firstFrame(stage, 'open', { within: CARD })).built);
        expect(await stage.page.locator('link[data-ahead]').count()).toBe(loads ? 1 : 0);
        await context.close();
      }
      expect(built[1]).toBe(built[0]);
    });
}
