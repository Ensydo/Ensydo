import { describe, expect, it } from 'vitest';
import { intoNotebook, isNotebook, NOTEBOOK_VIEW, presetLook, presetOf } from './notebooks';
import { lookOf, withLook } from './list-looks';

describe('notebooks', () => {
  const list = { id: 'L', layout: 'list' as const, view: null };

  it('a notebook is a look of this device: list layout, sorted by last edit', () => {
    let looks = withLook({}, 'L', presetLook('notebook', undefined));
    expect(isNotebook(looks, 'L')).toBe(true);
    expect(isNotebook(looks, 'M')).toBe(false);
    expect(isNotebook(looks, null)).toBe(false);
    expect(presetOf(looks, list)).toBe('notebook');
    expect(lookOf(looks, list)).toEqual({ layout: 'list', view: NOTEBOOK_VIEW });
    // Back to a list: its own view again, not the notebook's sorting
    looks = withLook(looks, 'L', presetLook('list', looks.L));
    expect(presetOf(looks, list)).toBe('list');
    expect(lookOf(looks, list)).toEqual({ layout: 'list', view: null });
    looks = withLook(looks, 'L', presetLook('board', looks.L));
    expect(presetOf(looks, list)).toBe('board');
  });

  it("a board record without a look of this device is a board; a list's view stays when it isn't a notebook", () => {
    expect(presetOf({}, { id: 'B', layout: 'board' })).toBe('board');
    const view = { group: 'due' as const, sort: 'due' as const, dir: 'asc' as const };
    const looks = withLook({}, 'L', { view });
    expect(lookOf(withLook(looks, 'L', presetLook('board', looks.L)), list).view).toEqual(view);
  });

  it('a task moved into a notebook becomes a note; notes and other lists stay as they are', () => {
    expect(intoNotebook({ kind: 'task' }, true)).toEqual({ kind: 'note' });
    expect(intoNotebook({ kind: 'note' }, true)).toBeNull();
    expect(intoNotebook({ kind: 'task' }, false)).toBeNull();
  });
});
