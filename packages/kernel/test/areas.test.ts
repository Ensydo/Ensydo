import { describe, expect, it } from 'vitest';
import {
  areaGroups,
  areaOf,
  DEFAULT_AREA,
  listLabels,
  SHARED_WITH_YOU,
  showsAreas,
} from '@ensydo/kernel';
import type { AreaList } from '../src/types/areas';

let n = 0;
function list(id: string, extra: Partial<AreaList> = {}): AreaList {
  return {
    id,
    name: id[0]!.toUpperCase() + id.slice(1),
    inbox: false,
    order: `a${String(n++).padStart(3, '0')}`,
    parent: null,
    kind: 'list',
    archivedAt: null,
    deletedAt: null,
    ...extra,
  };
}
const area = (id: string, extra: Partial<AreaList> = {}) => list(id, { kind: 'area', ...extra });
const mine = () => true;
const shape = (lists: AreaList[], owns: (id: string) => boolean = mine) =>
  areaGroups(lists, owns).map((g) => [g.key, g.legacy, g.lists.map((x) => x.name)]);

describe('areaGroups', () => {
  it('puts lists in their areas, in order; the Inbox, archived and trashed lists stay out', () => {
    const lists = [
      list('inbox', { inbox: true }),
      area('home'),
      area('work'),
      list('groceries', { parent: 'home' }),
      list('q4', { parent: 'work' }),
      list('chores', { parent: 'home' }),
      list('old', { parent: 'home', archivedAt: '2026-11-01' }),
      list('gone', { parent: 'work', deletedAt: '2026-11-01' }),
    ];
    expect(shape(lists)).toEqual([
      ['home', false, ['Groceries', 'Chores']],
      ['work', false, ['Q4']],
    ]);
  });

  it('shows a new user’s lists in a "Personal" area until they have one, without headings', () => {
    const groups = areaGroups([list('inbox', { inbox: true }), list('a'), list('b')], mine);
    expect(groups.map((g) => [g.key, g.lists.map((x) => x.name)])).toEqual([
      [DEFAULT_AREA, ['A', 'B']],
    ]);
    expect(showsAreas(groups)).toBe(false);
    expect(listLabels(groups).get('a')).toEqual({ area: null, name: 'A' });
  });

  it('shows the user’s lists with no area in their first area', () => {
    const lists = [area('home'), area('work'), list('loose'), list('q4', { parent: 'work' })];
    expect(shape(lists)).toEqual([
      ['home', false, ['Loose']],
      ['work', false, ['Q4']],
    ]);
  });

  it('shows lists with no area in the first area that’s the user’s own and not shared', () => {
    const lists = [area('family'), area('club'), area('home'), list('loose')];
    const groups = areaGroups(
      lists,
      (id) => id !== 'club',
      (id) => id === 'family',
    );
    expect(groups.map((g) => [g.key, g.lists.map((x) => x.name)])).toEqual([
      ['family', []],
      ['club', []],
      ['home', ['Loose']],
    ]);
    // Only shared ones: a "Personal" one of its own.
    expect(areaGroups([area('family'), list('loose')], mine, () => true).map((g) => g.key)).toEqual(
      [DEFAULT_AREA, 'family'],
    );
  });

  it('puts lists shared alone with the user in "Shared with you", last, unless they filed them', () => {
    const owns = (id: string) => id !== 'club' && id !== 'trip';
    const lists = [list('club'), area('home'), list('trip', { parent: 'home' }), list('mine')];
    expect(shape(lists, owns)).toEqual([
      ['home', false, ['Trip', 'Mine']],
      [SHARED_WITH_YOU, false, ['Club']],
    ]);
  });

  it('shows a list with lists inside from before areas as an area holding itself first', () => {
    const lists = [
      list('home'),
      list('chores', { parent: 'home' }),
      list('garden', { parent: 'home' }),
      list('beds', { parent: 'garden' }),
      list('loose'),
    ];
    // Loose has no area yet and there's no real one: the "Personal" one; Home is an area.
    expect(shape(lists)).toEqual([
      [DEFAULT_AREA, false, ['Loose']],
      ['home', true, ['Home', 'Chores', 'Garden', 'Garden › Beds']],
    ]);
  });

  it('names lists deeper than one level in an area by their path', () => {
    const lists = [
      area('home'),
      list('garden', { parent: 'home' }),
      list('beds', { parent: 'garden' }),
      list('roses', { parent: 'beds' }),
    ];
    expect(shape(lists)).toEqual([
      ['home', false, ['Garden', 'Garden › Beds', 'Garden › Beds › Roses']],
    ]);
  });

  it('labels lists with their area once there’s more than one place, and finds a list’s area', () => {
    const owns = (id: string) => id !== 'club';
    const groups = areaGroups(
      [area('home'), list('chores', { parent: 'home' }), list('club')],
      owns,
    );
    const labels = listLabels(groups);
    expect(labels.get('chores')).toEqual({ area: 'Home', name: 'Chores' });
    expect(labels.get('club')).toEqual({ area: SHARED_WITH_YOU, name: 'Club' });
    expect(areaOf(groups, 'chores')?.key).toBe('home');
    expect(areaOf(groups, 'nope')).toBeUndefined();
  });

  it('keeps an area with no lists, and a list whose parent is gone goes to the first area', () => {
    const lists = [area('home'), area('empty'), list('orphan', { parent: 'deleted-area' })];
    expect(shape(lists)).toEqual([
      ['home', false, ['Orphan']],
      ['empty', false, []],
    ]);
  });
});
