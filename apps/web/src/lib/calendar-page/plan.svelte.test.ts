import {
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  project,
  SyncEngine,
  updateList,
  type View,
} from '@ensydo/kernel';
import { describe, expect, it, vi } from 'vitest';
import type { Task } from '#lib/tasks.js';
import { prefs } from '#lib/prefs.svelte.js';
import { schedulePlan } from './plan.svelte';
import type { CalendarPage } from './view.svelte';

// Unit tests run Svelte's server build: deriveds are worked out on each read, effects don't run.

const TODAY = '2026-11-04'; // a Wednesday
const task = (id: string, o: Record<string, unknown> = {}) =>
  ({
    id,
    kind: 'task',
    title: id,
    listId: 'inbox',
    tags: [],
    priority: 0,
    start: null,
    someday: false,
    deletedAt: null,
    completedAt: null,
    ...o,
  }) as unknown as Task;

/** Plan mode on a view of these tasks, in lists by their listId (as the view has them) */
function setUp(tasks: Task[], hidden: string[] = []) {
  const ids = [...new Set(tasks.map((t) => t.listId))];
  const lists = ids.map((id) => {
    const of = tasks.filter((t) => t.listId === id && !t.deletedAt);
    return { id, open: of.filter((t) => !t.completedAt), done: of.filter((t) => t.completedAt) };
  });
  return planOn({ lists, tasks: new Map(tasks.map((t) => [t.id, t])) } as unknown as View, hidden);
}
/** `hidden`: lists hidden in the calendar (its layers, `list:<id>`) */
const planOn = (view: View, hidden: string[] = []) =>
  schedulePlan({
    today: TODAY,
    data: { view },
    layers: { shown: (key: string) => !hidden.includes(key) },
  } as unknown as CalendarPage);

describe('schedulePlan', () => {
  const tasks = [
    task('Undated'),
    task('Urgent', { priority: 3, tags: ['work'], listId: 'work' }),
    task('Overdue', { start: { date: '2026-11-01', time: null } }),
    task('This week', { start: { date: '2026-11-06', time: null } }),
    task('Timed', { start: { date: '2026-11-06', time: '09:00' } }),
    task('Someday', { someday: true }),
    task('Done', { completedAt: 1 }),
    task('Note', { kind: 'note' }),
  ];

  it('lists open tasks without a date, by priority then title, and counts each filter', () => {
    const s = setUp(tasks);
    expect(s.planList.map((t) => t.id)).toEqual(['Urgent', 'Undated']);
    expect(s.planCounts).toEqual({ none: 2, overdue: 1, week: 1 });
    expect(s.toSchedule).toBe(3);
    expect(s.phonePlan.map((t) => t.id)).toEqual(['Overdue', 'Urgent', 'Undated']);
    s.planFilter = 'overdue';
    expect(s.planList.map((t) => t.id)).toEqual(['Overdue']);
    s.planFilter = 'week';
    expect(s.planList.map((t) => t.id)).toEqual(['This week']);
  });

  it('leaves out what the user may only look at: they can’t schedule it (TZUZD20X)', () => {
    const s = setUp([...tasks, task('Hers', { listId: 'hers', lookOnly: true })]);
    expect(s.planList.map((t) => t.id)).toEqual(['Urgent', 'Undated']);
    expect(s.toSchedule).toBe(3);
  });

  it('leaves out the lists hidden in the calendar, in the list and its count', () => {
    // (JzEIUm07): Groceries' items aren't anything to put on a calendar.
    const s = setUp(tasks, ['list:work']);
    expect(s.planList.map((t) => t.id)).toEqual(['Undated']);
    expect(s.toSchedule).toBe(2);
    expect(s.phonePlan.map((t) => t.id)).toEqual(['Overdue', 'Undated']);
  });

  it('narrows the list by name, but not the count to schedule', () => {
    const s = setUp(tasks);
    s.planQuery = ' undat ';
    expect(s.planList.map((t) => t.id)).toEqual(['Undated']);
    expect(s.planCounts.none).toBe(1);
    expect(s.toSchedule).toBe(3);
    expect(s.filtersOn).toBe(0);
    expect(s.priorityName(3)).toBe('High');
  });

  it('leaves out the tasks of lists in the trash or the archive, as Today does', async () => {
    // A removed showcase (Get started) trashes its lists, not their tasks: they kept being
    // counted to schedule, with no layer to hide them (lXyyRhvb).
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: {
        pull: () => Promise.reject(new TypeError('offline')),
        push: () => Promise.reject(new TypeError('offline')),
      },
      userId: '00000000-0000-4000-8000-000000000001',
      masterKey: await generateKey(),
    });
    const inbox = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
    const tour = await createList(engine, { name: 'Tour', order: 'a1' });
    const old = await createList(engine, { name: 'Old project', order: 'a2' });
    const overdue = { start: { date: '2026-11-01', time: null } };
    for (const [list, title] of [
      [inbox, 'Call the bank'],
      [tour, 'Try a task'],
      [old, 'Old idea'],
    ] as const) {
      await createItem(engine, list, { title, order: 'a0' });
      await createItem(engine, list, { title: `${title}, late`, order: 'a1', ...overdue });
    }
    await updateList(engine, tour, { deletedAt: '2026-11-03T10:00:00.000Z' });
    await updateList(engine, old, { archivedAt: '2026-11-02T10:00:00.000Z' });
    const s = planOn(project(await engine.storage.all()));
    expect(s.planList.map((t) => t.title)).toEqual(['Call the bank']);
    expect(s.planCounts).toEqual({ none: 1, overdue: 1, week: 0 });
    expect(s.toSchedule).toBe(2);
    expect(s.phonePlan.map((t) => t.title)).toEqual(['Call the bank, late', 'Call the bank']);
  });

  // PersistedState keeps nothing outside a browser: the stored width stays the default here.
  it('keeps its width between the least and the most', () => {
    const s = setUp([]);
    const key = (k: string) => {
      const e = { key: k, shiftKey: false, preventDefault: vi.fn() } as unknown as KeyboardEvent;
      s.resizePlanKey(e);
      return e.preventDefault;
    };
    expect(s.planWidth).toBe(prefs.calendarPlanWidth.current);
    expect(key('ArrowLeft')).toHaveBeenCalledOnce();
    expect(key('a')).not.toHaveBeenCalled();
    s.planDragged = 10_000;
    expect(s.planWidth).toBe(s.PLAN_MAX);
    s.planDragged = 0;
    expect(s.planWidth).toBe(s.PLAN_MIN);
    s.planDragged = 300.4;
    expect(s.planWidth).toBe(300);
  });
});
