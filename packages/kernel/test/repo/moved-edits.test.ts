// xPVCgqqw: a task ticked (or changed) just as another device's move of it to another list came:
// the edit named the record the move had taken away, failed with "No item …" and was lost. It goes
// to the task where it is now.
import { describe, expect, it, vi } from 'vitest';
import {
  addAttachment,
  attachmentRefs,
  changeChecklist,
  changeItem,
  completeItem,
  createComment,
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  moveTree,
  purgeItems,
  readAttachment,
  skipItem,
  SyncEngine,
  trashTree,
  undoComplete,
  updateItem,
  updateItems,
  updateList,
} from '@ensydo/kernel';
import type { FileTransport, Transport } from '../../src/types/sync/transport';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';

async function two(
  server: FakeServer,
  files?: FileTransport,
  transport: Transport = server.transport(),
) {
  const masterKey = await generateKey();
  const device = () =>
    SyncEngine.create({
      storage: new MemoryStorage(),
      transport: { ...transport, ...(files ? { files } : {}) },
      userId: FAKE_USER_ID,
      masterKey,
      historyHoldMs: 0,
    });
  return { a: await device(), b: await device() };
}

async function moved(values: Partial<Parameters<typeof createItem>[2]> = {}) {
  const { a, b } = await two(new FakeServer());
  const from = await createList(a, { name: 'From', order: 'a0' });
  const to = await createList(a, { name: 'To', order: 'a1' });
  const x = await createItem(a, from, { title: 'x', order: 'a0', ...values });
  await a.sync();
  await b.sync();
  await moveTree(b, x, to);
  await b.sync();
  await a.sync();
  expect((await a.storage.get(x))?.payload ?? null).toBeNull();
  const items = async () =>
    (await a.storage.all()).flatMap((r) =>
      r.payload?.type === 'item' ? [{ id: r.id, spaceId: r.spaceId, ...r.payload.fields }] : [],
    );
  return { a, x, to, items };
}

