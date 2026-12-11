/**
 * The decisions of dev/remote-check (src/remote-check.ts), apart from its I/O so they're unit
 * tested: its arguments, which runs are a release's, the results in a Dev check run's logs
 * (dev/dev-check.sh's `DEVCHECK-RESULT {json}` lines), the before/after table and the exit.
 */

/** A check's result, as dev/dev-check.sh prints it. */
export interface Result {
  label: 'after' | 'before';
  sha: string;
  check: string;
  /** stopped: a Playwright check cut short because check or unit was red (--fail-fast) */
  result: 'green' | 'red' | 'preempted' | 'timeout' | 'error' | 'refused' | 'stopped';
  minutes: number;
  tests?: number;
  passed?: number;
  red?: number;
  flaky?: number;
  skipped?: number;
  failures?: string[];
  flakes?: string[];
  exit?: number;
  tail?: string;
  /** One shard's line (dev/dev-check.sh E2E_SHARD): `k/n`; mergeShards adds them up */
  shard?: string;
  /** A merged line: how many shards it adds up */
  shards?: number;
  /** A merged line: a shard of it was stopped (--fail-fast), so some of its tests never ran */
  stopped?: boolean;
}

export interface Run {
  id: number;
  path: string;
  status: string;
  head_sha: string;
}

export interface Options {
  ref: string;
  before: string;
  repeat: number;
  workflowRef: string;
  checks: string[];
  attempts: number;
  /** Where to write {code, url, results} at the end (dev/land reads it), or '' */
  json: string;
  /** e2e shards (dev-check.yaml's `shards` input), 1 or 2 */
  shards: number;
  /** Stop the Playwright checks once check or unit is red (dev-check.yaml's `fail_fast`) */
  failFast: boolean;
}

export const USAGE = `dev/remote-check [options] <check>…   (a worker's long checks on the Gitea runners)
  checks: check  unit  e2e[:<spec>,<spec>…]  e2e-coverage[:<spec>,…]  motion[:<spec>,…]  android  android-unit  desktop-e2e
  --ref <rev>          what to check (default HEAD; must be pushed)
  --before <rev>       the same checks on <rev> too, with a before/after table ("base": the
                       merge-base with origin/main)
  --repeat <n>         Playwright --repeat-each n (with --retries=0, so every repeat counts)
  --workflow-ref <b>   the branch whose dev-check.yaml runs (default main)
  --attempts <n>       runs to start when a release preempts it (default 3)
  --json <file>        also writes {code, url, results} there (dev/land reads it)
  --shards <n>         the e2e check in n jobs (1 or 2; default 1), its results added up
  --fail-fast          once check or unit is red, the e2e and motion checks stop (\`stopped\`)
Exits 0 green, 1 red (or an error/timeout in a check), 2 refused, 3 preempted every time,
4 the run gave no results.`;

/** Thrown for a bad command line or a refused ref: exit 2 with the message. */
export class Usage extends Error {}

const CHECK =
  /^(check|unit|android|android-unit|desktop-e2e|(e2e|e2e-coverage|motion)(:[^\s:]+)?)$/;

export function parseArgs(argv: string[]): Options {
  const o: Options = {
    ref: 'HEAD',
    before: '',
    repeat: 1,
    workflowRef: 'main',
    checks: [],
    attempts: 3,
    json: '',
    shards: 1,
    failFast: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Usage(`${a} needs a value`);
      return v;
    };
    if (a === '--ref') o.ref = value();
    else if (a === '--before') o.before = value();
    else if (a === '--workflow-ref') o.workflowRef = value();
    else if (a === '--json') o.json = value();
    else if (a === '--fail-fast') o.failFast = true;
    else if (a === '--shards') {
      const n = Number(value());
      if (n !== 1 && n !== 2) throw new Usage('--shards takes 1 or 2');
      o.shards = n;
    } else if (a === '--repeat' || a === '--attempts') {
      const n = Number(value());
      if (!Number.isInteger(n) || n < 1 || n > 50) throw new Usage(`${a} takes 1–50`);
      if (a === '--repeat') o.repeat = n;
      else o.attempts = n;
    } else if (a === '-h' || a === '--help') throw new Usage(USAGE);
    else if (a.startsWith('-')) throw new Usage(`unknown option ${a}\n${USAGE}`);
    else if (!CHECK.test(a)) throw new Usage(`unknown check ${a}\n${USAGE}`);
    else o.checks.push(a);
  }
  if (!o.checks.length) throw new Usage(USAGE);
  return o;
}

/** Runs that are a release's while not completed: release.yaml, and e2e/visual on their own. */
export function releaseRuns(runs: Run[]): Run[] {
  return runs.filter(
    (r) => r.status !== 'completed' && /^(release|e2e|visual)\.yaml@/.test(r.path),
  );
}

