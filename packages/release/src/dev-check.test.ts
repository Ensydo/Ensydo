import { describe, expect, it } from 'vitest';
import {
  cell,
  mergeShards,
  parseArgs,
  parseResults,
  preempted,
  preemptedBy,
  refusal,
  releaseRuns,
  releaseWait,
  report,
  SHARD_MIN_SPECS,
  shardsFor,
  Usage,
  USAGE,
  verdict,
  type Result,
  type Run,
} from './dev-check.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const r = (over: Partial<Result>): Result => ({
  label: 'after',
  sha: A,
  check: 'e2e',
  result: 'green',
  minutes: 3,
  ...over,
});

describe('parseArgs', () => {
  it('takes checks and options', () => {
    expect(
      parseArgs([
        '--ref',
        'HEAD~1',
        '--before',
        'base',
        '--repeat',
        '5',
        '--workflow-ref',
        'topic',
        '--attempts',
        '2',
        '--json',
        '/tmp/r.json',
        'check',
        'e2e:e2e/a.spec.ts,e2e/b.spec.ts',
        'motion',
        'android',
      ]),
    ).toEqual({
      ref: 'HEAD~1',
      before: 'base',
      repeat: 5,
      workflowRef: 'topic',
      attempts: 2,
      json: '/tmp/r.json',
      shards: 1,
      failFast: false,
      checks: ['check', 'e2e:e2e/a.spec.ts,e2e/b.spec.ts', 'motion', 'android'],
    });
  });

  it('has defaults', () => {
    expect(parseArgs(['unit'])).toMatchObject({
      ref: 'HEAD',
      before: '',
      repeat: 1,
      workflowRef: 'main',
      attempts: 3,
      json: '',
    });
  });

  it('takes e2e-coverage with and without specs (YAwGJYyg)', () => {
    expect(parseArgs(['e2e-coverage', 'e2e-coverage:e2e/a.spec.ts']).checks).toEqual([
      'e2e-coverage',
      'e2e-coverage:e2e/a.spec.ts',
    ]);
  });

  it("takes android-unit, the native code's Robolectric tests (6GBwymiv)", () => {
    expect(parseArgs(['android-unit', 'android']).checks).toEqual(['android-unit', 'android']);
  });

  it("takes desktop-e2e, the desktop app's Playwright tests (EoSCLRu6)", () => {
    expect(parseArgs(['desktop-e2e', 'e2e']).checks).toEqual(['desktop-e2e', 'e2e']);
  });

  it.each([
    [[], USAGE],
    [['--help'], USAGE],
    [['lint'], 'unknown check lint'],
    [['android:x'], 'unknown check android:x'],
    [['android-unit:x'], 'unknown check android-unit:x'],
    [['desktop-e2e:e2e/a.spec.ts'], 'unknown check desktop-e2e:e2e/a.spec.ts'],
    [['--fast', 'unit'], 'unknown option --fast'],
    [['unit', '--ref'], '--ref needs a value'],
    [['--ref', '--before', 'x', 'unit'], '--ref needs a value'],
    [['--repeat', '0', 'unit'], '--repeat takes 1–50'],
    [['--repeat', '2.5', 'unit'], '--repeat takes 1–50'],
    [['--attempts', '99', 'unit'], '--attempts takes 1–50'],
  ])('refuses %j', (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(Usage);
    expect(() => parseArgs(argv)).toThrow(message);
  });
});

const runs: Run[] = [
  { id: 1, path: 'release.yaml@refs/heads/main', status: 'in_progress', head_sha: A },
  { id: 2, path: 'e2e.yaml@refs/heads/main', status: 'completed', head_sha: B },
  { id: 3, path: 'motion.yaml@refs/heads/main', status: 'in_progress', head_sha: B },
  { id: 4, path: 'visual.yaml@refs/heads/main', status: 'waiting', head_sha: B },
  { id: 5, path: 'dev-check.yaml@refs/heads/main', status: 'in_progress', head_sha: B },
  { id: 6, path: 'ci.yaml@refs/heads/main', status: 'in_progress', head_sha: B },
];

describe('releaseRuns', () => {
  it("is release, e2e and visual runs that aren't completed; not motion, CI or dev checks", () => {
    expect(releaseRuns(runs).map((x) => x.id)).toEqual([1, 4]);
  });
});

