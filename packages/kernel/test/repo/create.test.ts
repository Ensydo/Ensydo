// Adding and duplicating a task as the web calls them (cF33YnGC): the same functions as the core's
// `add` and `batch` Events. Each is one write: all of it is there, or nothing.
import { describe, expect, it } from 'vitest';
import {
  addedAs,
  addedBefore,
  createItem,
  createList,
  deleteItem,
  duplicateItem,
  generateKey,
  MemoryStorage,
  moveTree,
  SyncEngine,
  takeBackCopy,
  updateChecklist,
  updateItem,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { Cut, cutOff } from '../cut';

const ID = 'chosen-ahead-1';
const LINES = {
  l1: { text: 'Milk', order: 'a0' },
  l2: { text: 'Eggs', order: 'a1', done: '2030-01-07T12:00:00.000Z' },
};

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
  const list = await createList(a, { name: 'List', order: 'a0' });
  const other = await createList(a, { name: 'Other', order: 'a1' });
  const settle = async (...engines: SyncEngine[]) => {
    for (let i = 0; i < 3; i++) for (const e of engines) await e.sync();
  };
  await settle(a, b);
  return { a, b, list, other, device, settle };
}

/** A device's tasks as they're stored, in the order of their titles and orders */
async function tasks(engine: SyncEngine) {
  const all = (await engine.storage.all()).flatMap((r) => {
    if (r.payload?.type !== 'item') return [];
    const f = r.payload.fields;
    const lines = Object.values(f.checklist ?? {}).map((l) => l.fields);
    return [
      {
        id: r.id,
        list: r.spaceId,
        title: f.title,
        order: f.order,
        parent: f.parent ?? null,
        deleted: !!f.deletedAt,
        lines: lines.map((l) => [l.text, !!l.done, !!l.deletedAt]),
      },
    ];
  });
  const key = (t: (typeof all)[number]) => `${t.title} ${t.order} ${t.id}`;
  return all.sort((x, y) => (key(x) < key(y) ? -1 : 1));
}

const lines = [
  ['Milk', false, false],
  ['Eggs', true, false],
];

describe('adding a task', () => {
  it('offline, with its checklist: the same on the other device, whose edits merge', async () => {
    const { a, b, list, settle } = await setUp();
    const id = await createItem(a, list, { title: 'x', order: 'a0' }, undefined, LINES);
    expect(await tasks(a)).toMatchObject([{ id, title: 'x', lines }]);
    await settle(a, b);
    await updateChecklist(a, id, { l1: { done: '2030-01-08T12:00:00.000Z' } });
    await updateChecklist(b, id, { l1: { text: 'Oat milk' } });
    await settle(b, a);
    for (const d of [a, b])
      expect(await tasks(d)).toMatchObject([{ lines: [['Oat milk', true, false], lines[1]] }]);
  });

  it('without lines: no checklist', async () => {
    const { a, list } = await setUp();
    const id = await createItem(a, list, { title: 'x', order: 'a0' }, undefined, {});
    expect((await a.storage.get(id))!.payload!.fields).not.toHaveProperty('checklist');
  });

  it('the app closed in the middle, then added again: once, with all its lines', async () => {
    let cuts = 0;
    for (let writes = 0, cut = true; cut; writes++) {
      const storage = new Cut();
      const s = await setUp(storage);
      await s.a.historyWritten();
      const add = (e: SyncEngine) =>
        createItem(e, s.list, { title: 'x', order: 'a0' }, ID, LINES).then(() =>
          e.historyWritten(),
        );
      storage.left = writes;
      cut = await cutOff(storage, add(s.a));
      const again = await s.device(storage);
      const there = await tasks(again);
      if (there.length) expect(there).toMatchObject([{ id: ID, lines }]);
      await add(again);
      await s.settle(again, s.b);
      for (const d of [again, s.b]) expect(await tasks(d)).toMatchObject([{ id: ID, lines }]);
      if (cut) cuts++;
    }
    expect(cuts).toBeGreaterThan(0);
  });

  it('that is there already: stays as it was changed since', async () => {
    const { a, b, list, settle } = await setUp();
    const add = () => createItem(a, list, { title: 'x', order: 'a0' }, ID, LINES);
    await add();
    await updateItem(a, ID, { title: 'y' });
    await updateChecklist(a, ID, { l1: { deletedAt: '2030-01-08T12:00:00.000Z' } });
    const changed = await tasks(a);
    expect(await add()).toBe(ID);
    expect(await tasks(a)).toEqual(changed);
    await deleteItem(a, ID);
    const deleted = await tasks(a);
    expect(await add()).toBe(ID);
    expect(await tasks(a)).toEqual(deleted);
    await settle(a, b);
    expect(await tasks(b)).toEqual(deleted);
  });

  it('that is there already in another list: stays there', async () => {
    const { a, list, other } = await setUp();
    await createItem(a, other, { title: 'x', order: 'a0' }, ID);
    const before = await tasks(a);
    expect(await createItem(a, list, { title: 'x', order: 'a0' }, ID)).toBe(ID);
    expect(await tasks(a)).toEqual(before);
  });

  it('that another device moved on: found under its new ID, by the old one', async () => {
    const { a, b, list, other, settle } = await setUp();
    expect(await addedAs(a, ID)).toBeUndefined();
    await createItem(a, list, { title: 'x', order: 'a0' }, ID);
    expect(await addedAs(a, ID)).toBe(ID);
    await settle(a, b);
    const moved = await moveTree(b, ID, other);
    await settle(b, a);
    expect(await tasks(a)).toMatchObject([{ id: moved, title: 'x', list: other }]);
    expect(await addedAs(a, ID)).toBe(moved);
    // Once more: that one's own ID, and the first.
    const again = await moveTree(b, moved, list);
    await settle(b, a);
    expect(await addedAs(a, ID)).toBe(again);
    expect(await addedAs(a, moved)).toBe(again);
    await deleteItem(a, again);
    expect(await addedAs(a, ID)).toBe(again);
  });

  it('begun before, a moved one is found; a first try, or marks it cannot read, look for none', async () => {
    const { a, b, list, other, settle } = await setUp();
    await a.storage.setMeta('addsBegun', '{oops');
    let reads = 0;
    const { all } = a.storage;
    a.storage.all = () => (reads++, all.call(a.storage));
    expect(await addedBefore(a, ID)).toBeUndefined();
    expect(reads).toBe(0);
    // Cut off before its write: still nowhere.
    expect(await addedBefore(a, ID)).toBeUndefined();
    await createItem(a, list, { title: 'x', order: 'a0' }, ID);
    expect(await addedBefore(a, ID)).toBe(ID);
    await settle(a, b);
    const moved = await moveTree(b, ID, other);
    await settle(b, a);
    expect(await addedBefore(a, ID)).toBe(moved);
    // The newest 200 are kept.
    for (let i = 0; i < 200; i++) await addedBefore(a, `later-${i}`);
    const begun = JSON.parse((await a.storage.getMeta('addsBegun'))!) as string[];
    expect([begun.length, begun[0], begun.at(-1)]).toEqual([200, 'later-0', 'later-199']);
  });

  it('twice at once: one task, the first', async () => {
    const { a, list } = await setUp();
    const add = (title: string) => createItem(a, list, { title, order: 'a0' }, ID, LINES);
    expect(await Promise.all([add('first'), add('second')])).toEqual([ID, ID]);
    expect(await tasks(a)).toMatchObject([{ id: ID, title: 'first', lines }]);
  });
});

