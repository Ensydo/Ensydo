import { describe, expect, it } from 'vitest';
import {
  ownList,
  planShare,
  sharePeople,
  type OwnListCheck,
  type ShareInput,
} from './routine-share';

const people: Record<string, string[]> = {
  pregnancy: ['katharina'],
  own: ['kathi'],
  family: ['kathi', 'max'],
  personal: [],
};
const peopleOf = (id: string) => people[id] ?? [];
const yes = () => true;

const input = (s: Partial<ShareInput>): ShareInput => ({
  current: null,
  ownList: false,
  base: null,
  peopleOf,
  picked: [],
  modeChanged: false,
  ...s,
});

describe('planShare', () => {
  it('does nothing while the picks match where it is', () => {
    expect(planShare(input({}), yes).plan).toEqual({ kind: 'none' });
    const inList = input({ current: 'pregnancy', base: 'pregnancy', picked: ['katharina'] });
    expect(planShare(inList, yes).plan).toEqual({ kind: 'none' });
  });

  it('changes only the mode where it is', () => {
    const s = input({
      current: 'pregnancy',
      base: 'pregnancy',
      picked: ['katharina'],
      modeChanged: true,
    });
    expect(planShare(s, yes).plan).toEqual({ kind: 'move', listId: 'pregnancy' });
    // Only me has no mode.
    expect(planShare(input({ modeChanged: true }), yes).plan).toEqual({ kind: 'none' });
  });

  it('moves into a list picked with its people', () => {
    const s = input({ base: 'family', picked: ['kathi', 'max'] });
    expect(planShare(s, yes).plan).toEqual({ kind: 'move', listId: 'family' });
    expect(planShare(input({ base: 'personal' }), yes).plan).toEqual({
      kind: 'move',
      listId: 'personal',
    });
  });

  it('gives a routine of the user alone its own list with whoever is picked (A)', () => {
    const r = planShare(input({ picked: ['kathi'] }), yes);
    expect(r.plan).toEqual({ kind: 'new', people: ['kathi'] });
    expect(r.added).toEqual(['kathi']);
    // Only me isn't a list to add anyone to.
    expect(r.widen).toBeNull();
  });

  it('moves it out of a list into its own when someone is added, or offers all of the list (A1)', () => {
    const s = input({ current: 'pregnancy', base: 'pregnancy', picked: ['katharina', 'kathi'] });
    const r = planShare(s, yes);
    expect(r.plan).toEqual({ kind: 'new', people: ['katharina', 'kathi'] });
    expect(r.added).toEqual(['kathi']);
    expect(r.removed).toEqual([]);
    expect(r.widen).toEqual({ listId: 'pregnancy', add: ['kathi'] });
    // Not offered to someone who can't invite to that list.
    expect(planShare(s, () => false).widen).toBeNull();
  });

  it('moves it out into its own list when someone is taken off, never offering all of it (A2)', () => {
    const s = input({ current: 'family', base: 'family', picked: ['kathi'] });
    const r = planShare(s, yes);
    expect(r.plan).toEqual({ kind: 'new', people: ['kathi'] });
    expect(r.removed).toEqual(['max']);
    expect(r.widen).toBeNull();
  });

  it('goes back to Only me when nobody is left', () => {
    const s = input({ current: 'pregnancy', base: 'pregnancy', picked: [] });
    expect(planShare(s, yes).plan).toEqual({ kind: 'move', listId: null });
    const own = input({ current: 'own', ownList: true, base: 'own', picked: [] });
    expect(planShare(own, yes).plan).toEqual({ kind: 'move', listId: null });
  });

  it("changes the people of the routine's own list instead of making another", () => {
    const s = input({ current: 'own', ownList: true, base: 'own', picked: ['max'] });
    expect(planShare(s, yes).plan).toEqual({
      kind: 'members',
      listId: 'own',
      add: ['max'],
      remove: ['kathi'],
    });
  });

  it('makes a new list when a list it is not in yet is picked and then changed', () => {
    const s = input({ current: 'own', ownList: true, base: 'family', picked: ['kathi'] });
    const r = planShare(s, yes);
    expect(r.plan).toEqual({ kind: 'new', people: ['kathi'] });
    expect(r.widen).toBeNull();
  });
});

describe('planShare with watchers (6p0xZrPZ)', () => {
  const watchersOf = (id: string) => (id === 'family' ? ['max'] : []);

  it('gives someone who only watches a list of its own, never all of another list', () => {
    const r = planShare(
      input({
        current: 'pregnancy',
        base: 'pregnancy',
        picked: ['katharina', 'kathi'],
        watchers: ['kathi'],
      }),
      yes,
    );
    expect(r.plan).toEqual({ kind: 'new', people: ['katharina', 'kathi'] });
    expect(r.widen).toBeNull();
    // As a doer, adding them to all of the list stays the other way.
    const doer = planShare(
      input({ current: 'pregnancy', base: 'pregnancy', picked: ['katharina', 'kathi'] }),
      yes,
    );
    expect(doer.widen).toEqual({ listId: 'pregnancy', add: ['kathi'] });
  });

  it('switches roles in the routine’s own list', () => {
    const r = planShare(
      input({
        current: 'family',
        base: 'family',
        ownList: true,
        picked: ['kathi', 'max'],
        watchers: ['kathi'],
        watchersOf,
      }),
      yes,
    );
    expect(r.plan).toEqual({
      kind: 'members',
      listId: 'family',
      add: [],
      remove: [],
      roles: [
        { id: 'kathi', role: 'viewer' },
        { id: 'max', role: 'editor' },
      ],
    });
  });

  it('moves out of a list for a role that would change all of it', () => {
    const r = planShare(
      input({
        current: 'family',
        base: 'family',
        picked: ['kathi', 'max'],
        watchers: ['kathi', 'max'],
        watchersOf,
      }),
      yes,
    );
    expect(r.plan).toEqual({ kind: 'new', people: ['kathi', 'max'] });
    expect(r.widen).toBeNull();
  });

  it('keeps the roles the list has: nothing to do', () => {
    const s = input({
      current: 'family',
      base: 'family',
      picked: ['kathi', 'max'],
      watchers: ['max'],
      watchersOf,
    });
    expect(planShare(s, yes).plan).toEqual({ kind: 'none' });
  });
});

describe('sharePeople', () => {
  it("puts the base list's people first, then everyone else once", () => {
    expect(sharePeople('family', ['pregnancy', 'own', 'family'], peopleOf)).toEqual([
      'kathi',
      'max',
      'katharina',
    ]);
    expect(sharePeople(null, ['pregnancy', 'family'], peopleOf)).toEqual([
      'katharina',
      'kathi',
      'max',
    ]);
  });
});

describe('ownList', () => {
  const made = (): OwnListCheck => ({ list: { forRoutine: true }, owner: true, others: 0 });

  it('is a list of the user made for the routine', () => {
    expect(ownList(made())).toBe(true);
  });

  it.each<[string, (c: OwnListCheck) => void]>([
    ['an ordinary list, even named after it', (c) => (c.list.forRoutine = false)],
    ["someone else's", (c) => (c.owner = false)],
    ['with another routine or a list inside', (c) => (c.others = 1)],
  ])('is not when %s', (_, change) => {
    const c = made();
    change(c);
    expect(ownList(c)).toBe(false);
  });
});