describe('releaseWait', () => {
  it('waits for the freeze only for a commit on main', () => {
    expect(releaseWait(true, true, [])).toBe('release freeze on');
    expect(releaseWait(true, false, [])).toBe('');
    expect(releaseWait(false, true, [])).toBe('');
  });

  it('waits for queued or running release runs, on a branch too', () => {
    expect(releaseWait(false, false, runs)).toBe('run 1 (release.yaml), run 4 (visual.yaml)');
    expect(releaseWait(true, true, runs)).toBe(
      'release freeze on, run 1 (release.yaml), run 4 (visual.yaml)',
    );
    expect(releaseWait(true, false, runs.slice(1, 3))).toBe('');
  });
});

describe('refusal', () => {
  it("refuses a release run's commit", () => {
    expect(refusal(A, runs, [])).toBe(
      'a release run is on aaaaaaaa (run 1, release.yaml@refs/heads/main)',
    );
  });

  it('refuses a commit whose e2e or visual is pending', () => {
    const st = [
      { context: 'CI / check (push)', status: 'pending' },
      { context: 'visual', status: 'pending' },
    ];
    expect(refusal(B, [], st)).toBe("bbbbbbbb's visual status is pending: a release is gating it");
  });

  it('lets any other commit through', () => {
    const st = [
      { context: 'e2e', status: 'success' },
      { context: 'motion', status: 'pending' },
    ];
    expect(refusal(B, runs.slice(1, 3), st)).toBe('');
  });
});

describe('parseResults', () => {
  it("reads the result lines of a job's log, timestamps and broken lines aside", () => {
    const log = [
      '2026-11-02T00:01:02.1234567Z after: set up in 4 min',
      `2026-11-02T00:05:00.0000000Z DEVCHECK-RESULT {"label":"after","sha":"${A}","check":"check","result":"green","minutes":2}`,
      '2026-11-02T00:05:01.0000000Z DEVCHECK-RESULT {"label":"after","sha"',
      `DEVCHECK-RESULT {"label":"before","sha":"${B}","check":"e2e","result":"red","minutes":7,"tests":4,"red":1,"failures":["a.spec.ts:3 x"]}`,
    ].join('\n');
    expect(parseResults(log)).toEqual([
      { label: 'after', sha: A, check: 'check', result: 'green', minutes: 2 },
      {
        label: 'before',
        sha: B,
        check: 'e2e',
        result: 'red',
        minutes: 7,
        tests: 4,
        red: 1,
        failures: ['a.spec.ts:3 x'],
      },
    ]);
  });
});

describe('preempted', () => {
  it('tells from a result or from the log', () => {
    const log = '2026-11-02T00:01:02Z DEVCHECK-PREEMPTED by 4300 (release.yaml)\n';
    expect(preemptedBy(log)).toBe('4300 (release.yaml)');
    expect(preemptedBy('nothing')).toBe('');
    expect(preempted([r({ result: 'preempted' })], [])).toBe(true);
    expect(preempted([r({})], ['', log])).toBe(true);
    expect(preempted([r({}), r({ result: 'red' })], ['plain'])).toBe(false);
  });
});

describe('cell', () => {
  it('shows the result, counts and minutes', () => {
    expect(cell(undefined)).toBe('–');
    expect(cell(r({ check: 'unit' }))).toBe('green (3 min)');
    expect(cell(r({ tests: 10, passed: 8, red: 1, flaky: 1, result: 'red' }))).toBe(
      'red 8/10 passed, 1 red, 1 flaky (3 min)',
    );
    expect(cell(r({ tests: 2, passed: 2, red: 0, flaky: 0 }))).toBe('green 2/2 passed (3 min)');
    expect(cell(r({ check: 'android', flaky: 2 }))).toBe('green 2 flaky (3 min)');
  });
});

