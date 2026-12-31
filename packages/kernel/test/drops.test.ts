import { describe, expect, it } from 'vitest';
import { dropTasks, type DroppedTasks } from '@ensydo/kernel';

const now = Date.parse('2026-10-29T12:00:00.000Z');
const at = (time: string) => `2026-10-29T${time}.000Z`;

type Task = DroppedTasks['tasks'][number];
const task = (id: string, values: Partial<Task> = {}): Task => ({
  id,
  section: null,
  pinnedAt: null,
  completedAt: null,
  ...values,
});
const row = (id: string, order: string, pinnedAt: string | null = null) => ({
  id,
  order,
  pinnedAt,
});
const drop = (d: Partial<DroppedTasks> & Pick<DroppedTasks, 'tasks' | 'rows' | 'to'>) =>
  Object.fromEntries(dropTasks({ now, manual: true, ...d }).map((u) => [u.id, u.changes]));

/** The part's order once the changes are in */
const after = (rows: { id: string; order: string }[], changes: ReturnType<typeof drop>) => {
  const order = new Map(rows.map((r) => [r.id, r.order]));
  for (const [id, c] of Object.entries(changes)) if (c.order) order.set(id, c.order);
  return [...order].sort((a, b) => (a[1] < b[1] ? -1 : 1)).map(([id]) => id);
};

describe('dropTasks in manual order', () => {
  const rows = [row('a', 'a0'), row('b', 'a1'), row('c', 'a2')];

  it('within its part: only its order', () => {
    const changes = drop({ tasks: [task('c')], rows, to: 1 });
    expect(Object.keys(changes)).toEqual(['c']);
    expect(Object.keys(changes.c!)).toEqual(['order']);
    expect(after(rows, changes)).toEqual(['a', 'c', 'b']);
  });

  it('where it was: nothing', () => {
    expect(dropTasks({ tasks: [task('b')], rows, to: 1, manual: true, now })).toEqual([]);
  });

  it('into another section: its order there and the section', () => {
    const changes = drop({ tasks: [task('x')], rows, to: 0, section: 's' });
    expect(changes.x).toEqual({ order: expect.any(String), section: 's' });
    expect(after(rows, changes)).toEqual(['x', 'a', 'b', 'c']);
  });

  it('within its part, one whose section is not there any more keeps it', () => {
    const changes = drop({ tasks: [task('c', { section: 'gone' })], rows, to: 0 });
    expect(changes).toEqual({ c: { order: expect.any(String) } });
  });

  it('out of Pinned: unpinned, with its place', () => {
    const changes = drop({ tasks: [task('x', { pinnedAt: at('09:00:00') })], rows, to: 3 });
    expect(changes.x).toEqual({ order: expect.any(String), pinnedAt: null });
    expect(after(rows, changes)).toEqual(['a', 'b', 'c', 'x']);
  });

  it('a completed one: open again', () => {
    const done = task('x', { completedAt: at('09:00:00') });
    expect(drop({ tasks: [done], rows, to: 1, section: 's' }).x).toEqual({
      order: expect.any(String),
      section: 's',
      completedAt: null,
    });
    // Sorted too it takes its place, for when the list is in manual order again.
    expect(drop({ tasks: [done], rows, to: 1, manual: false }).x).toEqual({
      order: expect.any(String),
      completedAt: null,
    });
  });

  it('a completed pinned one: open again, and still pinned', () => {
    const done = task('x', { completedAt: at('10:00:00'), pinnedAt: at('09:00:00') });
    expect(drop({ tasks: [done], rows, to: 1, section: 's' }).x).toEqual({
      order: expect.any(String),
      section: 's',
      completedAt: null,
    });
  });

  it('a subtask dragged out of its parent: a task of its own', () => {
    expect(drop({ tasks: [task('x')], rows, to: 1, out: true }).x).toEqual({
      order: expect.any(String),
      parent: null,
    });
  });

  it('several: one after the other, in the order they had', () => {
    const more = [...rows, row('d', 'a3'), row('e', 'a4')];
    const changes = drop({ tasks: [task('a'), task('d'), task('x')], rows: more, to: 2 });
    expect(after(more, changes)).toEqual(['b', 'c', 'a', 'd', 'x', 'e']);
    expect(Object.keys(changes).sort()).toEqual(['a', 'd', 'x']);
  });

  it('between two with the same order: numbered anew, in the order shown', () => {
    const tied = [row('a', 'a0'), row('b', 'a0'), row('c', 'a0')];
    for (const tasks of [[task('x')], [task('x'), task('y')]]) {
      const changes = drop({ tasks, rows: tied, to: 1 });
      expect(after(tied, changes)).toEqual(['a', ...tasks.map((t) => t.id), 'b', 'c']);
    }
  });
});

describe('dropTasks in a sorted list', () => {
  const rows = [row('a', 'a1'), row('b', 'a0')];

  it('changes the section, never an order', () => {
    const tasks = [task('x', { pinnedAt: at('09:00:00') }), task('a')];
    expect(drop({ tasks, rows, to: 0, section: 's', manual: false })).toEqual({
      x: { section: 's', pinnedAt: null },
    });
  });
});

describe('dropTasks into Pinned', () => {
  const nine = row('a', 'a0', at('09:00:00'));
  const ten = row('b', 'a1', at('10:00:00'));
  const pin = (rows: DroppedTasks['rows'], to: number, ...tasks: Task[]) =>
    drop({ tasks: tasks.length ? tasks : [task('x')], rows, to, pinned: true });

  it('alone or last: now', () => {
    expect(pin([], 0)).toEqual({ x: { pinnedAt: at('12:00:00') } });
    expect(pin([nine], 1)).toEqual({ x: { pinnedAt: at('12:00:00') } });
  });

  it('last after one pinned later than now (a clock behind): just after it', () => {
    expect(pin([row('a', 'a0', at('13:00:00'))], 1)).toEqual({
      x: { pinnedAt: '2026-10-29T13:00:00.001Z' },
    });
  });

  it('first: before the one that was first', () => {
    expect(pin([nine], 0)).toEqual({ x: { pinnedAt: at('08:59:59') } });
  });

  it('between two: halfway, so it sorts between them', () => {
    expect(pin([nine, ten], 1)).toEqual({ x: { pinnedAt: at('09:30:00') } });
  });

  it('several: one after the other between the two', () => {
    const changes = pin([nine, ten], 1, task('x'), task('y'));
    expect(changes).toEqual({
      x: { pinnedAt: at('09:30:00') },
      y: { pinnedAt: at('09:45:00') },
    });
  });

  it('where it was: nothing, though out of its parent it is a task of its own', () => {
    expect(pin([nine, ten], 1, task('b', { pinnedAt: at('10:00:00') }))).toEqual({});
    expect(drop({ tasks: [task('x')], rows: [nine], to: 1, pinned: true, out: true }).x).toEqual({
      pinnedAt: at('12:00:00'),
      parent: null,
    });
  });
});
