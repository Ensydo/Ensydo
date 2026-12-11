import { describe, expect, it } from 'vitest';
import { appliedTags, tagPicks } from './tag-picks';

describe('tagPicks', () => {
  it('counts each tag once per task, whatever its spelling', () => {
    expect(tagPicks([['Work', 'home'], ['work'], []], ['errand'], [])).toEqual([
      { tag: 'errand', count: 0 },
      { tag: 'Work', count: 2 },
      { tag: 'home', count: 1 },
    ]);
  });

  it('keeps the tags that were on first, also once switched off, and the others in place', () => {
    expect(tagPicks([['b', 'new']], ['a', 'b', 'c'], ['c', 'x'])).toEqual([
      { tag: 'c', count: 0 },
      { tag: 'x', count: 0 },
      { tag: 'a', count: 0 },
      { tag: 'b', count: 1 },
      { tag: 'new', count: 1 },
    ]);
  });

  it('counts a tag twice on one task once', () => {
    expect(tagPicks([['a', 'A']], [], [])).toEqual([{ tag: 'a', count: 1 }]);
  });

  it('lists the applied tags of all tasks', () => {
    expect(appliedTags([['a'], ['b', 'A']])).toEqual(['a', 'b']);
  });
});
