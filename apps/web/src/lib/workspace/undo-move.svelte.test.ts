import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The last Undo offered */
const offered = vi.hoisted(() => ({ undo: undefined as (() => unknown) | undefined }));
// (The real ones reach SvelteKit's runtime.)
vi.mock('#lib/undo.js', () => ({
  undoable: (_said: string, undo: () => unknown) => (offered.undo = undo),
  deferred: () => {},
}));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { note: () => {}, warn: () => {} } }));
/** Who is in which list */
const people = vi.hoisted(() => new Map<string, string[]>());
vi.mock('#lib/app.svelte.js', () => ({
  app: {
    tagColors: {},
    synced: { defaultReminder: { current: null } },
    setTagColors: () => {},
    membersOf: (id: string) => (people.get(id) ?? []).map((id) => ({ id })),
  },
}));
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
  visibilityState: 'visible',
});
vi.stubGlobal('requestAnimationFrame', () => 0);
import {
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  moveTree,
  purgeItems,
  SyncEngine,
  type Task,
  updateItem,
  updateItems,
  ViewBuilder,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../../../packages/test-support/src/fake-server';
import { TaskActions } from './actions.svelte.js';
import { BatchActions } from './batch.svelte.js';
import type { Workspace } from './workspace.svelte.js';

/** Two devices of one account, both with a shared list, a private one and a third */
async function devices() {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const device = () =>
    SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey,
      historyHoldMs: 0,
    });
  const [a, b] = [await device(), await device()];
  const shared = await createList(a, { name: 'Shared', order: 'a0' });
  const priv = await createList(a, { name: 'Private', order: 'a1' });
  const third = await createList(a, { name: 'Third', order: 'a2' });
  return { a, b, shared, priv, third };
}
type Engine = Awaited<ReturnType<typeof devices>>['a'];

/** Every task of a device as it's stored */
const stored = async (engine: Engine) =>
  (await engine.storage.all()).flatMap((r) =>
    r.payload?.type === 'item'
      ? [
          {
            id: r.id,
            listId: r.spaceId,
            title: r.payload.fields.title,
            parent: r.payload.fields.parent ?? null,
            section: r.payload.fields.section ?? null,
            assignee: r.payload.fields.assignee ?? null,
          },
        ]
      : [],
  );

/** The app on a device, its screen as the device is now: what syncs in later isn't shown yet */
async function screen(engine: Engine) {
  const tasks = new Map((await stored(engine)).map((t) => [t.id, t as unknown as Task]));
  const subtasks = new Map<string, Task[]>();
  for (const t of tasks.values())
    if (t.parent) subtasks.set(t.parent, [...(subtasks.get(t.parent) ?? []), t]);
  const ws = {
    sel: {
      selectedId: null,
      picked: new Set<string>(),
      pickedTasks: [] as Task[],
      alongMove: (_id: string, move: () => Promise<string | undefined>) => move(),
    },
    shell: {},
    nav: { isNotebook: () => false },
    model: { listNames: new Map(), apartFrom: () => false },
    data: {
      view: { lists: [], tasks, subtasks },
      engine: () => engine,
      edit: <T>(fn: () => Promise<T>) => fn(),
      keepAct: () => () => false,
      updateItem: (id: string, changes: Parameters<typeof updateItem>[2]) =>
        updateItem(engine, id, changes),
      shownAlong: () => [],
      updateItems: (
        updates: Parameters<typeof updateItems>[1],
        store: (e: Engine) => Promise<unknown> = (e) => updateItems(e, updates),
      ) => store(engine),
    },
    act: undefined as unknown as TaskActions,
  };
  ws.act = new TaskActions(ws as unknown as Workspace);
  const shown = (title: string) => [...tasks.values()].find((t) => t.title === title)!;
  return { ws, shown, batch: new BatchActions(ws as unknown as Workspace) };
}

