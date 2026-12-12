import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildTimings,
  keyOf,
  listed,
  listMain,
  pack,
  pieces,
  timingsFromLog,
  timingsMain,
  weigher,
  type ListedTest,
} from './shards.ts';

// s9GlegJ8: shards split by what their tests took, not by how many there are.

const LOG = `
Running 4 tests using 2 workers
2026-12-12T02:23:15.3777863Z   ✓    3 [chromium] › e2e/a11y.spec.ts:4:1 › keyboard: a sheet keeps Tab inside (8.8s)
  ✘    4 [chromium] › e2e/board.spec.ts:22:1 › board › drag a card (1.2m)
  ✓    5 [chromium] › e2e/board.spec.ts:22:1 › board › drag a card (retry #1) (30.0s)
  -    6 [chromium] › e2e/board.spec.ts:40:1 › board › skipped one
  ✓    7 e2e-motion/title-path.spec.ts:84:3 › desktop › title path: Inbox → Today (850ms)
  ✓    8 [chromium] › e2e/settings.spec.ts:9:1 › Settings › Help is reachable (2.0s)
  1 failed
    [chromium] › e2e/board.spec.ts:22:1 › board › drag a card ─────────
`;

const t = (file: string, ...titles: string[]): ListedTest => ({
  project: 'chromium',
  file,
  titles,
});

describe('timings from the gate logs', () => {
  it('reads each attempt with its unit, keyed by test directory, file and titles', () => {
    expect(timingsFromLog(LOG)).toEqual([
      { dir: 'e2e', key: 'a11y.spec.ts › keyboard: a sheet keeps Tab inside', seconds: 8.8 },
      { dir: 'e2e', key: 'board.spec.ts › board › drag a card', seconds: 72 },
      { dir: 'e2e', key: 'board.spec.ts › board › drag a card', seconds: 30 },
      {
        dir: 'e2e-motion',
        key: 'title-path.spec.ts › desktop › title path: Inbox → Today',
        seconds: 0.85,
      },
      { dir: 'e2e', key: 'settings.spec.ts › Settings › Help is reachable', seconds: 2 },
    ]);
  });

  it('adds up a test’s attempts, across the shards’ logs', () => {
    const tm = buildTimings([LOG, LOG], 'abc', new Date('2026-12-12T00:00:00Z'));
    expect(tm.commit).toBe('abc');
    expect(tm.built).toBe('2026-12-12T00:00:00.000Z');
    expect(tm.tests.e2e!['board.spec.ts › board › drag a card']).toBe(204);
    expect(Object.keys(tm.tests).sort()).toEqual(['e2e', 'e2e-motion']);
  });

  it('keys a log line and a listed test the same, `›` in a title included', () => {
    const [line] = timingsFromLog(LOG.split('\n').filter((l) => l.includes('Help'))[0]!);
    expect(line!.key).toBe(keyOf(t('settings.spec.ts', 'Settings › Help is reachable')));
  });
});

describe('the listed tests', () => {
  it('reads Playwright’s JSON list: files, describe blocks, projects, its test directory', () => {
    const report = {
      config: { rootDir: '/repo/apps/web/e2e' },
      suites: [
        {
          title: 'a.spec.ts',
          file: 'a.spec.ts',
          specs: [{ title: 'top', file: 'a.spec.ts', tests: [{ projectName: 'chromium' }] }],
          suites: [
            {
              title: 'phone',
              specs: [{ title: 'inner', file: 'a.spec.ts', tests: [{ projectName: 'chromium' }] }],
            },
          ],
        },
      ],
    };
    expect(listed(report)).toEqual({
      dir: 'e2e',
      tests: [t('a.spec.ts', 'top'), t('a.spec.ts', 'phone', 'inner')],
    });
  });
});

describe('packing', () => {
  const w = weigher({ 'a.spec.ts › long': 100, 'a.spec.ts › mid': 50, 'b.spec.ts › x': 20 });

  it('a piece per test, named as --test-list reads it', () => {
    expect(pieces([t('a.spec.ts', 'long'), t('c.spec.ts', 'd', 'new')], w)).toEqual([
      { line: '[chromium] › a.spec.ts › long', tests: [t('a.spec.ts', 'long')], seconds: 100 },
      // Unknown: the median of the known ones.
      {
        line: '[chromium] › c.spec.ts › d › new',
        tests: [t('c.spec.ts', 'd', 'new')],
        seconds: 50,
      },
    ]);
    expect(pieces([{ project: '', file: 'm.spec.ts', titles: ['x'] }], w)[0]!.line).toBe(
      'm.spec.ts › x',
    );
  });

  it('a whole file when a test can’t be named exactly', () => {
    const tests = [t('s.spec.ts', 'Settings › Help'), t('s.spec.ts', 'plain')];
    expect(pieces(tests, () => 3)).toEqual([{ line: '[chromium] › s.spec.ts', tests, seconds: 6 }]);
    // A title path that starts another's: --test-list would select both for it.
    const nested = [t('n.spec.ts', 'x'), t('n.spec.ts', 'x', 'y')];
    expect(pieces(nested, () => 1).map((p) => p.line)).toEqual(['[chromium] › n.spec.ts']);
    expect(pieces([t('g.spec.ts', ' padded')], () => 1)[0]!.line).toBe('[chromium] › g.spec.ts');
    expect(pieces([t('g.spec.ts', 'a > b')], () => 1)[0]!.line).toBe('[chromium] › g.spec.ts');
  });

  it('evens the shards out by time, longest first', () => {
    const p = (line: string, seconds: number) => ({ line, tests: [], seconds });
    const shards = pack([p('a', 10), p('b', 60), p('c', 30), p('d', 30), p('e', 10)], 2);
    expect(shards.map((s) => s.map((x) => x.line))).toEqual([
      ['b', 'a'],
      ['c', 'd', 'e'],
    ]);
    // Count-based shards would have put b, c and d (120 s) against a and e (20 s).
    expect(shards.map((s) => s.reduce((n, x) => n + x.seconds, 0))).toEqual([70, 70]);
    // More shards than pieces: the rest stay empty.
    expect(pack([p('a', 1)], 3).map((s) => s.length)).toEqual([1, 0, 0]);
  });

  it('packs the same way every time, whatever order the list comes in', () => {
    const p = (line: string) => ({ line, tests: [], seconds: 5 });
    const a = pack([p('x'), p('y'), p('z'), p('w')], 2);
    const b = pack([p('w'), p('z'), p('y'), p('x')], 2);
    expect(a).toEqual(b);
  });
});

