import { describe, expect, it, vi } from 'vitest';

// (The real ones reach SvelteKit's runtime.)
/** The Undo of each toast shown */
const undos = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock('#lib/undo.js', () => ({
  undoable: (_: string, undo: () => Promise<void>) => void undos.push(undo),
  deferred: () => {},
}));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { note: () => {} } }));
vi.mock('#lib/app.svelte.js', () => ({
  app: {
    tagColors: {},
    setTagColors: () => {},
    synced: { showcases: { current: { tour: { filter: 'f1' } } } },
  },
}));
vi.mock('#lib/tips.svelte.js', () => ({ tips: {} }));
/** The changes written to a new list after it's made */
const listWrites = vi.hoisted(() => [] as Record<string, unknown>[]);
/** `updateFilter`'s arguments: the ID, the changes and what they were made over */
const filterWrites = vi.hoisted(() => [] as unknown[][]);
/** Whether writing a filter fails */
const filterFails = vi.hoisted(() => ({ now: false }));
const putBack = vi.hoisted(() => [] as string[]);
const written = vi.hoisted(() => [] as { id: string; tags: string[] }[]);
/** Writes made (each a view update, a flip and a sync) */
const writes = vi.hoisted(() => ({ n: 0 }));
/** The ID `newIdNow` gives; none (null): a new list shows once it's read back */
const idNow = vi.hoisted(() => ({ id: null as string | null }));
vi.mock('@ensydo/kernel', async (original) => ({
  ...(await original<typeof import('@ensydo/kernel')>()),
  newIdNow: () => idNow.id,
  createList: async () => 'made',
  duplicateList: async () => ({
    id: 'copy',
    summary: { copied: 0, done: false, comments: false, files: false, assigned: false },
  }),
  updateFilter: async (_: unknown, ...args: unknown[]) => {
    if (filterFails.now) throw new Error('disk full');
    filterWrites.push(args);
  },
  trashLists: async (_: unknown, ids: string[]) => ids,
  putBackLists: async (_: unknown, back: string[]) => void putBack.push(...back),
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
    pickViewType: vi.fn(),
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
    return {
      writes: [...listWrites],
      looks: t.nav.chooseLook.mock.calls,
      picked: t.nav.pickViewType.mock.calls,
    };
  }

  it('makes a board a board on every device: its layout in the record (zmhqYSSn)', async () => {
    const { writes, looks } = await make('board');
    expect(writes).toEqual([expect.objectContaining({ layout: 'board' })]);
    expect(looks).toEqual([]);
  });

  // @feature:views.layout-sync
  it('makes a notebook the notebook look here and on the user’s other devices; a list neither (zmhqYSSn, 6zRmgfRH)', async () => {
    const notebook = await make('notebook');
    expect(notebook.writes).toEqual([expect.not.objectContaining({ layout: 'board' })]);
    expect(notebook.looks).toEqual([['made', expect.objectContaining({ notebook: true })]]);
    expect(notebook.picked).toEqual([['made', 'notebook']]);
    const list = await make();
    expect(list.writes).toEqual([expect.not.objectContaining({ layout: 'board' })]);
    expect(list.looks).toEqual([]);
    expect(list.picked).toEqual([]);
  });
});

describe('ListActions.duplicateList', () => {
  /** A copy of `original` made with these looks shown here: the looks chosen and types picked */
  async function duplicate(original: { id: string; layout: 'list' | 'board' }, shownLooks = {}) {
    const t = setUp();
    Object.assign(t.nav, { shownLooks });
    t.ws.data.edit = (<T>(fn: () => Promise<T>) => fn()) as never;
    await t.lists.duplicateList({
      ...original,
      inbox: false,
      parent: null,
      order: 'a0',
      name: 'L',
    } as never);
    return { looks: t.nav.chooseLook.mock.calls, picked: t.nav.pickViewType.mock.calls };
  }

  // @feature:views.layout-sync
  it('gives the copy the view type the original shows, on the user’s other devices too (6zRmgfRH)', async () => {
    // Shown as its record says: the copy's record says the same, nothing to pick.
    expect((await duplicate({ id: 'a', layout: 'board' })).picked).toEqual([]);
    // A board picked over the record's list, and a notebook: picked for the copy.
    const board = await duplicate({ id: 'a', layout: 'list' }, { a: { layout: 'board' } });
    expect(board.picked).toEqual([['copy', 'board']]);
    expect(board.looks).toEqual([['copy', { layout: 'board' }]]);
    const notebook = await duplicate(
      { id: 'a', layout: 'list' },
      { a: { layout: 'list', notebook: true } },
    );
    expect(notebook.picked).toEqual([['copy', 'notebook']]);
  });
});

describe('ListActions filters', () => {
  // @feature:views.saved-filters
  it('writes an edit over what the filter was when the editing started', () => {
    const { ws, lists } = setUp();
    Object.assign(ws.data, { edit: (write: () => Promise<unknown>) => write() });
    const was = { name: 'Work', icon: null, rules: { tags: ['work'] } };
    lists.saveFilter('f1', { ...was, name: 'Job' }, was);
    lists.describeFilter('f1', 'Before noon', 'Before');
    expect(filterWrites).toEqual([
      ['f1', { ...was, name: 'Job' }, was],
      ['f1', { description: 'Before noon' }, { description: 'Before' }],
    ]);
  });
});

describe('ListActions.removeShowcase', () => {
  /** The tour ended, with its filter's write failing or not: how many Undos it offered */
  async function end(fails: boolean) {
    for (const list of [undos, putBack, filterWrites]) list.length = 0;
    const t = setUp();
    const tour = { id: 'tour', name: 'Tour', kind: 'area', parent: null };
    const inside = { id: 'dates', name: 'Dates', kind: 'list', parent: 'tour' };
    Object.assign(t.ws.data.view, { lists: [tour, inside], filters: [{ id: 'f1' }] });
    t.ws.data.edit = (<T>(fn: () => Promise<T>) => fn()) as never;
    filterFails.now = fails;
    try {
      await t.lists.removeShowcase(tour as never);
    } finally {
      filterFails.now = false;
    }
    return t;
  }

  it('takes the lists and the filter along, and Undo brings both back', async () => {
    const t = await end(false);
    expect(filterWrites).toEqual([['f1', { deletedAt: expect.any(String) }]]);
    expect(undos).toHaveLength(1);
    await undos[0]!();
    expect([...putBack].sort()).toEqual(['dates', 'tour']);
    expect(filterWrites.at(-1)).toEqual(['f1', { deletedAt: null }]);
    expect(t.nav.current).toBe('tour');
  });

  it("offers Undo for the lists when only the filter couldn't be written", async () => {
    await end(true);
    expect(undos).toHaveLength(1);
    await undos[0]!();
    expect([...putBack].sort()).toEqual(['dates', 'tour']);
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
