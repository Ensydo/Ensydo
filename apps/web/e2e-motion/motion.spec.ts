/**
 * The motion check (`pnpm motion:check`, see docs/motion.md): every scenario of the
 * motion lab (src/lib/motion-lab/scenarios.ts) on the stage, each action done with real input
 * (mouse, touch, keys, Back) and recorded frame by frame by the probe (probe.ts). Each scenario is
 * played up to MOTION_RUNS times (2); a finding (jump, handoff, pop, flash) that every run has fails
 * it, so the next run is played only while the ones so far all have one.
 * Jank (dropped frames) and what only one run found are listed, but don't fail it.
 *
 * Writes motion-results/: a JSON recording per action, report.html (findings by scenario) and,
 * with MOTION_VIDEO=1, a video per scenario. MOTION_SPEED: the animation speed (1, what people
 * see; slowed down, code that waits on plain timers can show jumps that aren't there at full
 * speed). MOTION_ONLY=<id>,<id> (or `-g <id>`): only those scenarios (MOTION_ONLY: any on the
 * stage, also those motion:check doesn't play, `LAB_SCENARIOS`).
 * MOTION_REDUCED=1: as with reduced motion asked for. MOTION_THROTTLE=4: the CPU 4× slower (CDP).
 * MOTION_SURFACES=habit,calendar: only the scenarios of those surfaces, the word in their id or
 * view, or habits in a list for `habit` (a pull request's affected-only run, ci.yml's `motion` job; which surfaces a
 * change reaches: packages/release src/motion-gating.ts).
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { chromium, expect, test, type Browser } from './fixtures';
import {
  ALL_SCENARIOS,
  onSurface,
  SCENARIOS,
  VIEWPORTS,
  type MotionAction,
  type Scenario,
} from '../src/lib/motion-lab/scenarios';
import { anotherRun, FAILING, type Recording } from '../src/lib/motion-lab/probe';
import { KEPT_RULES } from '../src/lib/motion/runtime/self-check';
import { touchOnlyPhone } from './perform';
import { openStage, PHONE } from './stage';

const OUT = resolve('motion-results');
const SPEED = Number(process.env.MOTION_SPEED ?? 1);
const VIDEO = process.env.MOTION_VIDEO === '1';
const ONLY = process.env.MOTION_ONLY?.split(',');
/** What's played: `SMOKE` (scenarios.ts), or what MOTION_ONLY names from all of them */
const PLAYED = ONLY ? ALL_SCENARIOS : SCENARIOS;
const SURFACES = process.env.MOTION_SURFACES?.split(',').filter((w) => w);
const shown = (s: Scenario) => !SURFACES || onSurface(s, SURFACES);
/** Each scenario is played up to this often; only what every run finds fails it */
const RUNS = Number(process.env.MOTION_RUNS ?? 2);
/** Reduced motion, as the system asks for it */
const REDUCED = !!process.env.MOTION_REDUCED;
/** CPU slowed down this many times (CDP), like a phone: races that a fast box hides show */
const THROTTLE = Number(process.env.MOTION_THROTTLE ?? 1);

interface Result {
  scenario: string;
  title: string;
  action: MotionAction;
  file: string;
  frames: number;
  findings: (Recording['findings'][number] & { once?: boolean })[];
  skipped?: string;
}

for (const scenario of PLAYED) {
  if ((ONLY && !ONLY.includes(scenario.id)) || !shown(scenario)) continue;
  test(scenario.id, ({ browser }) => check(browser, scenario, scenario.id));
}

/**
 * These again in full Chromium with scrollbars that take room, as on a laptop with a mouse: the
 * headless shell's are 0 px overlays, so a scroller getting (or losing) a scrollbar mid-motion,
 * 10 px off every row's width, never showed (2glhgme7; a Windows laptop shows it). A card
 * opening in a list with such scrollbars: scrollbar-room.spec.ts.
 */
const CLASSIC = ['checklist'];
for (const scenario of PLAYED) {
  if (!CLASSIC.includes(scenario.id) || (ONLY && !ONLY.includes(scenario.id)) || !shown(scenario))
    continue;
  test(`${scenario.id} (classic scrollbars)`, async () => {
    // (Its own browser: a test can't pick its channel inside a file, it forces a worker.)
    const browser = await chromium.launch({
      channel: 'chromium',
      args: ['--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable'],
      ignoreDefaultArgs: ['--hide-scrollbars'],
    });
    try {
      await check(browser, scenario, `${scenario.id}@classic`);
    } finally {
      await browser.close();
    }
  });
}

