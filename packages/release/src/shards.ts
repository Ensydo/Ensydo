/**
 * Shards by measured duration (s9GlegJ8), not by test count: Playwright's `--shard` cuts the suite
 * into runs of equal test counts, so the shard that gets the long tests (a motion scenario's 42
 * cases, the phone specs) runs minutes longer than the others while they wait idle.
 *
 * - A full run (the nightly, Run workflow) writes what each test took, from its gate logs (the list
 *   reporter's `(12.3s)`): `shard-timings <out.json> <log>…`, saved for the next runs (ci.yml
 *   `timings`).
 * - A sharded run (dev/gate.sh with SHARD_TIMINGS) lists its tests (`playwright test --list`), packs
 *   them into the shards by those durations (longest first, each into the shard with the least so
 *   far) and runs its own share with `--test-list`: `shard-list <n> <of> <timings.json> <out.txt>
 *   -- <playwright args>`. Every shard packs the same list with the same timings, so the shards
 *   split the suite between them exactly; it checks that its list selects exactly its tests.
 *
 * Tests without a timing (new ones) count as the median test. `--test-list` names a test by its
 * project, file and titles split on `›`: a test it can't name exactly (a `›` in a title, a title
 * that is the start of another's) goes with its whole file, as one piece.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

/** What the tests took, in seconds, per test directory (`e2e`, `e2e-motion`) and test key. */
export interface Timings {
  commit: string;
  built: string;
  tests: Record<string, Record<string, number>>;
}

/** A test as `playwright test --list` names it; `file` is relative to its test directory. */
export interface ListedTest {
  project: string;
  file: string;
  titles: string[];
}

/** A test's key in Timings: its file and titles, the way the list reporter prints them. */
export const keyOf = (t: Pick<ListedTest, 'file' | 'titles'>) => [t.file, ...t.titles].join(' › ');

const UNIT = { ms: 0.001, s: 1, m: 60, h: 3600 } as const;

/**
 * One gate log's tests (the list reporter's `✓ 12 [chromium] › e2e/x.spec.ts:4:1 › title (8.8s)`):
 * each attempt's time (a retry costs its shard time too) under its test directory and key.
 */
