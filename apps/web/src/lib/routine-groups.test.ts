import { describe, expect, it } from 'vitest';
import {
  cardLabel,
  categoryKey,
  dropTarget,
  groupRoutines,
  listKey,
  NO_CATEGORY,
  ONLY_ME,
  SHARED_WITH_ME,
  sharedWithMe,
  spotsIn,
  stillThere,
  WITH_PEOPLE,
  type Groupable,
  type ListFacts,
} from './routine-groups';

// Lists: `fam` a real list of the user's, `floss` one they made for a routine, `kai-walk` one kai
// made for a routine and shared with them, `club` a real list kai owns and invited them to.
const owned = new Set(['fam', 'floss']);
const marked = new Set(['floss', 'kai-walk']);
const facts: ListFacts = {
  owns: (id) => owned.has(id),
  marked: (id) => marked.has(id),
  isMe: (id) => id === 'me',
};
const r = (
  id: string,
  listId: string | null,
  category: string | null = null,
  createdBy: string | null = 'kai',
): Groupable => ({ id, listId, category, createdBy });

const brush = r('brush', null, 'teeth');
const run = r('run', null);
const floss = r('floss', 'floss', 'teeth');
const plants = r('plants', 'fam', 'home');
const trash = r('trash', 'fam');
const walk = r('walk', 'kai-walk');
const read = r('read', 'kai-walk', 'fitness');
const swim = r('swim', 'club');
const all = [brush, run, floss, plants, trash, walk, read, swim];
const order = { categories: ['teeth', 'fitness', 'home'], lists: ['fam', 'club'], ...facts };

describe('Shared with me', () => {
  it("is a routine in a list the user doesn't own, real or made for it", () => {
    expect([walk, read, swim].every((h) => sharedWithMe(h, facts))).toBe(true);
  });
  it('is never one the user shares themself, nor their own', () => {
    expect([brush, floss, plants].some((h) => sharedWithMe(h, facts))).toBe(false);
  });
  it("isn't one the user made in someone else's real list: that one goes under none", () => {
    const mine = r('laps', 'club', null, 'me');
    expect(sharedWithMe(mine, facts)).toBe(false);
    expect(categoryKey(mine, facts)).toBe('');
    expect(dropTarget('category', 'shared', mine, facts)).toBeNull();
  });
  it("still is one in a list made for a routine, and an older one whose maker isn't known", () => {
    expect(sharedWithMe(r('stretch', 'kai-walk', null, 'me'), facts)).toBe(true);
    expect(sharedWithMe(r('old', 'club', null, null), facts)).toBe(true);
  });
});

describe('grouped by category', () => {
  it('files every routine under the user’s own category, shared or not', () => {
    expect(groupRoutines(all, 'category', order)).toEqual({
      '': ['run', 'trash'],
      teeth: ['brush', 'floss'],
      fitness: ['read'],
      home: ['plants'],
      shared: ['walk', 'swim'],
    });
  });
  it('puts routines others shared, not yet filed, under Shared with me; own ones under none', () => {
    expect(categoryKey(walk, facts)).toBe('shared');
    expect(categoryKey(r('x', 'floss'), facts)).toBe('');
  });
  it('a drag only files it in a category, never moves it between lists', () => {
    expect(dropTarget('category', 'home', walk, facts)).toEqual({ category: 'home' });
    expect(dropTarget('category', 'teeth', plants, facts)).toEqual({ category: 'teeth' });
    expect(dropTarget('category', 'shared', read, facts)).toEqual({ category: null });
    expect(dropTarget('category', '', floss, facts)).toEqual({ category: null });
    expect(dropTarget('category', 'teeth', brush, facts)).toBe('order');
  });
  it("doesn't put the user's own under Shared with me, nor a shared one under none", () => {
    expect(dropTarget('category', 'shared', floss, facts)).toBeNull();
    expect(dropTarget('category', '', read, facts)).toBeNull();
  });
  it('labels a card with the real list it’s in, not with a list made for it', () => {
    const f = { ...facts, categoryName: () => 'Teeth' };
    expect(cardLabel('category', plants, f)).toEqual({ list: 'fam' });
    expect(cardLabel('category', floss, f)).toBeNull();
    expect(cardLabel('category', brush, f)).toBeNull();
  });
});

