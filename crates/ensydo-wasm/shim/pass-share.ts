/**
 * The shim pass share (crates/AGENTS.md, "The WASM shim"): of `packages/core`'s tests, how many
 * pass against the Rust kernel. Builds the WASM, runs the tests once as TS (which ones there are:
 * those that pass) and once on the shim, and prints passing/total, the files with passing tests
 * and the unported functions that fail the most tests first. With $GITHUB_STEP_SUMMARY set (CI),
 * writes the same there. `--json <file>` also writes the numbers as JSON.
 *
 * Fails when a counted test doesn't pass on Rust (all of them do: the kernel mustn't regress before
 * the switch), or a test file marked in `ported/` doesn't pass in full (or has no tests left).
 *
 * Usage: `node crates/ensydo-wasm/shim/pass-share.ts [--json <file>]`
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { argv, env, exit } from 'node:process';
import { fileURLToPath } from 'node:url';
import { marked, NOT_KERNEL_TESTS } from './plugin.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const core = join(root, 'packages/core');
const tmp = mkdtempSync(join(tmpdir(), 'shim-'));

interface Report {
  testResults: {
    name: string;
    message?: string;
    assertionResults: { fullName: string; status: string; failureMessages?: string[] }[];
  }[];
}

function run(cmd: string, args: string[], cwd: string) {
  const r = spawnSync(cmd, args, { cwd, stdio: ['ignore', 'ignore', 'inherit'] });
  if (r.error) throw r.error;
  return r.status;
}

function vitest(name: string, cwd: string, args: string[]): Report {
  const out = join(tmp, `${name}.json`);
  run('pnpm', ['exec', 'vitest', 'run', ...args, '--reporter=json', `--outputFile=${out}`], cwd);
  return JSON.parse(readFileSync(out, 'utf8')) as Report;
}

/** `file > full name` of each test with this status, counted (two tests may share a name). */
function tests(report: Report, status: string) {
  const counts = new Map<string, number>();
  for (const f of report.testResults)
    for (const a of f.assertionResults)
      if (a.status === status) {
        const key = `${relative(join(core, 'src'), f.name)} > ${a.fullName}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
  return counts;
}

if (run(join(here, 'build.sh'), [], root) !== 0) exit(1);
const ts = vitest('ts', core, ['--project', 'core']);
const shim = vitest('shim', core, ['--config', join(here, 'core.config.ts')]);

const all = new Map(
  [...tests(ts, 'passed')].filter(
    ([key]) => !NOT_KERNEL_TESTS.includes(key.slice(0, key.indexOf(' > '))),
  ),
);
const passing = tests(shim, 'passed');
let total = 0;
let passed = 0;
const byFile = new Map<string, [number, number]>();
for (const [key, n] of all) {
  const file = key.slice(0, key.indexOf(' > '));
  const p = Math.min(n, passing.get(key) ?? 0);
  total += n;
  passed += p;
  const f = byFile.get(file) ?? [0, 0];
  byFile.set(file, [f[0] + p, f[1] + n]);
}
if (!total) {
  console.error('No core test passed as TS: nothing to measure');
  exit(1);
}

/** The first unported export each failing test (or test file) ran into. */
const blockers = new Map<string, number>();
const notPorted = /Not ported to Rust yet: (\S+ \S+)/;
for (const f of shim.testResults) {
  const file = relative(join(core, 'src'), f.name);
  const failed = f.assertionResults.filter((a) => a.status === 'failed');
  const reasons = failed.length
    ? failed.map((a) => notPorted.exec(a.failureMessages?.join('\n') ?? '')?.[1])
    : !f.message
      ? [] // Every test ran and none failed.
      : // The file failed before its tests ran: count them all.
        Array.from(
          { length: byFile.get(file)?.[1] ?? 0 },
          () => notPorted.exec(f.message ?? '')?.[1],
        );
  for (const r of reasons) blockers.set(r ?? '(other)', (blockers.get(r ?? '(other)') ?? 0) + 1);
}

/** Counted tests that fail on Rust: TS passes them, and their file isn't in not-kernel/. */
const failing = [...all]
  .filter(([key, n]) => (passing.get(key) ?? 0) < n)
  .map(([key]) => key)
  .sort();

const percent = ((100 * passed) / total).toFixed(1);
const files = [...byFile].filter(([, [p]]) => p > 0).sort(([a], [b]) => a.localeCompare(b));
const top = [...blockers].sort((a, b) => b[1] - a[1]).slice(0, 15);
console.log(`Shim pass share: ${passed}/${total} core tests pass on Rust (${percent}%)`);
for (const [file, [p, n]] of files) console.log(`  ${file}: ${p}/${n}`);
if (top.length) {
  console.log('Most failing tests ran into first:');
  for (const [what, n] of top) console.log(`  ${what}: ${n}`);
}

if (env.GITHUB_STEP_SUMMARY)
  appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    [
      '### Shim pass share',
      '',
      `**${passed}/${total}** of packages/core's tests pass on the Rust kernel (**${percent}%**).`,
      '',
      '| file | passing |',
      '|---|---:|',
      ...files.map(([file, [p, n]]) => `| ${file} | ${p}/${n} |`),
      '',
      ...(top.length
        ? [
            'Most failing tests ran into first:',
            '',
            '| not ported | tests |',
            '|---|---:|',
            ...top.map(([what, n]) => `| ${what} | ${n} |`),
            '',
          ]
        : []),
    ].join('\n'),
  );

/** Test files that pass in full on the shim, and must stay so (ported/README.md). */
const ported = marked('ported');
const broken = ported.filter((file) => {
  const [p, n] = byFile.get(file) ?? [0, 0];
  return !n || p < n;
});
for (const file of broken) {
  const [p, n] = byFile.get(file) ?? [0, 0];
  console.error(
    `::error::${file} is marked in ported/ but only ${p}/${n} of its tests pass on Rust`,
  );
}

const json = argv.indexOf('--json');
if (json > 0 && argv[json + 1])
  writeFileSync(
    argv[json + 1],
    `${JSON.stringify({ passed, total, files: Object.fromEntries(byFile) }, null, 2)}\n`,
  );

for (const key of failing.slice(0, 50))
  console.error(`::error::fails on Rust (it passes on TS): ${key}`);
if (failing.length > 50) console.error(`::error::and ${failing.length - 50} more`);
if (failing.length)
  console.error(
    'Every counted core test must pass on Rust: port what it needs to the kernel, or mark the' +
      ' file in not-kernel/ when its subject stays TS (crates/AGENTS.md, "The WASM shim").',
  );

if (broken.length || failing.length) exit(1);
