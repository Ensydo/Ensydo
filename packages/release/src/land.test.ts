import { describe, expect, it } from 'vitest';
import {
  aheadRedStands,
  badCommits,
  boxChecks,
  checkAtTurn,
  earlierReds,
  EXIT,
  isTiny,
  landingArgs,
  needsFullLint,
  boxHeavy,
  checkEnv,
  unitCommand,
  wholeCommand,
  oursOnly,
  overlap,
  parseLandArgs,
  precheckPassedFor,
  recheckTold,
  recheckVerdict,
  redSince,
  rememberReds,
  specsOf,
  Stop,
  testedPackages,
  touchesAndroid,
  touchesDesktop,
  unitScript,
  type Pkg,
  type TurnWorld,
} from './land-logic.ts';

describe('badCommits', () => {
  const c = (subject: string, parents = 1) => ({ sha: 'abcdef1234', subject, parents });
  it('lets conventional commits through', () => {
    expect(badCommits([c('feat(web): x (abc)'), c('test(e2e): y'), c('Revert "fix: z"')])).toEqual(
      [],
    );
  });
  it('stops merges, fixups, WIP and other subjects, one line each', () => {
    const bad = badCommits([
      c('fix: a', 2),
      c('fixup! feat: b'),
      c('chore: wip'),
      c('chore(web): WIP on it'),
      c('wip'),
    ]);
    expect(bad).toHaveLength(5);
    expect(bad[0]).toMatch(/merge commit/);
    expect(bad[1]).toMatch(/autosquash/);
    expect(bad[2]).toMatch(/WIP commit/);
    expect(bad[3]).toMatch(/WIP commit/);
    expect(bad[4]).toMatch(/not a conventional commit/);
  });
});

describe('touchesAndroid (6GBwymiv)', () => {
  it.each([
    [['apps/android/android/app/src/main/java/com/ensydo/app/Store.kt'], true],
    [['apps/web/src/app.ts', 'apps/android/Dockerfile'], true],
    [['apps/android/README.md'], false],
    [['apps/web/src/lib/android.ts', 'dev/android-smoke.sh'], false],
    [[], false],
  ])('%j → %s', (paths, want) => {
    expect(touchesAndroid(paths)).toBe(want);
  });
});

describe('touchesDesktop (EoSCLRu6)', () => {
  it.each([
    // What the desktop app ships or runs: its own code and specs, the web app, core and client.
    [['apps/desktop/src/main.ts'], true],
    [['apps/desktop/e2e/desktop.spec.ts'], true],
    [['apps/web/src/lib/components/LoginScreen.svelte'], true],
    [['apps/web/messages/de.json'], true],
    [['apps/web/dev/preload.ts'], true],
    [['packages/core/src/quick-add.ts'], true],
    [['apps/web/src/app.css', 'README.md'], true],
    // Not: tests, docs, the web app's e2e, labs, packaging, other apps, CI.
    [['apps/web/src/lib/rows.test.ts', 'apps/web/src/lib/a.svelte.test.ts'], false],
    [['apps/desktop/README.md', 'docs/crypto.md'], false],
    [['apps/web/e2e/login.spec.ts', 'apps/web/e2e-motion/motion.spec.ts'], false],
    [['apps/web/src/routes/dev/layout/+page.svelte'], false],
    [['apps/desktop/flatpak/build.sh', 'apps/desktop/windows/README.txt'], false],
    [['apps/desktop/test/main.test.ts', 'apps/desktop/dev/portal-check/kde.sh'], false],
    [['apps/android/src/x.ts', 'apps/server/src/app.ts', 'dev/dev-check.sh'], false],
    [[], false],
  ])('%j → %s', (paths, want) => {
    expect(touchesDesktop(paths)).toBe(want);
  });
});