describe('report', () => {
  const results = [
    r({ check: 'check', result: 'red', tail: 'error one\nerror two\n' }),
    r({
      tests: 3,
      passed: 1,
      red: 1,
      flaky: 1,
      result: 'red',
      failures: ['a:1 new'],
      flakes: ['a:2 f (1/5 failed)'],
    }),
    r({ label: 'before', sha: B, check: 'check', result: 'green' }),
    r({
      label: 'before',
      sha: B,
      tests: 3,
      passed: 2,
      red: 1,
      result: 'red',
      failures: ['a:9 old'],
    }),
  ];

  it("lists after's checks with their failures", () => {
    expect(report(results, ['check', 'e2e:a.spec.ts', 'motion'], false)).toEqual([
      'RED check: red (3 min)',
      '  | error one',
      '  | error two',
      'RED e2e:a.spec.ts: red 1/3 passed, 1 red, 1 flaky (3 min)',
      '  red: a:1 new',
      '  flaky: a:2 f (1/5 failed)',
      'MISSING motion: –',
    ]);
  });

  it('adds the before/after table and what changed', () => {
    const lines = report(results, ['check', 'e2e:a.spec.ts'], true);
    expect(lines.slice(lines.indexOf(''))).toEqual([
      '',
      'check         | before                        | after',
      '--------------|-------------------------------|---------------------------------------',
      'check         | green (3 min)                 | red (3 min)',
      'e2e:a.spec.ts | red 2/3 passed, 1 red (3 min) | red 1/3 passed, 1 red, 1 flaky (3 min)',
      'new red in e2e:a.spec.ts: a:1 new',
      'fixed in e2e:a.spec.ts: a:9 old',
    ]);
  });
});

describe('verdict', () => {
  const checks = ['check', 'e2e:x'];
  it.each([
    ['green', [r({ check: 'check' }), r({})], 0],
    ['red', [r({ check: 'check' }), r({ result: 'red' })], 1],
    ['an error', [r({ check: 'check', result: 'error' }), r({})], 1],
    ['a timeout', [r({ check: 'check' }), r({ result: 'timeout' })], 1],
    [
      'refused',
      [r({ check: 'refused', result: 'refused' }), r({ check: 'check', result: 'refused' })],
      2,
    ],
    ['preempted', [r({ check: 'check', result: 'preempted' }), r({ result: 'red' })], 3],
    ['missing', [r({ check: 'check' })], 4],
    ["only before's red", [r({ check: 'check' }), r({}), r({ label: 'before', result: 'red' })], 0],
  ])('%s', (_, results, code) => {
    expect(verdict(results as Result[], checks)).toBe(code);
  });

  it('counts a missing check as preempted when the log says a release stopped the run', () => {
    const logs = ['x', 'DEVCHECK-PREEMPTED by 4300 (release.yaml)'];
    expect(verdict([r({ check: 'check' })], checks, logs)).toBe(3);
    expect(verdict([r({ check: 'check' })], checks, ['x'])).toBe(4);
  });
});

