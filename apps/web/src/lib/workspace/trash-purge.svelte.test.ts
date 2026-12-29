import { expect, it, vi } from 'vitest';

/** What the toast does once it goes without Undo, and on Undo */
const toast = vi.hoisted(() => ({
  gone: undefined as (() => unknown) | undefined,
  undo: undefined as (() => unknown) | undefined,
}));
// (The real ones reach SvelteKit's runtime.)
vi.mock('#lib/undo.js', () => ({
  undoable: () => {},
  deferred: (_said: string, commit: () => unknown, cancel: () => unknown) => {
    toast.gone = commit;
    toast.undo = cancel;
  },
}));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { note: () => {}, warn: () => {} } }));
vi.mock('#lib/app.svelte.js', () => ({
  app: { tagColors: {}, spaces: [], setTagColors: () => {} },
}));
vi.mock('#lib/tips.svelte.js', () => ({ tips: {} }));
import {
  createItem,
  createList,
  generateKey,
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
    trashedLists: [],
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
  const act = new ListActions({ data } as unknown as Workspace);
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

// @feature:history.trash
it('keeps the list of a task restored while the list was about to go', async () => {
  const { engine, storage, lists, here, act, deletedAt, view } = await setUp();
  const task = await createItem(engine, lists[0]!, { title: 'Pack', order: 'a0' });
  await updateItem(engine, task, { deletedAt });
  view.tasks.set(task, { id: task, listId: lists[0]! });
  await act.restoreTask(task);
  await toast.gone!();
  expect(await here()).toEqual([lists[0]]);
  expect((await storage.get(task))?.payload).toBeTruthy();

  act.purge('', [], [lists[0]!]);
  await toast.gone!();
  expect(await here()).toEqual([]);
  expect((await storage.get(task))?.payload).toBeFalsy();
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
