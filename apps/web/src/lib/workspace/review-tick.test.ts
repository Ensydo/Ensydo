// Ticking a task off hands the store review prompt its moment (BSEQ5pHl): all done only when
// it was the last open task of its list, never for a repeating task that moved on.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const review = vi.hoisted(() => ({ calls: [] as boolean[] }));
vi.mock('#lib/review-prompt.js', async (original) => ({
  ...(await original<typeof import('#lib/review-prompt.js')>()),
  reviewAfterTick: async (allDone: boolean) => void review.calls.push(allDone),
}));
vi.mock('#lib/review-env.js', () => ({ reviewEnv: {} }));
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
vi.stubGlobal('matchMedia', () => ({ matches: false }));
vi.stubGlobal('document', {
  documentElement: { dataset: {}, style: { getPropertyValue: () => '' } },
  querySelector: () => null,
  querySelectorAll: () => [],
});
vi.stubGlobal('requestAnimationFrame', () => 0);
import {
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  SyncEngine,
  type ItemFields,
  type Task,
  type Transport,
  updateItem,
} from '@ensydo/kernel';
import { TaskActions } from './actions.svelte.js';
import type { Workspace } from './workspace.svelte.js';

const offline: Transport = {
  pull: async () => {
    throw new Error('offline');
  },
  push: async () => {
    throw new Error('offline');
  },
};

/** A list with these open tasks; `open` is what the view shows of them after the tick */
async function setUp(titles: string[], repeat = false) {
  const engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: offline,
    userId: '00000000-0000-4000-8000-000000000001',
    masterKey: await generateKey(),
  });
  const list = await createList(engine, { name: 'Errands', order: 'a0' });
  const start = { date: '2030-01-07', time: null };
  const tasks: Task[] = [];
  for (const [i, title] of titles.entries()) {
    const id = await createItem(engine, list, {
      title,
      order: `a${i}`,
      ...(repeat ? { start, repeat: { freq: 'weekly' as const, interval: 1 } } : {}),
    });
    tasks.push({
      id,
      kind: 'task',
      listId: list,
      parent: null,
      ...(repeat ? { start, repeat: { freq: 'weekly', interval: 1 } } : { start: null }),
    } as unknown as Task);
  }
  // The view as read after the tick: the ticked one may still be listed.
  const view = { subtasks: new Map(), tasks: new Map(), lists: [{ id: list, open: tasks }] };
  const ws = {
    sel: { selectedId: null, picked: new Set() },
    shell: { floatCard: false, phone: false },
    nav: { today: '2030-01-07' },
    data: {
      view,
      engine: () => engine,
      edit: <T>(fn: () => Promise<T>) => fn(),
      updateItem: (id: string, changes: Partial<ItemFields>) => updateItem(engine, id, changes),
    },
  };
  return { tasks, actions: new TaskActions(ws as unknown as Workspace) };
}

describe('the review prompt’s moment', () => {
  beforeEach(() => (review.calls = []));

  it('the last open task of a list ticked off is all done', async () => {
    const { tasks, actions } = await setUp(['milk']);
    await actions.toggle(tasks[0]!, true, { undo: false });
    expect(review.calls).toEqual([true]);
  });

  it('a tick that leaves another task open only counts', async () => {
    const { tasks, actions } = await setUp(['milk', 'bread']);
    await actions.toggle(tasks[0]!, true, { undo: false });
    expect(review.calls).toEqual([false]);
  });

  it('a repeating task moved on is still open', async () => {
    const { tasks, actions } = await setUp(['water plants'], true);
    await actions.toggle(tasks[0]!, true, { undo: false });
    expect(review.calls).toEqual([false]);
  });

  it('opening a task again is no tick', async () => {
    const { tasks, actions } = await setUp(['milk']);
    await actions.toggle(tasks[0]!, false);
    expect(review.calls).toEqual([]);
  });
});