describe('testedPackages', () => {
  const pkgs: Pkg[] = [
    { name: '@ensydo/core', dir: 'packages/core', deps: [], scripts: ['test', 'test:coverage'] },
    { name: '@ensydo/client', dir: 'packages/client', deps: ['@ensydo/core'], scripts: [] },
    {
      name: '@ensydo/server',
      dir: 'apps/server',
      deps: ['@ensydo/core'],
      scripts: ['test', 'test:coverage'],
    },
    {
      name: '@ensydo/web',
      dir: 'apps/web',
      deps: ['@ensydo/client'],
      scripts: ['test', 'test:coverage'],
    },
    { name: '@ensydo/site', dir: 'apps/site', deps: [], scripts: ['build'] },
    { name: '@ensydo/release', dir: 'packages/release', deps: [], scripts: ['test'] },
  ];
  const names = (paths: string[]) => testedPackages(paths, pkgs).map((p) => p.name);
  it('runs the touched packages’ tests and their dependents’, through packages without tests', () => {
    expect(names(['packages/core/src/a.ts'])).toEqual([
      '@ensydo/core',
      '@ensydo/server',
      '@ensydo/web',
    ]);
    expect(names(['apps/web/src/x.svelte', 'docs/a.md'])).toEqual(['@ensydo/web']);
    expect(names(['apps/site/src/a.astro', 'AGENTS.md'])).toEqual([]);
  });
  it('takes test:coverage where there is one (the floors)', () => {
    expect(unitScript(pkgs[0]!)).toBe('test:coverage');
    expect(unitScript(pkgs[5]!)).toBe('test');
  });
});

describe('needsFullLint', () => {
  const diff = (path: string, ...lines: string[]) =>
    [
      `diff --git a/${path} b/${path}`,
      `--- a/${path}`,
      `+++ b/${path}`,
      `@@ -1 +1 @@`,
      ...lines,
    ].join('\n');
  it('for the lint setup, a tsconfig, a package.json or the lockfile', () => {
    expect(needsFullLint(diff('eslint.config.js', '-a', '+b'))).toBe(true);
    expect(needsFullLint(diff('apps/web/tsconfig.json', '-a', '+b'))).toBe(true);
    expect(needsFullLint(diff('pnpm-lock.yaml', '-a', '+b'))).toBe(true);
  });
  it('for a changed export of a shared module, not for its insides or an app file', () => {
    expect(
      needsFullLint(diff('packages/core/src/a.ts', '-export const a = 1;', '+export const a = 2;')),
    ).toBe(true);
    expect(
      needsFullLint(
        diff('apps/web/src/lib/x.svelte.ts', '-export function f() {', '+export function f(a) {'),
      ),
    ).toBe(true);
    expect(needsFullLint(diff('packages/core/src/a.ts', '-  return 1;', '+  return 2;'))).toBe(
      false,
    );
    expect(
      needsFullLint(diff('apps/web/src/routes/+page.svelte', '-export const a = 1;', '+x')),
    ).toBe(false);
    expect(needsFullLint(diff('packages/core/src/a.test.ts', '-export const a = 1;', '+x'))).toBe(
      false,
    );
  });
});

describe('red on main too', () => {
  it('keeps only our own reds, the same test by file and title', () => {
    expect(
      oursOnly(
        ['a.spec.ts:10 opens it', 'b.spec.ts:5 closes it'],
        ['a.spec.ts:12 opens it', 'c.spec.ts:1 x'],
      ),
    ).toEqual(['b.spec.ts:5 closes it']);
  });
  it('names the specs of failing tests as remote-check takes them', () => {
    expect(specsOf(['a.spec.ts:10 opens it: a: b', 'a.spec.ts:3 x', 'b.spec.ts:5 y'])).toEqual([
      'e2e/a.spec.ts',
      'e2e/b.spec.ts',
    ]);
  });
});

describe('overlap', () => {
  const sel = (all: boolean, ...specs: string[]) => ({
    all: all ? ['x'] : [],
    specs: new Map(specs.map((s) => [s, ['why']])),
  });
  it('is the specs both picked; one whole suite is the other’s specs', () => {
    expect(overlap(sel(false, 'a', 'b'), sel(false, 'b', 'c'))).toEqual(['b']);
    expect(overlap(sel(true), sel(false, 'c'))).toEqual(['c']);
    expect(overlap(sel(false, 'a'), sel(true))).toEqual(['a']);
    expect(overlap(sel(true), sel(true))).toEqual(['*']);
    expect(overlap(sel(false, 'a'), sel(false))).toEqual([]);
  });
});