const at = async (engine: Engine, title: string) => {
  const found = (await stored(engine)).filter((t) => t.title === title);
  expect(found, title).toHaveLength(1);
  return found[0]!;
};

describe('Undo of a move to another list', () => {
  beforeEach(() => {
    offered.undo = undefined;
    people.clear();
  });

  /** Another device moves a task from the shared list to the private one; this one shows it there */
  async function movedMeanwhile() {
    const d = await devices();
    const x = await createItem(d.a, d.shared, { title: 'x', order: 'a0', section: 'old' });
    await createItem(d.a, d.shared, { title: 'sub', order: 'a0', parent: x });
    await d.a.sync();
    await d.b.sync();
    const app = await screen(d.a);
    const copy = await moveTree(d.b, x, d.priv);
    await updateItem(d.b, copy, { section: 'new', assignee: 'ann' });
    await d.b.sync();
    await d.a.sync();
    return { ...d, ...app };
  }

  it('puts it back into the list it was really in, not the shared one the screen still showed', async () => {
    const { a, ws, shown, priv, third } = await movedMeanwhile();
    people.set(priv, ['ann']);
    await ws.act.move(shown('x'), third);
    expect(await at(a, 'x')).toMatchObject({ listId: third, section: null, assignee: null });
    await offered.undo!();
    const x = await at(a, 'x');
    expect(x).toMatchObject({ listId: priv, section: 'new', assignee: 'ann' });
    expect(await at(a, 'sub')).toMatchObject({ listId: priv, parent: x.id });
  });

  it('several at once: the same', async () => {
    const { a, ws, shown, batch, priv, third } = await movedMeanwhile();
    ws.sel.pickedTasks = [shown('x')];
    await batch.actions.onmove(third);
    expect(await at(a, 'x')).toMatchObject({ listId: third });
    await offered.undo!();
    const x = await at(a, 'x');
    expect(x).toMatchObject({ listId: priv, section: 'new' });
    expect(await at(a, 'sub')).toMatchObject({ listId: priv, parent: x.id });
  });

  it('several at once: a task goes with the subtasks of its subtasks, and back with them', async () => {
    const { a, shared, third } = await devices();
    const top = await createItem(a, shared, { title: 'top', order: 'a0', section: 's1' });
    const mid = await createItem(a, shared, { title: 'mid', order: 'a0', parent: top });
    await createItem(a, shared, { title: 'low', order: 'a0', parent: mid, section: 's2' });
    const { ws, shown, batch } = await screen(a);
    // (The one between them isn't picked.)
    ws.sel.pickedTasks = [shown('top'), shown('low')];
    await batch.actions.onmove(third);
    expect(await at(a, 'low')).toMatchObject({
      listId: third,
      parent: (await at(a, 'mid')).id,
    });
    await offered.undo!();
    const back = await at(a, 'top');
    expect(back).toMatchObject({ listId: shared, section: 's1' });
    const under = await at(a, 'mid');
    expect(under).toMatchObject({ listId: shared, parent: back.id });
    expect(await at(a, 'low')).toMatchObject({ listId: shared, parent: under.id, section: 's2' });
  });

  it('leaves one alone that another device has moved on since', async () => {
    const { a, b, shared, priv, third } = await devices();
    for (const title of ['x', 'y']) await createItem(a, shared, { title, order: 'a0' });
    const { ws, shown, batch } = await screen(a);
    ws.sel.pickedTasks = [shown('y')];
    for (const [title, move] of [
      ['x', () => ws.act.move(shown('x'), third)],
      ['y', () => batch.actions.onmove(third)],
    ] as const) {
      await move();
      await a.sync();
      await b.sync();
      await moveTree(b, (await at(b, title)).id, priv);
      await b.sync();
      await a.sync();
      await offered.undo!();
      expect(await at(a, title)).toMatchObject({ listId: priv });
    }
  });

  it('takes one out of the section again that was in the list already', async () => {
    const { a, b, shared, third } = await devices();
    const x = await createItem(a, shared, { title: 'x', order: 'a0' });
    await a.sync();
    await b.sync();
    const { ws, shown } = await screen(a);
    await moveTree(b, x, third);
    await b.sync();
    await a.sync();
    await ws.act.move(shown('x'), third, 's1');
    expect(await at(a, 'x')).toMatchObject({ listId: third, section: 's1' });
    await offered.undo!();
    expect(await at(a, 'x')).toMatchObject({ listId: third, section: null });
  });

  it('several at once: one put under another meanwhile goes back under it', async () => {
    const { a, b, shared, third } = await devices();
    const x = await createItem(a, shared, { title: 'x', order: 'a0' });
    const y = await createItem(a, shared, { title: 'y', order: 'a1', section: 's1' });
    await a.sync();
    await b.sync();
    const { ws, shown, batch } = await screen(a);
    await updateItem(b, y, { parent: x });
    await b.sync();
    await a.sync();
    ws.sel.pickedTasks = [shown('x'), shown('y')];
    await batch.actions.onmove(third);
    await offered.undo!();
    const back = await at(a, 'x');
    expect(back).toMatchObject({ listId: shared, parent: null });
    expect(await at(a, 'y')).toMatchObject({ listId: shared, parent: back.id, section: 's1' });
  });
});