describe('an edit of a task another device has just moved', () => {
  it('ticks it where it is now', async () => {
    const { a, x, to, items } = await moved();
    await completeItem(a, x);
    expect(await items()).toMatchObject([{ spaceId: to, completedAt: expect.any(String) }]);
  });

  it('moves a repeating one on, once, with its done copy beside it', async () => {
    const { a, x, to, items } = await moved({
      start: { date: '2026-01-01', time: null },
      repeat: { freq: 'daily', interval: 1 },
    });
    const copy = await completeItem(a, x, new Date('2026-01-01T12:00:00Z'));
    const all = await items();
    expect(all).toHaveLength(2);
    expect(all.every((i) => i.spaceId === to)).toBe(true);
    expect(all.find((i) => i.id === copy)).toMatchObject({ start: { date: '2026-01-01' } });
    expect(all.find((i) => i.id !== copy)).toMatchObject({ start: { date: '2026-01-02' } });
  });

  it('keeps what was typed, alone and among others', async () => {
    const { a, x, to, items } = await moved();
    await updateItem(a, x, { title: 'typed' });
    expect(await items()).toMatchObject([{ spaceId: to, title: 'typed' }]);
    const y = await createItem(a, to, { title: 'y', order: 'a1' });
    await updateItems(a, [
      { id: x, changes: { priority: 1 } },
      { id: y, changes: { priority: 2 } },
    ]);
    const by = Object.fromEntries((await items()).map((i) => [i.title, i.priority]));
    expect(by).toEqual({ typed: 1, y: 2 });
  });

  it('puts a comment on it', async () => {
    const { a, x, to, items } = await moved();
    const c = await createComment(a, x, { body: 'hello', author: FAKE_USER_ID });
    const [task] = await items();
    expect(await a.storage.get(c)).toMatchObject({
      spaceId: to,
      payload: { fields: { item: task!.id } },
    });
  });

  it("leaves out what belonged to the list it's gone from", async () => {
    const { a, x, items } = await moved();
    const before = (await items())[0]!;
    const stale = { section: 'old', parent: 'old', order: 'zz', assignee: 'old' };
    await updateItem(a, x, { ...stale, title: 'typed' });
    expect(await items()).toEqual([{ ...before, title: 'typed' }]);
    // Nothing left of it: nothing to do, and no error.
    await updateItem(a, x, stale);
    expect(await items()).toEqual([{ ...before, title: 'typed' }]);
  });

  it('a stale section opens no done task again', async () => {
    const { a, x, items } = await moved();
    await completeItem(a, x);
    await changeItem(a, x, { section: 'old', title: 'typed' });
    expect(await items()).toMatchObject([{ title: 'typed', completedAt: expect.any(String) }]);
  });

  it('moves it on from where it is now, with its subtasks', async () => {
    const { a, b } = await two(new FakeServer());
    const [from, to, other] = await Promise.all(
      ['a0', 'a1', 'a2'].map((order) => createList(a, { name: order, order })),
    );
    const x = await createItem(a, from!, { title: 'x', order: 'a0' });
    await createItem(a, from!, { title: 'sub', order: 'a0', parent: x });
    await a.sync();
    await b.sync();
    await moveTree(b, x, to!);
    await b.sync();
    await a.sync();
    const told: string[] = [];
    const copy = await moveTree(a, x, other!, null, (_, now) => void told.push(now));
    await a.sync();
    await b.sync();
    for (const e of [a, b]) {
      const items = (await e.storage.all()).filter((r) => r.payload?.type === 'item');
      expect(items.map((r) => r.id).sort()).toEqual([...told].sort());
      expect(items.every((r) => r.spaceId === other)).toBe(true);
      expect(items.find((r) => r.id === copy)?.payload?.fields).toMatchObject({ title: 'x' });
      expect(items.find((r) => r.id !== copy)?.payload?.fields).toMatchObject({
        title: 'sub',
        parent: copy,
      });
    }
  });

  it('moves it on when the other move comes while this one is under way', async () => {
    const { a, b } = await two(new FakeServer());
    const [from, to, other] = await Promise.all(
      ['a0', 'a1', 'a2'].map((order) => createList(a, { name: order, order })),
    );
    const x = await createItem(a, from!, { title: 'x', order: 'a0' });
    await createItem(a, from!, { title: 'sub', order: 'a0', parent: x });
    await a.sync();
    await b.sync();
    await moveTree(b, x, to!);
    await b.sync();
    // It has been found and its subtasks are asked for: the sync comes just then.
    const childrenOf = a.storage.childrenOf.bind(a.storage);
    const asked = vi.spyOn(a.storage, 'childrenOf').mockImplementationOnce(async (ids) => {
      await a.sync();
      return childrenOf(ids);
    });
    const copy = await moveTree(a, x, other!);
    expect(asked.mock.calls.length).toBeGreaterThan(1);
    await a.sync();
    await b.sync();
    for (const e of [a, b]) {
      const items = (await e.storage.all()).filter((r) => r.payload?.type === 'item');
      expect(items.map((r) => r.spaceId)).toEqual([other, other]);
      expect(items.find((r) => r.id !== copy)?.payload?.fields).toMatchObject({
        title: 'sub',
        parent: copy,
      });
    }
  });

  it('fails for one deleted for good while its move is under way', async () => {
    const { a, b } = await two(new FakeServer());
    const from = await createList(a, { name: 'From', order: 'a0' });
    const to = await createList(a, { name: 'To', order: 'a1' });
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await a.sync();
    await b.sync();
    await purgeItems(b, [x]);
    await b.sync();
    const childrenOf = a.storage.childrenOf.bind(a.storage);
    vi.spyOn(a.storage, 'childrenOf').mockImplementationOnce(async (ids) => {
      await a.sync();
      return childrenOf(ids);
    });
    await expect(moveTree(a, x, to)).rejects.toThrow(`No item ${x}`);
  });

  it('never goes under itself, when it and its parent have become one task', async () => {
    const { a, to } = await moved();
    const one = await createItem(a, to, { title: 'one', order: 'a0', formerIds: ['p', 'q'] });
    const other = await createList(a, { name: 'Other', order: 'a2' });
    const there = await moveTree(a, one, other);
    // In the list it's in, and back in another
    for (const list of [other, to]) {
      const back = await moveTree(a, there, list, 'p');
      const f = (await a.storage.get(back))?.payload;
      expect(f?.type === 'item' && (f.fields.parent ?? null)).toBeNull();
    }
  });

  it('goes back under its parent, which went back before it', async () => {
    const { a } = await two(new FakeServer());
    const from = await createList(a, { name: 'From', order: 'a0' });
    const to = await createList(a, { name: 'To', order: 'a1' });
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    const sub = await createItem(a, from, { title: 'sub', order: 'a0', parent: x });
    const subsub = await createItem(a, from, { title: 'subsub', order: 'a0', parent: sub });
    // Picked with x, but not sub: x takes both along, then subsub is where it goes already.
    const there = [await moveTree(a, x, to), await moveTree(a, subsub, to)];
    await moveTree(a, there[0]!, from);
    await moveTree(a, there[1]!, from, sub);
    const items = (await a.storage.all()).flatMap((r) =>
      r.payload?.type === 'item' ? [{ id: r.id, spaceId: r.spaceId, ...r.payload.fields }] : [],
    );
    const by = Object.fromEntries(items.map((i) => [i.title, i]));
    expect(items).toHaveLength(3);
    expect(items.every((i) => i.spaceId === from)).toBe(true);
    expect(by.sub!.parent).toBe(by.x!.id);
    expect(by.subsub!.parent).toBe(by.sub!.id);
  });

  it('stays, once, where it was moved to on both devices', async () => {
    const { a, x, to, items } = await moved();
    const before = await items();
    expect(await moveTree(a, x, to)).toBe(before[0]!.id);
    expect(await items()).toEqual(before);
  });

  it("still fails for one that's deleted for good", async () => {
    const { a, x, items } = await moved();
    await purgeItems(a, [(await items())[0]!.id]);
    await expect(completeItem(a, x)).rejects.toThrow(/No item/);
    await expect(moveTree(a, x, await createList(a, { name: 'L', order: 'a2' }))).rejects.toThrow(
      /No item/,
    );
  });
});