describe('parseLandArgs', () => {
  it('has defaults and options', () => {
    expect(parseLandArgs([])).toEqual({
      gateFix: false,
      e2e: true,
      ci: true,
      dry: false,
      local: false,
      queue: true,
      freezeWait: 180,
      precheck: true,
      parkAfter: 90,
      allowRevert: [],
    });
    expect(
      parseLandArgs([
        '--gate-fix',
        '--no-e2e',
        '--no-ci',
        '--dry',
        '--local',
        '--no-queue',
        '--no-precheck',
        '--freeze-wait',
        '30',
        '--park-after',
        '0',
        '--allow-revert',
        '0dd39a15',
        '--allow-revert',
        'ABCDEF1234',
      ]),
    ).toEqual({
      gateFix: true,
      e2e: false,
      ci: false,
      dry: true,
      local: true,
      queue: false,
      precheck: false,
      freezeWait: 30,
      parkAfter: 0,
      allowRevert: ['0dd39a15', 'ABCDEF1234'],
    });
    expect(() => parseLandArgs(['--force'])).toThrow(/unknown option/);
    expect(() => parseLandArgs(['--allow-revert'])).toThrow(/takes a commit/);
    expect(() => parseLandArgs(['--allow-revert', 'HEAD~1'])).toThrow(/takes a commit/);
    expect(() => parseLandArgs(['--park-after', 'soon'])).toThrow(/--park-after takes minutes/);
  });
});

describe('recheckVerdict (WkhhSFgl)', () => {
  // The 8a2GPLCW landing: run 6094 red on three specs under load, its recheck green.
  const first = [
    'board-first-rows.spec.ts:16 builds the first rows first',
    'comment-bar.spec.ts:225 keeps an unsent comment',
    'layout.spec.ts:202 folds the sidebar',
  ];
  const e2e = (label: 'after' | 'before', failures: string[]) => ({
    label,
    check: 'e2e',
    result: failures.length ? 'red' : 'green',
    failures,
  });

  it('lands when the recheck on our commit is all green: the reds were flaky', () => {
    const v = recheckVerdict(first, { code: 0, results: [e2e('after', []), e2e('before', [])] });
    expect(v).toEqual({ ours: [], mains: [], flaky: first, twice: [] });
  });

  it('a test red again on ours and green on main is ours (as before)', () => {
    const v = recheckVerdict(first, {
      code: 1,
      results: [e2e('after', ['layout.spec.ts:202 folds the sidebar']), e2e('before', [])],
    });
    expect(v.ours).toEqual(['layout.spec.ts:202 folds the sidebar']);
    expect(v.flaky).toEqual(first.slice(0, 2));
  });

  it('a test red again on ours and on main is main’s, matched by file and title', () => {
    const v = recheckVerdict(first, {
      code: 1,
      results: [
        e2e('after', ['comment-bar.spec.ts:225 keeps an unsent comment']),
        e2e('before', ['comment-bar.spec.ts:221 keeps an unsent comment']),
      ],
    });
    expect(v).toEqual({
      ours: [],
      mains: ['comment-bar.spec.ts:225 keeps an unsent comment'],
      flaky: [first[0], first[2]],
      twice: [],
    });
  });

  it('a test red only in the recheck still counts', () => {
    const v = recheckVerdict(first, {
      code: 1,
      results: [e2e('after', ['layout.spec.ts:90 another']), e2e('before', [])],
    });
    expect(v.ours).toEqual(['layout.spec.ts:90 another']);
  });

  it('when the recheck couldn’t tell for our commit, every first red is ours but main’s', () => {
    for (const code of [2, 3, 4])
      expect(recheckVerdict(first, { code, results: [] })).toEqual({
        ours: first,
        mains: [],
        flaky: [],
        twice: [],
      });
    // our side timed out, main's ran: main's reds still aren't ours
    const v = recheckVerdict(first, {
      code: 1,
      results: [
        { label: 'after', check: 'e2e', result: 'timeout' },
        e2e('before', ['layout.spec.ts:202 folds the sidebar']),
      ],
    });
    expect(v.ours).toEqual(first.slice(0, 2));
    expect(v.mains).toEqual([first[2]]);
    // main's side refused (a release on it) and run again on ours alone
    expect(recheckVerdict(first, { code: 0, results: [e2e('after', [])] }).flaky).toEqual(first);
  });
});