export function timingsFromLog(log: string): { dir: string; key: string; seconds: number }[] {
  const out: { dir: string; key: string; seconds: number }[] = [];
  const line =
    /[✓✘]\s+\d+ (?:\[[^\]]*\] › )?([^/\s]+)\/(\S+?):\d+:\d+ › (.*?)(?: \(retry #\d+\))? \((\d+(?:\.\d+)?)(ms|s|m|h)\)\s*$/;
  for (const l of log.split('\n')) {
    const m = line.exec(l);
    if (!m) continue;
    const [, dir, file, titles, n, unit] = m;
    out.push({
      dir: dir!,
      key: `${file} › ${titles}`,
      seconds: Number(n) * UNIT[unit as keyof typeof UNIT],
    });
  }
  return out;
}

/** The timings of a full run's gate logs: each test's attempts added up. */
export function buildTimings(logs: string[], commit: string, now = new Date()): Timings {
  const tests: Timings['tests'] = {};
  for (const log of logs)
    for (const { dir, key, seconds } of timingsFromLog(log)) {
      const d = (tests[dir] ??= {});
      d[key] = Math.round(((d[key] ?? 0) + seconds) * 10) / 10;
    }
  return { commit, built: now.toISOString(), tests };
}

interface JsonSuite {
  title: string;
  file?: string;
  specs?: { title: string; file: string; tests: { projectName: string }[] }[];
  suites?: JsonSuite[];
}

/**
 * The tests of `playwright test --list --reporter=json`, and their test directory's name: the
 * report's paths are relative to it (its config.rootDir), as `--test-list` wants them.
 */
export function listed(report: { config: { rootDir: string }; suites: JsonSuite[] }): {
  dir: string;
  tests: ListedTest[];
} {
  const tests: ListedTest[] = [];
  // A file's suite is titled with its path; describe blocks below it with their titles.
  const walk = (s: JsonSuite, titles: string[]) => {
    for (const spec of s.specs ?? [])
      for (const t of spec.tests)
        tests.push({ project: t.projectName, file: spec.file, titles: [...titles, spec.title] });
    for (const c of s.suites ?? []) walk(c, [...titles, c.title]);
  };
  for (const file of report.suites) walk(file, []);
  return { dir: report.config.rootDir.split(/[\\/]/).filter(Boolean).at(-1) ?? '', tests };
}

/** A piece the shards are packed from: its `--test-list` line and the tests it selects. */
export interface Piece {
  line: string;
  tests: ListedTest[];
  seconds: number;
}

const head = (project: string) => (project ? `[${project}] › ` : '');

/** Titles `--test-list` reads back as they are (it splits on `›`, or `>` without one, and trims). */
const nameable = (title: string) => title !== '' && title === title.trim() && !/[›>\n]/.test(title);

/**
 * The pieces of a list: a test each, or a whole file (per project) when one of its tests can't be
 * named exactly (see the header).
 */
export function pieces(tests: ListedTest[], weight: (t: ListedTest) => number): Piece[] {
  const byFile = new Map<string, ListedTest[]>();
  for (const t of tests) {
    const k = `${t.project}\0${t.file}`;
    byFile.set(k, [...(byFile.get(k) ?? []), t]);
  }
  const out: Piece[] = [];
  for (const group of byFile.values()) {
    const { project, file } = group[0]!;
    const names = group.map((t) => t.titles.join('\0'));
    const exact = group.every(
      (t, i) =>
        t.titles.every(nameable) &&
        // `--test-list` matches a title path's start: one that starts another would take both.
        !names.some((other, j) => j !== i && other.startsWith(`${names[i]}\0`)),
    );
    const sum = (ts: ListedTest[]) => ts.reduce((s, t) => s + weight(t), 0);
    if (!exact) out.push({ line: `${head(project)}${file}`, tests: group, seconds: sum(group) });
    else
      for (const t of group)
        out.push({
          line: `${head(project)}${[file, ...t.titles].join(' › ')}`,
          tests: [t],
          seconds: weight(t),
        });
  }
  return out;
}

/** The weight of each test: its time, or the median of the known ones (10 s with none known). */
export function weigher(known: Record<string, number> | undefined): (t: ListedTest) => number {
  const values = Object.values(known ?? {}).sort((a, b) => a - b);
  const median = values.length ? values[Math.floor(values.length / 2)]! : 10;
  return (t) => known?.[keyOf(t)] ?? median;
}

/** Packs the pieces into `count` shards: longest first, each into the lightest shard so far. */
export function pack(all: Piece[], count: number): Piece[][] {
  const shards: Piece[][] = Array.from({ length: count }, () => []);
  const load = new Array<number>(count).fill(0);
  const order = [...all].sort(
    (a, b) => b.seconds - a.seconds || (a.line < b.line ? -1 : a.line > b.line ? 1 : 0),
  );
  for (const p of order) {
    const i = load.indexOf(Math.min(...load));
    shards[i]!.push(p);
    load[i]! += p.seconds;
  }
  return shards;
}

/** Playwright's JSON list of the tests these arguments select (in apps/web, as the gate runs). */
function list(args: string[]): Parameters<typeof listed>[0] {
  const out = execFileSync(
    'pnpm',
    ['exec', 'playwright', 'test', ...args, '--list', '--reporter=json'],
    {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  return JSON.parse(out.slice(out.indexOf('{'))) as Parameters<typeof listed>[0];
}

/** cli.ts `shard-list <n> <of> <timings.json> <out.txt> -- <playwright args>`. */
export function listMain(argv: string[], run = list): number {
  const sep = argv.indexOf('--');
  const [n, of, timingsFile, out] = sep < 0 ? argv : argv.slice(0, sep);
  const args = sep < 0 ? [] : argv.slice(sep + 1);
  const shard = Number(n);
  const count = Number(of);
  if (!(shard >= 1 && shard <= count) || !timingsFile || !out) {
    console.error('shard-list <n> <of> <timings.json> <out.txt> -- <playwright args>');
    return 2;
  }
  const timings = JSON.parse(readFileSync(timingsFile, 'utf8')) as Timings;
  const { dir, tests } = listed(run(args));
  const known = timings.tests[dir];
  const shards = pack(pieces(tests, weigher(known)), count);
  const mine = shards[shard - 1]!;
  const lines = mine.map((p) => p.line).sort();
  writeFileSync(out, lines.length ? `${lines.join('\n')}\n` : '');
  const want = mine.reduce((s, p) => s + p.tests.length, 0);
  const minutes = shards.map((s) => (s.reduce((t, p) => t + p.seconds, 0) / 60).toFixed(1));
  console.log(
    `shard ${shard}/${count} by duration (timings of ${timings.commit.slice(0, 8)}, ${timings.built.slice(0, 10)}; ` +
      `${Object.keys(known ?? {}).length} known in ${dir}): ${want} of ${tests.length} tests; ` +
      `test-minutes per shard ${minutes.join(' / ')}`,
  );
  // The list must select exactly this shard's tests, or the shards would leave tests out.
  const id = (t: ListedTest) => JSON.stringify([t.project, keyOf(t)]);
  const wanted = mine.flatMap((p) => p.tests.map(id)).sort();
  const got = want
    ? listed(run([...args, '--test-list', out]))
        .tests.map(id)
        .sort()
    : [];
  if (got.join('\n') !== wanted.join('\n')) {
    console.error(
      `::error::the shard's test list selects ${got.length} other tests than its ${want}`,
    );
    return 1;
  }
  return 0;
}

/** cli.ts `shard-timings <out.json> <log>…` (GITHUB_SHA: the commit). */
export function timingsMain(argv: string[], env: NodeJS.ProcessEnv = process.env): number {
  const [out, ...logs] = argv;
  if (!out || !logs.length) {
    console.error('shard-timings <out.json> <log>…');
    return 2;
  }
  const t = buildTimings(
    logs.map((f) => readFileSync(f, 'utf8')),
    env.GITHUB_SHA ?? '',
  );
  writeFileSync(out, JSON.stringify(t));
  for (const [dir, tests] of Object.entries(t.tests))
    console.log(
      `${dir}: ${Object.keys(tests).length} tests, ${(Object.values(tests).reduce((a, b) => a + b, 0) / 60).toFixed(0)} test-minutes`,
    );
  return Object.keys(t.tests).length ? 0 : 1;
}
