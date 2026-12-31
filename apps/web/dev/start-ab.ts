/**
 * Before/after of the start (the "app start" span's marks, telemetry-start.ts) on desktop web:
 * one Chromium profile, one account, builds taking turns on the same origin and data.
 *
 *   TEST_INSTANCE=auto pnpm -C apps/cli exec tsx ../web/dev/start-ab.ts <build-dir> <build-dir>… \
 *     [--runs 24] [--rounds 2] [--records 7700] [--throttle 1] [--out results.json] [--profile prefix] \
 *     [--cold 0]
 *
 * Each build dir is a production build (`pnpm build`, then `cp -r build <dir>`). The e2e server
 * serves apps/web/build, which this points at each build in turn (a symlink: the real build/ is
 * moved aside to build.start-ab and put back at the end), restarting the server with the data
 * kept (TEST_KEEP_DB). Per round and build: the first start of that build (an update: new
 * service worker, `new_version`) reported on its own, 3 warm starts, then `runs / rounds`
 * measured reloads. The account: a CLI user with `--records` tasks shaped like a long-used
 * account's (apps/cli/dev/seed-many.ts: 60 % done long ago, so ~3,300 records read at start
 * for 7,700), logged in once in the browser, which syncs them all before the first round.
 * `--cold n`: then n starts per round and build in a new browser each (its process, its code and
 * GPU caches in memory gone; the profile on disk kept), and what the page holds 10 s after each:
 * its renderer's own memory (/proc's PSS, so on Linux only), workers included.
 * Prints median and p90 of each step (the time from the mark before), per build.
 * Needs Postgres for the e2e server (`pnpm db:up`).
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import { leaseTestInstance } from '../../../dev/test-lease';
import { START_MARKS } from '../src/lib/telemetry-start';

const { values: args, positionals: builds } = parseArgs({
  options: {
    runs: { type: 'string', default: '24' },
    rounds: { type: 'string', default: '2' },
    records: { type: 'string', default: '7700' },
    throttle: { type: 'string', default: '1' },
    out: { type: 'string' },
    /** A CPU profile of one more start per build and round: <profile>-<build>-<round>.cpuprofile */
    profile: { type: 'string' },
    /** Starts in a new browser per build and round, with the page's memory after each */
    cold: { type: 'string', default: '0' },
  },
  allowPositionals: true,
});
if (!builds.length) throw new Error('usage: start-ab.ts <build-dir>… [--runs N]');
const ROUNDS = Number(args.rounds);
const PER = Math.ceil(Number(args.runs) / ROUNDS);
const RECORDS = Number(args.records);
const THROTTLE = Number(args.throttle);
const COLD = Number(args.cold);

process.env.TEST_INSTANCE ??= 'auto';
const INSTANCE = leaseTestInstance();
const PORT = 8790 + INSTANCE * 10;
const BASE = `http://127.0.0.1:${PORT}`;
const REPO = resolve(import.meta.dirname, '../../..');
const WEB_BUILD = join(REPO, 'apps/web/build');
const ASIDE = `${WEB_BUILD}.start-ab`;
const PASSWORD = 'correct horse battery staple';
const ME = `start-ab-${Date.now()}@test.example`;
const STEPS = START_MARKS.map((m) => m.slice('ensydo:'.length));

const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const home = mkdtempSync(join(tmpdir(), 'ensydo-start-ab-cli-'));
const cliEnv = { ...process.env, ENSYDO_HOME: home, ENSYDO_PASSWORD: PASSWORD };
const cli = (...a: string[]) =>
  execFileSync(
    'pnpm',
    ['--silent', '-C', join(REPO, 'apps/cli'), 'exec', 'tsx', 'src/main.ts', ...a],
    { encoding: 'utf8', env: cliEnv },
  ).trim();

/**
 * The newest sign-up code the e2e server mailed to ME, if any: from its Mailpit (dev/e2e-server.sh:
 * the web API on 8025 + 10·n), or E2E_MAILPIT_URL.
 */
async function mailedCode(): Promise<string | undefined> {
  const mailpit = process.env.E2E_MAILPIT_URL ?? `http://127.0.0.1:${8025 + INSTANCE * 10}`;
  try {
    const res = await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${ME}"`)}`);
    const list = (await res.json()) as { messages: { Subject: string }[] };
    // Newest first.
    return list.messages.map((m) => /^(\d{6}) /.exec(m.Subject)?.[1]).find(Boolean);
  } catch {
    return undefined; // Mailpit not up yet
  }
}

