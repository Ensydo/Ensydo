// What the web calls for finishing a task and moving it to another list, and their Undo
// (cF33YnGC): the same functions as the core's `batch` Events.
import { describe, expect, it } from 'vitest';
import {
  type BeforeMove,
  completeItem,
  createItem,
  createList,
  finishItem,
  generateKey,
  MemoryStorage,
  moveToList,
  moveTree,
  purgeItems,
  SyncEngine,
  undoComplete,
  undoFinish,
  updateItem,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { Cut, cutOff } from '../cut';

type Fields = NonNullable<Parameters<typeof createItem>[2]>;
const NOW = new Date('2030-01-07T12:00:00Z');
const day = (date: string) => ({ date, time: null });
const WEEKLY = {
  start: day('2030-01-07'),
  deadline: day('2030-01-09'),
  repeat: { freq: 'weekly', interval: 1 },
} as const;

/** Two devices of one account with two lists; `storage`: the first one's */
async function setUp(storage: MemoryStorage = new MemoryStorage()) {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const device = (on: MemoryStorage = new MemoryStorage()) =>
    SyncEngine.create({
      storage: on,
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey,
      historyHoldMs: 0,
    });
  const [a, b] = [await device(storage), await device()];
  const from = await createList(a, { name: 'From', order: 'a0' });
  const to = await createList(a, { name: 'To', order: 'a1' });
  const add = (title: string, values: Partial<Fields> = {}) =>
    createItem(a, from, { title, order: 'a0', ...values });
  const settle = async (...engines: SyncEngine[]) => {
    for (let i = 0; i < 3; i++) for (const e of engines) await e.sync();
  };
  return { a, b, from, to, add, device, settle };
}

/** A device's tasks as they're stored, by title and then start */
async function tasks(engine: SyncEngine) {
  const all = (await engine.storage.all()).flatMap((r) =>
    r.payload?.type === 'item'
      ? [
          {
            id: r.id,
            list: r.spaceId,
            title: r.payload.fields.title,
            parent: r.payload.fields.parent ?? null,
            section: r.payload.fields.section ?? null,
            kind: r.payload.fields.kind ?? 'task',
            assignee: r.payload.fields.assignee ?? null,
            start: r.payload.fields.start?.date ?? null,
            deadline: r.payload.fields.deadline?.date ?? null,
            snoozed: r.payload.fields.snoozedUntil ?? null,
            done: !!r.payload.fields.completedAt,
            cancelled: !!r.payload.fields.cancelled,
          },
        ]
      : [],
  );
  const key = (t: (typeof all)[number]) => `${t.title} ${t.start}`;
  return all.sort((x, y) => (key(x) < key(y) ? -1 : 1));
}

describe('finishing a task and its Undo', () => {
  it.each([false, true])('one that ends: closed, then open again (cancelled: %s)', async (no) => {
    const { a, add } = await setUp();
    const id = await add('x');
    const done = await finishItem(a, id, NOW, no);
    expect(done).toEqual({ id, was: {}, copy: null, left: null });
    expect(await tasks(a)).toMatchObject([{ done: true, cancelled: no }]);
    await undoFinish(a, [done]);
    expect(await tasks(a)).toMatchObject([{ done: false, cancelled: false }]);
  });

  it('a repeating one, offline: put back whole, its copy gone, on the other device too', async () => {
    const { a, b, add, settle } = await setUp();
    const id = await add('x', WEEKLY);
    await updateItem(a, id, { snoozedUntil: '2030-01-07T15:00:00.000Z' });
    await settle(a, b);
    const before = await tasks(a);
    // (No sync between them: the server hears of neither before the Undo.)
    const done = await finishItem(a, id, NOW);
    expect(done.left?.start).toEqual(day('2030-01-14'));
    expect(await tasks(a)).toMatchObject([
      { id: done.copy, start: '2030-01-07', done: true },
      { id, start: '2030-01-14', deadline: '2030-01-16', snoozed: null, done: false },
    ]);
    await undoFinish(a, [done]);
    expect(await tasks(a)).toEqual(before);
    await settle(a, b);
    for (const d of [a, b]) expect(await tasks(d)).toEqual(before);
  });

  it('of two in a row of one task: back on the first day, both copies gone', async () => {
    const { a, add } = await setUp();
    const id = await add('x', WEEKLY);
    const before = await tasks(a);
    const done = [await finishItem(a, id, NOW), await finishItem(a, id, NOW)];
    expect(done[1]!.left?.start).toEqual(day('2030-01-21'));
    await undoFinish(a, done);
    expect(await tasks(a)).toEqual(before);
  });

  it("keeps what another device changed since, where it's moved since", async () => {
    const { a, b, to, add, settle } = await setUp();
    const id = await add('x', WEEKLY);
    const plain = await add('y');
    await settle(a, b);
    const done = [await finishItem(a, id, NOW), await finishItem(a, plain, NOW)];
    await settle(a, b);
    await updateItem(b, id, { deadline: day('2030-02-01') });
    await moveTree(b, id, to);
    await moveTree(b, plain, to);
    await settle(b, a);
    await undoFinish(a, done);
    await settle(a, b);
    for (const d of [a, b])
      expect(await tasks(d)).toMatchObject([
        { title: 'x', list: to, start: '2030-01-07', deadline: '2030-02-01', done: false },
        { title: 'y', list: to, done: false },
      ]);
  });

  it('several at once: one deleted for good since is left out, the others come back', async () => {
    const { a, add } = await setUp();
    const ids = [await add('x', WEEKLY), await add('y'), await add('z', WEEKLY)];
    const done = [];
    for (const id of ids) done.push(await finishItem(a, id, NOW));
    await purgeItems(a, [ids[0]!]);
    await undoFinish(a, done);
    const left = (await tasks(a)).filter((t) => t.title !== 'x');
    expect(left).toMatchObject([
      { title: 'y', done: false },
      { title: 'z', start: '2030-01-07', done: false },
    ]);
  });

  it('the app closed in the middle: the task is there once, finished or not, undone or not', async () => {
    for (const step of ['finish', 'undo'] as const) {
      let cuts = 0;
      for (let writes = 0, cut = true; cut; writes++) {
        const storage = new Cut();
        const { a, b, add, device, settle } = await setUp(storage);
        const id = await add('x', WEEKLY);
        await settle(a, b);
        await a.historyWritten();
        const done = step === 'undo' ? await finishItem(a, id, NOW) : null;
        await settle(a, b);
        await a.historyWritten();
        storage.left = writes;
        cut = await cutOff(storage, done ? undoFinish(a, [done]) : finishItem(a, id, NOW));
        const again = await device(storage);
        await settle(again, b);
        const here = await tasks(again);
        const where = `${step} cut after ${writes} writes`;
        expect(await tasks(b), where).toEqual(here);
        // The task itself once and open, on the one day or the other; moved on, its copy is there.
        const open = here.filter((t) => !t.done);
        expect(open, where).toMatchObject([{ id }]);
        expect(['2030-01-07', '2030-01-14'], where).toContain(open[0]!.start);
        if (open[0]!.start === '2030-01-14') expect(here, where).toHaveLength(2);
        if (!cut) expect(here, where).toHaveLength(step === 'finish' ? 2 : 1);
        if (cut) cuts++;
      }
      expect(cuts).toBeGreaterThan(0);
    }
  });

  it('beside an older app: each undoes what the other shows as it always did', async () => {
    const { a, b, add, settle } = await setUp();
    const id = await add('x', WEEKLY);
    await settle(a, b);
    const before = await tasks(a);
    const was = (await b.storage.get(id))!.payload!.fields as never;
    // The older one completes and undoes, the new one hears of both.
    const copy = await completeItem(b, id, NOW);
    await settle(b, a);
    expect(await tasks(a)).toHaveLength(2);
    await undoComplete(b, id, was, copy!);
    await settle(b, a);
    expect(await tasks(a)).toEqual(before);
    // And the other way round.
    const done = await finishItem(a, id, NOW);
    await settle(a, b);
    expect(await tasks(b)).toHaveLength(2);
    await undoFinish(a, [done]);
    await settle(a, b);
    for (const d of [a, b]) expect(await tasks(d)).toEqual(before);
  });

  it('both devices at once: ends the same on both, with no occurrence lost', async () => {
    const { a, b, add, settle } = await setUp();
    const id = await add('x', WEEKLY);
    await settle(a, b);
    await finishItem(a, id, NOW);
    await completeItem(b, id, NOW);
    await settle(a, b);
    expect(await tasks(a)).toEqual(await tasks(b));
    expect((await tasks(a)).filter((t) => !t.done)).toMatchObject([{ id, start: '2030-01-14' }]);
  });
});

describe('moving a task to another list and its Undo', () => {
  /** x with a subtask, both in sections, the subtask assigned */
  async function tree(s: Awaited<ReturnType<typeof setUp>>) {
    const x = await s.add('x', { section: 's1' });
    const sub = await s.add('sub', { parent: x, section: 's2', assignee: 'ann' });
    await updateItem(s.a, sub, { assignedBy: 'bob' });
    return x;
  }
  /** Without the IDs, which a move changes */
  const shape = async (engine: SyncEngine) => {
    const all = await tasks(engine);
    const name = (id: string | null) => all.find((t) => t.id === id)?.title ?? id;
    return all.map(({ id: _, parent, ...t }) => ({ ...t, parent: name(parent) }));
  };
  const back = (engine: SyncEngine, tree: Awaited<ReturnType<typeof moveToList>>['tree']) =>
    moveToList(
      engine,
      tree!.copy,
      { list: tree!.list, parent: tree!.parent, members: ['ann'] },
      tree!.was,
    );

  // @feature:tasks.move
  it('into a notebook of other people, and back as it was, on both devices', async () => {
    const s = await setUp();
    const x = await tree(s);
    await s.settle(s.a, s.b);
    const before = await shape(s.a);
    const told: string[] = [];
    const moved = await moveToList(
      s.a,
      x,
      { list: s.to, members: ['cleo'], notebook: true },
      [],
      (from) => void told.push(from),
    );
    expect(told[0]).toBe(x);
    expect(moved.tree).toMatchObject({ copy: moved.id, list: s.from, parent: null });
    const here = { list: s.to, section: null, kind: 'note', assignee: null };
    expect(await shape(s.a)).toMatchObject([
      { title: 'sub', parent: 'x', ...here },
      { title: 'x', ...here },
    ]);
    await s.settle(s.a, s.b);
    expect(await shape(s.b)).toEqual(await shape(s.a));
    await back(s.a, moved.tree);
    await s.settle(s.a, s.b);
    for (const d of [s.a, s.b]) expect(await shape(d)).toEqual(before);
    const sub = (await s.a.storage.all()).find(
      (r) => r.payload?.type === 'item' && r.payload.fields.title === 'sub',
    );
    expect(sub!.payload!.fields).toMatchObject({ assignee: 'ann', assignedBy: 'bob' });
  });

  it('on into a third list first: what the first move changed is put back there', async () => {
    const s = await setUp();
    const x = await tree(s);
    const third = await createList(s.a, { name: 'Third', order: 'a2' });
    const first = await moveToList(s.a, x, { list: s.to, members: [], notebook: true });
    const left = first.tree!.was.map(([id, was]): [string, BeforeMove] => {
      const { section: _, parent: __, ...rest } = was;
      return [id, rest];
    });
    await moveToList(s.a, first.id, { list: third, members: ['ann'] }, left);
    expect(await shape(s.a)).toMatchObject([
      { title: 'sub', list: third, kind: 'task', assignee: 'ann', section: null },
      { title: 'x', list: third, kind: 'task', section: null },
    ]);
  });

  it('a note stays a note on its way out of a notebook', async () => {
    const s = await setUp();
    const x = await s.add('x', { kind: 'note' });
    const moved = await moveToList(s.a, x, { list: s.to, notebook: true });
    expect(moved.tree!.was[0]![1]).not.toHaveProperty('kind');
    await back(s.a, moved.tree);
    expect(await shape(s.a)).toMatchObject([{ kind: 'note', list: s.from }]);
  });

  it('that fails: nothing moved', async () => {
    const s = await setUp();
    const x = await tree(s);
    const before = await tasks(s.a);
    await expect(
      moveToList(s.a, x, { list: s.to, notebook: true }, [], () => {
        throw new Error('no');
      }),
    ).rejects.toThrow('no');
    expect(await tasks(s.a)).toEqual(before);
  });

  it('the app closed in the middle: every task once, in one list, with nothing lost', async () => {
    for (const step of ['move', 'undo'] as const) {
      let cuts = 0;
      for (let writes = 0, cut = true; cut; writes++) {
        const storage = new Cut();
        const s = await setUp(storage);
        const x = await tree(s);
        await s.settle(s.a, s.b);
        await s.a.historyWritten();
        const old = await shape(s.a);
        const move = () => moveToList(s.a, x, { list: s.to, members: ['cleo'], notebook: true });
        const moved = step === 'undo' ? await move() : null;
        await s.settle(s.a, s.b);
        await s.a.historyWritten();
        const there = old.map((t) => ({
          ...t,
          ...{ list: s.to, section: null, kind: 'note', assignee: null },
        }));
        storage.left = writes;
        cut = await cutOff(storage, moved ? back(s.a, moved.tree) : move());
        const again = await s.device(storage);
        await s.settle(again, s.b);
        const where = `${step} cut after ${writes} writes`;
        const here = await shape(again);
        expect(await shape(s.b), where).toEqual(here);
        // Section, kind and assignee too: all as it was, or all as it is there
        expect([old, there], where).toContainEqual(here);
        if (!cut) expect(here).toEqual(step === 'undo' ? old : there);
        if (cut) cuts++;
      }
      expect(cuts).toBeGreaterThan(0);
    }
  });

  /** x and its subtask in a notebook, on both devices; Undo is left to do */
  async function inNotebook() {
    const s = await setUp();
    const x = await tree(s);
    await s.settle(s.a, s.b);
    const before = await shape(s.a);
    const there = { list: s.to, members: ['cleo'], notebook: true };
    const moved = await moveToList(s.a, x, there);
    await s.settle(s.a, s.b);
    return { s, before, moved };
  }

  it('back out of a notebook while another device edits it: a task, with that edit', async () => {
    const { s, before, moved } = await inNotebook();
    await updateItem(s.b, moved.id, { priority: 1 });
    await back(s.a, moved.tree);
    await s.settle(s.a, s.b);
    for (const d of [s.a, s.b]) expect(await shape(d)).toEqual(before);
    const x = (await s.b.storage.all()).find(
      (r) => r.payload?.type === 'item' && r.payload.fields.title === 'x',
    );
    expect(x!.payload!.fields).toMatchObject({ priority: 1 });
  });

  it.each(['a', 'b'] as const)(
    'back while another device moves it back by hand (%s syncs first): one task, as it was',
    async (first) => {
      const { s, before, moved } = await inNotebook();
      await back(s.a, moved.tree);
      await moveTree(s.b, moved.id, s.from);
      await s.settle(...(first === 'a' ? [s.a, s.b] : [s.b, s.a]));
      for (const d of [s.a, s.b]) expect(await shape(d)).toEqual(before);
    },
  );

  it('back after another device moved it on: each as it was, the subtask too', async () => {
    const { s, before, moved } = await inNotebook();
    const third = await createList(s.b, { name: 'Third', order: 'a2' });
    await moveTree(s.b, moved.id, third);
    await s.settle(s.b, s.a);
    await back(s.a, moved.tree);
    await s.settle(s.a, s.b);
    for (const d of [s.a, s.b]) expect(await shape(d)).toEqual(before);
  });

  it('a plain move after another device moved it on: what was set there stays', async () => {
    const s = await setUp();
    const task = await tree(s);
    await updateItem(s.a, task, { assignee: 'ann' });
    await s.settle(s.a, s.b);
    const moved = await moveToList(s.a, task, { list: s.to, members: ['cleo'], notebook: true });
    await s.settle(s.a, s.b);
    // What the web remembers for later moves: no sections, those are an Undo's.
    const left = moved.tree!.was.map(([id, { assignee, assignedBy, kind }]) => {
      return [id, { ...(assignee ? { assignee, assignedBy } : {}), kind }] as const;
    });
    expect(left[0]![1]).toMatchObject({ kind: 'task', assignee: 'ann' });
    const third = await createList(s.b, { name: 'Third', order: 'a2' });
    await updateItem(s.b, moved.id, { assignee: 'cleo' });
    const there = await moveTree(s.b, moved.id, third);
    await updateItem(s.b, there, { assignee: null });
    await s.settle(s.b, s.a);
    await moveToList(s.a, there, { list: s.from, members: ['ann', 'cleo'] }, left);
    await s.settle(s.a, s.b);
    for (const d of [s.a, s.b]) {
      const x = (await d.storage.all()).find(
        (r) => r.payload?.type === 'item' && r.payload.fields.title === 'x',
      );
      const { kind, assignee } = x!.payload!.fields as Fields;
      expect([kind, assignee ?? null]).toEqual(['note', null]);
    }
  });

  it('beside an older app that moves the same task there too: one task, the same on both', async () => {
    const s = await setUp();
    const x = await tree(s);
    await s.settle(s.a, s.b);
    await moveToList(s.a, x, { list: s.to });
    await moveTree(s.b, x, s.to);
    await s.settle(s.a, s.b);
    const here = await shape(s.a);
    expect(await shape(s.b)).toEqual(here);
    expect(here).toMatchObject([
      { title: 'sub', parent: 'x', list: s.to },
      { title: 'x', list: s.to },
    ]);
  });
});