/** x with a checklist, a subtask and that one's own */
async function tree(a: SyncEngine, list: string) {
  const x = await createItem(a, list, { title: 'x', order: 'a0' }, undefined, LINES);
  const sub = await createItem(a, list, { title: 'sub', order: 'a0', parent: x });
  const leaf = await createItem(a, list, { title: 'leaf', order: 'a0', parent: sub });
  return { x, sub, leaf };
}

describe('duplicating a task', () => {
  it('gives every task made; its Undo leaves what was there, on both devices', async () => {
    const { a, b, list, settle } = await setUp();
    const { x } = await tree(a, list);
    await settle(a, b);
    const before = await tasks(a);
    const made = await duplicateItem(a, x);
    expect(made.ids).toHaveLength(3);
    expect(made.ids[0]).toBe(made.id);
    const now = await tasks(a);
    const copies = now.filter((t) => made.ids.includes(t.id));
    const of = (title: string) => copies.find((t) => t.title === title)!;
    expect(of('x')).toMatchObject({ id: made.id, parent: null, lines });
    expect(of('sub').parent).toBe(made.id);
    expect(of('leaf').parent).toBe(of('sub').id);
    expect(now.filter((t) => !made.ids.includes(t.id))).toEqual(before);
    await settle(a, b);
    expect(await tasks(b)).toEqual(now);
    await takeBackCopy(a, made.ids);
    await settle(a, b);
    for (const d of [a, b]) expect((await tasks(d)).filter((t) => !t.deleted)).toEqual(before);
  });

  it('the app closed in the middle: every copy, or none', async () => {
    let cuts = 0;
    for (let writes = 0, cut = true; cut; writes++) {
      const storage = new Cut();
      const s = await setUp(storage);
      const { x } = await tree(s.a, s.list);
      await s.settle(s.a, s.b);
      await s.a.historyWritten();
      storage.left = writes;
      cut = await cutOff(
        storage,
        duplicateItem(s.a, x).then(() => s.a.historyWritten()),
      );
      const again = await s.device(storage);
      await s.settle(again, s.b);
      const here = await tasks(again);
      expect([3, 6], `cut after ${writes} writes`).toContain(here.length);
      if (!cut) expect(here).toHaveLength(6);
      expect(await tasks(s.b)).toEqual(here);
      if (cut) cuts++;
    }
    expect(cuts).toBeGreaterThan(0);
  });

  it('while another device moves the original away: both are there, once', async () => {
    const { a, b, list, other, settle } = await setUp();
    const { x } = await tree(a, list);
    await settle(a, b);
    const made = await duplicateItem(a, x);
    await moveTree(b, x, other);
    await settle(b, a);
    for (const d of [a, b]) {
      const all = await tasks(d);
      expect(
        all
          .filter((t) => t.list === list)
          .map((t) => t.id)
          .sort(),
      ).toEqual([...made.ids].sort());
      expect(all.filter((t) => t.list === other).map((t) => t.title)).toEqual(['leaf', 'sub', 'x']);
    }
  });
});