// @feature:tasks.batch-actions @feature:tasks.due-date
it('a selection’s date and its Undo leave the dates a note had as a task', async () => {
  const { a, shared } = await devices();
  const day = (date: string) => ({ date, time: null });
  const had = { start: day('2030-01-07'), reminders: [540], deadline: day('2030-01-09') };
  const note = await createItem(a, shared, { title: 'note', order: 'a0', ...had });
  await updateItem(a, note, { kind: 'note' });
  const task = await createItem(a, shared, { title: 'task', order: 'a1' });
  const fields = async (id: string) => {
    const r = await a.storage.get(id);
    if (r?.payload?.type !== 'item') throw new Error('no item');
    return r.payload.fields;
  };
  const { ws, batch } = await screen(a);
  // As the screen has them: a note without its dates.
  const none = { start: null, reminders: [], repeat: null, someday: false, evening: false };
  const more = { deadline: null, deadlineReminders: [] };
  ws.sel.pickedTasks = [
    { id: note, kind: 'note', ...none, ...more },
    { id: task, kind: 'task', ...none, ...more },
  ] as unknown as Task[];
  const data = ws.data as unknown as Record<string, unknown>;
  data.updateItems = (updates: Parameters<typeof updateItems>[1]) => updateItems(a, updates);
  offered.undo = undefined;
  await batch.actions.ondue({ start: day('2030-01-08') });
  expect(await fields(note)).toMatchObject(had);
  expect((await fields(task)).start).toEqual(day('2030-01-08'));
  await offered.undo!();
  expect(await fields(note)).toMatchObject(had);
  expect((await fields(task)).start ?? null).toBeNull();
});

