import { describe, expect, it } from 'vitest';
import { reorder } from '#lib/tasks.js';
import { PINNED } from '#lib/arrange.js';
import type { MoveDir } from '#lib/move-key.js';
import {
  DONE,
  NO_SECTION,
  besideTarget,
  keyMove,
  liftSubtask,
  pinnedBetween,
  staysNested,
  withDone,
  type DragIds,
} from './drag.js';

describe('pinnedBetween', () => {
  const now = Date.parse('2026-10-29T12:00:00.000Z');
  const t = (iso: string) => `2026-10-29T${iso}Z`;

  it('alone or last: now', () => {
    expect(pinnedBetween(null, null, now)).toBe(t('12:00:00.000'));
    expect(pinnedBetween(t('09:00:00.000'), null, now)).toBe(t('12:00:00.000'));
  });

  it('last after one pinned later than now (a clock behind): just after it', () => {
    expect(pinnedBetween(t('13:00:00.000'), null, now)).toBe(t('13:00:00.001'));
  });

  it('first: before the one that was first', () => {
    expect(pinnedBetween(null, t('09:00:00.000'), now)).toBe(t('08:59:59.000'));
  });

  it('between two: halfway, so it sorts between them', () => {
    const at = pinnedBetween(t('09:00:00.000'), t('10:00:00.000'), now);
    expect(at).toBe(t('09:30:00.000'));
    expect(at > t('09:00:00.000') && at < t('10:00:00.000')).toBe(true);
  });
});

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

describe('besideTarget', () => {
  const ids: DragIds = { a: ['1', '2', '3'], b: ['4'] };

  it('to the other side of the task it is held over, right beside it', () => {
    expect(besideTarget(ids, '1', '2', true)).toEqual({ a: ['2', '1', '3'], b: ['4'] });
    expect(besideTarget(ids, '1', '3', true)).toEqual({ a: ['2', '3', '1'], b: ['4'] });
    expect(besideTarget(ids, '3', '1', false)).toEqual({ a: ['3', '1', '2'], b: ['4'] });
  });

  it('nothing when it is on that side, over itself or in another group', () => {
    expect(besideTarget(ids, '1', '2', false)).toBeNull();
    expect(besideTarget(ids, '3', '1', true)).toBeNull();
    expect(besideTarget(ids, '1', '1', true)).toBeNull();
    expect(besideTarget(ids, '1', '4', true)).toBeNull();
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

describe('keyMove', () => {
  const ids = {
    [PINNED]: ['p1', 'p2'],
    [NO_SECTION]: ['a', 'b'],
    s1: [],
    s2: ['c'],
    [DONE]: ['d'],
  };
  const order = [PINNED, NO_SECTION, 's1', 's2'];
  const move = (id: string, dir: MoveDir, how = {}, all: DragIds = ids, keys = order) =>
    keyMove(all, keys, id, dir, how);

  it('up and down: one place among the tasks of its section', () => {
    expect(move('a', 'down')![NO_SECTION]).toEqual(['b', 'a']);
    expect(move('b', 'up')![NO_SECTION]).toEqual(['b', 'a']);
  });

  it("over a section's edge into the next one, an empty one too", () => {
    expect(move('b', 'down')).toEqual({ ...ids, [NO_SECTION]: ['a'], s1: ['b'] });
    expect(move('c', 'up')).toEqual({ ...ids, s1: ['c'], s2: [] });
  });

  it('nowhere past the ends, into Pinned, out of it or into Completed', () => {
    expect(move('c', 'down')).toBeNull();
    expect(move('a', 'up')).toBeNull();
    expect(move('p2', 'down')).toBeNull();
    expect(move('d', 'up')).toBeNull();
    expect(move('p2', 'up')![PINNED]).toEqual(['p2', 'p1']);
  });

  it('nothing happens to a task that is not in the order (a subtask)', () => {
    expect(move('sub', 'down')).toBeNull();
  });

  it('sorted: straight to the next group, never past a neighbour whose date it would take', () => {
    expect(move('a', 'down', { sorted: true })).toEqual({ ...ids, [NO_SECTION]: ['b'], s1: ['a'] });
    const days = { overdue: ['x'], '2026-12-31': ['y', 'z'], '2027-01-01': [] };
    const shown = Object.keys(days);
    expect(move('y', 'up', { sorted: true }, days, shown)).toBeNull();
    expect(move('x', 'down', { sorted: true }, days, shown)!['2026-12-31']).toEqual([
      'x',
      'y',
      'z',
    ]);
  });

  it('steps past tasks the page filter hides, and lands beside the ones shown', () => {
    const all = { a: ['1', 'x', '2', 'y'], b: ['z', '3'] };
    const hides = (id: string) => 'xyz'.includes(id);
    const at = (id: string, dir: MoveDir, how = {}) =>
      move(id, dir, { hides, ...how }, all, ['a', 'b']);
    expect(at('1', 'down')!.a).toEqual(['x', '2', '1', 'y']);
    expect(at('2', 'up')!.a).toEqual(['2', '1', 'x', 'y']);
    expect(at('2', 'down')).toEqual({ a: ['1', 'x', 'y'], b: ['2', 'z', '3'] });
    expect(at('1', 'right', { board: true })!.b).toEqual(['z', '1', '3']);
    expect(at('2', 'right', { board: true })!.b).toEqual(['z', '3', '2']);
  });

  it('a board: up and down stay in the column, left and right keep the height', () => {
    const board = { a: ['1', '2', '3'], b: ['4'], c: ['5', '6', '7'] };
    const at = (id: string, dir: MoveDir) => move(id, dir, { board: true }, board, ['a', 'b', 'c']);
    expect(at('3', 'down')).toBeNull();
    expect(at('2', 'up')!.a).toEqual(['2', '1', '3']);
    expect(at('3', 'right')).toEqual({ ...board, a: ['1', '2'], b: ['4', '3'] });
    expect(at('4', 'right')).toEqual({ ...board, b: [], c: ['4', '5', '6', '7'] });
    expect(at('1', 'left')).toBeNull();
    expect(move('a', 'right')).toBeNull();
  });
});