/** The CLI's sign-up, with the code the e2e server mailed (its Mailpit) */
async function signup() {
  const p = spawn(
    'pnpm',
    ['--silent', '-C', join(REPO, 'apps/cli'), 'exec', 'tsx', 'src/main.ts', 'signup', BASE, ME],
    { env: cliEnv, stdio: ['pipe', 'inherit', 'inherit'] },
  );
  const done = new Promise<number | null>((ok) => p.on('exit', ok));
  for (let i = 0; i < 120; i++) {
    const code = await mailedCode();
    if (code) {
      p.stdin!.end(`${code}\n`);
      break;
    }
    await sleep(500);
  }
  if ((await done) !== 0) throw new Error('signup failed');
}

let server: ChildProcess | null = null;
async function startServer(keep: boolean) {
  server = spawn(join(REPO, 'dev/e2e-server.sh'), [], {
    cwd: REPO,
    env: {
      ...process.env,
      TEST_INSTANCE: String(INSTANCE),
      ...(keep ? { TEST_KEEP_DB: '1' } : {}),
    },
    stdio: ['ignore', 'ignore', 'inherit'],
    detached: true,
  });
  // It builds the Rust server first (cargo, release): minutes on a cold build.
  for (let i = 0; i < 900; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {
      // not yet
    }
    await sleep(1000);
  }
  throw new Error('the e2e server did not start');
}
async function stopServer() {
  if (!server?.pid) return;
  const s = server;
  server = null;
  try {
    process.kill(-s.pid!, 'SIGTERM');
  } catch {
    return;
  }
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`${BASE}/api/health`);
      await sleep(200);
    } catch {
      return;
    }
  }
}

/** Points apps/web/build at `dir` */
function serve(dir: string) {
  if (existsSync(WEB_BUILD) && lstatSync(WEB_BUILD).isSymbolicLink()) rmSync(WEB_BUILD);
  else if (existsSync(WEB_BUILD)) renameSync(WEB_BUILD, ASIDE);
  symlinkSync(resolve(dir), WEB_BUILD);
}
function restoreBuild() {
  if (existsSync(WEB_BUILD) && lstatSync(WEB_BUILD).isSymbolicLink()) rmSync(WEB_BUILD);
  if (existsSync(ASIDE)) renameSync(ASIDE, WEB_BUILD);
}

const scripts = (dir: string) =>
  readdirSync(join(dir, '_app/immutable'), { recursive: true, encoding: 'utf8' }).filter((f) =>
    f.endsWith('.js'),
  );
/**
 * The scripts only this build has, and those only the others have: what the page loads says which
 * build it runs. (The entry file doesn't: its name can be the same in two builds.)
 */
function toldApartBy(dir: string) {
  const others = new Set(builds.filter((b) => b !== dir).flatMap(scripts));
  const mine = scripts(dir);
  return {
    own: mine.filter((f) => !others.has(f)),
    foreign: [...others].filter((f) => !mine.includes(f)),
  };
}

type Marks = Record<string, number | undefined>;

/** A browser on `profile`, recording the page's long tasks */
async function browser(profile: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await chromium.launchPersistentContext(profile, {
    viewport: { width: 1280, height: 800 },
    serviceWorkers: 'allow',
  });
  await context.addInitScript(() => {
    const long: PerformanceEntry[] = ((globalThis as { __long?: PerformanceEntry[] }).__long = []);
    new PerformanceObserver((l) => long.push(...l.getEntries())).observe({
      type: 'longtask',
      buffered: true,
    });
  });
  const page = context.pages()[0] ?? (await context.newPage());
  if (THROTTLE > 1)
    await (
      await context.newCDPSession(page)
    ).send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
  return { context, page };
}

/** MB (PSS) of the largest renderer of the browser on `profile`: the page's; none off Linux */
function rendererMemory(profile: string): number | undefined {
  if (!existsSync('/proc/self/smaps_rollup')) return undefined;
  const parent = new Map<string, string>();
  const command = new Map<string, string>();
  for (const pid of readdirSync('/proc').filter((p) => /^\d+$/.test(p)))
    try {
      parent.set(pid, /^PPid:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))![1]!);
      command.set(pid, readFileSync(`/proc/${pid}/cmdline`, 'utf8'));
    } catch {
      // gone meanwhile
    }
  const ours = (pid: string | undefined): boolean =>
    pid !== undefined && (!!command.get(pid)?.includes(profile) || ours(parent.get(pid)));
  const sizes = [...command]
    .filter(([pid, c]) => c.includes('--type=renderer') && ours(pid))
    .map(([pid]) => {
      const kb = /^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1];
      return Number(kb ?? 0) / 1024;
    });
  return sizes.length ? Math.max(...sizes) : undefined;
}