describe('a task whose device never heard that it had arrived', () => {
  // `lost`: the description a push before had that never got there; `sent`: the one it went up
  // with; then what each side made of it (undefined: nothing).
  it.each([
    { sent: undefined, there: 'bread', here: 'milk', both: 'bread\nmilk' },
    { sent: 'eggs', there: 'eggs\nbread', here: 'milk\neggs', both: 'milk\neggs\nbread' },
    { sent: 'mil', there: undefined, here: 'milk', both: 'milk' },
    { sent: 'milk\neggs', there: undefined, here: 'milk', both: 'milk' },
    { sent: 'milk\neggs', there: 'milk', here: undefined, both: 'milk' },
    { sent: 'milk\neggs', there: '', here: undefined, both: '' },
    { sent: 'milk\neggs', there: 'oat milk\neggs', here: undefined, both: 'oat milk\neggs' },
    { lost: 'mil', sent: 'milk', there: undefined, here: 'milky', both: 'milky' },
    // Two pushes without an answer: which of them got there isn't known, so there's no version both
    // sides surely started from, and the lines of both stay (one taken out there comes back).
    { lost: 'mil', sent: 'milk', there: 'oat milk', here: undefined, both: 'milk\noat milk' },
    { lost: 'mil', sent: 'milk\neggs', there: 'milk', here: undefined, both: 'milk\neggs' },
    {
      lost: 'milk\neggs',
      sent: 'milk',
      there: 'milk\neggs',
      here: undefined,
      both: 'milk\neggs',
    },
  ] as { lost?: string; sent?: string; there?: string; here?: string; both: string }[])(
    'lost $lost, sent $sent, moved with $there, here $here: $both on both',
    async ({ lost, sent, there, here, both }) => {
      const server = new FakeServer();
      const transport = server.transport();
      let [cut, offline] = [false, false];
      const { a, b } = await two(server, undefined, {
        ...transport,
        push: async (request) => {
          if (offline) throw new Error('offline');
          const answer = await transport.push(request);
          if (cut) throw new Error('cut off');
          return answer;
        },
      });
      const from = await createList(a, { name: 'From', order: 'a0' });
      const to = await createList(a, { name: 'To', order: 'a1' });
      await a.sync();
      const x = await createItem(a, from, { title: 'x', order: 'a0', body: lost ?? sent });
      if (lost !== undefined) {
        offline = true;
        await a.sync().catch(() => {});
        offline = false;
        await updateItem(a, x, { body: sent });
      }
      // It gets there, its answer doesn't.
      cut = true;
      await a.sync().catch(() => {});
      cut = false;
      expect((await a.storage.get(x))?.synced ?? null).toBeNull();
      await b.sync();
      const moved = await moveTree(b, x, to);
      if (there !== undefined) await updateItem(b, moved, { body: there });
      await b.sync();
      if (here !== undefined) await updateItem(a, x, { body: here });
      await a.sync();
      await b.sync();
      for (const e of [a, b])
        expect((await e.storage.get(moved))?.payload?.fields.body ?? '').toBe(both);
      // That's the end of it: more syncs change nothing, no line comes twice.
      const copies = () => Promise.all([a, b].map((e) => e.storage.get(moved)));
      const settled = await copies();
      for (const e of [a, b, a, b]) await e.sync();
      expect(await copies()).toEqual(settled);
    },
  );
});

