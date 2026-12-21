/**
 * The web e2e suite on the Rust kernel (ci.yml `e2e-rust`, nwRrWGTQ): how many tests pass on the
 * app built with ENSYDO_CORE=rust, and why the others fail. No dependencies: Node and `unzip`.
 *
 *   node crates/ensydo-wasm/shim/e2e-share.ts collect <report.json> <test-results dir> <out.json>
 *     One shard: Playwright's JSON report, plus the page's errors from each failed test's trace
 *     (ci.yml: `--trace=retain-on-failure`) and the core's calls each test counted (e2e/helpers.ts's
 *     `ensydo-core-calls` attachment), into a small file.
 *   node crates/ensydo-wasm/shim/e2e-share.ts report <out.json>…
 *     All shards: the pass share, the failures by cause and the calls that fell back to TS, to
 *     stdout and $GITHUB_STEP_SUMMARY.
 *   node crates/ensydo-wasm/shim/e2e-share.ts start <ts.log> <rust.log>
 *     The start times (apps/web/dev/start-bench.spec.ts's output) of the TS and the Rust build,
 *     side by side, the same way.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv, env, exit } from 'node:process';

/** Playwright's JSON report, the parts read here. */
interface Report {
  suites?: Suite[];
}
interface Suite {
  title: string;
  file?: string;
  specs?: { title: string; file: string; tests: { status: string; results: Result[] }[] }[];
  suites?: Suite[];
}
interface Result {
  status: string;
  error?: { message?: string };
  attachments?: { name: string; path?: string; body?: string }[];
}

export interface Failure {
  test: string;
  /** The first line of the test's own error */
  error: string;
  /** The page's errors and console errors, from its trace */
  page: string[];
}

export interface Shard {
  passed: number;
  /** Passed only on the retry */
  flaky: number;
  failed: number;
  skipped: number;
  failures: Failure[];
  /** The run left no report (it was killed, or didn't start): its tests are unknown */
  missing?: boolean;
  /** The core's calls, `"rust|ts module export"` → how many (packages/kernel runtime-browser.ts `ran`) */
  calls?: Record<string, number>;
}

/** The terminal's colours in Playwright's messages (ESC [ … m) */
const COLOURS = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

const firstLine = (s: string | undefined) =>
  (s ?? '')
    .replace(COLOURS, '')
    .split('\n')
    .find((l) => l.trim()) ?? '';

/**
 * An uncaught error thrown only by a script the test put in (e2e/helpers.ts's init scripts run in
 * every frame, also one that may not read localStorage): its stack has no frame but
 * `<anonymous>`. Not the app's, and on the TS build too.
 */
const testsOwn = (stack: string | undefined) => {
  const frames = (stack ?? '').split('\n').filter((l) => /^\s*at /.test(l));
  return frames.length > 0 && frames.every((l) => /^\s*at (?:\S+ \()?<anonymous>[:)]/.test(l));
};

/** The page's errors in a trace zip: uncaught ones (not the test's own) and console.error lines. */
export function traceErrors(lines: string): string[] {
  const out: string[] = [];
  for (const line of lines.split('\n')) {
    if (!line.includes('"pageError"') && !line.includes('"console"')) continue;
    let e: {
      type?: string;
      method?: string;
      messageType?: string;
      text?: string;
      params?: { error?: { error?: { message?: string; name?: string; stack?: string } } };
    };
    try {
      e = JSON.parse(line) as typeof e;
    } catch {
      continue;
    }
    if (e.method === 'pageError') {
      const err = e.params?.error?.error;
      if (err && !testsOwn(err.stack))
        out.push(firstLine(`${err.name ?? 'Error'}: ${err.message ?? ''}`));
    } else if (e.type === 'console' && e.messageType === 'error' && e.text)
      out.push(firstLine(e.text));
  }
  return [...new Set(out)];
}

/**
 * Why a test failed, as a group for the table: a shim gap (a partly ported class's missing
 * method), a panic in the kernel, an unexpected error a port threw (a TypeError and the like: the
 * binding's), another error on the page, or only the test's own check. A port's own errors (a
 * wrong password, a bad record) can be what the app expects, so they don't count as the cause.
 */
export function cause(f: Failure): string {
  const all = [...f.page, f.error];
  for (const m of all) {
    const gap = /Not ported to Rust yet: (\S+ \S+)/.exec(m);
    if (gap) return `shim gap: ${gap[1]}`;
  }
  for (const m of all)
    if (/RuntimeError|panicked at/.test(m)) return `kernel panic: ${m.slice(0, 120)}`;
  // What a port threw (packages/kernel runtime-browser.ts `threw`).
  for (const m of f.page) {
    const threw = /^ensydo-rust: (\S+ \S+) threw ((?:Type|Range|Reference|Syntax)Error)\b/.exec(m);
    if (threw) return `kernel error: ${threw[1]} threw ${threw[2]}`;
  }
  const page = f.page.find((m) => !/Failed to load resource|net::ERR_|^ensydo-rust: /.test(m));
  if (page) return `page error: ${page.slice(0, 120)}`;
  return `test only: ${f.error.slice(0, 120)}`;
}

