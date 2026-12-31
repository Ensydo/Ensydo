import { describe, expect, it } from 'vitest';
import { reorder } from '#lib/tasks.js';
import { liftSubtask, placeIn, staysNested, withDone } from './drag.js';

describe('liftSubtask', () => {
  it('puts the subtask right below the topmost task it is under', () => {
    const ids = { a: ['t1', 'top', 't2'], b: ['t3'] };
    expect(liftSubtask(ids, 'sub', 'top')).toEqual({ a: ['t1', 'top', 'sub', 't2'], b: ['t3'] });
  });

  it("changes nothing when that task isn't in the order", () => {
    const ids = { a: ['t1'] };
    expect(liftSubtask(ids, 'sub', 'gone')).toBe(ids);
  });
});

describe('staysNested', () => {
  const start = { a: ['top', 'sub', 't2'], b: ['t3'] };

  it('let go where it started: it stays a subtask', () => {
    expect(staysNested(start, start, 'sub', 0)).toBe(true);
    expect(staysNested(start, start, 'sub', 15)).toBe(true);
  });

  it('dragged to the left there: out', () => {
    expect(staysNested(start, start, 'sub', -20)).toBe(false);
  });

  it('anywhere else: out', () => {
    expect(staysNested(start, { a: ['top', 't2', 'sub'], b: ['t3'] }, 'sub', 0)).toBe(false);
    expect(staysNested(start, { a: ['top', 't2'], b: ['sub', 't3'] }, 'sub', 0)).toBe(false);
    expect(staysNested(null, start, 'sub', 0)).toBe(false);
  });
});

describe('withDone', () => {
  const t = (id: string, order: string) => ({ id, order });
  const [a, b, c] = [t('a', 'a1'), t('b', 'a3'), t('c', 'a5')];
  const [x, y] = [t('x', 'a2'), t('y', 'a4')];
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id).join('');

  it('puts the completed ones in their places', () => {
    expect(ids(withDone([a, b, c], [y, x]))).toBe('axbyc');
    expect(ids(withDone([], [y, x]))).toBe('xy');
  });

  it('keeps the dragged order, the completed ones where they are', () => {
    const stored = [a, b, c];
    // Not moved yet
    expect(ids(withDone([a, b, c], [x, y], { id: 'a', stored }))).toBe('axbyc');
    // Down past b, to the end, and up to the top
    expect(ids(withDone([b, c, a], [x, y], { id: 'a', stored }))).toBe('xbyca');
    expect(ids(withDone([c, a, b], [x, y], { id: 'c', stored }))).toBe('caxby');
  });

  it('shows the dragged one where the drop leaves it', () => {
    const stored = [a, b, c];
    const open = [b, a, c];
    const during = ids(withDone(open, [x, y], { id: 'a', stored }));
    const saved = open.map((o) => (o.id === 'a' ? t('a', reorder(stored, 'a', 1)[0]!.order) : o));
    expect(during).toBe(ids(withDone(saved, [x, y])));
  });

  it('counts the place without the others dragged along', () => {
    const d = t('d', 'a7');
    // a goes with b (folded away), held between c and d; x stands between c and d too.
    const moved = { id: 'b', stored: [a, b, c, d] };
    expect(ids(withDone([c, b, d], [t('x', 'a5V'), t('y', 'a6')], moved))).toBe('cxbyd');
  });

  it('takes one dragged in from another section', () => {
    const z = t('z', 'a0');
    expect(ids(withDone([a, b, z, c], [x], { id: 'z', stored: [a, b, c] }))).toBe('axbzc');
  });
});

describe('placeIn', () => {
  const at = (rows: string, shown: string, id: string, dragged = id) =>
    placeIn([...rows], [...shown], id, new Set(dragged));

  it('goes above the row it was let go above', () => {
    expect(at('abcd', 'bacd', 'a')).toBe(1);
    expect(at('abcd', 'bcda', 'a')).toBe(3);
    expect(at('abc', 'xabc', 'x')).toBe(0);
    expect(at('', 'x', 'x')).toBe(0);
  });

  it("isn't shifted by what came in or left during the drag", () => {
    // n came in at the top, b was deleted: still between c and d.
    expect(at('nacd', 'bcad', 'a')).toBe(2);
    // The row below it left: below the one above it.
    expect(at('nabc', 'bcad', 'a')).toBe(3);
    // Everything shown left: at the end.
    expect(at('nm', 'bac', 'a')).toBe(2);
  });

  it('counts none of the ones dragged along', () => {
    expect(at('sxy', 'xay', 'a', 'as')).toBe(1);
    expect(at('abcd', 'bcad', 'a', 'ac')).toBe(1);
  });
});
