import { describe, expect, it, vi } from 'vitest';

// (The real ones reach SvelteKit's runtime.)
vi.mock('#lib/undo.js', () => ({ undoable: () => {}, deferred: () => {} }));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { note: () => {} } }));
vi.mock('#lib/app.svelte.js', () => ({ app: { tagColors: {}, setTagColors: () => {} } }));
vi.mock('#lib/tips.svelte.js', () => ({ tips: {} }));
/** The changes written to a new list after it's made */
const listWrites = vi.hoisted(() => [] as Record<string, unknown>[]);
const written = vi.hoisted(() => [] as { id: string; tags: string[] }[]);
/** Writes made (each a view update, a flip and a sync) */
const writes = vi.hoisted(() => ({ n: 0 }));
/** The ID `newIdNow` gives; none (null): a new list shows once it's read back */
const idNow = vi.hoisted(() => ({ id: null as string | null }));
vi.mock('@ensydo/kernel', async (original) => ({
  ...(await original<typeof import('@ensydo/kernel')>()),
  newIdNow: () => idNow.id,
  createList: async () => 'made',
  updateList: async (_: unknown, _id: string, changes: Record<string, unknown>) => {
    listWrites.push(changes);
  },
  updateItem: async (_: unknown, id: string, changes: { tags: string[] }) => {
    writes.n++;
    written.push({ id, tags: changes.tags });
  },
  updateItems: async (_: unknown, updates: { id: string; changes: { tags: string[] } }[]) => {
    writes.n++;
    written.push(...updates.map((u) => ({ id: u.id, tags: u.changes.tags })));
  },
}));
import { ListActions } from './list-actions.svelte.js';
import type { Workspace } from './workspace.svelte.js';

/** The parts of the workspace a new list reads, with its write held until `land()` */
function setUp() {
  let land!: (id: string) => void;
  const nav = {
    shown: 0,
    current: 'project',
    show(v: string) {
      nav.shown++;
      nav.current = v;
    },
    chooseLook: vi.fn(),
  };
  const ws = {
    nav,
    sel: { selectedId: null },
    data: {
      view: { lists: [], templates: [], trashedTasks: [], trashedLists: [] },
      engine: () => null,
      edit: () => new Promise<string>((r) => (land = r)),
    },
  };
  const lists = new ListActions(ws as unknown as Workspace);
  return { nav, ws, lists, land: (id: string) => land(id) };
}

const errands = { name: 'Errands', color: null, tint: null, icon: null };

describe('ListActions.newList', () => {
  it('shows the new list once it is written', async () => {
    const t = setUp();
    const made = t.lists.newList(errands);
    t.land('errands');
    await made;
    expect(t.nav.current).toBe('errands');
  });

  it('shows a plain list at once, under the ID chosen now', async () => {
    idNow.id = 'now';
    try {
      const t = setUp();
      const made = t.lists.newList(errands);
      expect(t.nav.current).toBe('now');
      t.land('now');
      await made;
      expect(t.nav.current).toBe('now');
    } finally {
      idNow.id = null;
    }
  });

  it('leaves a view picked while it was written, even the one shown before (ZBXezSXv)', async () => {
    const t = setUp();
    const made = t.lists.newList(errands);
    t.nav.show('project');
    t.land('errands');
    await made;
    expect(t.nav.current).toBe('project');
  });

  /** A new list made as `kind`, its write run: what it wrote and the looks chosen */
  async function make(kind?: 'list' | 'board' | 'notebook') {
    listWrites.length = 0;
    const t = setUp();
    t.ws.data.edit = (<T>(fn: () => Promise<T>) => fn()) as never;
    await t.lists.newList({ ...errands, kind });
    return { writes: [...listWrites], looks: t.nav.chooseLook.mock.calls };
  }

  it('makes a board a board on every device: its layout in the record (zmhqYSSn)', async () => {
    const { writes, looks } = await make('board');
    expect(writes).toEqual([expect.objectContaining({ layout: 'board' })]);
    expect(looks).toEqual([]);
  });

  it('makes a notebook this device’s notebook look; a list neither (zmhqYSSn)', async () => {
    const notebook = await make('notebook');
    expect(notebook.writes).toEqual([expect.not.objectContaining({ layout: 'board' })]);
    expect(notebook.looks).toEqual([['made', expect.objectContaining({ notebook: true })]]);
    const list = await make();
    expect(list.writes).toEqual([expect.not.objectContaining({ layout: 'board' })]);
    expect(list.looks).toEqual([]);
  });
});

describe('ListActions tags', () => {
  /** A view with one open task; a task completed months ago is read only by loadCold (data.svelte.ts). */
  function setUp() {
    written.length = 0;
    writes.n = 0;
    const task = (id: string, tags: string[]) => ({ id, tags, deletedAt: null });
    const data = {
      view: { tasks: new Map([['open', task('open', ['work', 'home'])]]) },
      engine: () => null,
      edit: <T>(fn: () => Promise<T>) => fn(),
      loadCold: async () => {
        // As the real one: a new view with the cold tasks in it.
        const tasks = new Map(data.view.tasks);
        tasks.set('old', task('old', ['Work/plans', 'work']));
        data.view = { ...data.view, tasks };
      },
    };
    const ws = { nav: { tag: null, show: () => {} }, data };
    return new ListActions(ws as unknown as Workspace);
  }

  it('renames the tag on tasks completed long ago too', async () => {
    await setUp().renameTag('work', 'job');
    expect(written).toEqual([
      { id: 'open', tags: ['job', 'home'] },
      { id: 'old', tags: ['job/plans', 'job'] },
    ]);
  });

  it('removes the tag from tasks completed long ago too', async () => {
    await setUp().removeTag('work');
    expect(written).toEqual([
      { id: 'open', tags: ['home'] },
      { id: 'old', tags: ['Work/plans'] },
    ]);
    // In one write, not one per task (gtxA0Pmu).
    expect(writes.n).toBe(1);
  });
});
