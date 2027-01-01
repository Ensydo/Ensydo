import { describe, expect, it, vi } from 'vitest';

// (The real ones reach SvelteKit's runtime.)
vi.mock('#lib/undo.js', () => ({ undoable: () => {}, deferred: () => {} }));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { note: () => {}, warn: () => {} } }));
vi.mock('#lib/app.svelte.js', () => ({ app: { tagColors: {}, setTagColors: () => {} } }));
vi.mock('#lib/tips.svelte.js', () => ({ tips: {} }));
vi.mock('#lib/report.js', () => ({
  reportError: vi.fn(),
  reportProblem: vi.fn(),
  reportDev: vi.fn(),
}));
/** What core was asked to do */
const asked = vi.hoisted(() => ({
  duplicated: [] as { id: string; next: string | null | undefined }[],
  writes: [] as string[][],
}));
vi.mock('@ensydo/kernel', async (original) => ({
  ...(await original<typeof import('@ensydo/kernel')>()),
  duplicateItem: (_engine: unknown, id: string, opts?: { next?: string | null }) => {
    asked.duplicated.push({ id, next: opts?.next });
    return Promise.resolve({ id: 'copy', filesLeft: false });
  },
  descendantIds: () => Promise.resolve([]),
  updateItem: (_engine: unknown, id: string) => void asked.writes.push([id]),
  updateItems: (_engine: unknown, updates: { id: string }[]) =>
    void asked.writes.push(updates.map((u) => u.id)),
}));
vi.stubGlobal('matchMedia', () => ({ matches: false }));
vi.stubGlobal('document', {
  documentElement: { dataset: {}, style: { getPropertyValue: () => '' } },
  querySelector: () => null,
  querySelectorAll: () => [],
  visibilityState: 'visible',
});
vi.stubGlobal('requestAnimationFrame', () => 0);
import { restore, TaskActions } from './actions.svelte.js';
import type { Workspace } from './workspace.svelte.js';
import type { List, Task } from '@ensydo/kernel';

const row = (id: string, order: string, parent: string | null = null, done = false) =>
  ({
    id,
    listId: 'big',
    order,
    parent,
    section: null,
    kind: 'task',
    deletedAt: null,
    completedAt: done ? '2026-11-01T00:00:00Z' : null,
  }) as unknown as Task;

/** A list as the view holds it, and storage that counts reads of a whole space (gtxA0Pmu) */
function setup() {
  const tasks = [
    row('t1', 'a1'),
    row('kid', 'a0', 't1'),
    row('kid2', 'a5', 't1'),
    row('t2', 'a3'),
    row('t3', 'a9'),
    row('doneTop', 'a2', null, true),
  ];
  const list = {
    id: 'big',
    open: tasks.filter((t) => !t.completedAt),
    done: tasks.filter((t) => t.completedAt),
    trashed: [],
    sections: [],
  } as unknown as List;
  const reads = { space: 0 };
  const storage = {
    bySpace: () => {
      reads.space++;
      return Promise.resolve([]);
    },
  };
  const ws = {
    sel: { selectedId: null },
    data: {
      view: { lists: [list], tasks: new Map(tasks.map((t) => [t.id, t])), subtasks: new Map() },
      engine: () => ({ storage }),
      edit: <T>(fn: () => Promise<T>) => fn(),
    },
  };
  const byId = (id: string) => tasks.find((t) => t.id === id)!;
  return { actions: new TaskActions(ws as unknown as Workspace), reads, ws, byId };
}

describe("a task's tree, without reading its list", () => {
  it('duplicates a top-level task before the next one at the top, from the view', async () => {
    asked.duplicated.length = 0;
    const { actions, reads, byId } = setup();
    await actions.duplicate(byId('t1'));
    // a2 is done (shown under Completed, but still a task at the top), a5 a subtask's.
    await actions.duplicate(byId('t3'));
    expect(asked.duplicated).toEqual([
      { id: 't1', next: 'a2' },
      { id: 't3', next: null },
    ]);
    expect(reads.space).toBe(0);
  });

  it("leaves a subtask's next one to core (its parent's subtasks, by index)", async () => {
    asked.duplicated.length = 0;
    const { actions, byId } = setup();
    await actions.duplicate(byId('kid'));
    expect(asked.duplicated).toEqual([{ id: 'kid', next: undefined }]);
  });

  it('Undo of a trash puts every task back in one write', async () => {
    asked.writes.length = 0;
    const { ws, byId } = setup();
    // (As workspace/data's updateItems: core's, through edit.)
    const data = {
      updateItems: (u: { id: string }[]) =>
        ws.data.edit(() => Promise.resolve(void asked.writes.push(u.map((x) => x.id)))),
    } as unknown as Parameters<typeof restore>[0];
    const done = restore(data, [byId('t1'), byId('kid'), byId('kid2')]);
    // Asked for in the turn of the tap, so that it shows in its frame.
    expect(asked.writes).toHaveLength(1);
    await done;
    expect(asked.writes).toEqual([['t1', 'kid', 'kid2']]);
  });
});
