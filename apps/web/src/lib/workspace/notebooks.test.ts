import { describe, expect, it } from 'vitest';
import {
  intoNotebook,
  isNotebook,
  NOTEBOOK_VIEW,
  presetLook,
  presetOf,
  syncedLooks,
  viewTypesToMove,
} from './notebooks';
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

  // @feature:views.layout-sync
  it("a synced view type comes before this device's own choice, which comes before the record's (6zRmgfRH)", () => {
    const board = { id: 'B', layout: 'board' as const, view: null };
    const view = { group: 'due' as const, sort: 'due' as const, dir: 'asc' as const };
    // Nothing synced: this device's, else the record's.
    let looks = withLook({}, 'L', { layout: 'board', view });
    expect(presetOf(syncedLooks(looks, new Map()), list)).toBe('board');
    expect(presetOf(syncedLooks(looks, new Map()), board)).toBe('board');
    // Synced: over both; grouping and sorting stay this device's.
    let shown = syncedLooks(
      looks,
      new Map([
        ['L', 'list'],
        ['B', 'list'],
      ]),
    );
    expect(lookOf(shown, list)).toEqual({ layout: 'list', view });
    expect(presetOf(shown, board)).toBe('list');
    // A notebook synced: its defaults; this device's own looks are untouched.
    shown = syncedLooks(looks, new Map([['L', 'notebook']]));
    expect(isNotebook(shown, 'L')).toBe(true);
    expect(lookOf(shown, list)).toEqual({ layout: 'list', view: NOTEBOOK_VIEW });
    expect(looks.L).toEqual({ layout: 'board', view });
    // A notebook here sorted otherwise stays so while the synced type is a notebook too...
    const newest = { group: 'none' as const, sort: 'title' as const, dir: 'asc' as const };
    looks = withLook({}, 'L', { ...presetLook('notebook', undefined), view: newest });
    expect(lookOf(syncedLooks(looks, new Map([['L', 'notebook']])), list).view).toEqual(newest);
    // ...and gets the list's own view back when it's a board elsewhere.
    shown = syncedLooks(looks, new Map([['L', 'board']]));
    expect(isNotebook(shown, 'L')).toBe(false);
    expect(lookOf(shown, list)).toEqual({ layout: 'board', view: null });
  });

  // @feature:views.layout-sync
  it("carries over the view types chosen on this device, not smart views' looks or other choices", () => {
    const view = { group: 'due' as const, sort: 'due' as const, dir: 'asc' as const };
    expect(
      viewTypesToMove({
        A: { layout: 'board' },
        B: presetLook('notebook', undefined),
        C: { view, showDone: true },
        D: { layout: 'list', width: 'wide' },
        'view:today': { layout: 'board' },
      }),
    ).toEqual({ A: 'board', B: 'notebook', D: 'list' });
    expect(viewTypesToMove({})).toEqual({});
  });
});