describe('shard-list', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shards-'));
  const timings = join(dir, 'timings.json');
  writeFileSync(
    timings,
    JSON.stringify({
      commit: 'abcdef123456',
      built: '2026-12-12T02:00:00Z',
      tests: { e2e: { 'a.spec.ts › long': 300, 'a.spec.ts › s1': 10, 'b.spec.ts › s2': 10 } },
    }),
  );
  const all = [
    t('a.spec.ts', 'long'),
    t('a.spec.ts', 's1'),
    t('b.spec.ts', 's2'),
    t('b.spec.ts', 's3'),
  ];
  const report = (tests: ListedTest[]) => ({
    config: { rootDir: '/repo/apps/web/e2e' },
    suites: tests.map((x) => ({
      title: x.file,
      specs: [{ title: x.titles[0]!, file: x.file, tests: [{ projectName: x.project }] }],
    })),
  });
  /** Playwright's list, with --test-list applied as Playwright reads it (by title, here). */
  const fake = (calls: string[][]) => (args: string[]) => {
    calls.push(args);
    const i = args.indexOf('--test-list');
    if (i < 0) return report(all);
    const lines = readFileSync(args[i + 1]!, 'utf8')
      .split('\n')
      .filter(Boolean);
    return report(all.filter((x) => lines.includes(`[chromium] › ${x.file} › ${x.titles[0]}`)));
  };

  it('writes each shard its tests; together they are the suite, once', () => {
    const got: string[] = [];
    for (const n of [1, 2]) {
      const out = join(dir, `s${n}.txt`);
      const calls: string[][] = [];
      expect(listMain([String(n), '2', timings, out, '--', 'e2e/a.spec.ts'], fake(calls))).toBe(0);
      expect(calls[0]).toEqual(['e2e/a.spec.ts']);
      got.push(...readFileSync(out, 'utf8').split('\n').filter(Boolean));
    }
    expect(got.sort()).toEqual(all.map((x) => `[chromium] › ${x.file} › ${x.titles[0]}`).sort());
    // The 300 s test alone in shard 1, the three short ones in shard 2.
    expect(readFileSync(join(dir, 's1.txt'), 'utf8')).toBe('[chromium] › a.spec.ts › long\n');
  });

  it('is red when its list doesn’t select exactly its tests', () => {
    const out = join(dir, 'bad.txt');
    const wrong = (args: string[]) => report(args.includes('--test-list') ? [] : all);
    expect(listMain(['2', '2', timings, out, '--'], wrong)).toBe(1);
    // As many tests as it should, but other ones: still red (one would be left out).
    const swapped = (args: string[]) =>
      report(args.includes('--test-list') ? all.slice(0, 3) : all);
    expect(listMain(['2', '2', timings, out, '--'], swapped)).toBe(1);
  });

  it('refuses a shard outside 1..of', () => {
    expect(listMain(['3', '2', timings, join(dir, 'x.txt')], fake([]))).toBe(2);
  });
});

describe('shard-timings', () => {
  it('writes the timings of a full run’s logs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'timings-'));
    const log = join(dir, 'e2e-1.log');
    writeFileSync(log, LOG);
    const out = join(dir, 'timings.json');
    expect(timingsMain([out, log], { GITHUB_SHA: 'abc123' })).toBe(0);
    const t = JSON.parse(readFileSync(out, 'utf8'));
    expect(t.commit).toBe('abc123');
    expect(Object.keys(t.tests).sort()).toEqual(['e2e', 'e2e-motion']);
  });

  it('red without logs or without a single test in them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'timings-'));
    const log = join(dir, 'empty.log');
    writeFileSync(log, 'Running 0 tests\n');
    expect(timingsMain([join(dir, 'out.json')])).toBe(2);
    expect(timingsMain([join(dir, 'out.json'), log])).toBe(1);
  });
});