/** Plays the scenario RUNS times into motion-results/<name>; fails on what every run found. */
async function check(browser: Browser, scenario: Scenario, name: string) {
  // (--repeat-each: each repeat keeps its own recordings.)
  const repeat = test.info().repeatEachIndex;
  const dir = join(OUT, name + (repeat ? `~${repeat}` : ''));
  mkdirSync(dir, { recursive: true });
  const errors: string[] = [];
  // Each run's findings per action; what isn't in every run is timing (a busy machine).
  const runs: Recording['findings'][][] = [];
  const results: Result[] = [];
  /** Steps with nothing to do them on, in any run: a later one's would pass for "not in every run" */
  const skipped: string[] = [];
  // Another run only while it can still fail the scenario (anotherRun): most play once, which
  // took a third off motion:check (measured).
  for (let run = 0; run < RUNS && (run === 0 || anotherRun(runs)); run++)
    runs.push(await play(browser, scenario, dir, run, errors, results, skipped));
  const sig = (f: Recording['findings'][number]) => `${f.kind}|${f.key}`;
  for (const [i, r] of results.entries()) {
    const everyRun = (f: Recording['findings'][number]) =>
      runs.every((found) => found[i]?.some((g) => sig(g) === sig(f)));
    r.findings = r.findings.map((f) => (everyRun(f) ? f : { ...f, once: true }));
  }
  writeFileSync(join(dir, 'results.json'), JSON.stringify(results, null, 1));
  writeReport();

  expect(errors, 'errors on the page').toEqual([]);
  // (It recorded nothing: its button is gone, or the step before did something else.)
  expect.soft(skipped, `${name}: steps with nothing to do them on`).toEqual([]);
  for (const r of results)
    expect
      .soft(
        r.findings
          .filter((f) => FAILING.includes(f.kind) && !f.once)
          .map((f) => `${f.kind} ${f.key} at ${Math.round(f.t)} ms: ${f.detail}`),
        `${name} › ${r.action} (motion-results/${r.file})`,
      )
      .toEqual([]);
}