describe('grouped by list', () => {
  it('has Only me, each real list, and one Shared with people for the lists made for routines', () => {
    expect(groupRoutines(all, 'list', order)).toEqual({
      mine: ['brush', 'run'],
      'list:fam': ['plants', 'trash'],
      'list:club': ['swim'],
      people: ['floss', 'walk', 'read'],
    });
    expect(listKey(floss, facts)).toBe('people');
  });
  it('leaves out routines in lists not shown', () => {
    expect(groupRoutines(all, 'list', { ...order, lists: ['fam'] })['list:club']).toBeUndefined();
  });
  it('a drag moves it between the user’s own and real lists, never into or out of Shared with people', () => {
    expect(dropTarget('list', 'list:fam', brush, facts)).toEqual({ listId: 'fam' });
    expect(dropTarget('list', 'mine', plants, facts)).toEqual({ listId: null });
    expect(dropTarget('list', 'people', brush, facts)).toBeNull();
    expect(dropTarget('list', 'mine', floss, facts)).toBeNull();
    expect(dropTarget('list', 'people', floss, facts)).toBe('order');
  });
  it('labels a card with its category', () => {
    const names: Record<string, string> = { teeth: 'Teeth' };
    const f = { ...facts, categoryName: (id: string) => names[id] };
    expect(cardLabel('list', floss, f)).toEqual({ category: 'Teeth' });
    expect(cardLabel('list', run, f)).toBeNull();
  });
});

// (6p0xZrPZ) Someone else's routine the user only watches: filed like any routine shared with them
describe('watched routines', () => {
  const look = { ...r('look', 'kai-walk'), watching: true };
  // A watcher of a real list (its list isn't in their sidebar), one filed in a category
  const chores = { ...r('chores', 'club', 'home'), watching: true };
  const f = { ...facts, categoryName: () => 'Home' };
  it('are under Shared with me until filed, then in the category, like any shared with them', () => {
    expect(categoryKey(look, facts)).toBe('shared');
    expect(categoryKey(chores, facts)).toBe('home');
    expect(dropTarget('category', 'home', look, facts)).toEqual({ category: 'home' });
    expect(dropTarget('category', 'shared', chores, facts)).toEqual({ category: null });
    expect(dropTarget('category', '', look, facts)).toBeNull();
  });
  it('are under Shared with people grouped by list, never under a list of theirs', () => {
    expect(listKey(look, facts)).toBe('people');
    expect(listKey(chores, facts)).toBe('people');
    expect(groupRoutines([chores], 'list', order).people).toEqual(['chores']);
    expect(dropTarget('list', 'list:fam', chores, facts)).toBeNull();
  });
  it('show no list label: the list they are in is no list of the user’s', () => {
    expect(cardLabel('category', chores, f)).toBeNull();
  });
});

describe('a dropped order held until it is saved', () => {
  const held = { mine: ['run'], 'list:fam': ['brush'] };
  it('shows while all its routines are there, whatever else came', () => {
    expect(stillThere(held, new Set(['run', 'brush', 'new']))).toBe(true);
  });
  it('gives way once a move replaced one of them (its card would be missing)', () => {
    expect(stillThere(held, new Set(['run', 'brush-moved']))).toBe(false);
  });
});

// @feature:tasks.add-drag-plus
describe('spotsIn', () => {
  it("a category's say it, the others leave it to the neighbour, shared ones take none", () => {
    expect(spotsIn('fit')).toEqual({ category: 'fit' });
    expect(spotsIn(NO_CATEGORY)).toEqual({ category: '' });
    expect(spotsIn('list:home')).toEqual({});
    expect(spotsIn(ONLY_ME)).toEqual({});
    expect(spotsIn(SHARED_WITH_ME)).toBeNull();
    expect(spotsIn(WITH_PEOPLE)).toBeNull();
  });
});