async function start(page: Page, how: 'reload' | 'goto' = 'reload'): Promise<Marks> {
  if (how === 'goto') await page.goto(BASE + '/');
  else await page.reload();
  await page.waitForFunction(
    () => performance.getEntriesByName('ensydo:painted').length > 0,
    null,
    {
      timeout: 60_000,
    },
  );
  return page.evaluate((steps) => {
    const out: Record<string, number | undefined> = {};
    for (const s of steps)
      out[s] = performance.getEntriesByName(`ensydo:${s}`, 'mark')[0]?.startTime;
    const painted = performance.getEntriesByName('ensydo:painted')[0] as
      PerformanceMark | undefined;
    out.rows = (painted?.detail as { rows?: number } | undefined)?.rows;
    out.files = performance
      .getEntriesByType('resource')
      .filter(
        (r) => /\/_app\/immutable\/.*\.js$/.test(r.name) && r.startTime < (painted?.startTime ?? 0),
      ).length;
    const until = painted?.startTime ?? 0;
    // Measures of a probe build (performance.measure('probe:…')) before the first screen
    for (const m of performance.getEntriesByType('measure'))
      if (m.name.startsWith('probe:') && m.startTime <= until)
        out[m.name] = (out[m.name] ?? 0) + m.duration;
    const long = (globalThis as { __long?: PerformanceEntry[] }).__long ?? [];
    const before = long.filter((e) => e.startTime < until);
    out['long tasks (ms)'] = before.reduce((a, e) => a + e.duration, 0);
    out['longest task'] = Math.max(0, ...before.map((e) => e.duration));
    return out;
  }, STEPS);
}

