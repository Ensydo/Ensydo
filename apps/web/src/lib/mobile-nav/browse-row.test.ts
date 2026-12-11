import { describe, expect, it } from 'vitest';
import { canSet, rowOf, toStore, withCell } from './browse-row.svelte.js';

const PILL = ['inbox', 'today', 'search', 'habits'];

describe("Browse's row", () => {
  it('starts grey, the tools the pill lacks on the right', () => {
    expect(rowOf([], PILL)).toEqual([null, null, null, null, 'calendar']);
    expect(rowOf([], ['inbox', 'today', 'upcoming', 'someday'])).toEqual([
      null,
      null,
      'search',
      'habits',
      'calendar',
    ]);
  });

  it('never shows what the pill opens, nor a place that is gone', () => {
    expect(rowOf(['today', 'list-a', 'gone'], PILL, (v) => v !== 'gone')).toEqual([
      null,
      'list-a',
      null,
      null,
      'calendar',
    ]);
  });

  it('keeps a tool where it was moved', () => {
    expect(rowOf(['calendar', 'list-a'], PILL)).toEqual(['calendar', 'list-a', null, null, null]);
  });

  it('lets a tool out of the pill cover the last favourite, which comes back after', () => {
    const saved = ['a', 'b', 'c', 'd', 'calendar'];
    const pill = ['inbox', 'today', 'search', 'upcoming'];
    expect(rowOf(saved, pill)).toEqual(['a', 'b', 'c', 'habits', 'calendar']);
    expect(rowOf(saved, PILL)).toEqual(saved);
  });

  it('keeps a covered favourite through an edit elsewhere', () => {
    const saved = ['a', 'b', 'c', 'd', 'calendar'];
    const pill = ['inbox', 'today', 'search', 'upcoming'];
    const shown = rowOf(saved, pill);
    const stored = toStore(saved, shown, withCell(shown, 0, 'b'));
    expect(rowOf(stored, pill)).toEqual(['b', 'a', 'c', 'habits', 'calendar']);
    expect(rowOf(stored, PILL)).toEqual(['b', 'a', 'c', 'd', 'calendar']);
  });

  it('swaps two cells, as the pill does', () => {
    const row = ['list-a', null, null, null, 'calendar'];
    expect(withCell(row, 0, 'calendar')).toEqual(['calendar', null, null, null, 'list-a']);
  });

  it('moves a tool covered by a favourite to the rightmost grey cell', () => {
    const row = [null, null, null, null, 'calendar'];
    expect(withCell(row, 4, 'list-a')).toEqual([null, null, null, 'calendar', 'list-a']);
  });

  it('never lets a tool go', () => {
    const full = ['a', 'b', 'c', 'd', 'calendar'];
    expect(canSet(full, 4, 'list-x')).toBe(false);
    expect(withCell(full, 4, 'list-x')).toEqual(full);
    expect(canSet(full, 4, 'a')).toBe(true);
    expect(canSet([null, null, null, null, 'calendar'], 4, null)).toBe(false);
    expect(withCell(['a', null, null, null, 'calendar'], 0, null)).toEqual([
      null,
      null,
      null,
      null,
      'calendar',
    ]);
  });
});