// @feature:tasks.delete @feature:tasks.batch-actions
describe('Undo of a delete, some deleted for good on another device since', () => {
  const all = ['x', 'sub', 'y', 'z'];

  /** `x` with its subtask alone, or all of them, in the trash: then `gone` go for good */
  async function trashed(
    gone: string[],
    alone = false,
    as: Parameters<TaskActions['remove']>[1] = null,
  ) {
    const { a, b, shared } = await devices();
    const x = await createItem(a, shared, { title: 'x', order: 'a0' });
    await createItem(a, shared, { title: 'sub', order: 'a0', parent: x });
    for (const title of ['y', 'z']) await createItem(a, shared, { title, order: 'a1' });
    const { ws, shown, batch } = await screen(a);
    if (alone) await ws.act.remove(shown('x'), as);
    else {
      ws.sel.pickedTasks = ['x', 'y', 'z'].map(shown);
      await batch.actions.ondelete();
    }
    await a.sync();
    await b.sync();
    await purgeItems(
      b,
      gone.map((title) => shown(title).id),
    );
    await b.sync();
    await a.sync();
    return { a, id: (title: string) => shown(title).id };
  }
  /** What's there, and what of it is in the trash */
  const now = async (a: Engine) => {
    const there = (await a.storage.all()).flatMap((r) =>
      r.payload?.type === 'item' ? [r.payload.fields] : [],
    );
    const titles = (of: typeof there) => of.map((f) => f.title).sort();
    return { there: titles(there), away: titles(there.filter((f) => f.deletedAt)) };
  };

  it.each(all)('several at once: the others come back without %s', async (gone) => {
    const { a } = await trashed([gone]);
    const left = all.filter((t) => t !== gone).sort();
    expect(await now(a)).toEqual({ there: left, away: left });
    await offered.undo!();
    expect(await now(a)).toEqual({ there: left, away: [] });
  });

  it('a task comes back without its subtask', async () => {
    const { a } = await trashed(['sub'], true);
    await offered.undo!();
    expect(await now(a)).toEqual({ there: ['x', 'y', 'z'], away: [] });
  });

  it('what was made of a task stays when the task is gone for good', async () => {
    const made = vi.fn();
    const { a } = await trashed(['x'], true, { message: 'made', undo: made });
    await expect(offered.undo!()).rejects.toThrow('No item');
    expect(made).not.toHaveBeenCalled();
    expect((await now(a)).away).toEqual(['sub']);
  });

  it('what was made of a task goes when only its subtask is gone for good', async () => {
    const made = vi.fn();
    const { a } = await trashed(['sub'], true, { message: 'made', undo: made });
    await offered.undo!();
    expect(made).toHaveBeenCalledOnce();
    expect((await now(a)).away).toEqual([]);
  });

  it('a subtask whose task is gone for good shows at the top of its list', async () => {
    const { a, id } = await trashed(['x']);
    await offered.undo!();
    const { tasks } = new ViewBuilder().reset(await a.storage.all());
    expect(tasks.get(id('sub'))).toMatchObject({ title: 'sub', parent: null, deletedAt: null });
  });

  it('fails when none is left', async () => {
    await trashed(all);
    await expect(offered.undo!()).rejects.toThrow('No item');
  });

  it("brings back none when one can't be written", async () => {
    const { a, id } = await trashed(['x']);
    // There, but it can't be read: not gone for good.
    await a.storage.modify([id('y')], (y) => y && { ...y, payload: null });
    await expect(offered.undo!()).rejects.toThrow();
    expect(await now(a)).toEqual({ there: ['sub', 'z'], away: ['sub', 'z'] });
  });
});

