import { describe, expect, it, vi } from 'vitest';

// (The real ones reach SvelteKit's runtime.)
vi.mock('#lib/undo.js', () => ({ undoable: () => {}, deferred: () => {} }));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { note: () => {} } }));
vi.mock('#lib/app.svelte.js', () => ({
  app: { tagColors: {}, setTagColors: () => {}, spaces: spacesNow },
}));
vi.mock('#lib/tips.svelte.js', () => ({ tips: {} }));
/** The lists' roles */
const spacesNow = vi.hoisted(() => [] as { id: string; role: string }[]);
/** The changes written to a new list after it's made */
const listWrites = vi.hoisted(() => [] as Record<string, unknown>[]);
/** `updateFilter`'s arguments: the ID, the changes and what they were made over */
const filterWrites = vi.hoisted(() => [] as unknown[][]);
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
  updateFilter: async (_: unknown, ...args: unknown[]) => void filterWrites.push(args),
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

describe('ListActions tags', () => {
  /** A view with one open task; a task completed months ago is read only by loadCold (data.svelte.ts). */
  function setUp() {
    written.length = 0;
    writes.n = 0;
    const task = (id: string, tags: string[]) => ({ id, tags, deletedAt: null });
    const data = {
      view: {
        tasks: new Map<string, ReturnType<typeof task> & { lookOnly?: true }>([
          ['open', task('open', ['work', 'home'])],
          // In a list one may only look at: it keeps its tags, and holds up no other.
          ['hers', { ...task('hers', ['work']), lookOnly: true }],
        ]),
      },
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

// @feature:share.look-only
describe('ListActions takesList', () => {
  it('offers no list of one’s own an area one may only look at', () => {
    spacesNow.splice(0, 9, { id: 'club', role: 'viewer' }, { id: 'home', role: 'editor' });
    const actions = setUp().lists;
    vi.spyOn(actions, 'ownsList').mockImplementation((l) => l.id === 'mine');
    const takes = (area: string, id: string, parent: string | null = null) =>
      actions.takesList({ id: area }, { id, parent });
    expect(takes('home', 'mine')).toBe(true);
    expect(takes('club', 'mine')).toBe(false);
    expect(takes('club', 'mine', 'club')).toBe(true); // Where it is.
    expect(takes('club', 'lent')).toBe(true); // Someone else's: only this user's sidebar.
    spacesNow.length = 0;
  });
});
