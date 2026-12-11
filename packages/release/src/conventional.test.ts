import { describe, expect, it } from 'vitest';
import { allowed, bump, notes, parse, subjectOf, type Commit } from './conventional.ts';

const c = (subject: string, body = ''): Commit => ({ subject, body });

describe('subjects', () => {
  it('parses type, scope, breaking and text', () => {
    expect(parse('feat(android): snooze 15 min (rJejDmGO)')).toEqual({
      type: 'feat',
      scope: 'android',
      breaking: false,
      text: 'snooze 15 min (rJejDmGO)',
    });
    expect(parse('fix!: drop old sync')).toEqual({
      type: 'fix',
      scope: null,
      breaking: true,
      text: 'drop old sync',
    });
    expect(parse('test(e2e/web): x')?.scope).toBe('e2e/web');
  });

  it.each([
    ['feat(android): snooze', true],
    ['chore(deps)!: z', true],
    ['Merge branch "x"', true],
    ['Revert "feat: x"', true],
    ['Phones: a card', false],
    ['feat:no space', false],
    ['feature: x', false],
    ['feat(Web): capital scope', false],
    ['feat:  ', false],
  ])('%s → allowed %s', (s, ok) => expect(allowed(s)).toBe(ok));

  it('takes the first line of a message that is no comment', () => {
    expect(subjectOf('\n# Please enter\nfeat: x\n\nbody')).toBe('feat: x');
    expect(subjectOf('# only comments\n')).toBe('');
  });
});

describe('bump', () => {
  it('is patch for fixes and internal changes, also for no commits', () => {
    expect(bump('v0.5.0', [c('fix: a'), c('test(e2e): b'), c('Merge branch x')])).toBe('0.5.1');
    expect(bump('v0.5.0', [])).toBe('0.5.1');
  });

  it('is minor for a feature or a subject from before the convention', () => {
    expect(bump('v0.5.3', [c('fix: a'), c('feat(web): b')])).toBe('0.6.0');
    expect(bump('0.5.3', [c('Phones: an old-style subject')])).toBe('0.6.0');
  });

  it('is minor for a breaking change before 1.0, major after', () => {
    expect(bump('v0.5.0', [c('perf(android)!: f')])).toBe('0.6.0');
    expect(bump('v0.5.0', [c('refactor: d', 'BREAKING CHANGE: e')])).toBe('0.6.0');
    expect(bump('v1.2.3', [c('refactor: d', 'text\nBREAKING-CHANGE: e')])).toBe('2.0.0');
    expect(bump('v1.2.3', [c('feat: x'), c('fix!: y')])).toBe('2.0.0');
  });

  it('starts from 0.0.0 without a release', () => {
    expect(bump('', [c('feat: first')])).toBe('0.1.0');
  });
});

describe('notes', () => {
  it('groups by type, breaking first, old subjects as Changes, internal ones counted', () => {
    const text = notes([
      c('fix: a'),
      c('test(e2e): b'),
      c('feat(web): c (abc)'),
      c('refactor: d', 'BREAKING CHANGE: e'),
      c('perf(android)!: f'),
      c('perf: g'),
      c('Old style subject'),
      c('Merge branch x'),
    ]);
    expect(text).toBe(
      [
        '### Breaking changes\n\n- d\n- **android:** f\n',
        '### Features\n\n- **web:** c (abc)\n',
        '### Fixes\n\n- a\n',
        '### Performance\n\n- g\n',
        '### Changes\n\n- Old style subject\n',
        'And 2 internal change(s): tests, refactoring, tooling, docs.',
      ].join('\n'),
    );
  });

  it('is empty without commits', () => {
    expect(notes([])).toBe('');
  });
});
