import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Git } from './git.ts';
import {
  findUndone,
  holds,
  meantReverts,
  parseLog,
  taskCodes,
  undone,
  undoneMessage,
  type Undone,
} from './land-revert.ts';

/**
 * Real repos (DJzGQc4Q): the stale copy that undid Te60Nzzu (a worktree cut from an older main,
 * `git reset --soft origin/main` after a fetch, one commit) must stop; rebased work, and the
 * ordinary ways one commit rewrites another's code, must not.
 */
let dir = '';
let git: Git;
const sh = (...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@x', '-c', 'commit.gpgsign=false', ...args],
    { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env } },
  ).trim();
const write = (files: Record<string, string | null>) => {
  for (const [p, text] of Object.entries(files)) {
    const f = join(dir, p);
    if (text === null) rmSync(f);
    else {
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, text);
    }
  }
};
const commit = (msg: string, files: Record<string, string | null>) => {
  write(files);
  sh('add', '-A');
  sh('commit', '-q', '--no-verify', '-m', msg);
  return sh('rev-parse', 'HEAD');
};
/** n lines of code with letters, numbered from `from` */
const code = (name: string, n: number, from = 1) =>
  Array.from({ length: n }, (_, i) => `export const ${name}${from + i} = ${from + i};`);
const text = (lines: string[]) => lines.join('\n') + '\n';

const A = code('a', 40);
const B = code('b', 40);
// Te60Nzzu-like: a feature that rewrites a.ts's middle, adds a module and drops an old one.
const A_FEATURE = [...A.slice(0, 10), ...code('feature', 8), ...A.slice(14, 30), ...A.slice(32)];
const NEW = text(code('scroll', 20));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'land-revert-'));
  git = new Git(dir);
  sh('init', '-q', '-b', 'main');
  commit('feat: the start', { 'a.ts': text(A), 'b.ts': text(B), 'old.ts': text(code('old', 12)) });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** main gets the feature (and a later unrelated commit) while `work` branches off before it. */
function feature(): string {
  sh('branch', 'work');
  const k = commit('feat(web): the jump menu (Te60Nzzu)', {
    'a.ts': text(A_FEATURE),
    'scroll.ts': NEW,
    'old.ts': null,
  });
  commit('fix(cli): something else (od0jCp3p)', { 'c.ts': text(code('c', 5)) });
  return k;
}