/**
 * Why dev/remote-check waits before starting a run, or '' to start it: a release run is queued
 * or running (runner load; dev/dev-check.sh would stop the run anyway), or the release freeze is
 * on and the commit is on main. A branch commit doesn't wait for the freeze: that's how a gate
 * fix gets checked while its release is red and the freeze holds (kSJWOZQe; the 0.596.0 fix
 * deadlocked on it). A release's own commit is refused by refusal() either way.
 */
export function releaseWait(freeze: boolean, onMain: boolean, runs: Run[]): string {
  const active = releaseRuns(runs).map((r) => `run ${r.id} (${r.path.replace(/@.*/, '')})`);
  return [freeze && onMain ? 'release freeze on' : '', ...active].filter(Boolean).join(', ');
}

/**
 * Why a commit mustn't be checked now, or '': a release run is on it, or its e2e/visual status
 * is pending (a release is gating it).
 */
export function refusal(
  sha: string,
  runs: Run[],
  statuses: { context: string; status: string }[],
): string {
  const on = releaseRuns(runs).find((r) => r.head_sha === sha);
  if (on) return `a release run is on ${sha.slice(0, 8)} (run ${on.id}, ${on.path})`;
  const gate = statuses.find(
    (s) => (s.context === 'e2e' || s.context === 'visual') && s.status === 'pending',
  );
  if (gate) return `${sha.slice(0, 8)}'s ${gate.context} status is pending: a release is gating it`;
  return '';
}

/** The results in a job's log (lines carry a timestamp in front). */
export function parseResults(log: string): Result[] {
  const out: Result[] = [];
  for (const line of log.split('\n')) {
    const i = line.indexOf('DEVCHECK-RESULT {');
    if (i < 0) continue;
    try {
      out.push(JSON.parse(line.slice(i + 'DEVCHECK-RESULT '.length)) as Result);
    } catch {
      // A cut-off line: the check shows as missing.
    }
  }
  return out;
}

/** The release runs a job's log says preempted it. */
export function preemptedBy(log: string): string {
  return /DEVCHECK-PREEMPTED by (.*)$/m.exec(log)?.[1]?.trim() ?? '';
}

/**
 * How many shards dev/land asks for (dAu45wOb): 2 for the whole e2e suite (~700 tests, 12–20 min
 * in one job, run 7632) or a spec list of SHARD_MIN_SPECS files or more; 1 for the short lists
 * most landings run (under 50 tests, 0–2 min), where a second job's ~3 min setup buys nothing.
 */
export const SHARD_MIN_SPECS = 40;
export function shardsFor(checks: string[]): number {
  return checks.some(
    (c) => c === 'e2e' || (c.startsWith('e2e:') && c.split(',').length >= SHARD_MIN_SPECS),
  )
    ? 2
    : 1;
}

// A shard stopped by a red check beside the other shard's red tests: red, with its failures.
const WORST: Result['result'][] = [
  'refused',
  'preempted',
  'timeout',
  'error',
  'red',
  'stopped',
  'green',
];

/**
 * The e2e shards' lines (each with `shard: k/n`) added up into one `e2e` line per label, so
 * everything after (report, verdict, dev/land, the bisect) reads one result as from an unsharded
 * run. The worst result wins (an error in one shard isn't hidden behind the other's red tests);
 * counts add up, failures and flakes are joined. A shard without a line (its job died, or was
 * never picked up) counts as preempted when a release stopped the run, else as an error. Lines
 * without `shard` pass through.
 */
