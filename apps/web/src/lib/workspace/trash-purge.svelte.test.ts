import { expect, it, vi } from 'vitest';

/** What the toast does once it goes without Undo, and on Undo */
const toast = vi.hoisted(() => ({
  gone: undefined as (() => unknown) | undefined,
  undo: undefined as (() => unknown) | undefined,
  /** What was said with an Undo: where Show leads, and the Undo */
  said: [] as { message: string; undo: () => unknown; to?: object }[],
  /** What was said without one */
  noted: [] as { message: string; to?: object }[],
  /** A phone's: whether the task sheet has the screen */
  phoneNav: { sheet: false, away: false },
}));
// (The real ones reach SvelteKit's runtime.)
vi.mock('#lib/undo.js', () => ({
  undoable: (message: string, undo: () => unknown, opts: { to?: object } = {}) =>
    toast.said.push({ message, undo, to: opts.to }),
  deferred: (_said: string, commit: () => unknown, cancel: () => unknown) => {
    toast.gone = commit;
    toast.undo = cancel;
  },
}));
vi.mock('#lib/feedback.svelte.js', () => ({
  feedback: {
    note: (message: string, to?: object) => toast.noted.push({ message, to }),
    warn: () => {},
    phoneNav: toast.phoneNav,
  },
}));
vi.mock('#lib/app.svelte.js', () => ({
  app: { tagColors: {}, spaces: [], setTagColors: () => {} },
}));
vi.mock('#lib/tips.svelte.js', () => ({ tips: {} }));
import {
  createItem,
  createList,
  generateKey,
  type LocalRecord,
  MemoryStorage,
  SyncEngine,
  updateItem,
  updateList,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../../../packages/test-support/src/fake-server';
import { ListActions } from './list-actions.svelte.js';
import type { Workspace } from './workspace.svelte.js';

/** Two trashed tasks and two trashed lists, all about to be deleted for good */
async function setUp() {
  const storage = new MemoryStorage();
  const engine = await SyncEngine.create({
    storage,
    transport: new FakeServer().transport(),
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
  });
  const list = await createList(engine, { name: 'Errands', order: 'a0' });
  const tasks = [
    await createItem(engine, list, { title: 'Call the vet', order: 'a0' }),
    await createItem(engine, list, { title: 'Water plants', order: 'a0' }),
  ];
  const lists = [
    await createList(engine, { name: 'Old', order: 'a0' }),
    await createList(engine, { name: 'Trip', order: 'a0' }),
  ];
  const deletedAt = new Date().toISOString();
  for (const id of tasks) await updateItem(engine, id, { deletedAt });
  for (const id of lists) await updateList(engine, id, { deletedAt });
  const view = {
    lists: [],
    templates: [],
    trashedTasks: [],
    trashedLists: [] as { id: string }[],
    tasks: new Map<string, { id: string; listId: string }>(),
  };
  const edit = (write: () => unknown) => write();
  const data = {
    view,
    engine: () => engine,
    edit,
    updateItem: (id: string, c: object) => updateItem(engine, id, c),
    updateList: (id: string, c: object) => updateList(engine, id, c),
  };
  const sel = { alongMove: (_id: string, move: () => Promise<string | undefined>) => move() };
  const act = new ListActions({ data, sel } as unknown as Workspace);
  toast.said.length = 0;
  toast.noted.length = 0;
  act.purge('', tasks, lists);
  const here = async () =>
    (await storage.getMany([...tasks, ...lists])).flatMap((r) => (r ? [r.id] : []));
  return { engine, storage, tasks, lists, here, act, deletedAt, view };
}

// @feature:history.trash
it('deletes for good once the toast has gone', async () => {
  const { tasks, lists, here } = await setUp();
  expect(await here()).toEqual([...tasks, ...lists]);
  await toast.gone!();
  expect(await here()).toEqual([]);
});

// @feature:history.trash
it('keeps what was restored on another device while the toast was there', async () => {
  const { engine, tasks, lists, here } = await setUp();
  await updateItem(engine, tasks[0]!, { deletedAt: null });
  await updateList(engine, lists[0]!, { deletedAt: null });
  await toast.gone!();
  expect(await here()).toEqual([tasks[0], lists[0]]);
});

// @feature:history.trash
it('keeps what was restored here, in the trash again or not, and deletes it when asked again', async () => {
  const { engine, tasks, lists, here, act, deletedAt } = await setUp();
  for (const id of tasks) await act.restoreTask(id);
  for (const id of lists) await act.restoreList(id);
  await updateItem(engine, tasks[0]!, { deletedAt });
  await updateList(engine, lists[0]!, { deletedAt });
  await toast.gone!();
  expect(await here()).toEqual([...tasks, ...lists]);

  act.purge('', [tasks[0]!], [lists[0]!]);
  await toast.gone!();
  expect(await here()).toEqual([tasks[1], lists[1]]);
});

// @feature:history.trash
it('Undo after a restore changes nothing', async () => {
  const { tasks, lists, here, act } = await setUp();
  await act.restoreTask(tasks[0]!);
  await toast.undo!();
  expect(await here()).toEqual([...tasks, ...lists]);
});

/** `setUp` with the Inbox, and a trashed task in the first trashed list */
async function withListsTask() {
  const world = await setUp();
  const { engine, lists, deletedAt, view } = world;
  const inbox = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
  const task = await createItem(engine, lists[0]!, { title: 'Pack', order: 'a0' });
  await updateItem(engine, task, { deletedAt });
  view.tasks.set(task, { id: task, listId: lists[0]! });
  view.trashedLists.push({ id: lists[0]! });
  return { ...world, inbox, task };
}

type Fields = { title: string; deletedAt?: string | null };
const fieldsOf = (r: LocalRecord | undefined) => (r?.payload as { fields: Fields } | null)?.fields;

/** The tasks of a list as stored: their titles and whether they're in the trash */
async function stored(storage: MemoryStorage, list: string) {
  const items = (await storage.bySpace(list)).filter((r) => r.payload?.type === 'item');
  return items.map((r) => {
    const { title, deletedAt } = fieldsOf(r)!;
    return { id: r.id, title, trashed: !!deletedAt };
  });
}

// @feature:history.trash
it('restores a task whose list is deleted to the Inbox, says so, and Undo trashes it there', async () => {
  const { storage, lists, act, inbox, task } = await withListsTask();
  await act.restoreTask(task);
  const [there, ...more] = await stored(storage, inbox);
  expect(more).toEqual([]);
  expect(there).toMatchObject({ title: 'Pack', trashed: false });
  expect(there!.id).not.toBe(task);
  expect(await stored(storage, lists[0]!)).toEqual([]);
  expect(fieldsOf(await storage.get(lists[0]!))).toHaveProperty('deletedAt', expect.any(String));
  expect(toast.said).toMatchObject([
    {
      message: 'Restored to your Inbox, because its list is deleted',
      to: { listId: inbox, taskId: there!.id },
    },
  ]);

  await toast.said[0]!.undo();
  expect(await stored(storage, inbox)).toEqual([{ ...there, trashed: true }]);
});

// @feature:history.trash
it('Undo of a restore to the Inbox leaves no subtask loose there', async () => {
  const { engine, storage, lists, act, inbox, task } = await withListsTask();
  // One out of the trash (restored on its own before the list was deleted): hidden with the list.
  await createItem(engine, lists[0]!, { title: 'Socks', order: 'a0', parent: task });
  await act.restoreTask(task);
  const trashed = async () =>
    Object.fromEntries((await stored(storage, inbox)).map((t) => [t.title, t.trashed]));
  expect(await trashed()).toEqual({ Pack: false, Socks: false });

  await toast.said[0]!.undo();
  expect(await trashed()).toEqual({ Pack: true, Socks: true });
});

// @feature:history.trash
it.each(['sheet', 'away'] as const)(
  'says it at once over a card open on a phone (%s), where an Undo would wait',
  async (covers) => {
    const { storage, act, inbox, task } = await withListsTask();
    toast.phoneNav[covers] = true;
    try {
      await act.restoreTask(task);
    } finally {
      toast.phoneNav[covers] = false;
    }
    const [there] = await stored(storage, inbox);
    expect(toast.said).toEqual([]);
    expect(toast.noted).toEqual([
      {
        message: 'Restored to your Inbox, because its list is deleted',
        to: { listId: inbox, taskId: there!.id },
      },
    ]);
  },
);

// @feature:history.trash
it('restores a task in place without a word when its list is there', async () => {
  const { storage, tasks, act } = await setUp();
  await act.restoreTask(tasks[0]!);
  expect(fieldsOf(await storage.get(tasks[0]!))).toMatchObject({ deletedAt: null });
  expect(toast.said).toEqual([]);
});

// @feature:history.trash
it('a task restored while its list was about to go stays, and so does the list', async () => {
  const { storage, lists, here, act, inbox, task } = await withListsTask();
  await act.restoreTask(task);
  await toast.gone!();
  expect(await here()).toEqual([lists[0]]);

  act.purge('', [], [lists[0]!]);
  await toast.gone!();
  expect(await here()).toEqual([]);
  expect(await stored(storage, inbox)).toMatchObject([{ title: 'Pack', trashed: false }]);
});

// @feature:history.trash
it('of two deletions of one task, only its own Undo takes one back', async () => {
  const { engine, tasks, here, act, deletedAt } = await setUp();
  const first = { ...toast };
  const again = async () => {
    await act.restoreTask(tasks[0]!);
    await updateItem(engine, tasks[0]!, { deletedAt });
    act.purge('', [tasks[0]!], []);
  };
  await again();
  await first.gone!();
  await toast.undo!();
  expect(await here()).toEqual([tasks[0]]);

  const second = { ...toast };
  await again();
  await second.undo!();
  await toast.gone!();
  expect(await here()).toEqual([]);
});

// @feature:history.trash
it('keeps a list restored while another one is being deleted', async () => {
  const { storage, lists, here, act } = await setUp();
  const bySpace = storage.bySpace.bind(storage);
  let restored: Promise<unknown> | undefined;
  storage.bySpace = (id) => {
    if (id === lists[0]) restored ??= act.restoreList(lists[1]!);
    return bySpace(id);
  };
  await toast.gone!();
  await restored;
  expect(await here()).toEqual([lists[1]]);
});
