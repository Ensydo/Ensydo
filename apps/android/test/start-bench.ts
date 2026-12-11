/**
 * How fast the Android app starts cold to its first tasks, on an emulator: the "app start" span's
 * marks (telemetry-otel.ts; ms since the WebView's navigation), median of `--runs` cold starts
 * per APK, for an A/B of builds (ZZTLDSVA: the start's preloads, the Keystore calls).
 *
 *   ANDROID_SERIAL=emulator-5584 TEST_INSTANCE=8 pnpm -C apps/android exec tsx test/start-bench.ts \
 *     a.apk b.apk [--runs 12] [--records 12000] [--per 8] [--out runs.json]
 *
 * Each APK is a debug build whose default server is this run's e2e server (`test/build-debug.sh
 * http://localhost:<8790 + 10 × TEST_INSTANCE>`). Per APK: installed fresh, logged in as a user
 * with 25 tasks (made with the CLI), then force-stopped and started again `--runs` times; the
 * APKs take turns, so drift (the emulator warming up, other sessions' load) hits all alike.
 * The emulator's Keystore is software and its CPU the host's: compare builds, not with phones.
 * Needs Postgres for the e2e server (`pnpm db:up`).
 *
 * The Keystore calls before the first screen (`ensydo:vault` measures: count, round trips, queued,
 * in the Keystore) and, from APKs that have it, the native start (NativePlugin.startTimes) are
 * reported too (NyeOW4tD). A probe build's `probe:` measures are summed and its `probe-` marks reported as times; with
 * `BENCH_SHIFTS=1`, each start's layout shifts (in the 4 s after `painted`) are logged with what moved.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { _android, type AndroidDevice } from '@playwright/test';
import { leaseTestInstance } from '../../server/dev/test-lease';
import { START_MARKS } from '../../web/src/lib/telemetry-start';

const { values: args, positionals: apks } = parseArgs({
  options: {
    runs: { type: 'string', default: '12' },
    records: { type: 'string', default: '0' },
    out: { type: 'string' },
    /** Starts per install (default: all of them with --records, else a third) */
    per: { type: 'string' },
  },
  allowPositionals: true,
});
const RUNS = Number(args.runs);
/** Real-shaped tasks to add besides the 25 (seed-many.ts), e.g. 12000 or 50000 */
const RECORDS = Number(args.records);
const SERIAL = process.env.ANDROID_SERIAL;
if (!SERIAL) throw new Error('Set ANDROID_SERIAL to the emulator to use (adb devices)');
if (!apks.length) throw new Error('usage: start-bench.ts <apk>… [--runs N]');
// Leased for this run (auto picks one), so the e2e server it starts and restarts inherits it.
process.env.TEST_INSTANCE ??= '8';
const INSTANCE = leaseTestInstance();
const PORT = 8790 + INSTANCE * 10;
const PKG = 'com.ensydo.app';
const REPO = resolve(import.meta.dirname, '../../..');
const PASSWORD = 'correct horse battery staple';
const ME = `bench-${Date.now()}@test.example`;
const STEPS = START_MARKS.map((m) => m.slice('ensydo:'.length));

const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const adb = (...a: string[]) =>
  execFileSync('adb', ['-s', SERIAL!, ...a], { encoding: 'utf8', maxBuffer: 64 << 20 });
const sh = (cmd: string) => adb('shell', cmd);

const home = mkdtempSync(join(tmpdir(), 'ensydo-bench-cli-'));
const cli = (...a: string[]) =>
  execFileSync(
    'pnpm',
    ['--silent', '-C', join(REPO, 'apps/cli'), 'exec', 'tsx', 'src/main.ts', ...a],
    { encoding: 'utf8', env: { ...process.env, ENSYDO_HOME: home, ENSYDO_PASSWORD: PASSWORD } },
  ).trim();

