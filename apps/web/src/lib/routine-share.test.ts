import { describe, expect, it } from 'vitest';
import {
  ownList,
  planShare,
  sharePeople,
  tickArrived,
  type OwnListCheck,
  type ShareInput,
} from './routine-share';

const people: Record<string, string[]> = {
  garden: ['alex'],
  own: ['sam'],
  family: ['sam', 'kim'],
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
    const inList = input({ current: 'garden', base: 'garden', picked: ['alex'] });
    expect(planShare(inList, yes).plan).toEqual({ kind: 'none' });
  });

  it('changes only the mode where it is', () => {
    const s = input({
      current: 'garden',
      base: 'garden',
      picked: ['alex'],
      modeChanged: true,
    });
    expect(planShare(s, yes).plan).toEqual({ kind: 'move', listId: 'garden' });
    // Only me has no mode.
    expect(planShare(input({ modeChanged: true }), yes).plan).toEqual({ kind: 'none' });
  });

  it('moves into a list picked with its people', () => {
    const s = input({ base: 'family', picked: ['sam', 'kim'] });
    expect(planShare(s, yes).plan).toEqual({ kind: 'move', listId: 'family' });
    expect(planShare(input({ base: 'personal' }), yes).plan).toEqual({
      kind: 'move',
      listId: 'personal',
    });
  });

  it('gives a routine of the user alone its own list with whoever is picked (A)', () => {
    const r = planShare(input({ picked: ['sam'] }), yes);
    expect(r.plan).toEqual({ kind: 'new', people: ['sam'] });
    expect(r.added).toEqual(['sam']);
    // Only me isn't a list to add anyone to.
    expect(r.widen).toBeNull();
  });

  it('moves it out of a list into its own when someone is added, or offers all of the list (A1)', () => {
    const s = input({ current: 'garden', base: 'garden', picked: ['alex', 'sam'] });
    const r = planShare(s, yes);
    expect(r.plan).toEqual({ kind: 'new', people: ['alex', 'sam'] });
    expect(r.added).toEqual(['sam']);
    expect(r.removed).toEqual([]);
    expect(r.widen).toEqual({ listId: 'garden', add: ['sam'] });
    // Not offered to someone who can't invite to that list.
    expect(planShare(s, () => false).widen).toBeNull();
  });

  it('moves it out into its own list when someone is taken off, never offering all of it (A2)', () => {
    const s = input({ current: 'family', base: 'family', picked: ['sam'] });
    const r = planShare(s, yes);
    expect(r.plan).toEqual({ kind: 'new', people: ['sam'] });
    expect(r.removed).toEqual(['kim']);
    expect(r.widen).toBeNull();
  });

  it('goes back to Only me when nobody is left', () => {
    const s = input({ current: 'garden', base: 'garden', picked: [] });
    expect(planShare(s, yes).plan).toEqual({ kind: 'move', listId: null });
    const own = input({ current: 'own', ownList: true, base: 'own', picked: [] });
    expect(planShare(own, yes).plan).toEqual({ kind: 'move', listId: null });
  });

  it("changes the people of the routine's own list instead of making another", () => {
    const s = input({ current: 'own', ownList: true, base: 'own', picked: ['kim'] });
    expect(planShare(s, yes).plan).toEqual({
      kind: 'members',
      listId: 'own',
      add: ['kim'],
      remove: ['sam'],
    });
  });

  it('makes a new list when a list it is not in yet is picked and then changed', () => {
    const s = input({ current: 'own', ownList: true, base: 'family', picked: ['sam'] });
    const r = planShare(s, yes);
    expect(r.plan).toEqual({ kind: 'new', people: ['sam'] });
    expect(r.widen).toBeNull();
  });
});