/** Each suite's specs with its describe titles; the top suites are the files. */
function* specs(
  suites: Suite[] = [],
  path: string[] | null = null,
): Generator<[string, Suite['specs']]> {
  for (const s of suites) {
    const here = path ? [...path, s.title].filter(Boolean) : [];
    yield [here.join(' › '), s.specs];
    yield* specs(s.suites, here);
  }
}

function unzipTrace(zip: string): string {
  const r = spawnSync('unzip', ['-p', zip, '*.trace'], { maxBuffer: 1 << 28, encoding: 'utf8' });
  return r.status === 0 ? r.stdout : '';
}

/**
 * One shard's report into its counts and failures. Its traces are where the report says (in the
 * test container), else in `results`, the test-results folder copied out of it.
 */
export function collect(
  report: Report,
  results: string,
  read: (path: string) => string = unzipTrace,
): Shard {
  const local = (p: string) => {
    const at = p.lastIndexOf('/test-results/');
    return existsSync(p) || at < 0 ? p : join(results, p.slice(at + '/test-results/'.length));
  };
  const shard: Shard = { passed: 0, flaky: 0, failed: 0, skipped: 0, failures: [], calls: {} };
  const calls = shard.calls!;
  for (const [path, list] of specs(report.suites))
    for (const spec of list ?? [])
      for (const t of spec.tests) {
        for (const r of t.results)
          for (const a of r.attachments ?? [])
            if (a.name === 'ensydo-core-calls' && a.body)
              for (const [k, n] of Object.entries(
                JSON.parse(Buffer.from(a.body, 'base64').toString('utf8')) as Record<
                  string,
                  number
                >,
              ))
                calls[k] = (calls[k] ?? 0) + n;
        if (t.status === 'expected') shard.passed++;
        else if (t.status === 'flaky') shard.flaky++;
        else if (t.status === 'skipped') shard.skipped++;
        else {
          shard.failed++;
          const last = t.results.at(-1);
          const traces = t.results.flatMap((r) =>
            (r.attachments ?? [])
              .filter((a) => a.name === 'trace' && a.path)
              .map((a) => local(a.path!)),
          );
          shard.failures.push({
            test: `${spec.file} › ${[path, spec.title].filter(Boolean).join(' › ')}`,
            error: firstLine(last?.error?.message),
            page: traces.filter((p) => existsSync(p)).flatMap((p) => traceErrors(read(p))),
          });
        }
      }
  return shard;
}

/** The shards together: the pass share and a table of causes, most tests first. */
/** `stack`: what the suite ran on (E2E_SHARE_STACK; ci.yml's e2e-full-rust: the full Rust stack). */
export function summary(shards: Shard[], stack = 'the Rust kernel'): string {
  const sum = (k: keyof Omit<Shard, 'failures'>) => shards.reduce((n, s) => n + s[k], 0);
  const passed = sum('passed') + sum('flaky');
  const failed = sum('failed');
  const run = passed + failed;
  const share = run ? ((100 * passed) / run).toFixed(1) : '0.0';
  const byCause = new Map<string, string[]>();
  for (const f of shards.flatMap((s) => s.failures)) {
    const c = cause(f);
    byCause.set(c, [...(byCause.get(c) ?? []), f.test]);
  }
  const rows = [...byCause].sort((a, b) => b[1].length - a[1].length);
  const cell = (s: string) => s.replaceAll('|', '\\|').replaceAll('\n', ' ');
  const missing = shards.filter((s) => s.missing).length;
  return [
    `### Web e2e on ${stack}: ${passed}/${run} passed (${share} %)`,
    '',
    ...(missing
      ? [
          `**${missing} of ${shards.length} shards left no report: their tests aren't counted.**`,
          '',
        ]
      : []),
    `${sum('flaky')} of them only on the retry, ${sum('skipped')} skipped. The app built with`,
    'ENSYDO_CORE=rust (crates/docs/wasm-shim.md). The first run, without retries: the',
    'gate (ci.yml `e2e-rust`, pull requests) runs each failure again alone, as dev/gate.sh does.',
    ...(rows.length
      ? [
          '',
          '| Tests | Cause | For example |',
          '| ---: | --- | --- |',
          ...rows.map(([c, tests]) => `| ${tests.length} | ${cell(c)} | ${cell(tests[0]!)} |`),
        ]
      : []),
    '',
    ...callsTable(shards),
  ].join('\n');
}

/**
 * Where the core's calls ran: on the kernel, or on the TS that an unported export falls back to,
 * each such export with its count. A green run with no kernel calls hasn't tested the kernel.
 */