describe("whose task it is, when a list's task claims to have been this one", () => {
  async function claimed(role: 'editor' | 'viewer') {
    const { a, to } = await moved();
    const mine = await createList(a, { name: 'Mine', order: 'a2' });
    const claim = (list: string) =>
      createItem(a, list, { title: 'x', order: 'a0', formerIds: ['gone'] });
    const theirs = await Promise.all([1, 2, 3, 4, 5].map(() => claim(to)));
    // As the server says it of a list somebody else is in too (where a viewer writes nothing any
    // more).
    const spaces = JSON.parse((await a.storage.getMeta('spaces'))!) as { id: string }[];
    const shared = spaces.map((s) => (s.id === to ? { ...s, role, members: 2 } : s));
    await a.storage.setMeta('spaces', JSON.stringify(shared));
    const body = async (id: string) =>
      ((await a.storage.get(id))!.payload!.fields as { body?: string }).body;
    return { a, mine, claim, theirs, body };
  }

  it('one in a list only this user is in comes before those of a shared list', async () => {
    const { a, mine, claim, theirs, body } = await claimed('editor');
    const own = await claim(mine);
    await updateItem(a, 'gone', { body: 'private' });
    expect(await body(own)).toBe('private');
    for (const id of theirs) expect(await body(id)).not.toBe('private');
  });

  it('one in a list only this user is in comes before one in the list it came from', async () => {
    const { a, mine, claim, theirs, body } = await claimed('editor');
    const own = await claim(mine);
    // It was in the shared list, and is a record this user purged there.
    const { spaceId } = (await a.storage.get(theirs[0]!))!;
    const old = await createItem(a, spaceId, { title: 'x', order: 'a0' });
    await updateItem(a, own, { formerIds: [old] } as never);
    await updateItem(a, theirs[0]!, { formerIds: [old] } as never);
    await purgeItems(a, [old]);
    await updateItem(a, old, { body: 'private' });
    expect(await body(own)).toBe('private');
    expect(await body(theirs[0]!)).not.toBe('private');
  });

  it("nothing stands in for a task that's there but can't be read yet", async () => {
    const { a, claim, mine, body } = await claimed('editor');
    const own = await claim(mine);
    const task = (await a.storage.get(own))!;
    await a.storage.modify(['gone'], () => ({ ...task, id: 'gone', payload: null }));
    await expect(updateItem(a, 'gone', { body: 'private' })).rejects.toThrow(/No item/);
    await expect(completeItem(a, 'gone')).rejects.toThrow(/No item/);
    expect(await body(own)).not.toBe('private');
  });

  it("never one the user can't write", async () => {
    const { a } = await claimed('viewer');
    await expect(updateItem(a, 'gone', { body: 'private' })).rejects.toThrow(/No item/);
  });

  it('trashes its subtasks along with it', async () => {
    const server = new FakeServer();
    const { a, b } = await two(server);
    const [from, to] = [
      await createList(a, { name: 'From', order: 'a0' }),
      await createList(a, { name: 'To', order: 'a1' }),
    ];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await createItem(a, from, { title: 'k', order: 'a0', parent: x });
    await a.sync();
    await b.sync();
    await moveTree(b, x, to);
    await b.sync();
    await a.sync();
    const ids = await trashTree(a, x);
    const items = (await a.storage.all()).filter((r) => r.payload?.type === 'item');
    expect(items.map((r) => r.id).sort()).toEqual([...ids].sort());
    expect(items).toHaveLength(2);
    for (const r of items)
      expect(r.payload!.fields).toMatchObject({ deletedAt: expect.any(String) });
  });

  it('means the one that is not in the trash, of two', async () => {
    const { a, to, items } = await moved();
    const ids = [
      await createItem(a, to, { title: '1', order: 'a1', formerIds: ['gone'] } as never),
      await createItem(a, to, { title: '2', order: 'a2', formerIds: ['gone'] } as never),
    ];
    for (const trashed of ids) {
      await updateItem(a, trashed, { deletedAt: new Date().toISOString() });
      await updateItem(a, 'gone', { priority: 2 });
      const all = await items();
      expect(all.find((i) => i.id === trashed)).not.toMatchObject({ priority: 2 });
      await updateItem(a, trashed, { deletedAt: null });
      for (const id of ids) await updateItem(a, id, { priority: 0 });
    }
  });

  it('keeps what is asked under both its IDs at once', async () => {
    const { a, x, items } = await moved();
    const [{ id }] = (await items()) as [{ id: string }];
    await updateItems(a, [
      { id: x, changes: { title: 'typed', priority: 1 } },
      { id, changes: { priority: 3 } },
    ]);
    expect(await items()).toMatchObject([{ id, title: 'typed', priority: 3 }]);
  });

  it('has the file that went up while it was moved, stored for its new list', async () => {
    const stored = new Map<string, { item: string; data: Uint8Array }>();
    const files: FileTransport = {
      async put(space, id, item, data) {
        stored.set(`${space}/${id}`, { item, data });
        await b.sync();
        await moveTree(b, x, to);
        await b.sync();
        await a.sync();
      },
      get: async (space, id) => stored.get(`${space}/${id}`)!.data,
      delete: async (space, id) => void stored.delete(`${space}/${id}`),
      copy: async (from, { space, item, id }) =>
        void stored.set(`${space}/${id ?? from.id}`, {
          item,
          data: stored.get(`${from.space}/${from.id}`)!.data,
        }),
    };
    const { a, b } = await two(new FakeServer(), files);
    const from = await createList(a, { name: 'From', order: 'a0' });
    const to = await createList(a, { name: 'To', order: 'a1' });
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await a.sync();
    const data = new TextEncoder().encode('scan');
    const id = await addAttachment(a, x, { name: 'scan.txt', type: '', data });
    const [ref] = attachmentRefs(await a.storage.all());
    expect(ref).toMatchObject({ id, space: to });
    expect(stored.get(`${to}/${id}`)).toMatchObject({ item: ref!.item });
    expect(ref!.item).not.toBe(x);
    const { attachments } = (await a.storage.get(ref!.item))!.payload!.fields as unknown as {
      attachments: Record<string, { fields: { key: string } }>;
    };
    expect(await readAttachment(a, to, id, attachments[id]!.fields.key)).toEqual(data);
  });
});

