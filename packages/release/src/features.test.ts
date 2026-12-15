import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as real from '../../../features/manifest.ts';
import {
  check,
  counts,
  coverage,
  cellText,
  diffTags,
  main,
  tagsAt,
  matrix,
  tagsIn,
  validate,
  type Change,
  type Feature,
  type Manifest,
} from './features.ts';

const repoRoot = new URL('../../../', import.meta.url).pathname;

const APPS: Manifest['APPS'] = {
  web: {
    name: 'Web',
    ui: [/^web\/src\//],
    tests: [/^web\/e2e\/.*\.spec\.ts$/],
    testRoots: ['web/e2e'],
  },
  android: {
    name: 'Android',
    ui: [/^android\/src\/main\//],
    tests: [/^android\/src\/androidTest\/.*\.kt$/],
    testRoots: ['android/src/androidTest'],
  },
};
const FEATURES: Feature[] = [
  { id: 'tasks.add', title: 'Add a task', web: 'done', android: 'done' },
  { id: 'tasks.complete', title: 'Tick a task done', web: 'done', android: 'gap:AOu9VEaB' },
  { id: 'web.extension', title: 'Hand a page over', web: 'done', android: 'n/a:no browser' },
];
const M: Manifest = { APPS, FEATURES };

const change = (c: Partial<Change>): Change => ({
  commits: [],
  files: [],
  testTags: new Map(),
  before: FEATURES,
  after: FEATURES,
  addedTests: new Map(),
  ...c,
});

describe('the manifest', () => {
  it('is valid', () => {
    expect(validate(real.FEATURES)).toEqual([]);
    expect(real.FEATURES.length).toBeGreaterThan(100);
  });

  it('has every feature a test tags', () => {
    expect(coverage(repoRoot, real).unknown).toEqual([]);
  });

  it('finds the web e2e specs', () => {
    const cov = coverage(repoRoot, real);
    const web = [...cov.byApp.get('web')!.values()].flat().length + cov.untagged.get('web')!.length;
    expect(web).toBeGreaterThan(100);
  });
});

describe('validate', () => {
  it('names what is wrong', () => {
    const bad = [
      { id: 'b.one', title: 'x', web: 'done', android: 'gap:short' },
      { id: 'a.two', title: '', web: 'nope', android: 'n/a: ' },
      { id: 'Bad', title: 'y', web: 'partial:AOu9VEaB', android: 'done', ios: 'gap:' },
      { id: 'b.one', title: 'two\nlines', web: 'done', android: 'done' },
    ] as Feature[];
    expect(validate(bad)).toEqual([
      'b.one: android gap needs a task: `gap:<8-character task id>`',
      'a.two: needs a one-line title',
      'a.two: web status `nope`: one of done, partial:<task>, gap:<task>, n/a:<why>',
      'a.two: android n/a needs a reason: `n/a:<why>`',
      expect.stringContaining('Bad: the id must be'),
      'Bad: ios gap needs a task: `gap:<8-character task id>`',
      'b.one: listed twice',
      'b.one: needs a one-line title',
      'a.two: the list is sorted by id (it goes before b.one)',
    ]);
  });
});

describe('tags', () => {
  it('reads the ids in a text and in a diff', () => {
    expect(
      tagsIn(`{ tag: ['@visual', '@feature:tasks.add'] } @feature:tasks.add // @feature:a.b-c`),
    ).toEqual(['tasks.add', 'a.b-c']);
    const diff = [
      '--- a/x.spec.ts',
      '+++ b/x.spec.ts',
      " test('a', { tag: '@feature:same.line' }, () => {});",
      "+test('b', { tag: '@feature:added.one' }, () => {});",
      "-test('c', { tag: '@feature:removed.one' }, () => {});",
    ].join('\n');
    expect([...diffTags(diff, '', '')]).toEqual(['added.one', 'removed.one']);
  });

  it('finds the tags of the tests whose lines changed', () => {
    const old = [
      "import { test } from './helpers';", // 1
      '// @feature:tasks.add', // 2
      '// (a note)', // 3
      "test('adds', async () => {", // 4
      '  await one();', // 5
      '});', // 6
      "test('untagged', async () => {", // 7
      '  await two();', // 8
      '});', // 9
      '// @feature:tasks.complete', // 10
      "test('ticks', async () => {", // 11
      '  await three();', // 12
      '});', // 13
    ];
    expect(tagsAt(old, 4)).toEqual(['tasks.add']);
    expect(tagsAt(old, 7)).toEqual([]);
    expect(tagsAt(old, 0)).toEqual([]);
    const now = [...old];
    now[4] = '  await uno();';
    now.splice(11, 1);
    const diff = [
      '@@ -5 +5 @@',
      '-  await one();',
      '+  await uno();',
      '@@ -8,0 +9 @@',
      '+  // a comment in the untagged one',
      '@@ -12 +11,0 @@',
      '-  await three();',
    ].join('\n');
    expect([...diffTags(diff, old.join('\n'), now.join('\n'))].sort()).toEqual([
      'tasks.add',
      'tasks.complete',
    ]);
    // A JUnit test: the comment above its @Test.
    expect(tagsAt(['// @feature:tasks.add', '@Test', 'fun adds() {', '  go()', '}'], 3)).toEqual([
      'tasks.add',
    ]);
  });
});

describe('the matrix', () => {
  it("escapes a cell's backslashes and pipes", () => {
    expect(cellText('a | b \\ c')).toBe('a \\| b \\\\ c');
  });

  let dir = '';
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('counts the statuses and lists the tests per feature', () => {
    dir = mkdtempSync(join(tmpdir(), 'features-'));
    mkdirSync(join(dir, 'web/e2e'), { recursive: true });
    mkdirSync(join(dir, 'android/src/androidTest/x'), { recursive: true });
    writeFileSync(join(dir, 'web/e2e/add.spec.ts'), "test('a', { tag: '@feature:tasks.add' })");
    writeFileSync(join(dir, 'web/e2e/look.spec.ts'), "test('b', { tag: '@visual' })");
    writeFileSync(join(dir, 'web/e2e/helpers.ts'), '@feature:tasks.add');
    writeFileSync(
      join(dir, 'android/src/androidTest/x/AddTest.kt'),
      '// @feature:tasks.add @feature:no.such',
    );
    const cov = coverage(dir, M);
    expect(cov.unknown).toEqual(['android/src/androidTest/x/AddTest.kt: no.such']);
    expect(cov.untagged.get('web')).toEqual(['web/e2e/look.spec.ts']);
    expect(counts(FEATURES).android).toEqual({ done: 1, partial: 0, gap: 1, 'n/a': 1 });
    const md = matrix(M, cov);
    expect(md).toContain('| Web | 3 | 0 | 0 | 0 | 2 of 3 | 1 |');
    expect(md).toContain('| Android | 1 | 0 | 1 | 1 | 0 of 1 | 0 |');
    expect(md).toContain('_iOS: reserved, not tracked yet._');
    expect(md).toContain('`android/src/androidTest/x/AddTest.kt: no.such`');
    expect(md).toContain('| `tasks.add` Add a task | ✅ | ✅ | `add.spec.ts` | `AddTest.kt` |');
    expect(md).toContain(
      '| `tasks.complete` Tick a task done | ✅ | ❌ [AOu9VEaB](https://app.ensydo.com/t/AOu9VEaB) | — | — |',
    );
    expect(md).toContain('| ➖ no browser |');
  });
});

describe('the check', () => {
  const feat = { subject: 'feat(web): a new thing', body: '' };

  it('flags a feat on one app with the manifest untouched', () => {
    const { findings } = check(
      M,
      change({ commits: [feat], files: [{ path: 'web/src/a.svelte', status: 'M' }] }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]!.message).toContain("changes Web's UI, not Android's");
    expect(findings[0]!.message).toContain('Parity: <why>');
  });

  it("doesn't flag it with the manifest changed, both apps changed, or no feat", () => {
    const web = { path: 'web/src/a.svelte', status: 'M' };
    const manifest = { path: 'features/manifest.ts', status: 'M' };
    const android = { path: 'android/src/main/A.kt', status: 'M' };
    expect(check(M, change({ commits: [feat], files: [web, manifest] })).findings).toEqual([]);
    expect(check(M, change({ commits: [feat], files: [web, android] })).findings).toEqual([]);
    const fix = { subject: 'fix(web): a bug', body: '' };
    expect(check(M, change({ commits: [fix], files: [web] })).findings).toEqual([]);
  });

  it('flags a tagged feature changed on one app that the other has done', () => {
    const testTags = new Map([['web' as const, new Set(['tasks.add', 'tasks.complete'])]]);
    const { findings } = check(M, change({ testTags }));
    expect(findings.map((f) => f.message)).toEqual([
      expect.stringMatching(
        /^`tasks\.add` \(Add a task\) changed in Web's tests, and Android has it done/,
      ),
    ]);
    // The other app's tests or UI changed too, or its entry: fine.
    const both = new Map([...testTags, ['android' as const, new Set(['tasks.add'])]]);
    expect(check(M, change({ testTags: both })).findings).toEqual([]);
    const ui = [{ path: 'android/src/main/A.kt', status: 'M' }];
    expect(check(M, change({ testTags, files: ui })).findings).toEqual([]);
    const after = FEATURES.map((f) =>
      f.id === 'tasks.add' ? { ...f, android: 'partial:AOu9VEaB' as const } : f,
    );
    expect(check(M, change({ testTags, after })).findings).toEqual([]);
  });

  it("doesn't flag it when the tagged tests it changed are of features the other app lacks on record", () => {
    const files = [{ path: 'web/src/a.svelte', status: 'M' }];
    const gap = new Map([['web' as const, new Set(['tasks.complete'])]]);
    expect(check(M, change({ commits: [feat], files, testTags: gap })).findings).toEqual([]);
    const done = new Map([['web' as const, new Set(['tasks.complete', 'tasks.add'])]]);
    expect(check(M, change({ commits: [feat], files, testTags: done })).findings).toHaveLength(2);
  });

  it('reads the trailer only in the last paragraph', () => {
    const files = [{ path: 'web/src/a.svelte', status: 'M' }];
    const mid = { subject: 'feat(web): x', body: 'Parity: here it is prose\n\nCo-Authored-By: x' };
    expect(check(M, change({ commits: [mid], files })).waived).toBeNull();
  });

  it('is waived by a Parity trailer', () => {
    const waiver = {
      subject: 'feat(web): focus ring',
      body: 'Why.\n\nParity: web-only focus ring\n',
    };
    const r = check(
      M,
      change({ commits: [waiver], files: [{ path: 'web/src/a.svelte', status: 'M' }] }),
    );
    expect(r).toEqual({ findings: [], waived: 'web-only focus ring' });
  });

  it('flags unknown ids and an invalid manifest even when waived, and notes untagged new tests', () => {
    const r = check(
      M,
      change({
        commits: [{ subject: 'test: x', body: 'Parity: none' }],
        testTags: new Map([['android', new Set(['no.such'])]]),
        after: [...FEATURES, { id: 'x', title: 't', web: 'done', android: 'done' }],
        addedTests: new Map([
          ['web/e2e/new.spec.ts', "test('x', () => {})"],
          ['web/e2e/tagged.spec.ts', "test('x', { tag: '@feature:tasks.add' }, () => {})"],
        ]),
      }),
    );
    expect(r.findings.map((f) => `${f.level}: ${f.message.slice(0, 50)}`)).toEqual([
      expect.stringMatching(/^warning: features\/manifest\.ts: x: the id must be/),
      'warning: A Android test names `@feature:no.such`, which fea',
      'notice: web/e2e/new.spec.ts is a new UI test without a `@f',
    ]);
  });
});

describe('the command', () => {
  let dir = '';
  const git = (...a: string[]) =>
    execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('prints the matrix and checks a range of commits', async () => {
    dir = mkdtempSync(join(tmpdir(), 'features-cmd-'));
    const manifest = (android: string) =>
      [
        "export const APPS = { web: { name: 'Web', ui: [/^web\\/src\\//], tests: [/^web\\/e2e\\/.*\\.spec\\.ts$/], testRoots: ['web/e2e'] },",
        "  android: { name: 'Android', ui: [/^android\\//], tests: [/^android\\/.*Test\\.kt$/], testRoots: ['android'] } };",
        `export const FEATURES = [{ id: 'tasks.add', title: 'Add a task', web: 'done', android: '${android}' }];`,
      ].join('\n');
    mkdirSync(join(dir, 'features'));
    mkdirSync(join(dir, 'web/e2e'), { recursive: true });
    mkdirSync(join(dir, 'web/src'), { recursive: true });
    writeFileSync(join(dir, 'features/manifest.ts'), manifest('done'));
    const spec = (body: string) =>
      [
        '// @feature:tasks.add',
        "test('adds', async () => {",
        '  await open();',
        body,
        '  await check();',
        '});',
        '',
      ].join('\n');
    writeFileSync(join(dir, 'web/e2e/add.spec.ts'), spec('  await add();'));
    git('init', '-q', '-b', 'main');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'chore: start');
    const base = git('rev-parse', 'HEAD');
    // A line of the tagged test changes, in a spec that moves (a rename is no new test).
    git('mv', 'web/e2e/add.spec.ts', 'web/e2e/adding.spec.ts');
    writeFileSync(join(dir, 'web/e2e/adding.spec.ts'), spec('  await addFaster();'));
    writeFileSync(join(dir, 'web/src/add.svelte'), '<p>new</p>');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'feat(web): add faster');
    const out: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((s: string) => void out.push(s));
    vi.stubEnv('GITHUB_STEP_SUMMARY', join(dir, 'summary.md'));
    vi.stubEnv('GITHUB_ACTIONS', 'true');

    expect(await main(['matrix'], dir)).toBe(0);
    expect(out.join('\n')).toContain('| `tasks.add` Add a task | ✅ | ✅ | `adding.spec.ts` | — |');

    out.length = 0;
    expect(await main(['check', base, 'HEAD'], dir)).toBe(0);
    const text = out.join('\n');
    expect(text).toContain(
      "::warning title=Feature parity::This change has a `feat` commit and changes Web's UI",
    );
    expect(text).toContain('`tasks.add` (Add a task) changed in Web');
    expect(text).not.toContain('new UI test');
    expect(await main(['check', base, 'HEAD', '--strict'], dir)).toBe(1);
    expect(await main(['nope'], dir)).toBe(2);
    vi.unstubAllEnvs();
  });
});