export function mergeShards(results: Result[], shards: number, logs: string[] = []): Result[] {
  const sharded = results.filter((r) => r.check === 'e2e' && r.shard);
  if (!sharded.length && shards < 2) return results;
  const out = results.filter((r) => !(r.check === 'e2e' && r.shard));
  const labels = [...new Set(sharded.map((r) => r.label))];
  for (const label of labels) {
    const parts = sharded.filter((r) => r.label === label);
    const n = Math.max(shards, ...parts.map((r) => Number(r.shard!.split('/')[1]) || 1));
    const seen = new Set(parts.map((r) => r.shard!.split('/')[0]));
    const missing: Result[] = [];
    for (let k = 1; k <= n; k++)
      if (!seen.has(String(k)))
        missing.push({
          label,
          sha: parts[0]!.sha,
          check: 'e2e',
          result: logs.some((l) => !!preemptedBy(l)) ? 'preempted' : 'error',
          minutes: 0,
          tail: `shard ${k}/${n} gave no result`,
          shard: `${k}/${n}`,
        });
    const all = [...parts, ...missing];
    const sum = (k: 'tests' | 'passed' | 'red' | 'flaky' | 'skipped') =>
      all.some((r) => r[k] !== undefined) ? all.reduce((t, r) => t + (r[k] ?? 0), 0) : undefined;
    const list = (k: 'failures' | 'flakes') =>
      all.some((r) => r[k]) ? all.flatMap((r) => r[k] ?? []).slice(0, 30) : undefined;
    let result = WORST[Math.min(...all.map((r) => WORST.indexOf(r.result)))]!;
    const tests = sum('tests');
    // Every shard passed but none ran a test: the list matched nothing, as unsharded (red).
    if (result === 'green' && tests === 0) result = 'red';
    const exits = all.flatMap((r) => (r.exit === undefined ? [] : [r.exit]));
    const tail = all
      .filter((r) => r.tail)
      .map((r) => `[shard ${r.shard}] ${r.tail!.trimEnd()}`)
      .join('\n');
    const merged: Result = {
      label,
      sha: parts[0]!.sha,
      check: 'e2e',
      result,
      minutes: Math.max(...all.map((r) => r.minutes)),
      tests,
      passed: sum('passed'),
      red: sum('red'),
      flaky: sum('flaky'),
      skipped: sum('skipped'),
      failures: list('failures'),
      flakes: list('flakes'),
      exit: exits.length ? (exits.find((e) => e !== 0) ?? 0) : undefined,
      tail: tail || undefined,
      shards: n,
      stopped: all.some((r) => r.result === 'stopped') || undefined,
    };
    // Without the undefined keys, like dev-check.sh's lines (the JSON dev/land reads).
    out.push(
      Object.fromEntries(
        Object.entries(merged).filter(([, v]) => v !== undefined),
      ) as unknown as Result,
    );
  }
  return out;
}

/** A check's result for the table: the result, with counts for Playwright checks. */
export function cell(r: Result | undefined): string {
  if (!r) return '–';
  const counts =
    r.tests !== undefined
      ? ` ${r.passed}/${r.tests} passed${r.red ? `, ${r.red} red` : ''}${r.flaky ? `, ${r.flaky} flaky` : ''}`
      : r.flaky
        ? ` ${r.flaky} flaky`
        : '';
  return `${r.result}${counts} (${r.minutes} min)`;
}

/** What to print: per check of `after` its result and failing tests, and the table with before. */
export function report(results: Result[], checks: string[], withBefore: boolean): string[] {
  const name = (c: string) => c.replace(/:.*/, '');
  const find = (label: string, c: string) =>
    results.find((r) => r.label === label && r.check === name(c));
  const lines: string[] = [];
  for (const c of checks) {
    const r = find('after', c);
    lines.push(`${(r?.result ?? 'missing').toUpperCase()} ${c}: ${cell(r)}`);
    for (const f of r?.failures ?? []) lines.push(`  red: ${f}`);
    for (const f of r?.flakes ?? []) lines.push(`  flaky: ${f}`);
    if (r?.tail && r.result !== 'green')
      lines.push(
        ...r.tail
          .trimEnd()
          .split('\n')
          .map((l) => `  | ${l}`),
      );
  }
  if (withBefore) {
    const rows = checks.map((c) => [c, cell(find('before', c)), cell(find('after', c))]);
    const w = [0, 1, 2].map((i) =>
      Math.max(...[['check', 'before', 'after'], ...rows].map((r) => r[i]!.length)),
    );
    const row = (r: string[]) =>
      r
        .map((v, i) => v.padEnd(w[i]!))
        .join(' | ')
        .trimEnd();
    lines.push(
      '',
      row(['check', 'before', 'after']),
      w.map((n) => '-'.repeat(n)).join('-|-'),
      ...rows.map(row),
    );
    for (const c of checks) {
      const b = new Set(find('before', c)?.failures ?? []);
      const a = new Set(find('after', c)?.failures ?? []);
      for (const f of a) if (!b.has(f)) lines.push(`new red in ${c}: ${f}`);
      for (const f of b) if (!a.has(f)) lines.push(`fixed in ${c}: ${f}`);
    }
  }
  return lines;
}

/**
 * The exit for `after`'s results: 0 green, 1 red/error/timeout, 3 preempted, 4 no results for a
 * check; refused counts as 2.
 */
export function verdict(results: Result[], checks: string[], logs: string[] = []): number {
  const after = checks.map((c) =>
    results.find((r) => r.label === 'after' && r.check === c.replace(/:.*/, '')),
  );
  if (after.some((r) => r?.result === 'refused')) return 2;
  if (after.some((r) => r?.result === 'preempted')) return 3;
  if (after.some((r) => r && r.result !== 'green')) return 1;
  // A check without a result in a run a release stopped (a cut-off log) counts as preempted.
  if (after.some((r) => !r)) return logs.some((l) => !!preemptedBy(l)) ? 3 : 4;
  return 0;
}

/** Whether any result (after or before) was cut short by a release, so the run is worth again. */
export function preempted(results: Result[], logs: string[]): boolean {
  return results.some((r) => r.result === 'preempted') || logs.some((l) => !!preemptedBy(l));
}