describe('findUndone on real repos', () => {
  it('stops the stale squash: an old worktree reset --soft onto main and committed', () => {
    const k = feature();
    sh('checkout', '-q', 'work');
    write({ 'b.ts': text([...B.slice(0, 20), 'export const fix = 1;', ...B.slice(20)]) });
    sh('add', '-A');
    sh('commit', '-q', '--no-verify', '-m', 'wip');
    // The worker's squash: index and files stay the old main's plus the fix.
    sh('reset', '--soft', 'main');
    sh('commit', '-q', '--no-verify', '-m', 'fix(web): the card (hBvJP1vi)');
    const found = findUndone(git, 'main', 'HEAD');
    expect(found.map((u) => u.sha)).toEqual([k]);
    expect(found[0]!.files.sort()).toEqual(['a.ts', 'old.ts', 'scroll.ts']);
    const msg = undoneMessage(found);
    expect(msg).toContain(k.slice(0, 8));
    expect(msg).toContain('feat(web): the jump menu (Te60Nzzu)');
    expect(msg).toContain('a.ts, old.ts, scroll.ts');
  });

  it('stops a stale copy of a file the worker changed too (hunk by hunk)', () => {
    const k = feature();
    sh('checkout', '-q', 'work');
    // The worker edits a.ts far from the feature, and scroll.ts never existed for them.
    const mine = [...A.slice(0, 36), 'export const mine = 1;', ...A.slice(36)];
    write({ 'a.ts': text(mine), 'old.ts': null });
    sh('add', '-A');
    sh('reset', '--soft', 'main');
    sh('commit', '-q', '--no-verify', '-m', 'fix(web): the card (hBvJP1vi)');
    // a.ts isn't byte for byte the old one: its hunks and the deleted scroll.ts tell.
    const found = findUndone(git, 'main', 'HEAD');
    expect(found.map((u) => u.sha)).toEqual([k]);
    expect(found[0]!.files).toContain('a.ts');
  });

  it('lets rebased work through, even in the same file as the feature', () => {
    feature();
    sh('checkout', '-q', 'work');
    commit('fix(web): the card (hBvJP1vi)', {
      'a.ts': text([...A.slice(0, 36), 'export const mine = 1;', ...A.slice(36)]),
      'b.ts': text(B.slice(1)),
    });
    sh('rebase', '-q', 'main');
    expect(findUndone(git, 'main', 'HEAD')).toEqual([]);
  });

  it('lets through rewriting a few lines inside a big block another commit added', () => {
    commit('test(web): a long spec (u6f80Cye)', {
      'a.ts': text([...A, ...code('spec', 60)]),
      'b.ts': text([...B, ...code('spec', 60)]),
    });
    // Like 0dd39a15 over 01e4f9ac: three lines of the 60 renamed, in both files.
    const spec = code('spec', 60).map((l, i) => (i % 20 === 5 ? l.replace('spec', 'jump') : l));
    commit('feat(web): a new menu (Te60Nzzu)', {
      'a.ts': text([...A, ...spec]),
      'b.ts': text([...B, ...spec]),
    });
    expect(findUndone(git, 'main~1', 'main')).toEqual([]);
  });

  it('lets through deleting a function another commit just added (one file)', () => {
    commit('feat(web): helpers (aaaaaaaa)', {
      'b.ts': text([...B.slice(0, 20), ...code('helper', 10), ...B.slice(20)]),
    });
    commit('refactor(web): drop the helper (bbbbbbbb)', {
      'b.ts': text([...B, 'export const x = 1;']),
    });
    expect(findUndone(git, 'main~1', 'main')).toEqual([]);
  });

  it('reports such a deletion in two files when it is most of the commit', () => {
    const k = commit('feat(web): helpers (aaaaaaaa)', {
      'a.ts': text([...A.slice(0, 20), ...code('helper', 10), ...A.slice(20)]),
      'b.ts': text([...B.slice(0, 20), ...code('helper', 10, 11), ...B.slice(20)]),
      'c.ts': text(['export const c = 1;']),
    });
    commit('refactor(web): drop it (bbbbbbbb)', {
      'a.ts': text([...A, 'export const x = 1;']),
      'b.ts': text([...B, 'export const y = 1;']),
    });
    expect(findUndone(git, 'main~1', 'main').map((u) => u.sha)).toEqual([k]);
  });

  it('lets a meant revert land: git revert, a mention, a Reverts: line, --allow-revert', () => {
    const k = feature();
    sh('revert', '--no-edit', k);
    expect(findUndone(git, 'main~1', 'main')).toEqual([]);
    sh('reset', '-q', '--hard', 'main~1');
    sh('revert', '--no-commit', k);
    sh(
      'commit',
      '-q',
      '--no-verify',
      '-m',
      `revert(web): the jump menu\n\nReverts: ${k.slice(0, 8)}`,
    );
    expect(findUndone(git, 'main~1', 'main')).toEqual([]);
    sh('reset', '-q', '--hard', 'main~1');
    sh('revert', '--no-commit', k);
    sh('commit', '-q', '--no-verify', '-m', 'fix(web): back to the old menu (xxxxxxxx)');
    expect(findUndone(git, 'main~1', 'main').map((u) => u.sha)).toEqual([k]);
    expect(findUndone(git, 'main~1', 'main', [k.slice(0, 7).toUpperCase()])).toEqual([]);
  });

  it("leaves out the landing's own task's earlier commits", () => {
    const k = commit('feat(web): step 1 (Te60Nzzu)', { 'a.ts': text(A_FEATURE), 'scroll.ts': NEW });
    commit('feat(web): step 2 goes another way (Te60Nzzu, abcdefgh)', {
      'a.ts': text(A),
      'scroll.ts': null,
    });
    expect(findUndone(git, 'main~1', 'main')).toEqual([]);
    expect(k).toBeTruthy();
  });

  it('only looks back WINDOW_DAYS', () => {
    sh('branch', 'work');
    const old = new Date(Date.now() - 30 * 86_400_000).toISOString();
    write({ 'a.ts': text(A_FEATURE), 'scroll.ts': NEW });
    sh('add', '-A');
    execFileSync(
      'git',
      [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@x',
        'commit',
        '-q',
        '--no-verify',
        '-m',
        'feat: old',
      ],
      { cwd: dir, env: { ...process.env, GIT_COMMITTER_DATE: old, GIT_AUTHOR_DATE: old } },
    );
    sh('checkout', '-q', 'work');
    sh('reset', '--soft', 'main');
    sh('commit', '-q', '--no-verify', '-m', 'fix(web): stale (hBvJP1vi)');
    expect(findUndone(git, 'main', 'HEAD')).toEqual([]);
  });

  it('catches a binary file and a re-added file brought back as they were', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3, 0, 0, 255]);
    writeFileSync(join(dir, 'icon.png'), png);
    commit('feat: an icon', {});
    sh('branch', 'work');
    writeFileSync(join(dir, 'icon.png'), Buffer.from([...png, 0, 9, 9]));
    const k = commit('feat(web): a new icon (aaaaaaaa)', {});
    const d = commit('refactor(web): old.ts goes (cccccccc)', { 'old.ts': null });
    sh('checkout', '-q', 'work');
    sh('reset', '--soft', 'main');
    sh('commit', '-q', '--no-verify', '-m', 'fix(web): stale (hBvJP1vi)');
    expect(
      findUndone(git, 'main', 'HEAD')
        .map((u) => u.sha)
        .sort(),
    ).toEqual([k, d].sort());
  });

  it('lets through moving the files a recent commit made', () => {
    commit('feat(web): foo (aaaaaaaa)', {
      'foo/a.ts': text(code('fa', 20)),
      'foo/b.ts': text(code('fb', 20)),
    });
    sh('mv', 'foo', 'bar');
    commit('refactor(web): foo is bar (bbbbbbbb)', {
      'bar/b.ts': text([...code('fb', 20), 'export const moved = 1;']),
    });
    expect(findUndone(git, 'main~1', 'main')).toEqual([]);
  });

  it('works with diff.noprefix set', () => {
    const k = feature();
    sh('config', 'diff.noprefix', 'true');
    sh('checkout', '-q', 'work');
    // Both of K's files edited by the worker too: only the hunks can tell.
    write({
      'a.ts': text([...A.slice(0, 36), 'export const mine = 1;', ...A.slice(36)]),
      'old.ts': null,
    });
    sh('add', '-A');
    sh('reset', '--soft', 'main');
    sh('commit', '-q', '--no-verify', '-m', 'fix(web): the card (hBvJP1vi)');
    expect(findUndone(git, 'main', 'HEAD').map((u) => u.sha)).toEqual([k]);
  });

  it('lets through setting back one small file of a big commit', () => {
    const flags = text(['export const fade = false;', ...code('flag', 5)]);
    commit('feat: flags', { 'flags.ts': flags });
    commit('feat(web): the fade (aaaaaaaa)', {
      'flags.ts': flags.replace('fade = false', 'fade = true'),
      'a.ts': text(A_FEATURE),
      'scroll.ts': NEW,
    });
    commit('fix(web): the fade off for now (bbbbbbbb)', { 'flags.ts': flags });
    expect(findUndone(git, 'main~1', 'main')).toEqual([]);
  });

  it('lets through cleaning up a few small lines of a commit in two files', () => {
    const MORE = [...B, ...code('more', 40)];
    /** The flag's guard line before each of `at` (from the end, so the places hold) */
    const guard = (l: string[], at: number[]) => {
      const out = [...l];
      for (const i of [...at].sort((x, y) => y - x))
        out.splice(i, 0, `if (fadeFlag.on()) go${i}();`);
      return out;
    };
    commit('feat: more', { 'b.ts': text(MORE) });
    commit('feat(web): the fade (aaaaaaaa)', {
      'a.ts': text(guard(A, [3, 15, 27])),
      'b.ts': text(guard(MORE, [5, 20, 35, 50, 65])),
    });
    // Three guard lines of the eight go, nothing else.
    commit('refactor(web): fewer fade checks (bbbbbbbb)', {
      'a.ts': text(guard(A, [27])),
      'b.ts': text(guard(MORE, [20, 35, 50, 65])),
    });
    expect(findUndone(git, 'main~1', 'main')).toEqual([]);
  });

  it('lets a reverted commit land again when the landing names it', () => {
    const k = feature();
    sh('revert', '--no-edit', k);
    const r = sh('rev-parse', 'HEAD');
    sh('revert', '--no-commit', r);
    sh('commit', '-q', '--no-verify', '-m', 'fix(web): the jump menu again (cccccccc)');
    expect(findUndone(git, 'main~1', 'main').map((u) => u.sha)).toEqual([r]);
    sh('reset', '-q', '--hard', 'main~1');
    sh('revert', '--no-commit', r);
    sh(
      'commit',
      '-q',
      '--no-verify',
      '-m',
      `fix(web): the jump menu again (cccccccc)\n\nRelands ${k.slice(0, 8)}.`,
    );
    expect(findUndone(git, 'main~1', 'main')).toEqual([]);
  });

  it('has nothing to say about an empty diff', () => {
    expect(findUndone(git, 'main', 'main')).toEqual([]);
  });
});

