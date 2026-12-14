import { describe, expect, it } from 'vitest';
import type { Commit } from './conventional.ts';
import { changes, DOWNLOADS, releaseNotes } from './release-notes.ts';

const c = (subject: string, body = ''): Commit => ({ subject, body });

describe('changes', () => {
  it('groups what readers notice, breaking first, task codes left out; the rest folded, as written', () => {
    const text = changes([
      c('fix: a (AbCd1234)'),
      c('test(e2e): b (AbCd1234)'),
      c('feat(web): c (abc)'),
      c('refactor: d', 'BREAKING CHANGE: e'),
      c('perf(android)!: f'),
      c('perf: g'),
      c('Old style subject'),
      c('Merge branch x'),
      c('fix(release): h (AbCd1234)'),
      c('feat(ci)!: i'),
    ]);
    expect(text).toBe(
      [
        '### Breaking changes\n\n- d\n- **android:** f\n- **ci:** i',
        '### Features\n\n- **web:** c (abc)',
        '### Fixes\n\n- a',
        '### Performance\n\n- g',
        '### Changes\n\n- Old style subject',
        '<details>\n<summary>Internal changes (3): tests, refactoring, tooling, docs</summary>\n\n' +
          '- test(e2e): b\n- Merge branch x\n- fix(release): h\n\n</details>',
      ].join('\n\n'),
    );
  });

  it('says so when every change is internal, and is empty without commits', () => {
    expect(changes([c('test: x')])).toMatch(
      /^Nothing you'll notice: internal changes only\.\n\n<details>/,
    );
    expect(changes([])).toBe('');
  });
});

describe('releaseNotes', () => {
  const info = {
    version: '0.2.0',
    sha: 'abcdef0123456789',
    prev: 'v0.1.0',
    image: 'ghcr.io/o/r',
    web: 'https://github.com/o/r',
    build: 42,
    commits: [c('feat(web): the new thing (AbCd1234)'), c('test: more')],
  };

  it('where to get it first, then the changes, then the data for tools folded at the end', () => {
    const text = releaseNotes(info);
    const at = (s: string) => text.indexOf(s);
    expect(text.startsWith('## Get Ensydo 0.2.0\n')).toBe(true);
    expect(text).toContain(`(${DOWNLOADS})`);
    expect(text).toContain('`ghcr.io/o/r:0.2.0`');
    expect(at('## Get Ensydo')).toBeLessThan(at('## Changes since v0.1.0'));
    expect(at('## Changes since v0.1.0')).toBeLessThan(at('- **web:** the new thing\n'));
    expect(at('the new thing')).toBeLessThan(at('<summary>Internal changes (1)'));
    expect(at('<summary>Internal changes')).toBeLessThan(at('<summary>Build data'));
    // The build line, which the server and Play read with /^ensydo-build: (\d+)\s*$/m, last in its fold.
    expect(text).toMatch(/Built from abcdef0123456789[\s\S]*\n\nensydo-build: 42\n\n<\/details>$/);
    expect(text.match(/^ensydo-build: (\d+)\s*$/m)?.[1]).toBe('42');
  });

  it('without a release before it, or any commit', () => {
    const text = releaseNotes({ ...info, prev: '', commits: [] });
    expect(text).toContain('## Changes since the start\n\nNo changes.\n');
  });
});
