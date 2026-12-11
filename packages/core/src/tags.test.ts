import { describe, expect, it } from 'vitest';
import {
  buildTagTree,
  cleanTagName,
  filterTags,
  hasTagWithin,
  matchesTagFilter,
  parentTag,
  renameColors,
  renameTags,
  tagWithin,
  visibleTagRows,
} from './tags';

describe('nested tags', () => {
  it('a parent is everything before the last slash', () => {
    expect(parentTag('work/meeting/a')).toBe('work/meeting');
    expect(parentTag('work')).toBeNull();
  });

  it('a tag is within itself and its children, in any spelling, but not a lookalike', () => {
    expect(tagWithin('Work/Meeting', 'work')).toBe(true);
    expect(tagWithin('work', 'WORK')).toBe(true);
    expect(tagWithin('workout', 'work')).toBe(false);
    expect(tagWithin('work', 'work/meeting')).toBe(false);
    expect(hasTagWithin(['home', 'work/a/b'], 'work')).toBe(true);
  });

  it('cleans a typed name', () => {
    expect(cleanTagName(' #Work / meeting ')).toBe('Work/meeting');
    expect(cleanTagName('//a//b/')).toBe('a/b');
    expect(cleanTagName('  #  ')).toBe('');
    expect(cleanTagName('x'.repeat(100))).toHaveLength(64);
  });

  it('builds a tree, implying parents nobody uses, with counts that include children', () => {
    const tree = buildTagTree([
      { tag: 'work/meeting', open: 2 },
      { tag: 'home', open: 1 },
      { tag: 'work/plan/q1', open: 3 },
      { tag: 'Work', open: 1 },
    ]);
    expect(tree.map((n) => n.tag)).toEqual(['home', 'Work']);
    const work = tree[1]!;
    expect(work.implied).toBe(false);
    expect(work.open).toBe(6);
    expect(work.children.map((c) => c.label)).toEqual(['meeting', 'plan']);
    const plan = work.children[1]!;
    expect(plan.implied).toBe(true);
    expect(plan.depth).toBe(1);
    expect(plan.children[0]).toMatchObject({ label: 'q1', depth: 2, own: 3 });
    const only = buildTagTree([{ tag: 'a/b', open: 1 }]);
    expect(only[0]).toMatchObject({ tag: 'a', implied: true, open: 1 });
  });

  it('folded tags hide what is inside them', () => {
    const tree = buildTagTree([
      { tag: 'a/b', open: 1 },
      { tag: 'a/c', open: 1 },
      { tag: 'z', open: 1 },
    ]);
    expect(visibleTagRows(tree, new Set()).map((n) => n.tag)).toEqual(['a', 'a/b', 'a/c', 'z']);
    expect(visibleTagRows(tree, new Set(['a'])).map((n) => n.tag)).toEqual(['a', 'z']);
  });

  it('renames a tag and the tags inside it, keeping the rest of their names', () => {
    expect(renameTags(['work', 'x'], 'Work', 'job')).toEqual(['job', 'x']);
    expect(renameTags(['work/Meeting/a', 'x'], 'work', 'job')).toEqual(['job/Meeting/a', 'x']);
    expect(renameTags(['workout'], 'work', 'job')).toBeNull();
    expect(renameTags(['x'], 'work', 'job')).toBeNull();
  });

  it('keeps the rest of a nested name when its key is longer or shorter than its spelling', () => {
    // "Café" typed decomposed (NFD: e + U+0301, as macOS file names) is one character longer
    // than its key; "İ" lower-cases to two (i + U+0307). Cut at the key's length, the first got a
    // stray accent and the second lost its slash, out of its parent (06#15).
    const nfd = 'Cafe\u0301';
    const nfc = 'caf\u00e9';
    expect(renameTags([`${nfd}/menu`], nfc, 'bistro')).toEqual(['bistro/menu']);
    expect(renameTags(['\u0130stanbul/trip', '\u0130stanbul'], '\u0130stanbul', 'ist')).toEqual([
      'ist/trip',
      'ist',
    ]);
    expect(renameTags([`a/${nfd}/b/c`], `A/${nfc}`, 'x/y')).toEqual(['x/y/b/c']);
    expect(renameTags([`${nfd}x/menu`], nfc, 'bistro')).toBeNull();
  });

  it('renaming onto an existing tag merges them without duplicates', () => {
    expect(renameTags(['work', 'job', 'x'], 'work', 'Job')).toEqual(['Job', 'x']);
    expect(renameTags(['job', 'work'], 'work', 'job')).toEqual(['job']);
    expect(renameTags(['a/x', 'b/x'], 'a', 'b')).toEqual(['b/x']);
    // Only a different spelling of the same tag: still a change.
    expect(renameTags(['work'], 'work', 'Work')).toEqual(['Work']);
  });

  it('moves picked colours to the new names; the target keeps its own', () => {
    expect(renameColors({ work: 'red', 'work/a': 'blue', home: 'green' }, 'Work', 'Job')).toEqual({
      job: 'red',
      'job/a': 'blue',
      home: 'green',
    });
    expect(renameColors({ work: 'red', job: 'pink' }, 'work', 'job')).toEqual({ job: 'pink' });
    expect(renameColors({ home: 'green' }, 'work', 'job')).toEqual({ home: 'green' });
  });

  it('the filter bar offers tags and their parents, counted per task', () => {
    expect(filterTags([['work/meeting', 'work/plan'], ['work'], ['home'], []])).toEqual([
      { tag: 'home', count: 1 },
      { tag: 'work', count: 2 },
      { tag: 'work/meeting', count: 1 },
      { tag: 'work/plan', count: 1 },
    ]);
  });

  it('a task needs every chosen tag; a parent matches its children', () => {
    expect(matchesTagFilter(['work/meeting', 'home'], ['work'])).toBe(true);
    expect(matchesTagFilter(['work/meeting', 'home'], ['work', 'home'])).toBe(true);
    expect(matchesTagFilter(['work/meeting'], ['work', 'home'])).toBe(false);
    expect(matchesTagFilter([], [])).toBe(true);
  });
});