describe('shards (dAu45wOb)', () => {
  it('parses --shards 1 or 2, default 1', () => {
    expect(parseArgs(['e2e']).shards).toBe(1);
    expect(parseArgs(['--shards', '2', 'e2e']).shards).toBe(2);
    expect(() => parseArgs(['--shards', '3', 'e2e'])).toThrow('--shards takes 1 or 2');
  });

  it('shards the whole suite and long spec lists, not the short lists', () => {
    const list = (n: number) => `e2e:${Array.from({ length: n }, (_, i) => `e2e/s${i}.spec.ts`)}`;
    expect(shardsFor(['check', 'unit', 'e2e'])).toBe(2);
    expect(shardsFor(['check', list(SHARD_MIN_SPECS)])).toBe(2);
    expect(shardsFor(['check', list(SHARD_MIN_SPECS - 1)])).toBe(1);
    expect(shardsFor(['--before', A, list(3)])).toBe(1);
    expect(shardsFor(['check', 'unit', 'e2e-coverage', 'desktop-e2e'])).toBe(1);
  });

  const s1 = r({
    shard: '1/2',
    result: 'red',
    minutes: 8,
    tests: 350,
    passed: 347,
    red: 2,
    flaky: 1,
    skipped: 0,
    failures: ['a.spec.ts:1 one', 'b.spec.ts:2 two'],
    flakes: ['c.spec.ts:3 three (1/2 failed)'],
    exit: 1,
  });
  const s2 = r({
    shard: '2/2',
    minutes: 9,
    tests: 360,
    passed: 359,
    red: 0,
    flaky: 1,
    skipped: 0,
    failures: [],
    flakes: ['d.spec.ts:4 four (1/2 failed)'],
    exit: 0,
  });

  it('adds the shards of each label up into one e2e result, other checks untouched', () => {
    const check = r({ check: 'check' });
    const before = r({ label: 'before', shard: '1/2', tests: 10, passed: 10 });
    const before2 = r({ label: 'before', shard: '2/2', tests: 12, passed: 12, minutes: 4 });
    const out = mergeShards([check, s1, before, s2, before2], 2);
    expect(out).toContainEqual(check);
    expect(out.find((x) => x.label === 'after' && x.check === 'e2e')).toEqual({
      label: 'after',
      sha: A,
      check: 'e2e',
      result: 'red',
      minutes: 9,
      tests: 710,
      passed: 706,
      red: 2,
      flaky: 2,
      skipped: 0,
      failures: ['a.spec.ts:1 one', 'b.spec.ts:2 two'],
      flakes: ['c.spec.ts:3 three (1/2 failed)', 'd.spec.ts:4 four (1/2 failed)'],
      exit: 1,
      shards: 2,
    });
    expect(out.find((x) => x.label === 'before')).toMatchObject({
      result: 'green',
      tests: 22,
      minutes: 4,
    });
    expect(out.filter((x) => x.check === 'e2e')).toHaveLength(2);
    // What dev/land and the bisect read: one e2e line per label, as from an unsharded run.
    expect(verdict(out, ['check', 'e2e'])).toBe(1);
  });

  it('the worst shard wins: an error is not hidden behind the other shard red tests', () => {
    const err = r({ shard: '2/2', result: 'error', minutes: 1, exit: 1, tail: 'boom' });
    const m = mergeShards([s1, err], 2).find((x) => x.check === 'e2e')!;
    expect(m.result).toBe('error');
    expect(m.failures).toEqual(s1.failures);
    expect(m.tail).toBe('[shard 2/2] boom');
    const pre = r({ shard: '2/2', result: 'preempted', minutes: 0 });
    expect(mergeShards([s1, pre], 2)[0]!.result).toBe('preempted');
  });

  it('a timeout in one shard beside a green one is a timeout, with the non-zero exit', () => {
    const ok = r({ shard: '1/2', tests: 4, passed: 4, exit: 0 });
    const slow = r({ shard: '2/2', result: 'timeout', minutes: 80, exit: 124 });
    expect(mergeShards([ok, slow], 2)[0]).toMatchObject({
      result: 'timeout',
      minutes: 80,
      exit: 124,
    });
  });

  it('a shard without a line is an error, or preempted when a release stopped the run', () => {
    const green1 = r({ shard: '1/2', tests: 5, passed: 5 });
    const m = mergeShards([green1], 2)[0]!;
    expect(m).toMatchObject({
      result: 'error',
      tests: 5,
      tail: '[shard 2/2] shard 2/2 gave no result',
    });
    const logs = ['DEVCHECK-PREEMPTED by 4300 (release.yaml)'];
    expect(mergeShards([green1], 2, logs)[0]!.result).toBe('preempted');
  });

  it('an empty shard is fine, every shard empty is red (the list matched nothing)', () => {
    const empty = r({ shard: '2/2', tests: 0, passed: 0, minutes: 0 });
    expect(mergeShards([r({ shard: '1/2', tests: 3, passed: 3 }), empty], 2)[0]!.result).toBe(
      'green',
    );
    expect(mergeShards([r({ shard: '1/2', tests: 0, passed: 0 }), empty], 2)[0]!.result).toBe(
      'red',
    );
  });

  it('leaves an unsharded run alone', () => {
    const plain = [r({ check: 'check' }), r({ tests: 3, passed: 3 })];
    expect(mergeShards(plain, 1)).toEqual(plain);
    // A run asked for 2 that has no e2e line at all: missing, as before (verdict says 4).
    expect(mergeShards([r({ check: 'check' })], 2)).toEqual([r({ check: 'check' })]);
  });
});

describe('fail fast (8uF9nDYe)', () => {
  it('parses --fail-fast', () => {
    expect(parseArgs(['check', 'e2e']).failFast).toBe(false);
    expect(parseArgs(['--fail-fast', 'check', 'e2e']).failFast).toBe(true);
  });
  it('a stopped e2e beside a red check is red; beside the other shard’s red tests, red with them', () => {
    const stopped = r({ result: 'stopped', minutes: 2 });
    expect(verdict([r({ check: 'check', result: 'red' }), stopped], ['check', 'e2e'])).toBe(1);
    const red = r({ shard: '1/2', result: 'red', tests: 9, red: 1, failures: ['a.spec.ts:1 a'] });
    const m = mergeShards([red, { ...stopped, shard: '2/2' }], 2)[0]!;
    expect(m).toMatchObject({ result: 'red', failures: ['a.spec.ts:1 a'] });
    expect(
      mergeShards([r({ shard: '1/2', tests: 3, passed: 3 }), { ...stopped, shard: '2/2' }], 2)[0]!
        .result,
    ).toBe('stopped');
  });
});
