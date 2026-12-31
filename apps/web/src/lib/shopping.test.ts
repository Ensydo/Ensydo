import { describe, expect, it } from 'vitest';
import { placeBetween, shownSections } from './shopping';
import type { List, Section, Task } from './tasks';

const section = (id: string, order: string, group?: string): Section => ({
  id,
  listId: 'l',
  name: id,
  order,
  ...(group ? { group } : {}),
});
const all = [
  section('fruit', 'a', 'produce'),
  section('bread', 'b', 'bakery'),
  section('mine', 'c'),
  section('milk', 'd', 'dairy'),
];
const list = (open: string[], shopping?: true) =>
  ({
    sections: all,
    open: open.map((s, i) => ({ id: `${i}`, section: s }) as Task),
    ...(shopping ? { shopping } : {}),
  }) as Pick<List, 'sections' | 'shopping' | 'open'>;
const ids = (s: Section[]) => s.map((x) => x.id);

describe('shownSections', () => {
  it('shows all of a plain list', () => {
    expect(shownSections(list([]))).toBe(all);
  });
  it("shows a shopping list's filled groups and the person's own sections", () => {
    expect(ids(shownSections(list(['milk'], true)))).toEqual(['mine', 'milk']);
  });
  it('keeps what is named', () => {
    expect(ids(shownSections(list([], true), [null, 'bread']))).toEqual(['bread', 'mine']);
  });
});

describe('placeBetween', () => {
  it('goes right after the one before it, whatever is hidden there', () => {
    expect(placeBetween(all, 'milk', 'fruit', 'mine')).toEqual(['a', 'b']);
  });
  it('goes right before the one after it when it is first', () => {
    expect(placeBetween(all, 'milk', undefined, 'mine')).toEqual(['b', 'c']);
    expect(placeBetween(all, 'milk', undefined, 'fruit')).toEqual([null, 'a']);
  });
  it('goes last', () => {
    expect(placeBetween(all, 'fruit', 'milk', undefined)).toEqual(['d', null]);
  });
  it('leaves itself out', () => {
    expect(placeBetween(all, 'bread', 'fruit', 'milk')).toEqual(['a', 'c']);
  });
});
