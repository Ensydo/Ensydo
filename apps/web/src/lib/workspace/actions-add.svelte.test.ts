import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// (The real ones reach SvelteKit's runtime.)
vi.mock('#lib/undo.js', () => ({ undoable: () => {}, deferred: () => {} }));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { note: () => {}, warn: () => {} } }));
vi.mock('#lib/app.svelte.js', () => ({
  app: {
    tagColors: {},
    setTagColors: () => {},
    me: null,
    synced: { defaultReminder: { current: null }, linkTitles: { current: false } },
  },
}));
vi.mock('#lib/tips.svelte.js', () => ({ tips: {} }));
vi.mock('#lib/report.js', () => ({
  reportError: vi.fn(),
  reportProblem: vi.fn(),
  reportDev: vi.fn(),
}));
/** What each new task was created with */
const created = vi.hoisted(() => [] as { listId: string; order: string; section?: unknown }[]);
vi.mock('@ensydo/kernel', async (original) => ({
  ...(await original<typeof import('@ensydo/kernel')>()),
  createItem: (_engine: unknown, listId: string, values: { order: string; section?: unknown }) => {
    created.push({ listId, order: values.order, section: values.section });
    return Promise.resolve(`new${created.length}`);
  },
}));
/** The tasks Go to's recent tasks were told of */
const remembered = vi.hoisted(() => [] as [string, string | undefined][]);
vi.mock('#lib/nav.svelte.js', async (original) => ({
  ...(await original<typeof import('#lib/nav.svelte.js')>()),
  rememberTask: (id: string, how?: string) => remembered.push([id, how]),
}));
vi.stubGlobal('matchMedia', () => ({ matches: false }));
vi.stubGlobal('document', {
  documentElement: { dataset: {}, style: { getPropertyValue: () => '' } },
  querySelector: () => null,
  querySelectorAll: () => [],
  visibilityState: 'visible',
});
vi.stubGlobal('requestAnimationFrame', () => 0);
import { TaskActions } from './actions.svelte.js';
import type { Workspace } from './workspace.svelte.js';
import type { List, Task } from '@ensydo/kernel';

const row = (id: string, order: string, section: string | null = null) =>
  ({ id, listId: 'big', order, section, parent: null, kind: 'task' }) as unknown as Task;

/**
 * A list as the view holds it (its open tasks), and storage that counts its reads: a list's
 * whole space is its tasks, comments and history (a busy 12k-record space, c4PmPug6).
 */
function setup() {
  const list = {
    id: 'big',
    name: 'Big',
    sections: [{ id: 'sec', name: 'Todo', order: 'a' }],
    open: [row('t1', 'a1'), row('t2', 'a2'), row('t3', 'a1', 'sec')],
    done: [],
    trashed: [],
  } as unknown as List;
  const reads = { space: 0 };
  const storage = {
    bySpace: () => {
      reads.space++;
      return Promise.resolve([]);
    },
    get: () => Promise.resolve(undefined),
  };
  const ws = {
    nav: { tag: null, current: 'big', isNotebook: () => false },
    filter: { active: false },
    sel: { selectedId: null },
    data: {
      // (Never read again meanwhile: a view lagging behind the adds.)
      view: { lists: [list], tasks: new Map(), subtasks: new Map() },
      engine: () => ({ storage }),
      edit: <T>(fn: () => Promise<T>) => fn(),
    },
  };
  return { actions: new TaskActions(ws as unknown as Workspace), reads };
}

describe('adding a task', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    created.length = 0;
  });
  afterEach(() => vi.useRealTimers());

  it("doesn't read its list's records to find its place", async () => {
    const { actions, reads } = setup();
    await actions.addTask({ title: 'One', listId: 'big' } as never);
    await actions.addTask({ title: 'Two', listId: 'big', section: 'sec' } as never);
    expect(reads.space).toBe(0);
    expect(created[0]!.order > 'a2').toBe(true);
    expect(created[1]!.order > 'a1').toBe(true);
  });

  it('goes after the one added just before, though the view has neither yet', async () => {
    const { actions } = setup();
    for (const title of ['One', 'Two', 'Three'])
      await actions.addTask({ title, listId: 'big' } as never);
    await actions.addTask({ title: 'In Todo', listId: 'big', section: 'sec' } as never);
    const [a, b, c, d] = created.map((t) => t.order);
    expect(a! > 'a2' && b! > a! && c! > b!).toBe(true);
    // Another section's end is its own.
    expect(d! > 'a1' && d! < a!).toBe(true);
  });

  it("is one of Go to's recent tasks, as added, not opened (KESLTCry)", async () => {
    remembered.length = 0;
    const { actions } = setup();
    await actions.addTask({ title: 'One', listId: 'big' } as never);
    expect(remembered).toEqual([['new1', 'added']]);
  });
});
