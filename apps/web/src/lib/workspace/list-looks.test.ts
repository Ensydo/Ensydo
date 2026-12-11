import { describe, expect, it } from 'vitest';
import { doneOf, lookOf, withLook } from './list-looks';

const list = {
  id: 'L',
  layout: 'board' as const,
  view: { group: 'section' as const, sort: 'manual' as const, dir: 'asc' as const },
};

describe('list looks', () => {
  it("starts with the list record's layout and view", () => {
    expect(lookOf({}, list)).toEqual({ layout: 'board', view: list.view });
    expect(lookOf({}, { ...list, view: null })).toEqual({ layout: 'board', view: null });
  });

  it("keeps this device's choice over the record's", () => {
    const view = { group: 'due' as const, sort: 'due' as const, dir: 'desc' as const };
    let looks = withLook({}, 'L', { layout: 'list' });
    expect(lookOf(looks, list)).toEqual({ layout: 'list', view: list.view });
    looks = withLook(looks, 'L', { view });
    expect(lookOf(looks, list)).toEqual({ layout: 'list', view });
    // Another list isn't touched.
    expect(lookOf(looks, { ...list, id: 'M' })).toEqual({ layout: 'board', view: list.view });
  });

  it('shows completed tasks per list, hidden where none was chosen (bxotNFbE)', () => {
    let looks = withLook({}, 'L', { showDone: true });
    expect(doneOf(looks, 'L', false)).toEqual({ showDone: true, doneSection: false });
    expect(doneOf(looks, 'M', false)).toEqual({ showDone: false, doneSection: false });
    // The device-wide Completed section of before is where a list without its own choice puts them.
    expect(doneOf(looks, 'M', true)).toEqual({ showDone: false, doneSection: true });
    looks = withLook(looks, 'L', { doneSection: false });
    expect(doneOf(looks, 'L', true)).toEqual({ showDone: true, doneSection: false });
  });
});