describe('a description typed over an older one', () => {
  /** A task `was` on both; b's text is stored on a, whose screen still shows `was` */
  async function changedElsewhere(was: string, theirs: string) {
    const { a, b } = await two(new FakeServer());
    const list = await createList(a, { name: 'Shared', order: 'a0' });
    const id = await createItem(a, list, { title: 'x', order: 'a0', body: was });
    await a.sync();
    await b.sync();
    await updateItem(b, id, { body: theirs });
    await b.sync();
    await a.sync();
    const body = async (e: SyncEngine) => {
      const p = (await e.storage.get(id))?.payload;
      return p?.type === 'item' ? p.fields.body : undefined;
    };
    return { a, b, id, body };
  }

  it('keeps the lines another device wrote meanwhile, on every device', async () => {
    const { a, b, id, body } = await changedElsewhere('milk', 'milk\n\neggs');
    await updateItem(a, id, { body: 'bread\n\nmilk', title: 'y' }, 'milk');
    await a.sync();
    await b.sync();
    expect([await body(a), await body(b)]).toEqual(Array(2).fill('bread\n\nmilk\n\neggs'));
    expect((await b.storage.get(id))?.payload).toMatchObject({ fields: { title: 'y' } });
  });

  it('keeps them in a list’s description too, and changes nothing else of the list', async () => {
    const { a, b } = await two(new FakeServer());
    const id = await createList(a, { name: 'Shared', order: 'a0', description: 'milk' });
    await a.sync();
    await b.sync();
    await updateList(b, id, { description: 'milk\neggs', name: 'Ours' });
    await b.sync();
    await a.sync();
    await updateList(a, id, { description: 'oat milk' }, 'milk');
    await updateList(a, id, { description: 'oat milk!' }, 'oat milk');
    await a.sync();
    await b.sync();
    for (const e of [a, b])
      expect((await e.storage.get(id))?.payload).toMatchObject({
        fields: { name: 'Ours', description: 'oat milk!\neggs' },
      });
    await updateList(a, id, { description: 'nothing' });
    expect((await a.storage.get(id))?.payload).toMatchObject({
      fields: { description: 'nothing' },
    });
  });

  it('takes out what was deleted here, and only that', async () => {
    const { a, id, body } = await changedElsewhere(
      'milk\n\neggs\n\ntea',
      'milk\n\neggs\n\ntea\n\nham',
    );
    await updateItem(a, id, { body: 'eggs\n\ntea' }, 'milk\n\neggs\n\ntea');
    expect(await body(a)).toBe('eggs\n\ntea\n\nham');
  });

  it('is as typed over what is stored, and without saying what it was typed over', async () => {
    const { a, id, body } = await changedElsewhere('milk', 'tea');
    await updateItem(a, id, { body: 'tea\n\nham' }, 'tea');
    expect(await body(a)).toBe('tea\n\nham');
    await updateItem(a, id, { body: 'nothing' });
    expect(await body(a)).toBe('nothing');
  });

  it('has a line both sides changed once, however long the typing goes on', async () => {
    const { a, b, id, body } = await changedElsewhere('milk', 'oat milk\n\neggs');
    let was = 'milk';
    for (const text of ['milk 2', 'milk 2 l', 'milk 2 li', 'milk 2 litres']) {
      await updateItem(a, id, { body: text }, was);
      // (The same save once more: its answer was lost.)
      await updateItem(a, id, { body: text }, was);
      expect(await body(a)).toBe(`oat milk\n\neggs\n${text}`);
      was = text;
      await a.sync();
    }
    await b.sync();
    expect(await body(b)).toBe('oat milk\n\neggs\nmilk 2 litres');
    // The screen shows it all now, and typing goes on from there.
    await updateItem(
      a,
      id,
      { body: 'oat milk\n\neggs\nmilk 2 litres!' },
      'oat milk\n\neggs\nmilk 2 litres',
    );
    expect(await body(a)).toBe('oat milk\n\neggs\nmilk 2 litres!');
  });

  it('has every line once when both write on, below each other or in one place', async () => {
    for (const [was, sep] of [
      ['milk', '\n\n'],
      ['- milk', '\n- '],
    ] as const) {
      const { a, b, id, body } = await changedElsewhere(was, was);
      // Neither screen shows what the other wrote, while they type.
      let [shownA, shownB] = [was, was];
      const words = ['b', 'br', 'bread', 'bread r', 'bread rolls'];
      for (const word of words) {
        const [nextA, nextB] = [`${was}${sep}${word}`, `${was}${sep}my ${word}`];
        await updateItem(a, id, { body: nextA }, shownA);
        await a.sync();
        await b.sync();
        await updateItem(b, id, { body: nextB }, shownB);
        await b.sync();
        await a.sync();
        [shownA, shownB] = [nextA, nextB];
      }
      const lines = (await body(a))!.split(sep).sort();
      expect(lines).toEqual([was, 'bread rolls', 'my bread rolls'].sort());
      expect(await body(b)).toBe(await body(a));
    }
  });

  it('leaves what somebody else put back or took out while it is typed', async () => {
    const { a, b, id, body } = await changedElsewhere('milk', 'milk\n\neggs');
    await updateItem(a, id, { body: 'milk\n\ntea' }, 'milk');
    await a.sync();
    await b.sync();
    // The text from before the tea.
    await updateItem(b, id, { body: 'milk\n\neggs' });
    await b.sync();
    await a.sync();
    await updateItem(a, id, { body: 'oat milk\n\ntea' }, 'milk\n\ntea');
    expect(await body(a)).toBe('oat milk\n\neggs');
  });

  it('does not bring back a line deleted elsewhere after it was typed', async () => {
    const { a, b, id, body } = await changedElsewhere('milk', 'milk');
    await updateItem(a, id, { body: 'milk\n\neggs' }, 'milk');
    await updateItem(a, id, { body: 'milk\n\neggs\n\ntea' }, 'milk\n\neggs');
    await a.sync();
    await b.sync();
    await updateItem(b, id, { body: 'eggs\n\ntea' });
    await b.sync();
    await a.sync();
    await updateItem(a, id, { body: 'milk\n\neggs\n\ntea\n\nham' }, 'milk\n\neggs\n\ntea');
    expect(await body(a)).toBe('eggs\n\ntea\n\nham');
  });

  it('keeps what came in when a save fails and a shorter text follows', async () => {
    const { a, id, body } = await changedElsewhere('milk', 'milk\n\neggs');
    const long = 'bread '.repeat(400_000);
    await expect(updateItem(a, id, { body: `${long}\n\nmilk` }, 'milk')).rejects.toThrow();
    await updateItem(a, id, { body: 'bread\n\nmilk' }, `${long}\n\nmilk`);
    expect(await body(a)).toBe('bread\n\nmilk\n\neggs');
  });

  it('keeps what a failed save had when something came in after it', async () => {
    const { a, b, id, body } = await changedElsewhere('milk', 'milk');
    const write = vi.spyOn(a.storage, 'modify').mockRejectedValue(new Error('disk'));
    await expect(updateItem(a, id, { body: 'milk\n\ntea' }, 'milk')).rejects.toThrow();
    write.mockRestore();
    // Another task is typed in meanwhile.
    const list = (await a.storage.get(id))!.spaceId;
    const other = await createItem(a, list, { title: 'z', order: 'a1' });
    await updateItem(a, other, { body: 'z' }, '');
    await updateItem(b, id, { body: 'eggs\n\nmilk' });
    await b.sync();
    await a.sync();
    await updateItem(a, id, { body: 'milk\n\ntea\n\njam' }, 'milk\n\ntea');
    expect(await body(a)).toBe('eggs\n\nmilk\n\ntea\n\njam');
  });

  it('does not bring back what was deleted when a change spans several lines', async () => {
    for (const [came, was, text, now] of [
      ['a', 'a\nb\nc', 'a\nb\nc2', 'a\nc2'],
      ['a\nB\nC', 'a\nb\nc', 'a\nb\nc2', 'a\nB\nC\nc2'],
      ['a\n\nT\n\nm', 'a\n\nm', 'a', 'a\n\nT'],
      ['a\n\nT\n\nm', 'a\n\nm', 'am', 'am\n\nT'],
      ['', 'milk', 'milk 2', 'milk 2'],
      ['oat milk', 'milk', '', 'oat milk'],
    ] as const) {
      const { a, id, body } = await changedElsewhere(was, came);
      await updateItem(a, id, { body: text }, was);
      expect(await body(a)).toBe(now);
    }
  });

  it('goes to the task another device has moved meanwhile, with what it wrote there', async () => {
    const { a, b } = await two(new FakeServer());
    const from = await createList(a, { name: 'From', order: 'a0' });
    const to = await createList(a, { name: 'To', order: 'a1' });
    const x = await createItem(a, from, { title: 'x', order: 'a0', body: 'milk' });
    await a.sync();
    await b.sync();
    const there = await moveTree(b, x, to);
    await updateItem(b, there, { body: 'milk\n\neggs' });
    await b.sync();
    await a.sync();
    await updateItem(a, x, { body: 'bread\n\nmilk' }, 'milk');
    expect((await a.storage.get(there))?.payload).toMatchObject({
      fields: { body: 'bread\n\nmilk\n\neggs' },
    });
  });
});