/** The time of each step from the mark before it (marks a start doesn't set are skipped) */
function deltas(m: Marks): Marks {
  const out: Marks = {};
  let last = 0;
  for (const s of STEPS) {
    const at = m[s];
    // `me` comes from the first sync's session check, mostly after the first screen
    if (at === undefined || s === 'me') continue;
    out[s] = at - last;
    last = at;
  }
  out.total = m.painted;
  out['me (at)'] = m.me;
  for (const [k, v] of Object.entries(m))
    if (k.startsWith('probe:') || ['rows', 'files', 'long tasks (ms)', 'longest task'].includes(k))
      out[k] = v;
  return out;
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

function table(results: Map<string, Marks[]>) {
  const keys = [
    ...new Set([...results.values()].flatMap((rs) => rs.flatMap((r) => Object.keys(r)))),
  ];
  const names = [...results.keys()];
  const lines = [
    `| step | ${names.map((n) => `${n} p50 / p90`).join(' | ')} |`,
    `|---|${names.map(() => '---').join('|')}|`,
  ];
  for (const k of keys) {
    const cells = names.map((n) => {
      const xs = results
        .get(n)!
        .map((r) => r[k])
        .filter((x): x is number => x !== undefined);
      return xs.length ? `${Math.round(pct(xs, 0.5))} / ${Math.round(pct(xs, 0.9))}` : '-';
    });
    lines.push(`| ${k} | ${cells.join(' | ')} |`);
  }
  return lines.join('\n');
}

/** How many records the app has stored in the browser */
const stored = (page: Page): Promise<number> =>
  page.evaluate(async () => {
    const name = (await indexedDB.databases()).find((d) => d.name?.startsWith('ensydo-'))?.name;
    if (!name) return 0;
    const db = await new Promise<IDBDatabase>((ok, fail) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
    // (Opened before the app made its tables)
    if (!db.objectStoreNames.contains('records')) return (db.close(), 0);
    const count = db.transaction('records').objectStore('records').count();
    const got = await new Promise<number>((ok) => (count.onsuccess = () => ok(count.result)));
    db.close();
    return got;
  });

async function main() {
  serve(builds[0]!);
  await startServer(false);
  await signup();
  for (let i = 1; i <= 25; i++) cli('add', `Task ${i}`);
  if (RECORDS) {
    log(`adding ${RECORDS} tasks`);
    execFileSync('pnpm', ['--silent', 'exec', 'tsx', 'dev/seed-many.ts', String(RECORDS)], {
      cwd: join(REPO, 'apps/cli'),
      stdio: 'inherit',
      env: cliEnv,
    });
  }
  const profile = mkdtempSync(join(tmpdir(), 'ensydo-start-ab-profile-'));
  let { context, page } = await browser(profile);
  try {
    await page.goto(BASE + '/');
    const welcome = page.getByRole('button', { name: 'Log in or sign up' });
    await page.locator('#email').or(welcome).first().waitFor({ timeout: 60_000 });
    if (await welcome.isVisible()) await welcome.click();
    await page.locator('#email').fill(ME);
    await page.locator('#password').fill(PASSWORD);
    await page.locator('#password').press('Enter');
    await page.getByText('Task 25').first().waitFor({ timeout: 120_000 });
    log('logged in; waiting for the first sync to store every record');
    const until = Date.now() + 30 * 60_000;
    while ((await stored(page)) < RECORDS) {
      if (Date.now() > until) throw new Error('the first sync did not store every record');
      await sleep(5000);
    }
    // Settled: the first sync's writes, tagLater and the like after the first screen
    await sleep(15_000);

    const results = new Map<string, Marks[]>(builds.map((b) => [basename(b), []]));
    const updates = new Map<string, Marks[]>(builds.map((b) => [basename(b), []]));
    const cold = new Map<string, Marks[]>(builds.map((b) => [basename(b), []]));
    for (let round = 0; round < ROUNDS; round++) {
      // The other way round every second round: the later build's starts are slower (~100 ms in a
      // new browser), whichever it is.
      for (const dir of round % 2 ? [...builds].reverse() : builds) {
        const name = basename(dir);
        if (builds.length > 1 || round > 0) {
          await stopServer();
          serve(dir);
          await startServer(true);
        }
        // The first start of this build: the service worker brings it (one load may still run
        // the one before), then it runs.
        const files = toldApartBy(dir);
        let first: Marks | null = null;
        for (let i = 0; i < 6; i++) {
          const m = await start(page, 'goto');
          const loaded = await page.evaluate(() =>
            performance.getEntriesByType('resource').map((r) => r.name),
          );
          const any = (files: string[]) => loaded.some((l) => files.some((f) => l.endsWith(f)));
          // (The same build twice, to see the noise: none of its own.)
          const runs = !any(files.foreign) && (!files.own.length || any(files.own));
          if (runs) {
            first = m;
            break;
          }
          await sleep(2000);
        }
        if (!first) throw new Error(`${name} never ran`);
        updates.get(name)!.push(deltas(first));
        await sleep(3000);
        for (let i = 0; i < 3; i++) await start(page);
        for (let i = 0; i < PER; i++) {
          const m = deltas(await start(page));
          results.get(name)!.push(m);
          // Between starts: what a start leaves to do after its first screen
          await sleep(1500);
        }
        if (args.profile) {
          const cdp = await context.newCDPSession(page);
          await cdp.send('Profiler.enable');
          await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
          await cdp.send('Profiler.start');
          await start(page);
          const { profile } = await cdp.send('Profiler.stop');
          writeFileSync(`${args.profile}-${name}-${round + 1}.cpuprofile`, JSON.stringify(profile));
          await cdp.detach();
        }
        for (let i = 0; i < COLD; i++) {
          await context.close();
          ({ context, page } = await browser(profile));
          const m = deltas(await start(page, 'goto'));
          // What the start left for later (older records, indexes) is there too by then.
          await sleep(10_000);
          m['memory (MB)'] = rendererMemory(profile);
          cold.get(name)!.push(m);
        }
        log(`${name} round ${round + 1}: ${PER} starts, rows ${results.get(name)!.at(-1)?.rows}`);
      }
    }
    console.log(`\nWarm starts (${PER * ROUNDS} per build), ms per step (from the mark before):\n`);
    console.log(table(results));
    console.log(`\nThe first start of each build (after an update), ${ROUNDS} per build:\n`);
    console.log(table(updates));
    if (COLD) {
      console.log(`\nStarts in a new browser, ${COLD * ROUNDS} per build:\n`);
      console.log(table(cold));
    }
    if (args.out)
      writeFileSync(
        args.out,
        JSON.stringify({
          results: Object.fromEntries(results),
          updates: Object.fromEntries(updates),
          cold: Object.fromEntries(cold),
        }),
      );
  } finally {
    await context.close();
  }
}

main()
  .catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await stopServer();
    restoreBuild();
  });
