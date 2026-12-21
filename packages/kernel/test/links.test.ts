import { describe, expect, it } from 'vitest';
import { newId, shortId } from '@ensydo/kernel';
import { guardColdPaths } from '@ensydo/kernel';
import { LinkIndex, linkCode } from '@ensydo/kernel';
import type { LinkTask } from '../src/types/links';

describe('links', () => {
  it('codes are the last 8 Base62 characters of the ID', async () => {
    const id = await newId();
    expect(linkCode(id)).toBe(shortId(id).slice(-8));
    expect(linkCode(id)).toMatch(/^[0-9A-Za-z]{8}$/);
  });

  it('finds tasks and lists by code, and moved tasks by a former ID', async () => {
    const [list, other, task, old, older] = (await Promise.all(
      [1, 2, 3, 4, 5].map(() => newId()),
    )) as [string, string, string, string, string];
    const index = new LinkIndex(
      [{ id: task, listId: other, formerIds: [older, old] }],
      [{ id: list }, { id: other }],
    );
    expect(index.task(linkCode(task))).toBe(task);
    expect(index.task(linkCode(old))).toBe(task);
    expect(index.task(linkCode(older))).toBe(task);
    expect(index.task(shortId(old))).toBe(task);
    expect(index.listOf(task)).toBe(other);
    expect(index.list(linkCode(list))).toBe(list);
    expect(index.list(linkCode(task))).toBeNull();
    expect(index.task('00000000')).toBeNull();
    expect(index.task('nope')).toBeNull();
    expect(index.taskCode(task)).toBe(linkCode(task));
    expect(index.listCode(list)).toBe(linkCode(list));
  });

  it('finds saved filters by code', async () => {
    const [f, other] = await Promise.all([newId(), newId()]);
    const index = new LinkIndex([], [{ id: other }], [{ id: f }]);
    expect(index.filter(linkCode(f))).toBe(f);
    expect(index.filter(shortId(f))).toBe(f);
    expect(index.filter(linkCode(other))).toBeNull();
    expect(index.filterCode(f)).toBe(linkCode(f));
  });

  it('a task of its own wins over a former ID', async () => {
    const [a, b] = await Promise.all([newId(), newId()]);
    // b was moved, but a copy that kept its ID exists too (e.g. from another device).
    const index = new LinkIndex(
      [
        { id: a, listId: 'l', formerIds: [b] },
        { id: b, listId: 'l' },
      ],
      [],
    );
    expect(index.task(linkCode(b))).toBe(b);
  });

  it('two IDs with the same code: their links use the full ID', () => {
    // Same last 8 characters, different IDs.
    const x = '00000000-0000-4000-8000-000000000001';
    const y = `00000000-0000-4000-8000-${(1n + 62n ** 8n).toString(16).padStart(12, '0')}`;
    expect(linkCode(x)).toBe(linkCode(y));
    const index = new LinkIndex(
      [
        { id: x, listId: 'l' },
        { id: y, listId: 'l' },
      ],
      [],
    );
    expect(index.taskCode(x)).toBe(shortId(x));
    expect(index.taskCode(y)).toBe(shortId(y));
    expect(index.task(shortId(y))).toBe(y);
  });

  it('is kept up to date task by task, as one built anew would be, and built only once (hcelZL42)', async () => {
    const ids = await Promise.all(Array.from({ length: 12 }, () => newId()));
    let seed = 3;
    const rand = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    const tasks = new Map<string, LinkTask>();
    const built: string[] = [];
    guardColdPaths((name) => built.push(name));
    try {
      const index = new LinkIndex({ [Symbol.iterator]: () => tasks.values() }, []);
      for (let step = 0; step < 400; step++) {
        const id = ids[rand(ids.length)]!;
        const before = tasks.get(id);
        const after =
          rand(4) === 0
            ? undefined
            : {
                id,
                listId: `l${rand(3)}`,
                formerIds: rand(3) ? [] : [ids[rand(ids.length)]!, ids[rand(ids.length)]!],
              };
        if (after) tasks.set(id, after);
        else tasks.delete(id);
        index.changeTask(before, after);
        const fresh = new LinkIndex([...tasks.values()], []);
        for (const x of ids) {
          const at = `step ${step}, ${x}`;
          expect(index.taskCode(x), at).toBe(fresh.taskCode(x));
          expect(index.task(linkCode(x)), at).toBe(fresh.task(linkCode(x)));
          expect(index.task(shortId(x)), at).toBe(fresh.task(shortId(x)));
          expect(index.listOf(x), at).toBe(fresh.listOf(x));
        }
      }
      // (The index once, and each fresh one: 1 + 400)
      expect(built.length).toBe(401);
    } finally {
      guardColdPaths(null);
    }
  });

  it('reads its lists and filters again once they changed', async () => {
    const [a, b, f] = await Promise.all([newId(), newId(), newId()]);
    const index = new LinkIndex([], [{ id: a }]);
    expect(index.list(linkCode(a))).toBe(a);
    index.setLists([{ id: b }]);
    expect(index.list(linkCode(a))).toBeNull();
    expect(index.list(linkCode(b))).toBe(b);
    expect(index.filter(linkCode(f))).toBeNull();
    index.setFilters([{ id: f }]);
    expect(index.filter(linkCode(f))).toBe(f);
  });
});
