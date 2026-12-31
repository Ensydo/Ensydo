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
  SyncEngine,
  type Task,
  updateItem,
  updateItems,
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
    nav: { isNotebook: (_id?: string) => false },
    model: { listNames: new Map() },
    data: {
      view: { lists: [], tasks, subtasks },
      engine: () => engine,
      edit: <T>(fn: () => Promise<T>) => fn(),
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

  // @feature:tasks.move
  it('out of a notebook again: a task as before, for whom it was', async () => {
    const { a, shared, third } = await devices();
    people.set(shared, ['ann']);
    const x = await createItem(a, shared, { title: 'x', order: 'a0', assignee: 'ann' });
    await createItem(a, shared, { title: 'sub', order: 'a0', parent: x, kind: 'note' });
    const { ws, shown } = await screen(a);
    ws.nav.isNotebook = (id?: string) => id === third;
    const kinds = async () =>
      Object.fromEntries(
        (await a.storage.all()).flatMap((r) =>
          r.payload?.type === 'item'
            ? [[r.payload.fields.title, r.payload.fields.kind ?? 'task']]
            : [],
        ),
      );
    await ws.act.move(shown('x'), third);
    expect(await kinds()).toEqual({ x: 'note', sub: 'note' });
    expect(await at(a, 'x')).toMatchObject({ listId: third, assignee: null });
    await offered.undo!();
    expect(await kinds()).toEqual({ x: 'task', sub: 'note' });
    expect(await at(a, 'x')).toMatchObject({ listId: shared, assignee: 'ann' });
  });

  // @feature:tasks.move
  it('back into a notebook: a task it had stays one, a note is one again', async () => {
    const { a, shared, third } = await devices();
    await createItem(a, third, { title: 'x', order: 'a0' });
    await createItem(a, third, { title: 'y', order: 'a1', kind: 'note' });
    const { ws, shown, batch } = await screen(a);
    ws.nav.isNotebook = (id?: string) => id === third;
    ws.sel.pickedTasks = [shown('x'), shown('y')];
    await batch.actions.onmove(shared);
    await updateItem(a, (await at(a, 'y')).id, { kind: 'task' });
    // A subtask each got since: a task with the task, a note with the note.
    for (const t of ['x', 'y'])
      await createItem(a, shared, { title: `${t}+`, order: 'a0', parent: (await at(a, t)).id });
    await offered.undo!();
    const kinds = (await a.storage.all()).flatMap((r) =>
      r.payload?.type === 'item' ? [[r.payload.fields.title, r.payload.fields.kind ?? 'task']] : [],
    );
    expect(Object.fromEntries(kinds)).toEqual({
      x: 'task',
      'x+': 'task',
      y: 'note',
      'y+': 'note',
    });
    for (const t of ['x', 'y']) expect(await at(a, t)).toMatchObject({ listId: third });
  });

  // @feature:tasks.move
  it('a task a notebook made a note is still one to the app after a move and its Undo', async () => {
    const { a, shared, priv, third } = await devices();
    await createItem(a, priv, { title: 'x', order: 'a0' });
    const { ws } = await screen(a);
    ws.nav.isNotebook = (id?: string) => id === third;
    const kind = async () => {
      const r = await a.storage.get((await at(a, 'x')).id);
      return r?.payload?.type === 'item' ? (r.payload.fields.kind ?? 'task') : undefined;
    };
    const to = async (list: string) => ws.act.moveTree((await at(a, 'x')).id, list, null);
    await to(third);
    expect(await kind()).toBe('note');
    const { id, was } = await to(shared);
    expect(await kind()).toBe('task');
    await ws.act.moveBack(id, was);
    expect(await kind()).toBe('note');
    await to(shared);
    expect(await kind()).toBe('task');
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

// @feature:tasks.delete
describe('Undo of a delete', () => {
  it.each(['one', 'several'] as const)(
    'brings back what it took, a subtask the screen has not shown yet too (%s)',
    async (how) => {
      const { a, b, shared } = await devices();
      const x = await createItem(a, shared, { title: 'x', order: 'a0' });
      const old = { title: 'old', order: 'a0', parent: x, deletedAt: '2029-12-01T09:00:00.000Z' };
      await createItem(a, shared, old);
      await a.sync();
      await b.sync();
      const { ws, shown, batch } = await screen(a);
      const data = ws.data as unknown as Record<string, unknown>;
      data.updateItems = (updates: Parameters<typeof updateItems>[1]) => updateItems(a, updates);
      data.keepAct = () => () => false;
      await createItem(b, shared, { title: 'new', order: 'a1', parent: x });
      await b.sync();
      await a.sync();
      ws.sel.pickedTasks = [shown('x')];
      const trashed = async () =>
        (await a.storage.all())
          .flatMap((r) =>
            r.payload?.type === 'item' && r.payload.fields.deletedAt
              ? [r.payload.fields.title]
              : [],
          )
          .sort();
      offered.undo = undefined;
      await (how === 'one' ? ws.act.remove(shown('x')) : batch.actions.ondelete());
      expect(await trashed()).toEqual(['new', 'old', 'x']);
      await offered.undo!();
      expect(await trashed()).toEqual(['old']);
    },
  );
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
