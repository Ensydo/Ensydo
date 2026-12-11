import { describe, expect, it } from 'vitest';
import { checklistItems, joinChecklist, splitChecklist, withChanges } from './checklist';

const line = (
  text: string,
  order: string,
  done: string | null = null,
  deletedAt: string | null = null,
) => ({
  t: 't',
  fields: { text, done, order, deletedAt },
});

describe('checklist', () => {
  it('lists open lines by order, then checked ones, without deleted ones', () => {
    const items = checklistItems({
      a: line('eggs', 'a1'),
      b: line('milk', 'a0', '2026-10-13T00:00:00Z'),
      c: line('bread', 'a2'),
      d: line('gone', 'a3', null, '2026-10-13T00:00:00Z'),
    });
    expect(items.map((i) => i.text)).toEqual(['eggs', 'bread', 'milk']);
  });

  it('takes checkbox lines out of a description and puts them back', () => {
    const { body, items } = splitChecklist(
      'Shop on the way home\n- [ ] milk\n* [x] eggs\n\nnot a box',
    );
    expect(body).toBe('Shop on the way home\n\nnot a box');
    expect(items).toEqual([
      { text: 'milk', done: false },
      { text: 'eggs', done: true },
    ]);
    const back = joinChecklist(body, [
      { id: '1', text: 'milk', done: null, order: 'a0' },
      { id: '2', text: 'eggs', done: '2026-10-13T00:00:00Z', order: 'a1' },
    ]);
    expect(back).toBe('Shop on the way home\n\nnot a box\n\n- [ ] milk\n- [x] eggs');
    expect(joinChecklist('', [{ id: '1', text: 'milk', done: null, order: 'a0' }])).toBe(
      '- [ ] milk',
    );
  });

  it('leaves empty lines out both ways', () => {
    expect(
      joinChecklist('', [
        { id: '1', text: 'milk', done: null, order: 'a0' },
        { id: '2', text: ' ', done: null, order: 'a1' },
      ]),
    ).toBe('- [ ] milk');
    expect(splitChecklist('- [ ] milk\n- [ ] \n- [ ]')).toEqual({
      body: '',
      items: [{ text: 'milk', done: false }],
    });
  });

  it('applies changes the view may not show yet', () => {
    const items = [
      { id: '1', text: 'milk', done: null, order: 'a0' },
      { id: '2', text: 'eggs', done: null, order: 'a2' },
    ];
    expect(
      withChanges(items, {
        '1': { text: 'milk and honey' },
        '2': { deletedAt: '2026-10-20T00:00:00Z' },
        '3': { text: 'bread', order: 'a1' },
        '4': { text: 'gone', order: 'a3', deletedAt: '2026-10-20T00:00:00Z' },
        '5': { done: '2026-10-20T00:00:00Z' },
      }).map((i) => i.text),
    ).toEqual(['milk and honey', 'bread']);
  });
});