/** The CLI's sign-up, with the code from the e2e server's mail file */
async function signup() {
  const mails = join(tmpdir(), `ensydo-e2e-mail-${PORT}.jsonl`);
  const p = spawn(
    'pnpm',
    [
      '--silent',
      '-C',
      join(REPO, 'apps/cli'),
      'exec',
      'tsx',
      'src/main.ts',
      'signup',
      `http://127.0.0.1:${PORT}`,
      ME,
    ],
    {
      env: { ...process.env, ENSYDO_HOME: home, ENSYDO_PASSWORD: PASSWORD },
      stdio: ['pipe', 'inherit', 'inherit'],
    },
  );
  const done = new Promise<number | null>((ok) => p.on('exit', ok));
  for (let i = 0; i < 120; i++) {
    const code = existsSync(mails)
      ? readFileSync(mails, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l) as { to: string; subject: string })
          .find((m) => m.to === ME)
          ?.subject.match(/\d{6}/)?.[0]
      : undefined;
    if (code) {
      p.stdin!.end(`${code}\n`);
      break;
    }
    await sleep(500);
  }
  if ((await done) !== 0) throw new Error('signup failed');
}

let server: ChildProcess | null = null;
async function startServer() {
  server = spawn('pnpm', ['--filter', '@ensydo/server', 'exec', 'tsx', 'dev/e2e-server.ts'], {
    cwd: REPO,
    env: { ...process.env, TEST_INSTANCE: String(INSTANCE) },
    stdio: ['ignore', 'ignore', 'inherit'],
    detached: true,
  });
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) return;
    } catch {
      // not yet
    }
    await sleep(1000);
  }
  throw new Error('the e2e server did not start');
}

async function device(): Promise<AndroidDevice> {
  const [d] = (await _android.devices()).filter((x) => x.serial() === SERIAL);
  if (!d) throw new Error(`Playwright doesn't see ${SERIAL}`);
  return d;
}

