import { describe, expect, it, vi } from 'vitest';

/** The Undos offered, the newest last */
const undos = vi.hoisted(() => [] as (() => Promise<void>)[]);
// (The real ones reach SvelteKit's runtime.)
vi.mock('#lib/undo.js', () => ({
  undoable: (_: string, undo: () => Promise<void>) => void undos.push(undo),
  deferred: () => {},
}));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { note: () => {} } }));
vi.mock('#lib/app.svelte.js', () => ({ app: { tagColors: {}, setTagColors: () => {} } }));
vi.mock('#lib/tips.svelte.js', () => ({ tips: {} }));
/** The changes written to a new list after it's made */
const listWrites = vi.hoisted(() => [] as Record<string, unknown>[]);
/** The records another device deleted for good: writing one fails, as the kernel does */
const gone = vi.hoisted(() => new Set<string>());
/** Whether every write is refused */
const full = vi.hoisted(() => ({ on: false }));
/** The lists and filters in the trash or the archive, as written */
const away = vi.hoisted(() => new Set<string>());
const putAway = vi.hoisted(() => (id: string, changes: Record<string, unknown>) => {
  if (gone.has(id)) throw new Error(`No record ${id}`);
  if (full.on) throw new Error('too large');
  if (changes.deletedAt || changes.archivedAt) away.add(id);
  else away.delete(id);
});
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
  updateFilter: async (_: unknown, ...args: [string, Record<string, unknown>]) => {
    putAway(...args);
    filterWrites.push(args);
  },
  deleteList: async (_: unknown, id: string) => void away.add(id),
  updateList: async (_: unknown, id: string, changes: Record<string, unknown>) => {
    putAway(id, changes);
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

describe('ListActions, the Undo of an area with its lists', () => {
  const area = { id: 'home', name: 'Home', kind: 'area', parent: null };
  const inside = ['errands', 'garden'].map((id) => ({ id, name: id, parent: 'home' }));

  /**
   * An area put away with its lists (or a tour with its filter), `missing` then deleted for good
   * elsewhere, and Undo from Today: what's still away, and what shows. `refused`: no write goes
   * through then, and this is the edit.
   */
  async function undone(
    how: 'trash' | 'archive' | 'tour',
    missing: string | null,
    refused?: (fn: () => Promise<unknown>) => Promise<undefined>,
  ) {
    full.on = false;
    gone.clear();
    away.clear();
    const t = setUp();
    t.ws.data.view.lists = [area, ...inside] as never;
    const get = async (id: string) => (gone.has(id) ? undefined : { id });
    t.ws.data.engine = (() => ({ storage: { get } })) as never;
    t.ws.data.edit = (<T>(fn: () => Promise<T>) => fn()) as never;
    if (how === 'trash') {
      t.lists.trashing = area as never;
      await t.lists.confirmTrash(true);
    } else if (how === 'archive') {
      t.lists.archiving = area as never;
      await t.lists.confirmArchive(true);
    } else {
      vi.spyOn(t.lists, 'showcaseOf').mockReturnValue({ filter: 'filter' });
      await t.lists.removeShowcase(area as never);
    }
    const all = ['errands', ...(how === 'tour' ? ['filter'] : []), 'garden', 'home'];
    expect([...away].sort()).toEqual(all);
    if (missing) {
      gone.add(missing);
      away.delete(missing);
    }
    if (refused) {
      full.on = true;
      t.ws.data.edit = refused as never;
    }
    t.nav.show('today');
    await undos.at(-1)!();
    full.on = false;
    filterWrites.length = 0;
    return { away: [...away], shown: t.nav.current };
  }

  // @feature:areas.archive-delete
  it.each(['home', 'errands', 'garden'])('brings back the others without %s', async (missing) => {
    // (An area that's gone isn't opened: the Inbox would show instead.)
    const shown = missing === 'home' ? 'today' : 'home';
    expect(await undone('trash', missing)).toEqual({ away: [], shown });
    expect(await undone('tour', missing)).toEqual({ away: [], shown });
    expect(await undone('archive', missing)).toEqual({ away: [], shown: 'today' });
  });

  it("brings a tour's lists back without its filter", async () => {
    expect(await undone('tour', 'filter')).toEqual({ away: [], shown: 'home' });
  });

  // @feature:areas.archive-delete
  it.each(['trash', 'tour'] as const)(
    "opens nothing when it couldn't be written (%s)",
    async (how) => {
      // Too large to sync: the edit says so itself and gives nothing back (data.edit).
      const { away: still, shown } = await undone(how, null, async (fn) => {
        await expect(fn()).rejects.toThrow('too large');
        return undefined;
      });
      expect(still.sort()).toEqual(
        how === 'tour' ? ['errands', 'filter', 'garden', 'home'] : ['errands', 'garden', 'home'],
      );
      expect(shown).toBe('today');
    },
  );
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
