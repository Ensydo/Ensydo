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
  mask,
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
      'crates/ensydo-server/src/limits.rs : 192.168.0.0',
      '# the whole file',
      'deploy/**',
    ].join('\n'),
  );

  it('reads entries with and without a text, skipping comments', () => {
    expect(allow).toEqual([
      { glob: 'crates/ensydo-server/src/limits.rs', text: '192.168.0.0', line: 2 },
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
        "crates/ensydo-server/src/limits.rs:179:  ['192.168.0.0', 16],",
        'crates/ensydo-server/src/limits.rs:200:  // a host at 192.168.9.25',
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
        path: 'crates/ensydo-server/src/limits.rs',
        line: 200,
        text: '// a host at <LAN address>',
        pattern: 'LAN address',
      },
      {
        path: 'apps/web/src/x.ts',
        line: 9,
        text: '// built on <private pattern #2>',
        pattern: 'private pattern #2',
      },
      {
        path: 'docs/b.md',
        line: 4,
        text: 'see git.<private pattern #1>',
        pattern: 'private pattern #1',
      },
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
          text: 'Bot <bot@<private pattern #1>>',
          pattern: 'private pattern #1',
        },
        {
          sha: 'c'.repeat(40),
          field: 'message',
          text: 'runs on <private pattern #3>',
          pattern: 'private pattern #3',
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
      expect(checkCommits(log, ALL).map((h) => h.pattern)).toEqual(['private pattern #2']);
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
        ['author', '<private pattern #2> <<private pattern #2>@example.org>'],
      ]);
    });
  });

  // CI's logs are public: a report that printed the matched value would publish what the check
  // keeps out of the tree (a queue rebase's committer email did, once).
  describe('reports never print what a pattern matched', () => {
    it('masks every match on the line, of every pattern, in any case', () => {
      expect(mask('Corp.Example.Org and buildbox at corp.example.org, 192.168.1.2', ALL)).toBe(
        '<private pattern #1> and <private pattern #2> at <private pattern #1>, <LAN address>',
      );
      expect(mask('nothing here', ALL)).toBe('nothing here');
    });

    it('prints the commit, the field and the pattern, not the value', () => {
      const dir = mkdtempSync(join(tmpdir(), 'public-check-'));
      const env = {
        ...process.env,
        GIT_AUTHOR_NAME: 'Ann',
        GIT_AUTHOR_EMAIL: 'ann@example.org',
        GIT_COMMITTER_NAME: 'Ann',
        GIT_COMMITTER_EMAIL: 'ann@corp.example.org',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        PUBLIC_CHECK_PATTERNS: 'corp\\.example\\.org',
      };
      const git = (...args: string[]) => spawnSync('git', args, { cwd: dir, env });
      git('init', '-q');
      writeFileSync(join(dir, 'a'), 'a');
      git('add', 'a');
      git('commit', '-q', '--no-verify', '-m', 'feat: a');
      const r = spawnSync(
        process.execPath,
        [join(import.meta.dirname, 'public-check.ts'), '--commits', 'HEAD'],
        { cwd: dir, env, encoding: 'utf8' },
      );
      expect(r.status).toBe(1);
      expect(r.stdout).toMatch(
        /^[0-9a-f]{9} committer: private pattern #1: Ann <ann@<private pattern #1>>$/m,
      );
      expect(r.stdout).not.toMatch(/corp\.example/i);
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
      expect(p.slice(GENERIC.length).map((x) => [x.name, x.re.source])).toEqual([
        ['private pattern #1', 'corp\\.example\\.org'],
        ['private pattern #2', 'buildbox'],
        ['local pattern #1', 'runner-one'],
      ]);
      // Case-insensitive, like the generic ones.
      expect(checkCommits(`${'e'.repeat(40)}\x1fA\x1fA\x1fsee BuildBox\n\x1e`, p)).toHaveLength(1);
    });
  });
});