/** Plays the scenario's sequence once; the first run's recordings and results are kept. */
async function play(
  browser: Browser,
  scenario: Scenario,
  dir: string,
  run: number,
  errors: string[],
  results: Result[],
  skipped: string[],
) {
  const phone = scenario.viewport === 'phone';
  const context = await browser.newContext({
    viewport: scenario.size ?? VIEWPORTS[scenario.viewport],
    ...(phone ? PHONE : {}),
    ...(REDUCED ? { reducedMotion: 'reduce' as const } : {}),
    ...(VIDEO && run === 0
      ? { recordVideo: { dir, size: scenario.size ?? VIEWPORTS[scenario.viewport] } }
      : {}),
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const stage = await openStage(page, scenario.id, {
    speed: SPEED,
    rest: 0,
    setup: true,
    ...(phone ? { init: touchOnlyPhone } : {}),
  });
  if (THROTTLE > 1) await stage.cpu(THROTTLE);
  const found: Recording['findings'][] = [];
  for (const [i, action] of scenario.sequence.entries()) {
    const rec = await stage.record(action);
    const file = `${String(i + 1).padStart(2, '0')}-${action}.json`;
    if (!rec) {
      skipped.push(`${i + 1} ${action} (run ${run + 1})`);
      found.push([]);
      if (run === 0)
        results.push({
          scenario: scenario.id,
          title: scenario.title,
          action,
          file: '',
          frames: 0,
          findings: [],
          skipped: 'nothing to do it on',
        });
      continue;
    }
    found.push(rec.findings);
    if (run > 0) continue;
    writeFileSync(join(dir, file), JSON.stringify(rec));
    results.push({
      scenario: scenario.id,
      title: scenario.title,
      action,
      file: `${basename(dir)}/${file}`,
      frames: rec.frames.length,
      findings: rec.findings,
    });
  }
  if (run === 0) await runtimeChecks(page, scenario.id);
  await context.close();
  return found;
}

/**
 * What the motion runtime's self-checks reported while the scenario played: all of it in
 * motion-results/runtime/<id>.json (docs/decisions/one-motion-runtime.md); a report of a
 * rule the app keeps already (`KEPT_RULES`) fails the scenario.
 */
async function runtimeChecks(page: import('@playwright/test').Page, id: string) {
  const found = await page
    .evaluate(
      () =>
        (
          window as unknown as {
            __motionViolations?: { rule: string; what: string; detail: string }[];
          }
        ).__motionViolations ?? [],
    )
    .catch(() => []);
  // One file per scenario (workers write side by side); a clean run removes an earlier run's.
  const file = join(OUT, 'runtime', `${id}.json`);
  if (!found.length) return rmSync(file, { force: true });
  mkdirSync(join(OUT, 'runtime'), { recursive: true });
  writeFileSync(file, JSON.stringify(found, null, 1));
  expect
    .soft(
      found
        .filter((r) => KEPT_RULES.includes(r.rule))
        .map((r) => `${r.rule} ${r.what}: ${r.detail}`),
      'motion runtime checks',
    )
    .toEqual([]);
}

/** ✓, or how many findings fail it; jank and what only one run found are counted apart */
function verdict(r: Result) {
  const failing = r.findings.filter((f) => FAILING.includes(f.kind) && !f.once).length;
  const other = r.findings.length - failing;
  return (
    (failing ? `<b class="bad">${failing}</b>` : '<span class="ok">✓</span>') +
    (other ? ` <small>+${other} jank or one run only</small>` : '')
  );
}

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** report.html: every scenario's actions and findings, from the results.json files there are. */
function writeReport() {
  const all: Result[] = [];
  for (const d of readdirSync(OUT, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name.startsWith('.')) continue;
    try {
      all.push(
        ...(JSON.parse(readFileSync(join(OUT, d.name, 'results.json'), 'utf8')) as Result[]),
      );
    } catch {
      // Not done yet.
    }
  }
  const videos = (id: string) => {
    try {
      return readdirSync(join(OUT, id)).filter((f) => f.endsWith('.webm'));
    } catch {
      return [];
    }
  };
  const sections = PLAYED.filter((s) => all.some((r) => r.scenario === s.id)).map((s) => {
    const rows = all
      .filter((r) => r.scenario === s.id)
      .map(
        (r) =>
          `<tr><td>${esc(r.action)}${r.file.includes('@classic/') ? ' <small>(classic scrollbars)</small>' : ''}</td><td>${r.skipped ? `skipped: ${esc(r.skipped)}` : verdict(r)}</td><td>${r.frames}</td><td>${r.findings.map((f) => `<div${f.once ? ' class="once"' : ''}><span class="kind ${f.kind}">${f.kind}</span>${f.once ? ' <small>(one run only)</small>' : ''} <b>${esc(f.key)}</b> ${Math.round(f.t)} ms: ${esc(f.detail)}</div>`).join('')}</td><td>${r.file ? `<a href="${esc(r.file)}">json</a>` : ''}</td></tr>`,
      )
      .join('');
    const vids = videos(s.id)
      .map(
        (v) =>
          `<video controls src="${esc(`${s.id}/${v}`)}" width="${s.viewport === 'phone' ? 240 : 640}"></video>`,
      )
      .join('');
    return `<section><h2>${esc(s.title)} <small>${esc(s.id)} · ${s.viewport}</small></h2><p>${esc(s.note)}</p><table><tr><th>Action</th><th>Findings</th><th>Frames</th><th></th><th></th></tr>${rows}</table>${vids}</section>`;
  });
  writeFileSync(
    join(OUT, 'report.html'),
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Motion check</title>
<style>:root{color-scheme:light dark;font-family:system-ui,sans-serif}body{max-width:1100px;margin:0 auto;padding:16px}table{border-collapse:collapse;width:100%;font-size:13px}td,th{border-bottom:1px solid #8884;padding:4px 6px;text-align:left;vertical-align:top}small{color:#888;font-weight:normal}.ok{color:#16a34a}.bad{color:#dc2626}.kind{border-radius:4px;padding:0 4px;background:#dc262622}.kind.handoff{background:#ea580c22}.kind.pop{background:#c026d322}.kind.flash{background:#ca8a0422}.kind.fraction{background:#0891b222}.kind.jank{background:#8882}video{margin:8px 8px 0 0}.once{opacity:.6}</style></head>
<body><h1>Motion check</h1><p>${REDUCED ? 'Reduced motion. ' : ''}At ${SPEED}× speed, up to ${RUNS} runs per scenario (another only while every run so far has a failing finding): only what every run finds fails (the rest is listed faded). Open a scenario in the playground (/dev/motion?scenario=…) to step through it.</p>${sections.join('')}</body></html>`,
  );
}