// @feature:tasks.batch-actions
describe('Undo of a change to several tasks, some deleted for good on another device since', () => {
  const all = ['x', 'y', 'z'];
  type App = Awaited<ReturnType<typeof screen>>;
  /** The actions, and how a task is before (`was`) and after (`is`) */
  const actions: [string, (app: App, list: string) => unknown, was: object, is: object][] = [
    [
      'Done',
      ({ ws }) => ws.act.completeAll(ws.sel.pickedTasks),
      { completedAt: null },
      { completedAt: expect.any(String) },
    ],
    [
      'Done of repeating ones',
      ({ ws }) => ws.act.completeAll(ws.sel.pickedTasks),
      { start: { date: '2026-12-01', time: null }, repeat: { freq: 'daily', interval: 1 } },
      { start: { date: expect.not.stringMatching('2026-12-01'), time: null } },
    ],
    [
      "Won't do",
      ({ ws }) => ws.act.wontDoAll(ws.sel.pickedTasks),
      { completedAt: null, cancelled: false },
      { completedAt: expect.any(String), cancelled: true },
    ],
    [
      'Make it a task',
      ({ ws }) => ws.act.unnestAll(ws.sel.pickedTasks),
      { parent: expect.any(String) },
      { parent: null },
    ],
    [
      'another section',
      ({ batch }, list) => batch.actions.onmove(list, 'there'),
      { section: 'here' },
      { section: 'there' },
    ],
  ];

  async function done(act: (typeof actions)[number]) {
    const [name, run, was, is] = act;
    const { a, b, shared } = await devices();
    const fields = Object.fromEntries(
      Object.entries(was).filter(([k]) => ['start', 'repeat', 'section'].includes(k)),
    );
    const parent =
      name === 'Make it a task' ? await createItem(a, shared, { title: 'p', order: 'a0' }) : null;
    for (const title of all) await createItem(a, shared, { title, order: 'a1', parent, ...fields });
    const app = await screen(a);
    const { tasks } = app.ws.data.view;
    for (const r of await a.storage.all())
      if (r.payload?.type === 'item')
        Object.assign(
          tasks.get(r.id)!,
          { kind: 'task', tags: [], cancelled: false },
          r.payload.fields,
        );
    const ids = Object.fromEntries(all.map((title) => [title, app.shown(title).id]));
    app.ws.sel.pickedTasks = all.map(app.shown);
    const now = async (title: string) => {
      const r = await a.storage.get(ids[title]!);
      return r?.payload?.type === 'item'
        ? { parent: null, completedAt: null, cancelled: false, ...r.payload.fields }
        : undefined;
    };
    await run(app, shared);
    await vi.waitFor(() => expect(offered.undo).toBeDefined());
    for (const title of all) expect(await now(title), title).toMatchObject(is);
    await a.sync();
    await b.sync();
    /** Deleted for good on the other device, and gone from this one's screen */
    const purge = async (titles: string[]) => {
      await purgeItems(
        b,
        titles.map((t) => ids[t]!),
      );
      await b.sync();
      await a.sync();
      for (const t of titles) tasks.delete(ids[t]!);
    };
    return { a, ids, now, purge, was, is };
  }

  beforeEach(() => {
    offered.undo = undefined;
  });

  describe.each(actions)('%s', (...act) => {
    it.each(all)('the others go back without %s', async (gone) => {
      const { now, purge, was } = await done(act);
      await purge([gone]);
      await offered.undo!();
      for (const title of all)
        if (title === gone) expect(await now(title)).toBeUndefined();
        else expect(await now(title), title).toMatchObject(was);
    });

    it('fails when none is left', async () => {
      const { purge } = await done(act);
      await purge(all);
      await expect(offered.undo!()).rejects.toThrow('No item');
    });

    it("stops at one that's there but can't be written", async () => {
      const { a, ids, purge } = await done(act);
      await purge(['x']);
      await a.storage.modify([ids.y!], (y) => y && { ...y, payload: null });
      await expect(offered.undo!()).rejects.toThrow();
    });
  });
});

// @feature:tasks.batch-actions
describe('Undo of a move of two tasks, one of which was in the list and only changed section', () => {
  async function moved() {
    const { a, b, shared, third } = await devices();
    await createItem(a, shared, { title: 'x', order: 'a0' });
    const y = await createItem(a, third, { title: 'y', order: 'a1' });
    const { ws, shown, batch } = await screen(a);
    ws.sel.pickedTasks = [shown('x'), shown('y')];
    await batch.actions.onmove(third, 's1');
    await a.sync();
    await b.sync();
    const purge = async (ids: string[]) => {
      await purgeItems(b, ids);
      await b.sync();
      await a.sync();
    };
    return { a, shared, y, purge };
  }

  it('takes the other one back to its list when that one is gone for good', async () => {
    const { a, shared, y, purge } = await moved();
    await purge([y]);
    await offered.undo!();
    expect(await at(a, 'x')).toMatchObject({ listId: shared, section: null });
    expect((await stored(a)).map((t) => t.title)).toEqual(['x']);
  });

  it('fails when both are gone for good', async () => {
    const { a, y, purge } = await moved();
    await purge([(await at(a, 'x')).id, y]);
    await expect(offered.undo!()).rejects.toThrow('No item');
  });
});
