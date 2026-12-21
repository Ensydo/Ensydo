import { describe, expect, it } from 'vitest';
import { shownParent, subtasksOf, validParent } from './internal';
import type { TreeTask } from '../src/types/task-tree';

/** Tasks of list L by ID: `parents` maps a task to its record's parent */
function tasksOf(parents: Record<string, string | null>, more: TreeTask[] = []) {
  const tasks = new Map<string, TreeTask>();
  for (const [id, parent] of Object.entries(parents))
    tasks.set(id, { id, listId: 'L', parent, deletedAt: null });
  for (const t of more) tasks.set(t.id, t);
  return tasks;
}

const shown = (tasks: Map<string, TreeTask>) =>
  Object.fromEntries([...tasks.keys()].map((id) => [id, shownParent(tasks.get(id)!, tasks)]));

describe('task tree', () => {
  it('keeps a plain tree as it is', () => {
    expect(shown(tasksOf({ a: null, b: 'a', c: 'b' }))).toEqual({ a: null, b: 'a', c: 'b' });
  });

  it('puts a task that is its own parent at the top', () => {
    const tasks = tasksOf({ a: 'a', b: 'a' });
    expect(validParent(tasks.get('a')!, tasks)).toBeNull();
    expect(shown(tasks)).toEqual({ a: null, b: 'a' });
  });

  it("cuts a loop at its smallest ID: two tasks each made the other's subtask", () => {
    expect(shown(tasksOf({ y: 'x', x: 'y' }))).toEqual({ x: null, y: 'x' });
    expect(shown(tasksOf({ a: 'c', b: 'a', c: 'b' }))).toEqual({ a: null, b: 'a', c: 'b' });
  });

  it('keeps a task under a loop member, below the cut', () => {
    expect(shown(tasksOf({ x: 'y', y: 'x', d: 'x', e: 'd' }))).toEqual({
      x: null,
      y: 'x',
      d: 'x',
      e: 'd',
    });
  });

  it('puts a task at the top when its parent is missing, in the trash or in another list', () => {
    const tasks = tasksOf({ a: 'gone', b: 't', c: 'o' }, [
      { id: 't', listId: 'L', parent: null, deletedAt: '2026-11-03T00:00:00Z' },
      { id: 'o', listId: 'M', parent: null, deletedAt: null },
    ]);
    expect(shown(tasks)).toMatchObject({ a: null, b: null, c: null });
  });

  it('lists subtasks by the shown parent, in order, not those in the trash', () => {
    const tasks = tasksOf({ x: 'y', y: 'x', k1: 'y', k2: 'y' }, [
      { id: 'k3', listId: 'L', parent: 'y', deletedAt: '2026-11-03T00:00:00Z' },
    ]);
    const kids = subtasksOf(tasks);
    expect([...kids.keys()].sort()).toEqual(['x', 'y']);
    expect(kids.get('x')!.map((t) => t.id)).toEqual(['y']);
    expect(kids.get('y')!.map((t) => t.id)).toEqual(['k1', 'k2']);
  });

  it('never makes a loop, whatever the records say', () => {
    let seed = 7;
    const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    const ids = 'abcdefghij'.split('');
    for (let run = 0; run < 500; run++) {
      const tasks = new Map<string, TreeTask>();
      for (const id of ids)
        tasks.set(id, {
          id,
          listId: rand(10) ? 'L' : 'M',
          parent: rand(4) ? ids[rand(ids.length)]! : null,
          deletedAt: rand(8) ? null : 'then',
        });
      const parent = new Map(ids.map((id) => [id, shownParent(tasks.get(id)!, tasks)]));
      for (const id of ids) {
        // Only ever the record's parent, or none.
        const p = parent.get(id);
        expect(p === null || p === tasks.get(id)!.parent).toBe(true);
        // Walking up ends at the top.
        let steps = 0;
        for (let at = p; at; at = parent.get(at) ?? null) expect(++steps).toBeLessThan(ids.length);
      }
      // And walking down from every task ends too, each task at most once.
      const kids = subtasksOf(tasks);
      const seen = new Set<string>();
      const walk = (id: string) => {
        for (const k of kids.get(id) ?? []) {
          expect(seen.has(k.id)).toBe(false);
          seen.add(k.id);
          walk(k.id);
        }
      };
      for (const id of ids) if (!parent.get(id)) walk(id);
    }
  });
});