describe('planShare with watchers (6p0xZrPZ)', () => {
  const watchersOf = (id: string) => (id === 'family' ? ['kim'] : []);

  it('gives someone who only watches a list of its own, never all of another list', () => {
    const r = planShare(
      input({
        current: 'garden',
        base: 'garden',
        picked: ['alex', 'sam'],
        watchers: ['sam'],
      }),
      yes,
    );
    expect(r.plan).toEqual({ kind: 'new', people: ['alex', 'sam'] });
    expect(r.widen).toBeNull();
    // As a doer, adding them to all of the list stays the other way.
    const doer = planShare(
      input({ current: 'garden', base: 'garden', picked: ['alex', 'sam'] }),
      yes,
    );
    expect(doer.widen).toEqual({ listId: 'garden', add: ['sam'] });
  });

  it('switches roles in the routine’s own list', () => {
    const r = planShare(
      input({
        current: 'family',
        base: 'family',
        ownList: true,
        picked: ['sam', 'kim'],
        watchers: ['sam'],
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
        { id: 'sam', role: 'viewer' },
        { id: 'kim', role: 'editor' },
      ],
    });
  });

  it('moves out of a list for a role that would change all of it', () => {
    const r = planShare(
      input({
        current: 'family',
        base: 'family',
        picked: ['sam', 'kim'],
        watchers: ['sam', 'kim'],
        watchersOf,
      }),
      yes,
    );
    expect(r.plan).toEqual({ kind: 'new', people: ['sam', 'kim'] });
    expect(r.widen).toBeNull();
  });

  it('keeps the roles the list has: nothing to do', () => {
    const s = input({
      current: 'family',
      base: 'family',
      picked: ['sam', 'kim'],
      watchers: ['kim'],
      watchersOf,
    });
    expect(planShare(s, yes).plan).toEqual({ kind: 'none' });
  });
});

describe('sharePeople', () => {
  it("puts the base list's people first, then everyone else once", () => {
    expect(sharePeople('family', ['garden', 'own', 'family'], peopleOf)).toEqual([
      'sam',
      'kim',
      'alex',
    ]);
    expect(sharePeople(null, ['garden', 'family'], peopleOf)).toEqual(['alex', 'sam', 'kim']);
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

describe('tickArrived (FKJsVtod)', () => {
  const byHand = { ticks: [] as string[], roles: [] as string[] };

  it("ticks someone of the list's who turns up later, also after a tick by hand", () => {
    const picks = { picked: ['kim'], watchers: [], byHand: { ...byHand, ticks: ['kim'] } };
    const now = [{ id: 'sam' }, { id: 'alex', role: 'viewer' }];
    const after = tickArrived(picks, [], now);
    expect(after).toEqual({ picked: ['kim', 'sam', 'alex'], watchers: ['alex'] });
    // So Share takes nobody out.
    const plan = planShare(
      input({
        current: 'own',
        base: 'own',
        ownList: true,
        peopleOf: () => ['sam', 'alex'],
        watchersOf: () => ['alex'],
        ...after,
      }),
      yes,
    ).plan;
    expect(plan).toEqual({ kind: 'members', listId: 'own', add: ['kim'], remove: [] });
  });

  it('leaves those known already, and what was set by hand', () => {
    expect(
      tickArrived(
        { picked: [], watchers: [], byHand: { ...byHand, ticks: ['sam'] } },
        ['kim'],
        [{ id: 'kim' }, { id: 'sam' }],
      ),
    ).toEqual({ picked: [], watchers: [] });
    expect(
      tickArrived(
        { picked: ['sam'], watchers: ['sam'], byHand: { ticks: ['sam'], roles: ['sam'] } },
        [],
        [{ id: 'sam' }],
      ),
    ).toEqual({ picked: ['sam'], watchers: ['sam'] });
  });

  it('takes the role someone ticked by hand turns out to have in the list', () => {
    expect(
      tickArrived(
        { picked: ['sam'], watchers: [], byHand: { ...byHand, ticks: ['sam'] } },
        [],
        [{ id: 'sam', role: 'viewer' }],
      ),
    ).toEqual({ picked: ['sam'], watchers: ['sam'] });
  });
});
