import { describe, expect, it } from 'vitest';
import { ViewBuilder, type LocalRecord, type View } from '@ensydo/kernel';
import { kept, keptGroups, keptItems } from './kept.js';

const t = '00000000100aa';
const f = <T>(v: T) => v;
const rec = (id: string, spaceId: string, payload: unknown): LocalRecord => ({
  id,
  spaceId,
  keyId: `${spaceId}:1`,
  payload: payload as LocalRecord['payload'],
  seq: 1,
  dirty: false,
  rev: 1,
  synced: null,
  pending: null,
});
const list = (id: string, name: string, order: string) =>
  rec(id, id, {
    type: 'list',
    schema: 4,
    t,
    fields: { name: f(name), inbox: f(false), order: f(order), deletedAt: f(null) },
  });
const task = (id: string, listId: string, title: string) =>
  rec(id, listId, {
    type: 'item',
    schema: 4,
    t,
    fields: {
      kind: f('task'),
      title: f(title),
      body: f(''),
      completedAt: f(null),
      deletedAt: f(null),
      order: f('a0'),
    },
  });

/** What the ViewModel shows of each list (model.svelte.ts listsById), kept from `prev` */
const labels = (view: View, prev?: ReadonlyMap<string, object>) =>
  kept(
    prev,
    new Map(view.lists.map((l) => [l.id, { name: l.name, icon: l.icon, color: l.color }])),
  );

describe('kept', () => {
  it('the same Map, and the same objects in it, after a task edit (bszVigRP)', () => {
    const builder = new ViewBuilder();
    const one = builder.reset([list('a', 'A', 'a0'), list('b', 'B', 'a1'), task('t', 'a', 'x')]);
    const first = labels(one);
    const two = builder.update([task('t', 'a', 'x2')]);
    // (The view's list is a new object: what read it was all worked out again.)
    expect(two.lists[0]).not.toBe(one.lists[0]);
    expect(labels(two, first)).toBe(first);
  });

  it('a new Map when a list changed, with the objects of the others kept', () => {
    const builder = new ViewBuilder();
    const first = labels(builder.reset([list('a', 'A', 'a0'), list('b', 'B', 'a1')]));
    const renamed = labels(builder.update([list('a', 'A2', 'a0')]), first);
    expect(renamed).not.toBe(first);
    expect(renamed.get('a')).toEqual({ name: 'A2', icon: null, color: null });
    expect(renamed.get('b')).toBe(first.get('b'));
    const added = labels(builder.update([list('c', 'C', 'a2')]), renamed);
    expect([...added.keys()]).toEqual(['a', 'b', 'c']);
    expect(added.get('a')).toBe(renamed.get('a'));
  });

  it('a new Map when one went, or a plain value changed', () => {
    const prev = new Map([
      ['a', 1],
      ['b', 2],
    ]);
    expect(kept(prev, new Map([['a', 1]]))).not.toBe(prev);
    expect(kept(prev, new Map([...prev, ['b', 3]]))).not.toBe(prev);
    expect(kept(prev, new Map(prev))).toBe(prev);
    expect(kept(undefined, prev)).toBe(prev);
    // (null and undefined are values like any other: a list without a tint.)
    const none = new Map([['a', null]]);
    expect(kept(none, new Map([['a', undefined]]))).not.toBe(none);
  });
});

describe('keptItems, keptGroups (jwrTKxzX)', () => {
  const a = { id: 'a' };
  const b = { id: 'b' };
  it('the same array for the same items, a new one otherwise', () => {
    const first = [a, b];
    expect(keptItems(first, [a, b])).toBe(first);
    expect(keptItems(first, [b, a])).not.toBe(first);
    expect(keptItems(first, [a, { id: 'b' }])).not.toBe(first);
    expect(keptItems(undefined, first)).toBe(first);
  });

  it('the same groups when none changed; a changed one new, the others kept', () => {
    const g = (key: string, tasks: object[], label: string | null = key) => ({ key, label, tasks });
    const first = [g('x', [a]), g('y', [b])];
    expect(keptGroups(first, [g('x', [a]), g('y', [b])])).toBe(first);
    const next = keptGroups(first, [g('x', [a]), g('y', [b, a])]);
    expect(next).not.toBe(first);
    expect(next[0]).toBe(first[0]);
    expect(next[1]).not.toBe(first[1]);
    // A heading, the order of the groups or a warning: new.
    expect(keptGroups(first, [g('x', [a], 'X'), g('y', [b])])[0]).not.toBe(first[0]);
    const swapped = keptGroups(first, [g('y', [b]), g('x', [a])]);
    expect(swapped).not.toBe(first);
    expect(swapped[0]).toBe(first[1]);
    expect(keptGroups(first, [{ ...g('x', [a]), warn: true }, g('y', [b])])[0]).not.toBe(first[0]);
  });
});
