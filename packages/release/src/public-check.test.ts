import { describe, expect, it } from 'vitest';
import { check, globRe, parseAllow } from './public-check.ts';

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
        'apps/server/src/limits.ts:200:  // the box at 192.168.1.25',
        'deploy/compose.yaml:3:# runs on the HOMELAB',
        'apps/web/src/x.ts:9:// built on agentbox',
        'docs/a.md:1:a heavy list', // not a pattern: grep's other matches are ignored
        'HEAD:docs/b.md:4:see git.schorn.me', // `git grep <rev>` prefixes the commit
      ],
      allow,
      'HEAD',
    );
    expect(hits).toEqual([
      {
        path: 'apps/server/src/limits.ts',
        line: 200,
        text: '// the box at 192.168.1.25',
        pattern: 'LAN address',
      },
      { path: 'apps/web/src/x.ts', line: 9, text: '// built on agentbox', pattern: 'build box' },
      { path: 'docs/b.md', line: 4, text: 'see git.schorn.me', pattern: 'private host' },
    ]);
    expect(unused).toEqual([]);
  });

  it('names entries that match nothing any more', () => {
    expect(check([], allow).unused.map((a) => a.line)).toEqual([2, 4]);
  });
});