describe('recheckTold (BZMQnkB9)', () => {
  const e2e = (label: string, result: string) => ({ label, check: 'e2e', result });
  it('says which side of the recheck ran the tests', () => {
    expect(
      recheckTold({ code: 1, results: [e2e('after', 'red'), e2e('before', 'green')] }),
    ).toEqual({ again: true, main: true });
    expect(recheckTold({ code: 0, results: [e2e('after', 'green')] })).toEqual({
      again: true,
      main: false,
    });
    expect(
      recheckTold({
        code: 1,
        results: [e2e('after', 'timeout'), { label: 'before', check: 'unit', result: 'red' }],
      }),
    ).toEqual({ again: false, main: false });
    expect(recheckTold({ code: 2, results: [e2e('after', 'red')] })).toEqual({
      again: false,
      main: false,
    });
  });

  it('a Stop carries the red parts when dev/land can name them', () => {
    const red = { checks: ['unit'], tests: [], again: false, mainGreen: false, urls: ['u'] };
    expect(new Stop(1, 'unit red', red).red).toBe(red);
    expect(new Stop(1, 'timeout').red).toBeUndefined();
  });
});

describe('checkAtTurn (7keucico)', () => {
  // A worktree whose branch sits on `base`; main is at `main` when our turn comes.
  function world(o: { base: string; main: string; conflict?: boolean }) {
    const pushed: string[] = [];
    const dropped: string[] = [];
    let base = o.base;
    let head = 'aaaa1111bbbb2222';
    const w: TurnWorld = {
      rebase: () => {
        if (o.conflict) throw new Stop(EXIT.refused, 'rebasing onto origin/main conflicts');
        const moved = base !== o.main;
        if (moved) head = `rebased-on-${o.main}`;
        base = o.main;
        return moved;
      },
      head: () => head,
      base: () => base,
      push: (sha) => {
        pushed.push(sha);
        return `land/${sha.slice(0, 12)}`;
      },
      drop: (ref) => dropped.push(ref),
    };
    return { w, pushed, dropped };
  }
  const queued = { head: 'aaaa1111bbbb2222', ref: 'land/aaaa1111bbbb', base: 'main-at-queue' };

  it('main moved while we waited: checks the rebased commit on the new base, one ref', () => {
    const f = world({ base: 'main-at-queue', main: 'main-at-turn' });
    const lines: string[] = [];
    const at = checkAtTurn(queued, f.w, (l) => lines.push(l));
    expect(at).toEqual({
      head: 'rebased-on-main-at-turn',
      ref: 'land/rebased-on-m',
      base: 'main-at-turn',
    });
    expect(f.pushed).toEqual(['rebased-on-main-at-turn']);
    expect(f.dropped).toEqual(['land/aaaa1111bbbb']);
    expect(lines.join('\n')).toMatch(/main moved while we waited/);
    // The push afterwards finds main where the check saw it: no second check at the back.
    expect(f.w.rebase()).toBe(false);
  });

  it("main didn't move: the queued commit is checked as it is, nothing pushed", () => {
    const f = world({ base: 'main-at-queue', main: 'main-at-queue' });
    expect(checkAtTurn(queued, f.w, () => {})).toEqual(queued);
    expect(f.pushed).toEqual([]);
    expect(f.dropped).toEqual([]);
  });

  it('a conflict on the new main stops as before, and keeps the queued ref for the cleanup', () => {
    const f = world({ base: 'main-at-queue', main: 'main-at-turn', conflict: true });
    expect(() => checkAtTurn(queued, f.w, () => {})).toThrow(/conflicts/);
    expect(f.pushed).toEqual([]);
    expect(f.dropped).toEqual([]);
  });
});

describe('isTiny (2026-11-18)', () => {
  it.each([
    ['30\t10\tapps/web/src/lib/a.ts\n5\t5\tapps/web/src/lib/b.ts', true],
    ['40\t11\tapps/web/src/lib/a.ts', false],
    [
      '400\t0\tapps/web/e2e/new.spec.ts\n90\t3\tdocs/landing.md\n20\t0\tpackages/core/src/x.test.ts',
      true,
    ],
    ['400\t0\tapps/web/e2e/new.spec.ts\n1\t1\tapps/web/src/lib/a.ts', false],
    ['-\t-\tassets/icon.png', false],
    ['', false],
  ])('%j → %s', (numstat, want) => {
    expect(isTiny(numstat)).toBe(want);
  });
});