describe('parseLog', () => {
  it('reads raw lines, hunks by their counts, binaries and no-newline marks', () => {
    const out = [
      '\x01abc123\x1ffeat: x',
      ':100644 100644 1111111 2222222 M\tsrc/a b.ts',
      ':000000 100644 0000000 3333333 A\tpic.png',
      '',
      'diff --git a/src/a b.ts b/src/a b.ts',
      'index 1111111..2222222 100644',
      '--- a/src/a b.ts',
      '+++ b/src/a b.ts',
      '@@ -1,3 +1,3 @@ fn',
      ' keep',
      '--- a removed line that looks like a header',
      '+++ an added one',
      ' end',
      '\\ No newline at end of file',
      '@@ -9 +9 @@',
      '-x',
      '+y',
      'diff --git a/pic.png b/pic.png',
      'new file mode 100644',
      'index 0000000..3333333',
      'Binary files /dev/null and b/pic.png differ',
    ].join('\n');
    const [c] = parseLog(out);
    expect(c!.sha).toBe('abc123');
    expect(c!.subject).toBe('feat: x');
    const [a, pic] = c!.files;
    expect(a!.path).toBe('src/a b.ts');
    expect(a!.hunks).toEqual([
      {
        old: ['keep', '-- a removed line that looks like a header', 'end'],
        new: ['keep', '++ an added one', 'end'],
        minus: ['-- a removed line that looks like a header'],
        plus: ['++ an added one'],
      },
      { old: ['x'], new: ['y'], minus: ['x'], plus: ['y'] },
    ]);
    expect(pic).toMatchObject({ status: 'A', binary: true, hunks: [] });
  });
});