/** Storage that lets a sync run at the very moment a write of `at` starts */
class Between extends MemoryStorage {
  at: string | null = null;
  /** Runs right after the next look at this record instead. */
  looked: string | null = null;
  run: () => Promise<unknown> = async () => undefined;
  override async get(id: string) {
    const record = await super.get(id);
    if (this.looked === id) {
      this.looked = null;
      await this.run();
    }
    return record;
  }
  override async modify(...args: Parameters<MemoryStorage['modify']>) {
    if (this.at !== null && args[0].includes(this.at)) {
      this.at = null;
      await this.run();
    }
    return super.modify(...args);
  }
}

// The details show the task where it went as soon as that's stored, a moment before the old record
// is dropped; what was typed is written right then (the checklist's new line, as its field goes).
describe('an edit whose task goes between its look at it and its write', () => {
  /** `before`: what the other device does to the task before it moves it */
  async function going(
    values: Partial<Parameters<typeof createItem>[2]> = {},
    before: (b: SyncEngine, x: string) => Promise<unknown> = async () => undefined,
    files?: FileTransport,
  ) {
    const server = new FakeServer();
    const masterKey = await generateKey();
    const storage = new Between();
    const device = (storage: MemoryStorage) =>
      SyncEngine.create({
        storage,
        transport: { ...server.transport(), ...(files && { files }) },
        userId: FAKE_USER_ID,
        masterKey,
        historyHoldMs: 0,
      });
    const [a, b] = [await device(storage), await device(new MemoryStorage())];
    const from = await createList(a, { name: 'From', order: 'a0' });
    const to = await createList(a, { name: 'To', order: 'a1' });
    const x = await createItem(a, from, { title: 'x', order: 'a0', ...values });
    await a.sync();
    await b.sync();
    await before(b, x);
    await moveTree(b, x, to);
    await b.sync();
    storage.at = x;
    storage.run = () => a.sync();
    const items = async () =>
      (await a.storage.all()).flatMap((r) =>
        r.payload?.type === 'item' ? [{ id: r.id, spaceId: r.spaceId, ...r.payload.fields }] : [],
      );
    return { a, x, to, items, storage };
  }

  const daily = {
    start: { date: '2026-01-01', time: null },
    repeat: { freq: 'daily', interval: 1 },
  } as const;

  const noon = new Date('2026-01-01T12:00:00Z');

  it('adds a checklist line where the task is now', async () => {
    const { a, x, to, items, storage } = await going({ checklistMode: true });
    expect(await changeChecklist(a, x, { op: 'add', text: 'milk', line: 'm1' })).toBe('m1');
    expect(storage.at).toBeNull();
    expect(await items()).toMatchObject([
      { spaceId: to, checklist: { m1: { fields: { text: 'milk' } } } },
    ]);
  });

  it('keeps what was typed, alone and among others', async () => {
    const { a, x, to, items, storage } = await going();
    const y = await createItem(a, to, { title: 'y', order: 'a1' });
    storage.at = x;
    await updateItems(a, [
      { id: x, changes: { title: 'typed', section: 'old' } },
      { id: y, changes: { priority: 2 } },
    ]);
    expect(storage.at).toBeNull();
    const all = await items();
    expect(all).toHaveLength(2);
    expect(all.find((i) => i.id === y)).toMatchObject({ priority: 2 });
    const there = all.find((i) => i.id !== y)!;
    expect(there).toMatchObject({ spaceId: to, title: 'typed' });
    expect(there.section ?? null).toBeNull();
  });

  it('ticks it', async () => {
    const { a, x, to, items, storage } = await going();
    await completeItem(a, x);
    expect(storage.at).toBeNull();
    expect(await items()).toMatchObject([{ spaceId: to, completedAt: expect.any(String) }]);
  });

  it('moves a repeating one on, once', async () => {
    const { a, x, items } = await going(daily);
    const copy = await completeItem(a, x, noon);
    const all = await items();
    expect(all).toHaveLength(2);
    expect(all.find((i) => i.id === copy)).toMatchObject({ start: { date: '2026-01-01' } });
    expect(all.find((i) => i.id !== copy)).toMatchObject({ start: { date: '2026-01-02' } });
  });

  it('ticks an occurrence once that the other device ticked before the move', async () => {
    const deadline = { date: '2026-01-03', time: null };
    let theirs: string | null = null;
    const { a, x, to, items, storage } = await going({ ...daily, deadline }, async (b, x) => {
      theirs = await completeItem(b, x, noon);
    });
    expect(await completeItem(a, x, noon)).toBe(theirs);
    expect(storage.at).toBeNull();
    const all = await items();
    expect(all).toHaveLength(2);
    expect(all.find((i) => i.id !== theirs)).toMatchObject({
      spaceId: to,
      start: { date: '2026-01-02' },
      deadline: { date: '2026-01-04' },
      occurrence: 1,
    });
  });

  it('skips an occurrence once that the other device skipped before the move', async () => {
    const { a, x, to, items, storage } = await going(daily, (b, x) => skipItem(b, x, noon));
    expect(await skipItem(a, x, noon)).toBe(true);
    expect(storage.at).toBeNull();
    expect(await items()).toMatchObject([
      { spaceId: to, start: { date: '2026-01-02' }, occurrence: 1 },
    ]);
  });

  it('opens no done task again for a section it no longer gets', async () => {
    const completedAt = '2026-01-01T12:00:00.000Z';
    const { a, x, to, items, storage } = await going({ completedAt });
    await changeItem(a, x, { section: 'old', title: 'typed' });
    expect(storage.at).toBeNull();
    expect(await items()).toMatchObject([{ spaceId: to, title: 'typed', completedAt }]);
  });

  it.each([
    ['at the write', (s: Between, x: string) => void (s.at = x)],
    ['at the look before it', (s: Between, x: string) => void (s.looked = x)],
  ])('takes a file along that was just attached: gone %s', async (_, goes) => {
    const stored = new Map<string, Uint8Array>();
    const files: FileTransport = {
      put: async (space, id, _, data) => {
        stored.set(`${space}/${id}`, data);
        goes(storage, x);
      },
      get: async (space, id) => stored.get(`${space}/${id}`)!,
      delete: async (space, id) => void stored.delete(`${space}/${id}`),
      copy: async (from, { space, id }) =>
        void stored.set(`${space}/${id ?? from.id}`, stored.get(`${from.space}/${from.id}`)!),
    };
    const { a, x, to, items, storage } = await going({}, undefined, files);
    storage.at = null;
    const data = new TextEncoder().encode('scan');
    const id = await addAttachment(a, x, { name: 'scan.txt', type: '', data });
    expect([storage.at, storage.looked]).toEqual([null, null]);
    expect(await items()).toMatchObject([{ spaceId: to, attachments: { [id]: {} } }]);
    expect(stored.get(`${to}/${id}`)).toBeDefined();
  });

  it('skips an occurrence', async () => {
    const { a, x, to, items, storage } = await going(daily);
    expect(await skipItem(a, x, noon)).toBe(true);
    expect(storage.at).toBeNull();
    expect(await items()).toMatchObject([{ spaceId: to, start: { date: '2026-01-02' } }]);
  });

  it('takes a completion back', async () => {
    const { a, x, to, items, storage } = await going(daily);
    const at = storage.at;
    storage.at = null;
    const before = (await a.storage.get(x))!.payload!.fields;
    const copy = await completeItem(a, x, noon);
    storage.at = at;
    await undoComplete(a, x, before as Parameters<typeof undoComplete>[2], copy!);
    expect(storage.at).toBeNull();
    const there = (await items()).filter((i) => i.id !== copy);
    expect(there).toMatchObject([{ spaceId: to, start: { date: '2026-01-01' } }]);
  });

  it('puts it in the trash', async () => {
    const { a, x, items, storage } = await going();
    await trashTree(a, x);
    expect(storage.at).toBeNull();
    expect(await items()).toMatchObject([{ deletedAt: expect.any(String) }]);
  });
});