describe('fail fast (8uF9nDYe)', () => {
  const NEW = 'jobs:\n  FAIL_FAST: ${{ inputs.fail_fast }}';
  it('a landing check with check or unit and e2e asks the runners to stop e2e on a red check', () => {
    expect(landingArgs(['check', 'unit'], 'e2e', NEW)).toEqual([
      '--fail-fast',
      'check',
      'unit',
      'e2e',
    ]);
    expect(landingArgs(['check'], 'e2e:e2e/a.spec.ts', NEW)).toEqual([
      '--fail-fast',
      'check',
      'e2e:e2e/a.spec.ts',
    ]);
  });
  it('not without e2e beside it, without a check, or while main’s workflow can’t', () => {
    expect(landingArgs(['check', 'unit'], '', NEW)).toEqual(['check', 'unit']);
    expect(landingArgs([], 'e2e', NEW)).toEqual(['e2e']);
    expect(landingArgs(['desktop-e2e'], 'e2e', NEW)).toEqual(['desktop-e2e', 'e2e']);
    expect(landingArgs(['check'], 'e2e', 'jobs: {}')).toEqual(['check', 'e2e']);
  });

  it('pnpm check and unit run on the box before the land queue, once, unless --no-precheck', () => {
    // Runners on: on the box only for the first check (before the ticket), not a batch's stack
    // or a re-check after main moved.
    expect(boxChecks({ precheck: true }, true, true)).toBe(true);
    expect(boxChecks({ precheck: true }, true, false)).toBe(false);
    expect(boxChecks({ precheck: false }, true, true)).toBe(false);
    // Runners off: on the box every time, as before.
    expect(boxChecks({ precheck: false }, false, false)).toBe(true);
    expect(parseLandArgs([]).precheck).toBe(true);
    expect(parseLandArgs(['--no-precheck']).precheck).toBe(false);
  });
});

describe('red twice is ours (8uF9nDYe, gMAtEoIl)', () => {
  const T = 'tasks.spec.ts:1298 copy link: the details menu copies a link that opens the task';
  // Run 7581 (the batch with e366c214): red in the whole suite; 7584: green alone, on both sides.
  const recheck = {
    code: 0,
    results: [
      { label: 'after', check: 'e2e', result: 'green', failures: [] },
      { label: 'before', check: 'e2e', result: 'green', failures: [] },
    ],
  };
  it('green on the recheck is flaky the first time', () => {
    expect(recheckVerdict([T], recheck)).toEqual({ ours: [], mains: [], flaky: [T], twice: [] });
  });
  it('green on the recheck but red in an earlier check of the branch is ours', () => {
    // An earlier check saw it at another line: the same test (file + title).
    const earlier = [T.replace(':1298 ', ':1290 ')];
    expect(recheckVerdict([T], recheck, earlier)).toEqual({
      ours: [T],
      mains: [],
      flaky: [],
      twice: [T],
    });
  });
  it('the stop message says when and where it was red before', () => {
    const log = { gMAtEoIl: { [T.replace(':1298 ', ':1290 ')]: Date.UTC(2026, 10, 17, 19, 38) } };
    expect(redSince(log, T)).toBe('on gMAtEoIl at 2026-11-17T19:38Z');
    expect(redSince({}, T)).toBe('earlier');
  });
  it('red on main in the recheck stays main’s', () => {
    const mainRed = {
      code: 1,
      results: [
        { label: 'after', check: 'e2e', result: 'green', failures: [] },
        { label: 'before', check: 'e2e', result: 'red', failures: [T] },
      ],
    };
    expect(recheckVerdict([T], mainRed, [T]).ours).toEqual([]);
  });

  it('the red log keeps a day per branch, and reads ours and the batch members’', () => {
    const h = 3_600_000;
    let log = rememberReds({}, 'gMAtEoIl', [T], 0);
    log = rememberReds(log, 'other', ['x.spec.ts:1 x'], 2 * h);
    expect(earlierReds(log, ['RRPX7eYf', 'gMAtEoIl'], 23 * h)).toEqual([T]);
    expect(earlierReds(log, ['RRPX7eYf'], 23 * h)).toEqual([]);
    // A day later it's gone, and writing drops it.
    expect(earlierReds(log, ['gMAtEoIl'], 25 * h)).toEqual([]);
    expect(rememberReds(log, 'other', [], 25 * h)).toEqual({ other: { 'x.spec.ts:1 x': 2 * h } });
  });
});