/** Installs the APK fresh and logs in; the app's first sync done. */
async function install(apk: string) {
  sh(`pm uninstall ${PKG} >/dev/null 2>&1 || true`);
  adb('install', '-r', '-g', apk);
  sh('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard');
  sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1`);
  const d = await device();
  const page = await (await d.webView({ pkg: PKG }, { timeout: 60_000 })).page();
  // The welcome screen's "Log in" (before 2026-11: "Log in or sign up")
  const start = page.getByRole('button', { name: /^Log in( or sign up)?$/ });
  await page.locator('#email').or(start).first().waitFor({ timeout: 60_000 });
  if (await start.isVisible()) await start.click();
  await page.locator('#email').fill(ME);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#password').press('Enter');
  await page.getByText('Task 25').first().waitFor({ timeout: 120_000 });
  // With many records: until the first sync stored them all
  if (RECORDS)
    await page.waitForFunction(
      async (n) => {
        const name = (await indexedDB.databases()).find((d) => d.name?.startsWith('ensydo-'))?.name;
        if (!name) return false;
        const db = await new Promise<IDBDatabase>((ok, fail) => {
          const r = indexedDB.open(name);
          r.onsuccess = () => ok(r.result);
          r.onerror = () => fail(r.error);
        });
        const count = db.transaction('records').objectStore('records').count();
        const got = await new Promise<number>((ok) => (count.onsuccess = () => ok(count.result)));
        db.close();
        return got >= n;
      },
      RECORDS,
      { timeout: 30 * 60_000, polling: 5000 },
    );
  // Settled: the first sync's writes and the device binding done
  await sleep(5000);
  await d.close();
}

/** One cold start: its marks */
async function coldStart(): Promise<Record<string, number>> {
  sh(`am force-stop ${PKG}`);
  await sleep(1500);
  // The device's clock as it's launched: the native part up to the WebView's navigation, for any
  // APK (performance.timeOrigin is the same wall clock).
  const launched = Number(sh('date +%s%3N').trim());
  sh(`am start -W -n ${PKG}/.MainActivity >/dev/null`);
  const d = await device();
  try {
    const page = await (await d.webView({ pkg: PKG }, { timeout: 60_000 })).page();
    await page.waitForFunction(
      () => performance.getEntriesByName('ensydo:painted').length > 0,
      null,
      {
        timeout: 60_000,
      },
    );
    if (process.env.BENCH_SHIFTS) {
      await sleep(4000);
      // (A string: tsx's __name helpers don't exist in the page.)
      const shifts = (await page.evaluate(`new Promise((ok) => {
        const got = [];
        const path = (n) => {
          const out = [];
          for (let e = n; e && out.length < 5; e = e.parentElement)
            out.push(e.tagName.toLowerCase() + [...e.attributes].filter((a) => a.name.startsWith('data-')).map((a) => a.name === 'data-testid' ? '#' + a.value : '[' + a.name + ']').slice(0, 3).join(''));
          return out.join(' < ');
        };
        new PerformanceObserver((l) => {
          for (const e of l.getEntries())
            got.push(Math.round(e.startTime) + 'ms ' + e.value.toFixed(3) + (e.hadRecentInput ? ' input' : '') + ': ' +
              e.sources.map((s) => path(s.node) + ' y ' + Math.round(s.previousRect.y) + '→' + Math.round(s.currentRect.y) + ' h ' + Math.round(s.previousRect.height) + '→' + Math.round(s.currentRect.height)).join(' | '));
          ok(got);
        }).observe({ type: 'layout-shift', buffered: true });
        setTimeout(() => ok(got), 500);
      })`)) as string[];
      if (shifts.length) log(`shifts:\n  ${shifts.join('\n  ')}`);
    }
    const marks = await page.evaluate(async (steps) => {
      const out: Record<string, number> = {};
      let last = 0;
      for (const s of steps) {
        const at = performance.getEntriesByName(`ensydo:${s}`, 'mark')[0]?.startTime;
        if (at === undefined) continue;
        out[s] = at;
        // `me` comes from the first sync's session check, mostly after the first screen
        if (s === 'me') continue;
        out[`Δ${s}`] = at - last;
        last = at;
      }
      const until = out.painted ?? 0;
      // Measures of a probe build (performance.measure('probe:…')) before the first screen
      for (const m of performance.getEntriesByType('measure'))
        if (m.name.startsWith('probe:') && m.startTime <= until)
          out[m.name] = (out[m.name] ?? 0) + m.duration;
      for (const mk of performance.getEntriesByType('mark'))
        if (mk.name.startsWith('probe-')) out[mk.name] = mk.startTime;
      // The Keystore calls before the first screen (native/vault-timing.ts; NyeOW4tD)
      for (const m of performance.getEntriesByName('ensydo:vault', 'measure')) {
        if (m.startTime + m.duration > until) continue;
        const d = (m as PerformanceMeasure).detail as { wait?: number; pool?: number; ms?: number };
        out['vault: calls'] = (out['vault: calls'] ?? 0) + 1;
        out['vault: round trips'] = (out['vault: round trips'] ?? 0) + m.duration;
        if (d.wait !== undefined)
          out['vault: plugin thread'] = (out['vault: plugin thread'] ?? 0) + d.wait;
        if (d.pool !== undefined) out['vault: pool'] = (out['vault: pool'] ?? 0) + d.pool;
        if (d.ms !== undefined) out['vault: in Keystore'] = (out['vault: in Keystore'] ?? 0) + d.ms;
      }
      // The native start before the navigation (NativePlugin.startTimes), in APKs that have it
      const plugins = (
        window as { Capacitor?: { Plugins?: Record<string, Record<string, unknown>> } }
      ).Capacitor?.Plugins;
      const startTimes = plugins?.Native?.startTimes as
        (() => Promise<{ process: number; activity: number; warm: number }>) | undefined;
      const t = await startTimes?.().catch(() => undefined);
      if (t) {
        if (t.activity > 0) out['native: process → activity'] = t.activity - t.process;
        out['native: process → navigation'] = performance.timeOrigin - t.process;
        out['native: Keystore warm-up'] = t.warm;
      }
      const files = performance
        .getEntriesByType('resource')
        .filter((r) => /\.js$/.test(r.name) && r.startTime < until) as PerformanceResourceTiming[];
      out['js files'] = files.length;
      out['js files: last response'] = Math.max(0, ...files.map((f) => f.responseEnd));
      out['js files: median duration'] =
        files.map((f) => f.duration).sort((a, b) => a - b)[Math.floor(files.length / 2)] ?? 0;
      out.timeOrigin = performance.timeOrigin;
      return out;
    }, STEPS);
    marks['native: launch → navigation'] = marks.timeOrigin - launched;
    delete marks.timeOrigin;
    return marks;
  } finally {
    await d.close();
  }
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const pct = (xs: number[], p: number) =>
  [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))]!;

async function main() {
  await startServer();
  adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
  await signup();
  for (let i = 1; i <= 25; i++) cli('add', `Task ${i}`);
  if (RECORDS) {
    log(`adding ${RECORDS} tasks`);
    execFileSync('pnpm', ['--silent', 'exec', 'tsx', 'test/seed-many.ts', String(RECORDS)], {
      cwd: resolve(import.meta.dirname, '..'),
      stdio: 'inherit',
      env: { ...process.env, ENSYDO_HOME: home, ENSYDO_PASSWORD: PASSWORD },
    });
  }
  const results = new Map<string, Record<string, number>[]>(apks.map((a) => [a, []]));
  // Turns: each APK is installed (and logged in) once per round of `per` starts.
  // (With many records, once per APK: its first sync takes minutes.)
  // (Under a box's changing load, take turns more often: --per 8.)
  const per = args.per ? Number(args.per) : RECORDS ? RUNS : Math.ceil(RUNS / 3);
  for (let done = 0; done < RUNS; done += per) {
    for (const apk of apks) {
      log(`${basename(apk)}: installing`);
      await install(apk);
      for (let i = 0; i < per && done + i < RUNS; i++) {
        const marks = await coldStart();
        results.get(apk)!.push(marks);
        log(
          `${basename(apk)}: ${STEPS.map((s) => `${s} ${Math.round(marks[s] ?? -1)}`).join(' · ')}`,
        );
      }
    }
  }
  for (const [apk, runs] of results) {
    const row = STEPS.map((s) => {
      const xs = runs.map((r) => r[s]).filter((x): x is number => x !== undefined);
      return `${s} ${xs.length ? Math.round(median(xs)) : '-'}`;
    });
    console.log(`${basename(apk)} (median of ${runs.length}): ${row.join(' · ')}`);
  }
  // Each step's time from the mark before, and the probes: p50 / p90 per APK
  const names = [...results.keys()];
  const keys = [...new Set([...results.values()].flatMap((rs) => rs.flatMap(Object.keys)))].filter(
    (k) => !STEPS.includes(k),
  );
  console.log(`\n| step | ${names.map((n) => `${basename(n)} p50 / p90`).join(' | ')} |`);
  console.log(`|---|${names.map(() => '---').join('|')}|`);
  for (const k of keys)
    console.log(
      `| ${k} | ${names
        .map((n) => {
          const xs = results
            .get(n)!
            .map((r) => r[k])
            .filter((x): x is number => x !== undefined);
          return xs.length ? `${Math.round(pct(xs, 0.5))} / ${Math.round(pct(xs, 0.9))}` : '-';
        })
        .join(' | ')} |`,
    );
  if (args.out) writeFileSync(args.out, JSON.stringify(Object.fromEntries(results)));
}

main()
  .catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      adb('reverse', '--remove', `tcp:${PORT}`);
    } catch {
      // gone
    }
    if (server?.pid) process.kill(-server.pid, 'SIGTERM');
  });
