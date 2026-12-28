/**
 * Part of `pnpm motion:check` (EgLKdD4K): no animation of the `SMOKE` scenarios plays on the main
 * thread. Each action of a scenario's sequence is played with real input under a Chrome trace at
 * 4× CPU (frame-cost.ts). An animation Chrome can't hand to the compositor paints on the main
 * thread every frame and waits for it: on a Galaxy S23 that's where frames of 100 ms and more
 * came from while everything around them took 8 ms (s4KzDBsE).
 *
 * What may run there is in frame-cost.ts `drawnOnMain` (unseen elements, colours, strokes drawn
 * on, declared layout exceptions) and, per scenario, in `on-main.json`: what plays there today and
 * hasn't been moved yet (a ratchet, as the motion migration map: each entry is a follow-up). Each
 * scenario is played once, again when that finds an element not in the list, which fails if both
 * plays find it. `UPDATE_ON_MAIN=1` (--workers 1) adds what two plays find; after moving one onto
 * the compositor, take its line out of the list by hand. Only on a production build
 * (MOTION_BASE_URL), and the list is one Chromium's: a Playwright bump can move lines.
 *
 * Blind spots: an element that starts unseen (`visibility: hidden`, opacity 0) is left out, as
 * most of those never show; so is the bar's old fade (docs/motion.md). Lines as `DIV`, `?` or
 * `::before` (no classes to tell them by) let any such element of their scenario through.
 *
 * MOTION_COST=1: a survey instead, of any scenarios (MOTION_ONLY=<ids|all>), every action's cost
 * into motion-results/cost/<scenario>.json and the log, nothing checked.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type Browser } from './fixtures';
import {
  ALL_SCENARIOS,
  SCENARIOS,
  VIEWPORTS,
  type Scenario,
} from '../src/lib/motion-lab/scenarios';
import { costLine, drawnOnMain, frameCost, quiet, type FrameCost } from './frame-cost';
import { openStage, PHONE } from './stage';

const OUT = resolve('motion-results/cost');
const KNOWN_FILE = resolve('e2e-motion/on-main.json');
const SURVEY = !!process.env.MOTION_COST;
const UPDATE = !!process.env.UPDATE_ON_MAIN;
const ONLY = process.env.MOTION_ONLY;
const CPU = 4;
const PLAYED =
  ONLY === 'all'
    ? ALL_SCENARIOS
    : ONLY
      ? ALL_SCENARIOS.filter((s) => ONLY.split(',').includes(s.id))
      : SCENARIOS;

// The list is what a production build does (CI plays the image): `vite dev` can differ.
test.skip(
  !SURVEY && !process.env.MOTION_BASE_URL,
  'needs a production build: MOTION_BASE_URL (the image in CI, `vite preview` or a static server locally)',
);

const known = () =>
  JSON.parse(readFileSync(KNOWN_FILE, 'utf8')) as Record<string, string[] | undefined>;

/** One play of the scenario's sequence: each action's cost, and the elements animated on the main thread */
async function playOnce(browser: Browser, scenario: Scenario) {
  const phone = scenario.viewport === 'phone';
  const context = await browser.newContext({
    viewport: scenario.size ?? VIEWPORTS[scenario.viewport],
    ...(phone ? PHONE : {}),
  });
  const page = await context.newPage();
  const stage = await openStage(page, scenario.id, {
    rest: 600,
    setup: true,
    arg: phone,
    // (No self-checks, as in production; a phone takes no mouse moves, perform.ts)
    init: (touchOnly: boolean) => {
      (window as unknown as { __motionChecks?: string }).__motionChecks = undefined;
      if (touchOnly)
        addEventListener(
          'pointermove',
          (e) => {
            if (e.pointerType === 'mouse') e.stopImmediatePropagation();
          },
          true,
        );
    },
  });
  const out: (Omit<FrameCost, 'frames'> & { action: string; frameCount: number })[] = [];
  const seen = new Set<string>();
  const skipped: string[] = [];
  await stage.cpu(CPU);
  for (const [i, action] of scenario.sequence.entries()) {
    if (!(await stage.gesture(action))) {
      skipped.push(`${i + 1} ${action}`);
      continue;
    }
    const c = await frameCost(stage, async () => {
      // (Which step, in the error: the sequence repeats its actions.)
      await stage.act(action).catch((e: Error) => {
        e.message = `${scenario.id}, step ${i + 1} (${action}) after ${scenario.sequence.slice(0, i).join(', ') || 'nothing'}${skipped.length ? ` (left out, nothing to do them on: ${skipped.join(', ')})` : ''}: ${e.message}`;
        throw e;
      });
      // (Something endless on the screen: the stretch ends after 30 s)
      await quiet(stage).catch((e: Error) => {
        if (e.name !== 'TimeoutError') throw e;
      });
    });
    if (SURVEY) console.log(costLine(`${scenario.id} ${i + 1} ${action}`, c));
    const { frames, ...rest } = c;
    const drawn = drawnOnMain(c);
    // (By element: which properties of it Chrome names varies from one play to the next)
    for (const a of drawn) seen.add(a.node);
    out.push({
      ...rest,
      action: `${i + 1} ${action}`,
      frameCount: frames.length,
      mainAnimations: drawn,
    });
  }
  await context.close();
  // (A scenario whose gestures all stopped working would check nothing)
  if (skipped.length)
    console.log(`${scenario.id}: left out, nothing to do them on: ${skipped.join(', ')}`);
  expect(skipped.length, `${scenario.id}: actions with nothing to do them on`).toBeLessThan(
    scenario.sequence.length,
  );
  return { out, seen };
}

for (const scenario of PLAYED)
  test(`on the compositor: ${scenario.id}`, async ({ browser }) => {
    if (SURVEY) {
      const { out } = await playOnce(browser, scenario);
      mkdirSync(OUT, { recursive: true });
      writeFileSync(
        join(OUT, `${scenario.id}.json`),
        JSON.stringify(
          { id: scenario.id, viewport: scenario.viewport, cpu: CPU, actions: out },
          null,
          1,
        ),
      );
      return;
    }
    // Which elements Chrome leaves on the main thread varies with timing (a takeover, a frame
    // late): one not in the list fails only if a second play finds it too (as motion.spec.ts does);
    // updating, both plays add.
    const before = new Set(known()[scenario.id] ?? []);
    const first = (await playOnce(browser, scenario)).seen;
    const news = (s: Set<string>) => [...s].filter((k) => !before.has(k));
    const second = UPDATE || news(first).length ? (await playOnce(browser, scenario)).seen : first;
    if (UPDATE) {
      const all = known();
      const now = [...new Set([...before, ...first, ...second])].sort();
      if (now.length) all[scenario.id] = now;
      else delete all[scenario.id];
      const sorted = Object.fromEntries(Object.entries(all).sort(([x], [y]) => x.localeCompare(y)));
      writeFileSync(KNOWN_FILE, `${JSON.stringify(sorted, null, 2)}\n`);
      // (Formatted as `pnpm check` wants it)
      execFileSync('npx', ['prettier', '--write', KNOWN_FILE], { stdio: 'ignore' });
      return;
    }
    const gone = [...before].filter((k) => !first.has(k) && !second.has(k));
    if (gone.length)
      console.log(`${scenario.id}: not on the main thread in either play: ${gone.join('; ')}`);
    expect(
      news(first)
        .filter((k) => second.has(k))
        .sort(),
      `${scenario.id}: animations on the main thread (frame-cost.ts drawnOnMain). Moved onto the ` +
        'compositor on purpose, or only a class renamed: update its line in e2e-motion/on-main.json',
    ).toEqual([]);
  });