describe('box checks through heavy on the hub (FMYN93B2)', () => {
  it('knows the hub by no AGENTBOX_PEER_NAME', () => {
    expect(boxHeavy({})).toBe(true);
    expect(boxHeavy({ AGENTBOX_PEER_NAME: 'desktop' })).toBe(false);
  });
  it('pnpm check goes through heavy on the hub, at once on the desktop', () => {
    expect(checkEnv(true, true)).toEqual({ SVELTE_CHECK_FULL: '1' });
    expect(checkEnv(true, false)).toEqual({ SVELTE_CHECK_FULL: '1', HEAVY_JOB: '1' });
    expect(checkEnv(false, true)).toEqual({});
    expect(checkEnv(false, false)).toEqual({});
  });
  it('wraps the unit run in heavy only on the hub with heavy on PATH', () => {
    const a = ['--filter', '@ensydo/core', 'test'];
    expect(unitCommand(a, true, true)).toEqual({
      cmd: 'heavy',
      args: ['--kind', 'other', 'pnpm', ...a],
    });
    expect(unitCommand(a, false, true)).toEqual({ cmd: 'pnpm', args: a });
    expect(unitCommand(a, true, false)).toEqual({ cmd: 'pnpm', args: a });
  });
});

describe('whole pnpm check in one heavy job on the hub (FMYN93B2)', () => {
  it('wraps check and lint only when asked', () => {
    expect(wholeCommand('svelte-check', 'check', true)).toEqual({
      cmd: 'heavy',
      args: ['--kind', 'svelte-check', 'pnpm', 'check'],
    });
    expect(wholeCommand('eslint', 'lint', true).args).toEqual(['--kind', 'eslint', 'pnpm', 'lint']);
    expect(wholeCommand('svelte-check', 'check', false)).toEqual({ cmd: 'pnpm', args: ['check'] });
  });
});

describe('a restart skips the precheck only for the change that passed it (2W61vqES)', () => {
  it('skips when the patch is the one whose precheck went green', () => {
    expect(precheckPassedFor('abc', 'abc')).toBe(true);
  });
  it('prechecks again after a conflict resolved by hand or a new commit (jcboXspv, runs 9021/9027)', () => {
    expect(precheckPassedFor('def', 'abc')).toBe(false);
  });
  it('prechecks when the patch is unknown', () => {
    expect(precheckPassedFor('', '')).toBe(false);
    expect(precheckPassedFor('', 'abc')).toBe(false);
  });
  it('keeps the old rule for a run from before it (no record): no precheck, its place kept', () => {
    expect(precheckPassedFor('abc', null)).toBe(true);
  });
});

describe("the merge train's red check ahead stands at our turn (2W61vqES)", () => {
  const args = ['--fail-fast', 'check', 'unit', 'e2e'];
  const red = {
    tree: 't1',
    args,
    code: 1,
    results: [
      { label: 'after', check: 'check', result: 'red' },
      { label: 'after', check: 'unit', result: 'green' },
      { label: 'after', check: 'e2e', result: 'stopped' },
    ],
  };
  it('the same tree with the same checks: no second full run (53e12feb → 2a4de480, run 9014)', () => {
    expect(aheadRedStands(red, 't1', [...args])).toBe(true);
  });
  it('another tree (the head did not land as checked, or main moved): check again', () => {
    expect(aheadRedStands(red, 't2', args)).toBe(false);
  });
  it('other checks at our turn (another spec selection, android-unit now): check again', () => {
    expect(aheadRedStands(red, 't1', ['--fail-fast', 'check', 'unit', 'e2e:e2e/a.spec.ts'])).toBe(
      false,
    );
  });
  it('only a red with results stands, not an error, a cancel or nothing ahead', () => {
    expect(aheadRedStands({ ...red, code: 3 }, 't1', args)).toBe(false);
    expect(aheadRedStands({ ...red, results: [] }, 't1', args)).toBe(false);
    expect(aheadRedStands(null, 't1', args)).toBe(false);
  });
  it('a timeout or a runner error ahead (exit 1 too) checks again', () => {
    const timeout = [
      { label: 'after', check: 'check', result: 'green' },
      { label: 'after', check: 'e2e', result: 'timeout' },
    ];
    expect(aheadRedStands({ ...red, results: timeout }, 't1', args)).toBe(false);
    const error = [
      { label: 'after', check: 'check', result: 'red' },
      { label: 'after', check: 'e2e', result: 'error' },
    ];
    expect(aheadRedStands({ ...red, results: error }, 't1', args)).toBe(false);
  });
  it("main's side of a result doesn't count, only ours", () => {
    const before = [
      { label: 'before', check: 'e2e', result: 'red' },
      { label: 'after', check: 'e2e', result: 'green' },
    ];
    expect(aheadRedStands({ ...red, results: before }, 't1', args)).toBe(false);
    expect(aheadRedStands(null, 't1', args)).toBe(false);
  });
});