describe('undone', () => {
  const file = (path: string, hunks: { minus: string[]; plus: string[] }[]) => ({
    path,
    status: 'M',
    before: '1',
    after: '2',
    binary: false,
    hunks: hunks.map((h) => ({ ...h, old: h.minus, new: h.plus })),
  });
  it('ignores hunks that only reformat or only touch brackets and blank lines', () => {
    const k = {
      sha: 'k',
      subject: 'style: prettier',
      files: [
        file('a.json', [{ minus: ['"x": ["a",', '"b"]'], plus: ['"x": ["a", "b"]'] }]),
        file('b.ts', [{ minus: ['}', ''], plus: ['});'] }]),
      ],
    };
    const landing = {
      files: new Map([
        [
          'a.json',
          {
            ...file('a.json', [{ minus: ['"x": ["a", "b"]'], plus: ['"x": ["a",', '"b"]'] }]),
            before: '2',
            after: '3',
          },
        ],
        [
          'b.ts',
          { ...file('b.ts', [{ minus: ['});'], plus: ['}', ''] }]), before: '2', after: '3' },
        ],
      ]),
      content: (p: string) => (p === 'a.json' ? ['"x": ["a",', '"b"]'] : ['}', '']),
    };
    expect(undone([k], landing, () => 4)).toEqual([]);
  });
});

describe('helpers', () => {
  it('holds: a contiguous block', () => {
    expect(holds(['a', 'b', 'c'], ['b', 'c'])).toBe(true);
    expect(holds(['a', 'b', 'c'], ['a', 'c'])).toBe(false);
    expect(holds(['a'], [])).toBe(true);
    expect(holds(['a'], ['a', 'b'])).toBe(false);
  });
  it('taskCodes: the codes in a subject’s last parentheses', () => {
    expect([
      ...taskCodes([
        'feat(web): x (Te60Nzzu)',
        'fix: y (abcdefgh, 12345678)',
        'chore: z (not a code)',
      ]),
    ]).toEqual(['Te60Nzzu', 'abcdefgh', '12345678']);
  });
  it('meantReverts: shas named in messages and allowed by hand', () => {
    expect(
      meantReverts(
        [
          'revert: x\n\nThis reverts commit 0DD39A153fb08788b76de0ee192944be34cd8cf1.',
          'fix: y\n\nuntil 34f05212 turned it off',
        ],
        ['ABCDEF1'],
      ),
    ).toEqual(['abcdef1', '0dd39a153fb08788b76de0ee192944be34cd8cf1', '34f05212']);
  });
  it('undoneMessage: one row per commit, ten at most, and how to go on', () => {
    const u = (i: number): Undone => ({
      sha: `${i}`.padStart(40, 'a'),
      subject: `feat: ${i}`,
      hunks: 2,
      lines: 9,
      files: Array.from({ length: 10 }, (_, j) => `f${j}.ts`),
    });
    const one = undoneMessage([u(1)]);
    expect(one).toMatch(/undo a commit already on main/);
    expect(one).toMatch(/2 change\(s\) undone in 10 file\(s\): f0\.ts, .*f7\.ts and 2 more/);
    expect(one).toMatch(/--allow-revert/);
    const many = undoneMessage(Array.from({ length: 12 }, (_, i) => u(i)));
    expect(many).toMatch(/undo 12 commits/);
    expect(many).toMatch(/and 2 more$/m);
  });
});
