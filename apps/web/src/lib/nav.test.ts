import {
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  SyncEngine,
  type Transport,
} from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { addDays, localDate } from './dates';
import { dueNow, lateNow, smartViews, todayDue } from './nav.svelte';
import { project, todayTasks, type Task, type View } from './tasks';

const today = localDate();
const yesterday = addDays(today, -1);
const tomorrow = addDays(today, 1);

const task = (t: Partial<Task>) =>
  ({ kind: 'task', start: null, deadline: null, completedAt: null, ...t }) as Task;

describe('dueNow', () => {
  it('counts Today’s tasks, the ones past their deadline apart', () => {
    expect(
      dueNow([
        task({ start: { date: today, time: null } }),
        task({ start: { date: yesterday, time: null } }),
        task({ deadline: { date: yesterday, time: null } }),
        task({ deadline: { date: today, time: null } }),
        // Not for today, and notes don't count.
        task({ start: { date: tomorrow, time: null } }),
        task({}),
        task({ kind: 'note', start: { date: today, time: null } }),
      ]),
    ).toEqual({ late: 1, today: 3 });
    expect(dueNow([])).toEqual({ late: 0, today: 0 });
  });
});

describe('todayDue', () => {
  const list = (id: string, open: Task[]) => ({ id, open }) as unknown as View['lists'][number];
  const due = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      task({
        id: `t${i}`,
        listId: 'l',
        // (Notes don't count.)
        ...(i % 7 === 0 ? { kind: 'note' as const } : {}),
        ...(i % 3
          ? { start: { date: i % 2 ? today : tomorrow, time: null } }
          : { deadline: { date: yesterday, time: null } }),
      }),
    );

  it('counts as Today’s tasks do, counting again only the list that changed (hcelZL42)', () => {
    const [a, b] = [list('a', due(200)), list('b', due(200))];
    const v = { lists: [a, b] } as unknown as View;
    expect(todayDue(v)).toEqual(dueNow(todayTasks(v, today)));
    // Its tasks unchanged (the same array): not one of a's is looked at again.
    let read = 0;
    const counted = a.open.map((x) => {
      const copy = { ...x };
      Object.defineProperty(copy, 'kind', { get: () => (read++, x.kind) });
      return copy;
    });
    const a2 = list('a', counted);
    todayDue({ lists: [a2, b] } as unknown as View);
    // Each of a's read at least once (the kernel reads those it's handed again, to copy them).
    const once = read;
    expect(once).toBeGreaterThanOrEqual(200);
    // b changed (a new array with one more late task): only b is counted again.
    const b2 = list('b', [...b.open, task({ deadline: { date: yesterday, time: null } })]);
    const before = todayDue({ lists: [a2, b] } as unknown as View);
    expect(todayDue({ lists: [a2, b2] } as unknown as View)).toEqual({
      late: before.late + 1,
      today: before.today,
    });
    expect(read).toBe(once);
  });
});

describe('lateNow', () => {
  it('counts only missed deadlines, for the Inbox and lists (AmevSSyf)', () => {
    const tasks = [
      task({ start: { date: today, time: null } }),
      task({ deadline: { date: yesterday, time: null } }),
      task({ kind: 'note', deadline: { date: yesterday, time: null } }),
    ];
    expect(lateNow(tasks)).toEqual({ late: 1, today: 0 });
    expect(lateNow([task({ start: { date: today, time: null } })])).toEqual({ late: 0, today: 0 });
  });
});

describe('smartViews', () => {
  const userId = '00000000-0000-4000-8000-000000000001';
  const offline: Transport = {
    pull: async () => {
      throw new Error('offline');
    },
    push: async () => {
      throw new Error('offline');
    },
  };

  async function view(assignee: string | null) {
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: offline,
      userId,
      masterKey: await generateKey(),
    });
    const list = await createList(engine, { name: 'Work', order: 'a0' });
    await createItem(engine, list, {
      title: 'Report',
      order: 'a0',
      start: { date: today, time: null },
      assignee,
    });
    await createItem(engine, list, {
      title: 'Late',
      order: 'a1',
      deadline: { date: yesterday, time: null },
    });
    return project(await engine.storage.all());
  }

  it('lists Today with its numbers, then Upcoming and Notes (Anytime and Someday hidden)', async () => {
    const views = smartViews(await view(null), userId, 'today');
    expect(views.map((v) => v.id)).toEqual(['today', 'upcoming', 'notes']);
    expect(views[0]!.label).toBe('Today');
    expect(views[0]!.count).toEqual({ late: 1, today: 1 });
    expect(views[1]!.count).toEqual({ late: 0, today: 0 });
  });

  it('shows a hidden view only while it is the one shown', async () => {
    const v = await view(null);
    expect(smartViews(v, userId, 'anytime').map((x) => x.id)).toEqual([
      'today',
      'upcoming',
      'notes',
      'anytime',
    ]);
  });

  it('adds Assigned to me once a task is assigned to the user, a member of its list', async () => {
    const v = await view(userId);
    const assigned = smartViews(v, userId, 'today').find((x) => x.id === 'assigned');
    // Due today, but only Today has grey numbers.
    expect(assigned?.count).toEqual({ late: 0, today: 0 });
    // Signed out, or no longer a member of that list: not there.
    expect(smartViews(v, null, 'today').map((x) => x.id)).not.toContain('assigned');
    expect(smartViews(v, userId, 'today', () => false).map((x) => x.id)).not.toContain('assigned');
  });

  it('keeps Assigned to me while it’s shown, with nothing assigned any more', async () => {
    const views = smartViews(await view(null), userId, 'assigned');
    expect(views.at(-1)).toMatchObject({ id: 'assigned', count: { late: 0, today: 0 } });
  });
});
