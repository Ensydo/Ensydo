import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  check,
  checkCommits,
  COMMIT_FORMAT,
  GENERIC,
  globRe,
  loadPatterns,
  parseAllow,
  parsePatterns,
} from './public-check.ts';

/** The maintainers' patterns stand-in: a private host, a build box and a runner. */
const PRIVATE = parsePatterns(
  ['# hosts', '\\bcorp\\.example\\.org\\b', 'buildbox', '\\b(runner-one|runner-two)\\b'].join('\n'),
);
const ALL = [...GENERIC, ...PRIVATE];

describe('public-check', () => {
  const allow = parseAllow(
    [
      '# a test fixture of private ranges',
      'apps/server/src/limits.ts : 192.168.0.0',
      '# the whole file',
      'deploy/**',
    ].join('\n'),
  );

  it('reads entries with and without a text, skipping comments', () => {
    expect(allow).toEqual([
      { glob: 'apps/server/src/limits.ts', text: '192.168.0.0', line: 2 },
      { glob: 'deploy/**', text: '', line: 4 },
    ]);
    expect(() => parseAllow('a b')).toThrow(/no spaces/);
  });

  it('globs: * stays in a segment, ** crosses them', () => {
    expect(globRe('apps/*/x.ts').test('apps/web/x.ts')).toBe(true);
    expect(globRe('apps/*/x.ts').test('apps/web/src/x.ts')).toBe(false);
    expect(globRe('apps/**/x.ts').test('apps/web/src/x.ts')).toBe(true);
    expect(globRe('apps/**/x.ts').test('apps/x.ts')).toBe(true);
    expect(globRe('a.ts').test('aXts')).toBe(false);
  });

  it('reports what no entry allows, with the pattern it hit', () => {
    const { hits, unused } = check(
      [
        "apps/server/src/limits.ts:179:  ['192.168.0.0', 16],",
        'apps/server/src/limits.ts:200:  // a host at 192.168.9.25',
        'deploy/compose.yaml:3:# runs on RUNNER-ONE',
        'apps/web/src/x.ts:9:// built on buildbox',
        'docs/a.md:1:a heavy list', // not a pattern: grep's other matches are ignored
        'HEAD:docs/b.md:4:see git.corp.example.org', // `git grep <rev>` prefixes the commit
      ],
      allow,
      'HEAD',
      ALL,
    );
    expect(hits).toEqual([
      {
        path: 'apps/server/src/limits.ts',
        line: 200,
        text: '// a host at 192.168.9.25',
        pattern: 'LAN address',
      },
      { path: 'apps/web/src/x.ts', line: 9, text: '// built on buildbox', pattern: 'private name' },
      { path: 'docs/b.md', line: 4, text: 'see git.corp.example.org', pattern: 'private name' },
    ]);
    expect(unused).toEqual([]);
  });

  it('names entries that match nothing any more', () => {
    expect(check([], allow).unused.map((a) => a.line)).toEqual([2, 4]);
  });

  // B1 of the review before going public: the tree check never saw who made a commit or what its
  // message says, and those can't change after a public push.
  describe('commit metadata', () => {
    const rec = (sha: string, author: string, committer: string, msg: string) =>
      `${sha}\x1f${author}\x1f${committer}\x1f${msg}\x1e`;

    it('reports authors, committers and message lines that name the private setup', () => {
      const log = [
        rec('a'.repeat(40), 'Ann <ann@example.org>', 'Ann <ann@example.org>', 'feat: x\n\nclean\n'),
        rec('b'.repeat(40), 'Bot <bot@CORP.EXAMPLE.ORG>', 'Ann <ann@example.org>', 'fix: y\n'),
        rec(
          'c'.repeat(40),
          'Ann <ann@example.org>',
          'box <x@example.org>',
          'ci: z\n\nruns on runner-two\n',
        ),
      ].join('\n');
      expect(checkCommits(log, ALL)).toEqual([
        {
          sha: 'b'.repeat(40),
          field: 'author',
          text: 'Bot <bot@CORP.EXAMPLE.ORG>',
          pattern: 'private name',
        },
        {
          sha: 'c'.repeat(40),
          field: 'message',
          text: 'runs on runner-two',
          pattern: 'private name',
        },
      ]);
    });

    it('catches a name inside a longer word, as BUILDBOX_KEEP', () => {
      const log = rec(
        'd'.repeat(40),
        'A <a@example.org>',
        'A <a@example.org>',
        'chore: set BUILDBOX_KEEP=1\n',
      );
      expect(checkCommits(log, ALL).map((h) => h.pattern)).toEqual(['private name']);
    });

    it('reads what git log prints with COMMIT_FORMAT', () => {
      const dir = mkdtempSync(join(tmpdir(), 'public-check-'));
      const git = (...args: string[]) =>
        spawnSync('git', args, {
          cwd: dir,
          encoding: 'utf8',
          env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'buildbox',
            GIT_AUTHOR_EMAIL: 'buildbox@example.org',
            GIT_COMMITTER_NAME: 'Ann',
            GIT_COMMITTER_EMAIL: 'ann@example.org',
            GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_CONFIG_NOSYSTEM: '1',
          },
        }).stdout;
      git('init', '-q');
      writeFileSync(join(dir, 'a'), 'a');
      git('add', 'a');
      git('commit', '-q', '--no-verify', '-m', 'feat: a', '-m', 'Body line.');
      const hits = checkCommits(git('log', `--format=${COMMIT_FORMAT}`), ALL);
      expect(hits.map((h) => [h.field, h.text])).toEqual([
        ['author', 'buildbox <buildbox@example.org>'],
      ]);
    });
  });

  describe('patterns', () => {
    it("without the maintainers' patterns, only the generic ones run", () => {
      const none = loadPatterns({}, '/nonexistent/public-check.local');
      expect(none).toEqual(GENERIC);
      expect(check(['a.ts:1:built on buildbox'], [], '', none).hits).toEqual([]);
    });

    it('reads PUBLIC_CHECK_PATTERNS and the local file, one regex per line', () => {
      const dir = mkdtempSync(join(tmpdir(), 'public-check-'));
      const local = join(dir, 'public-check.local');
      writeFileSync(local, '# mine\n\nrunner-one\n');
      const p = loadPatterns(
        { PUBLIC_CHECK_PATTERNS: 'corp\\.example\\.org\n buildbox \n' },
        local,
      );
      expect(p.slice(GENERIC.length).map((x) => x.re.source)).toEqual([
        'corp\\.example\\.org',
        'buildbox',
        'runner-one',
      ]);
      // Case-insensitive, like the generic ones.
      expect(checkCommits(`${'e'.repeat(40)}\x1fA\x1fA\x1fsee BuildBox\n\x1e`, p)).toHaveLength(1);
    });
  });
});
