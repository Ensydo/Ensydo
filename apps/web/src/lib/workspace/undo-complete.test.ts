// Undo after completing (or Won't do on) a repeating task puts back everything the move to the
// next occurrence changed: start, deadline, snooze and the checklist's ticks.
import { describe, expect, it, vi } from 'vitest';

// (The real ones reach SvelteKit's runtime.)
const undo = vi.hoisted(() => ({
  undoable: (_message: string, _fn: () => unknown): unknown => undefined,
}));
vi.mock('#lib/undo.js', () => ({
  undoable: (message: string, fn: () => unknown) => undo.undoable(message, fn),
  deferred: () => {},
}));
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
  updateChecklist,
  updateItem,
  generateKey,
  MemoryStorage,
  SyncEngine,
  type ItemFields,
  type Task,
  type Transport,
} from '@ensydo/kernel';
import { checking } from '#lib/motion.svelte.js';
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

async function setUp() {
  const engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: offline,
    userId: '00000000-0000-4000-8000-000000000001',
    masterKey: await generateKey(),
  });
  const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
  const start = { date: '2030-01-07', time: null };
  const deadline = { date: '2030-01-09', time: null };
  const repeat = { freq: 'weekly' as const, interval: 1 };
  const id = await createItem(engine, list, {
    title: 'report',
    order: 'a1',
    start,
    deadline,
    repeat,
  });
  await updateItem(engine, id, { snoozedUntil: '2030-01-07T15:00:00.000Z' });
  await updateChecklist(engine, id, {
    l1: { text: 'draft', order: 'a0', done: '2030-01-06T10:00:00.000Z' },
    l2: { text: 'send', order: 'a1' },
  });
  const fields = async () => {
    const r = await engine.storage.get(id);
    if (r?.payload?.type !== 'item') throw new Error('no item');
    return r.payload.fields;
  };
  const ws = {
    sel: { selectedId: null, picked: new Set() },
    shell: { floatCard: false, phone: false },
    nav: { today: '2030-01-07' },
    data: {
      view: { subtasks: new Map(), tasks: new Map(), lists: [] },
      engine: () => engine,
      // (Says so when it can't write, as the real one does.)
      edit: <T>(fn: () => Promise<T>) =>
        fn().catch((err: unknown) => {
          ws.data.notSaved(err);
          throw err;
        }),
      // (Not kept for the next start here, and no other tab does it.)
      keepAct: () => () => false,
      notSaved: vi.fn(),
    },
  };
  const task = {
    id,
    kind: 'task',
    listId: list,
    parent: null,
    start,
    deadline,
    repeat,
  } as unknown as Task;
  return { engine, fields, task, ws, actions: new TaskActions(ws as unknown as Workspace) };
}

async function expectPutBack(fields: () => Promise<ItemFields>) {
  const undone = await fields();
  expect(undone.start?.date).toBe('2030-01-07');
  expect(undone.deadline?.date).toBe('2030-01-09');
  expect(undone.snoozedUntil).toBe('2030-01-07T15:00:00.000Z');
  expect(undone.checklist?.l1?.fields.done).toBe('2030-01-06T10:00:00.000Z');
  expect(undone.checklist?.l2?.fields.done ?? null).toBeNull();
}

describe('Undo after a repeating task moved on', () => {
  it('done: puts the deadline, snooze and checklist back along with the start date', async () => {
    const { fields, task, actions } = await setUp();
    const back = await actions.toggle(task, true, { undo: false });
    // It moved on: start and deadline a week later, snooze and ticks cleared.
    const moved = await fields();
    expect(moved.start?.date).toBe('2030-01-14');
    expect(moved.deadline?.date).toBe('2030-01-16');
    expect(moved.snoozedUntil ?? null).toBeNull();
    expect(moved.checklist?.l1?.fields.done ?? null).toBeNull();

    expect(back).toBeTypeOf('function');
    await back!();
    await expectPutBack(fields);
  });

  it('done: what was changed again since stays (zrVb0iBW)', async () => {
    const { engine, fields, task, actions } = await setUp();
    const back = await actions.toggle(task, true, { undo: false });
    // Another device's, come by sync.
    await updateItem(engine, task.id, { deadline: { date: '2030-02-01', time: null } });
    await back!();
    expect((await fields()).start?.date).toBe('2030-01-07');
    expect((await fields()).deadline?.date).toBe('2030-02-01');
  });

  it("won't do (this occurrence): Undo puts it all back too", async () => {
    const { engine, fields, task, actions } = await setUp();
    let back: (() => unknown) | undefined;
    undo.undoable = (_: string, fn: () => unknown) => (back = fn);
    await actions.wontDo(task, false);
    expect((await fields()).deadline?.date).toBe('2030-01-16');
    expect(back).toBeTypeOf('function');
    await back!();
    await expectPutBack(fields);
    // The won't-do copy is gone.
    const items = (await engine.storage.all()).filter(
      (r) => r.payload?.type === 'item' && r.payload.fields.title === 'report',
    );
    expect(items).toHaveLength(1);
  });
});

// Left marked, its row stayed faded out but kept its room in the list: an empty space (found on BES7HQXD).
describe('a check-off that fails', () => {
  it("doesn't leave the row marked as being checked off", async () => {
    const { engine, task, actions, ws } = await setUp();
    // (The history of what setUp did is stored behind it: that mustn't be what fails.)
    await engine.historyWritten();
    vi.spyOn(engine.storage, 'get').mockRejectedValueOnce(new Error('storage closed'));
    await expect(actions.toggle(task, true, { undo: false })).rejects.toThrow('storage closed');
    await vi.waitFor(() => expect(checking.has(task.id)).toBe(false));
    // And says so (a full disk, zrVb0iBW).
    expect(ws.data.notSaved).toHaveBeenCalledOnce();
  });
});