export function callsTable(shards: Shard[]): string[] {
  const all = new Map<string, number>();
  for (const s of shards)
    for (const [k, n] of Object.entries(s.calls ?? {})) all.set(k, (all.get(k) ?? 0) + n);
  const on = (core: string) =>
    [...all]
      .filter(([k]) => k.startsWith(`${core} `))
      .map(([k, n]) => [k.slice(core.length + 1), n] as const)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const rust = on('rust');
  const ts = on('ts');
  const gaps = on('gap');
  const total = (list: (readonly [string, number])[]) => list.reduce((n, [, c]) => n + c, 0);
  if (!all.size)
    return [
      '### Where the core ran',
      '',
      'No core calls counted: the app may not have run on the shim at all.',
      '',
    ];
  return [
    '### Where the core ran',
    '',
    `On the kernel: ${total(rust)} calls to ${rust.length} exports. Fell back to TS (not ported):`,
    `${total(ts)} calls to ${ts.length} exports.`,
    ...(ts.length
      ? [
          '',
          '| Calls | Fell back to TS |',
          '| ---: | --- |',
          ...ts.map(([k, n]) => `| ${n} | ${k} |`),
        ]
      : []),
    ...(gaps.length
      ? [
          '',
          '| Calls | Not ported (threw NotPorted) |',
          '| ---: | --- |',
          ...gaps.map(([k, n]) => `| ${n} | ${k} |`),
        ]
      : []),
    ...(rust.length
      ? [
          '',
          '<details><summary>Calls on the kernel</summary>',
          '',
          '| Calls | On the kernel |',
          '| ---: | --- |',
          ...rust.map(([k, n]) => `| ${n} | ${k} |`),
          '',
          '</details>',
        ]
      : []),
    '',
  ];
}

/** start-bench.spec.ts's medians, per setup: `phone app (median of 8): js 120 · boot 130 · …`. */
export function startTimes(log: string): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const m of log.matchAll(/^(phone app|desktop web) \(median of \d+\): (.+)$/gm)) {
    const steps = new Map<string, number>();
    for (const part of m[2]!.split(' · ')) {
      const at = part.lastIndexOf(' ');
      const n = Number(part.slice(at + 1));
      if (at > 0 && Number.isFinite(n)) steps.set(part.slice(0, at), n);
    }
    out.set(m[1]!, steps);
  }
  return out;
}

/** The steps that say how soon the app shows something, TS against Rust, per setup. */
export function startTable(ts: string, rust: string): string {
  const a = startTimes(ts);
  const b = startTimes(rust);
  const steps = ['js', 'boot', 'unlocked', 'engine', 'ready', 'painted'];
  const rows: string[] = [];
  for (const [setup, times] of a)
    for (const step of steps) {
      const x = times.get(step);
      const y = b.get(setup)?.get(step);
      if (x === undefined || y === undefined) continue;
      rows.push(`| ${setup} | ${step} | ${x} | ${y} | ${y - x >= 0 ? '+' : ''}${y - x} |`);
    }
  return [
    '### Start on the Rust kernel (ms after navigation, median)',
    '',
    'apps/web/dev/start-bench.spec.ts on one runner, the TS build and then the Rust one;',
    '`painted` is the first tasks on screen. Phone app: 4× slower CPU, no service worker.',
    '',
    ...(rows.length
      ? ['| Setup | Step | TS | Rust | Δ |', '| --- | --- | ---: | ---: | ---: |', ...rows]
      : ['No start times: the bench failed on one of the builds (its log is in the job).']),
    '',
  ].join('\n');
}

function main(args: string[]): number {
  const [cmd, ...rest] = args;
  if (cmd === 'collect' && rest.length === 3) {
    const [report, results, out] = rest as [string, string, string];
    const shard: Shard = existsSync(report)
      ? collect(JSON.parse(readFileSync(report, 'utf8')) as Report, results)
      : { passed: 0, flaky: 0, failed: 0, skipped: 0, failures: [], missing: true };
    if (!existsSync(report)) console.log(`no report at ${report}: the run didn't finish`);
    else if (existsSync(results)) console.log(`${readdirSync(results).length} failed test folders`);
    writeFileSync(out, JSON.stringify(shard, null, 1));
    console.log(`${shard.passed + shard.flaky} passed, ${shard.failed} failed`);
    return 0;
  }
  if (cmd === 'report' && rest.length) {
    const shards = rest.map((f) => JSON.parse(readFileSync(f, 'utf8')) as Shard);
    const text = summary(shards, env.E2E_SHARE_STACK || undefined);
    console.log(text);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, text);
    // A share without a shard's tests isn't the suite's: red, as it couldn't be measured.
    return shards.some((s) => s.missing) ? 1 : 0;
  }
  if (cmd === 'start' && rest.length === 2) {
    const [ts, rust] = rest.map((f) => (existsSync(f) ? readFileSync(f, 'utf8') : '')) as [
      string,
      string,
    ];
    const text = startTable(ts, rust);
    console.log(text);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, text);
    return 0;
  }
  console.error(
    'usage: e2e-share.ts collect <report.json> <test-results> <out.json> | report <out.json>… | start <ts.log> <rust.log>',
  );
  return 2;
}

if (import.meta.filename === argv[1]) exit(main(argv.slice(2)));
