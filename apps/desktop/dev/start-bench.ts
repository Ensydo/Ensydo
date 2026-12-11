/**
 * How long the built desktop app (dist/, `pnpm build` first) takes to start: from the navigation
 * to the first screen with tasks (`ensydo:painted`, apps/web workspace/data.svelte.ts), the start
 * marks on the way.
 *
 *   pnpm --filter @ensydo/desktop exec tsx dev/start-bench.ts [runs] [--json] [--dist <build>]
 *
 * One data folder with a started account and a task, then per run: the first start of a new
 * install (its files copied to a new folder, as after an update, and Chromium's `Code Cache` in
 * the data folder dropped), and the second and third start of it. Prints the medians, one JSON
 * line per start with `--json`.
 */
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appEnv, args, getStarted, root, TASK } from '../e2e/helpers';

const runs = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a)) ?? 3);
const json = process.argv.includes('--json');
const distArg = process.argv.indexOf('--dist');
const build = distArg > 0 ? process.argv[distArg + 1]! : join(root, 'dist');
const work = mkdtempSync(join(tmpdir(), 'ensydo-start-bench-'));
const data = join(work, 'data');

/** The app of the build in `dist`, with the bench's data folder. */
function launch(dist: string): Promise<ElectronApplication> {
  return electron.launch({ args: args([], join(dist, 'main.cjs')), env: appEnv(data) });
}

interface Run {
  kind: (typeof KINDS)[number];
  /** Navigation start → `ensydo:painted`, ms */
  painted: number;
  marks: Record<string, number>;
  domInteractive: number;
}

async function measure(page: Page, kind: Run['kind']): Promise<Run> {
  await page.waitForFunction(
    () => performance.getEntriesByName('ensydo:painted').length > 0,
    null,
    {
      timeout: 60_000,
    },
  );
  return page.evaluate((kind) => {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
    const marks: Record<string, number> = {};
    for (const m of performance.getEntriesByType('mark'))
      if (m.name.startsWith('ensydo:')) marks[m.name.slice(7)] = Math.round(m.startTime);
    return {
      kind,
      painted: marks.painted!,
      marks,
      domInteractive: Math.round(nav.domInteractive),
    };
  }, kind);
}

async function startOnce(dist: string, kind: Run['kind']) {
  const app = await launch(dist);
  try {
    return await measure(await app.firstWindow(), kind);
  } finally {
    await app.close();
  }
}

const KINDS = ['first', 'second', 'third'] as const;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

try {
  // The account: Get started and a task, so the first screen has rows.
  const setup = await launch(build);
  const page = await getStarted(setup);
  const add = page.getByTestId('fab-add').or(page.getByTestId('add-row'));
  await add.or(page.getByTestId('empty-new-task')).first().click();
  const card = page.getByTestId('new-task-card');
  await card.getByLabel('Title').fill('A task');
  await card.getByLabel('Title').press('Enter');
  await page.locator(TASK).filter({ hasText: 'A task' }).waitFor();
  await page.locator('html[data-saving]').waitFor({ state: 'detached' });
  await setup.close();

  const results: Run[] = [];
  for (let i = 0; i < runs; i++) {
    const dist = join(work, `install-${i}`);
    cpSync(build, dist, { recursive: true });
    for (const cache of ['Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache'])
      if (existsSync(join(data, cache))) rmSync(join(data, cache), { recursive: true });
    // Chromium's default makes the code cache on a script's second run, so the third start is
    // the first one to use it; with v8CacheOptions 'bypassHeatCheck' the second (src/main.ts).
    for (const kind of KINDS) results.push(await startOnce(dist, kind));
    rmSync(dist, { recursive: true });
  }
  if (json) for (const r of results) console.log(JSON.stringify(r));
  for (const kind of KINDS) {
    const rs = results.filter((r) => r.kind === kind);
    const m = (f: (r: Run) => number) => median(rs.map(f));
    const steps = ['js', 'boot', 'db', 'ready', 'loaded']
      .map((s) => `${s} ${m((r) => r.marks[s] ?? NaN)}`)
      .join(', ');
    console.log(
      `${kind}: painted ${m((r) => r.painted)} ms (runs ${rs.map((r) => r.painted).join(' ')}); ` +
        `domInteractive ${m((r) => r.domInteractive)}; ${steps}`,
    );
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
