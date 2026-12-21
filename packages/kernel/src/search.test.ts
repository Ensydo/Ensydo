import { describe, expect, it } from 'vitest';
import { allTags, searchTasks, type Task, type View } from './index';
import { runsOn } from './runtime';

// What the kernel keeps between letters typed into search (eZLsZ4zG), so only where it runs.
const built = runsOn === 'rust';

const WORDS = ['meeting', 'Straße', 'Müll', 'release', 'deploy', 'café', 'notes', 'call'];

/** `n` tasks, and how many times anything read the array or one of its tasks */
function counted(n: number) {
  const reads = { array: 0, tasks: 0 };
  const tasks = Array.from(
    { length: n },
    (_, i) =>
      new Proxy(
        {
          id: `t${i}`,
          listId: 'l',
          order: 'a0',
          title: `${WORDS[i % WORDS.length]} ${WORDS[(i * 7) % WORDS.length]} ${i}`,
          touched: `2026-12-${String((i % 28) + 1).padStart(2, '0')}T00:00:00.000Z`,
          ...(i % 3 === 0 ? { body: `${WORDS[(i * 3) % WORDS.length]} notes` } : {}),
          ...(i % 5 === 0 ? { completedAt: '2026-12-02T00:00:00.000Z' } : {}),
        },
        {
          get(t, k, r) {
            reads.tasks++;
            return Reflect.get(t, k, r) as unknown;
          },
        },
      ) as unknown as Task,
  );
  const array = new Proxy(tasks, {
    get(t, k, r) {
      if (typeof k === 'string' && /^\d+$/.test(k)) reads.array++;
      return Reflect.get(t, k, r) as unknown;
    },
  });
  return { tasks: array, reads };
}

describe.runIf(built)('searchTasks on the kernel', () => {
  it('reads no task again for the next letter typed into the same array', () => {
    const { tasks, reads } = counted(10_000);
    const first = searchTasks(tasks, 'm');
    expect(first.tasks.length).toBeGreaterThan(1000);
    expect(reads.array).toBeGreaterThanOrEqual(10_000);

    // A letter per keystroke: what it costs across the boundary may not grow with the account.
    for (const text of ['me', 'mee', 'meet', 'xyz']) {
      reads.array = reads.tasks = 0;
      searchTasks(tasks, text);
      expect({ text, ...reads }).toEqual({ text, array: 0, tasks: 0 });
    }
    // Tasks found for the first time: what the order reads of them (when done, when changed),
    // once each.
    reads.array = reads.tasks = 0;
    const r = searchTasks(tasks, 'r').tasks.length;
    expect(reads.array).toBe(0);
    expect(reads.tasks).toBeLessThanOrEqual(2 * r);
    reads.tasks = 0;
    searchTasks(tasks, 'r');
    expect(reads.tasks).toBe(0);
  });

  it('finds the same, in the same order, as it did the first time', () => {
    const { tasks } = counted(500);
    const once = searchTasks([...tasks], 'notes').tasks.map((t) => t.id);
    searchTasks(tasks, 'call');
    expect(searchTasks(tasks, 'notes').tasks.map((t) => t.id)).toEqual(once);
    // Open ones first, then the done.
    const done = searchTasks(tasks, 'notes').tasks.map((t) => !!t.completedAt);
    expect(done).toEqual([...done].sort((a, b) => Number(a) - Number(b)));
  });

  it('reads an array again once its length changed, and a new array', () => {
    const { tasks } = counted(50);
    const plain = [...tasks];
    expect(searchTasks(plain, 'zebra').tasks).toEqual([]);
    const zebra = { ...plain[0]!, id: 'z', title: 'zebra' } as Task;
    plain.push(zebra);
    expect(searchTasks(plain, 'zebra').tasks).toEqual([zebra]);
    expect(searchTasks([zebra], 'zebra').tasks).toEqual([zebra]);
    expect(searchTasks([...tasks], 'zebra').tasks).toEqual([]);
  });
});

describe.runIf(built)('allTags on the kernel', () => {
  it('reads only the tags and whether it is done of a task, not all of it (eZLsZ4zG)', () => {
    const read = new Set<string>();
    const watched = (x: object) =>
      new Proxy(x, {
        get(o, k, r) {
          if (typeof k === 'string') read.add(k);
          return Reflect.get(o, k, r) as unknown;
        },
      }) as Task;
    const open = [
      watched({ id: 'a', title: 'Buy milk', body: 'at the café', tags: ['errands', 'Home'] }),
      watched({ id: 'b', title: 'Call', tags: ['home'], completedAt: '2026-12-01T00:00:00Z' }),
    ];
    const view = { lists: [{ id: 'l', open, done: [] }] } as unknown as View;
    expect(allTags(view)).toEqual([
      { tag: 'errands', open: 1 },
      { tag: 'Home', open: 1 },
    ]);
    expect([...read].sort()).toEqual(['completedAt', 'tags']);
  });
});
