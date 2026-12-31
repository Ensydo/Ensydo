import type { LocalRecord } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { unsortedLists } from './shopping-unsorted';

const record = (
  id: string,
  type: string,
  fields: Record<string, unknown>,
  ts: Record<string, string> = {},
) => ({ id, spaceId: 'l', payload: { type, fields, ts, t: '1' } }) as unknown as LocalRecord;
const list = (fields = {}) =>
  record('l', 'list', { shopping: { on: true, round: 1 }, ...fields }, { shopping: '5' });
const gone = (at: string) =>
  record('s', 'section', { group: 'dairy', deletedAt: 'x' }, { deletedAt: at });

// @feature:lists.shopping
describe('which shopping lists are sorted after a sync', () => {
  it('one with an open task no section was ever set on', () => {
    expect(unsortedLists([list(), record('t', 'item', { title: 'Milk' })])).toEqual(['l']);
    for (const f of [{ section: null }, { completedAt: 'x' }, { parent: 'p' }, { kind: 'note' }])
      expect(unsortedLists([list(), record('t', 'item', { title: 'Milk', ...f })])).toEqual([]);
    const undone = record('t', 'item', { section: null }, { section: '000000001001d' });
    expect(unsortedLists([list(), undone])).toEqual(['l']);
    const off = { shopping: { on: false, round: 1 } };
    expect(unsortedLists([list(off), record('t', 'item', { title: 'Milk' })])).toEqual([]);
  });

  it('one with a group deleted there, until that is noted', () => {
    expect(unsortedLists([list(), gone('6')])).toEqual(['l']);
    expect(unsortedLists([list({ 'group:dairy': 'off' }), gone('6')])).toEqual([]);
  });

  it('one with something in a group that went before it was turned on', () => {
    const item = record('t', 'item', { title: 'Milk', section: 's' });
    expect(unsortedLists([list(), gone('4')])).toEqual([]);
    expect(unsortedLists([list(), gone('4'), item])).toEqual(['l']);
    const back = record('s2', 'section', { group: 'dairy' });
    expect(unsortedLists([list(), gone('4'), item, back])).toEqual([]);
  });
});
