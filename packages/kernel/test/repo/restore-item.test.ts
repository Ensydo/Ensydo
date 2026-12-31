// Y4PC6e3H: a task restored from a deleted list goes to the Inbox of whoever restores it, whatever
// the other devices do meanwhile and wherever the app is closed; the list stays deleted.
import { describe, expect, it, vi } from 'vitest';
import {
  addAttachment,
  createComment,
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  moveTree,
  purgeItems,
  restoreItem,
  SyncEngine,
  updateItem,
  updateList,
} from '@ensydo/kernel';
import type { FileTransport } from '../../src/types/sync/transport';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';

const GONE = '2026-12-15T09:00:00.000Z';

/** Files on a server, whose copying first runs `before` */
function fileServer(before: () => Promise<void>) {
  const stored = new Map<string, Uint8Array>();
  const files: FileTransport = {
    put: async (space, id, _, data) => void stored.set(`${space}/${id}`, data),
    get: async (space, id) => stored.get(`${space}/${id}`)!,
    delete: async (space, id) => void stored.delete(`${space}/${id}`),
    copy: async (from, { space, id }) => {
      await before();
      stored.set(`${space}/${id ?? from.id}`, stored.get(`${from.space}/${from.id}`)!);
    },
  };
  return files;
}

/**
 * Devices in sync, of which `a` has `storage`: a deleted list with the task "Pack", which is in the
 * trash too, its subtasks "Socks" and, in the trash, "Tie", and a comment.
 */
async function deletedList(
  o: { files?: FileTransport; storage?: MemoryStorage; synced?: boolean } = {},
) {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const device = (storage = new MemoryStorage()) =>
    SyncEngine.create({
      storage,
      transport: { ...server.transport(), ...(o.files && { files: o.files }) },
      userId: FAKE_USER_ID,
      masterKey,
      historyHoldMs: 0,
    });
  const [a, b] = [await device(o.storage), await device()];
  const inbox = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
  const list = await createList(a, { name: 'Trip', order: 'a1' });
  const task = await createItem(a, list, { title: 'Pack', order: 'a0' });
  await createItem(a, list, { title: 'Socks', order: 'a0', parent: task });
  await createItem(a, list, { title: 'Tie', order: 'a1', parent: task, deletedAt: GONE });
  await createComment(a, task, { body: 'The blue bag', author: FAKE_USER_ID });
  if (o.files) {
    await a.sync();
    const data = new TextEncoder().encode('list');
    await addAttachment(a, task, { name: 'list.txt', type: '', data });
  }
  await updateItem(a, task, { deletedAt: GONE });
  await updateList(a, list, { deletedAt: GONE });
  if (o.synced !== false) {
    await a.sync();
    await b.sync();
  }
  return { a, b, inbox, list, task, device };
}

/** The tasks here, by title: the list each is in and whether it's in the trash */
const items = async (d: SyncEngine) =>
  (await d.storage.all())
    .flatMap((r) =>
      r.payload?.type === 'item'
        ? [`${r.payload.fields.title} ${r.spaceId}${r.payload.fields.deletedAt ? ' trashed' : ''}`]
        : [],
    )
    .sort();
const whole = (list: string, pack = 'Pack') => [
  `${pack} ${list}`,
  `Socks ${list}`,
  `Tie ${list} trashed`,
];
const untouched = (list: string) => [
  `Pack ${list} trashed`,
  `Socks ${list}`,
  `Tie ${list} trashed`,
];

const deletedAtOf = async (d: SyncEngine, id: string) => {
  const p = (await d.storage.get(id))?.payload;
  return p?.type === 'list' || p?.type === 'item' ? (p.fields.deletedAt ?? null) : undefined;
};

const settle = async (...devices: SyncEngine[]) => {
  for (let i = 0; i < 3; i++) for (const d of devices) await d.sync();
};

describe('a task restored from a deleted list', () => {
  it('goes to the Inbox with all it has, on every device, and the list stays deleted', async () => {
    const { a, b, inbox, list, task } = await deletedList();
    const moved: string[] = [];
    const restored = await restoreItem(a, task, (from) => void moved.push(from));
    expect(restored).toEqual({ id: expect.any(String), inbox });
    expect(restored!.id).not.toBe(task);
    expect(moved[0]).toBe(task);
    expect(moved).toHaveLength(3);
    await settle(a, b);
    for (const d of [a, b]) {
      expect(await items(d)).toEqual(whole(inbox));
      expect(await deletedAtOf(d, list)).toBe(GONE);
      const all = await d.storage.all();
      const comments = all.flatMap((r) =>
        r.payload?.type === 'comment' ? [r.payload.fields] : [],
      );
      expect(comments).toMatchObject([{ item: restored!.id, body: 'The blue bag' }]);
      for (const r of all)
        if (r.payload?.type === 'item' && r.id !== restored!.id)
          expect(r.payload.fields.parent).toBe(restored!.id);
    }
  });

  it('comes back in place where its list is there, and only out of the trash', async () => {
    const { a, list, task } = await deletedList();
    await updateList(a, list, { deletedAt: null });
    expect(await restoreItem(a, task)).toEqual({ id: task, inbox: null });
    expect(await items(a)).toEqual(whole(list));
    // Not in the trash itself, it's only hidden with its list: that's restored, never the task.
    await updateList(a, list, { deletedAt: GONE });
    expect(await restoreItem(a, task)).toBeNull();
    expect(await items(a)).toEqual(whole(list));
  });

  it('a move still leaves the subtasks in the trash where they are', async () => {
    const { a, inbox, list, task } = await deletedList();
    await updateItem(a, task, { deletedAt: null });
    await moveTree(a, task, inbox);
    expect(await items(a)).toEqual([`Pack ${inbox}`, `Socks ${inbox}`, `Tie ${list} trashed`]);
  });

  it('is refused to a viewer of the list, with nothing written', async () => {
    const { a, list, task } = await deletedList();
    const spaces = JSON.parse((await a.storage.getMeta('spaces'))!) as { id: string }[];
    const viewed = spaces.map((s) => (s.id === list ? { ...s, role: 'viewer', members: 2 } : s));
    await a.storage.setMeta('spaces', JSON.stringify(viewed));
    const before = await a.storage.all();
    await expect(restoreItem(a, task)).rejects.toThrow('view-only');
    expect(await a.storage.all()).toEqual(before);
  });

  it('stays in the trash when its files cannot be copied, with nothing written', async () => {
    const files = fileServer(() => Promise.reject(new Error('offline')));
    const { a, task } = await deletedList({ files });
    const before = await a.storage.all();
    await expect(restoreItem(a, task)).rejects.toThrow('offline');
    expect(await a.storage.all()).toEqual(before);
  });
});

describe('a task restored from a deleted list while another device', () => {
  it.each(['before', 'after'] as const)('changes it, synced %s the restore is', async (when) => {
    const { a, b, inbox, task } = await deletedList();
    await updateItem(b, task, { title: 'Pack light' });
    await createComment(b, task, { body: 'And the hat', author: FAKE_USER_ID });
    if (when === 'before') await b.sync();
    const restored = await restoreItem(a, task);
    await settle(a, b);
    for (const d of [a, b]) {
      expect(await items(d)).toEqual(whole(inbox, 'Pack light'));
      const comments = (await d.storage.all()).flatMap((r) =>
        r.payload?.type === 'comment' ? [`${r.payload.fields.item} ${r.payload.fields.body}`] : [],
      );
      expect(comments.sort()).toEqual([
        `${restored!.id} And the hat`,
        `${restored!.id} The blue bag`,
      ]);
    }
  });

  it.each([
    ['deletes the list for good', 'before'],
    ['deletes the list for good', 'after'],
    ['empties the trash', 'before'],
    ['empties the trash', 'after'],
    ['restores the list', 'before'],
    ['restores the list', 'after'],
  ] as const)('%s, synced %s the restore is: it stays, once', async (what, when) => {
    const { a, b, inbox, list, task } = await deletedList();
    if (what === 'restores the list') await updateList(b, list, { deletedAt: null });
    else if (what === 'empties the trash') await purgeItems(b, [task]);
    else await b.deleteSpace(list);
    if (when === 'before') await b.sync();
    await restoreItem(a, task);
    await settle(a, b);
    // (Its subtasks weren't in that trash, so emptying it leaves them to the restore.)
    for (const d of [a, b]) {
      const here = await items(d);
      expect(here.filter((i) => i.startsWith('Pack'))).toEqual([`Pack ${inbox}`]);
      expect(here).toEqual(whole(inbox));
      const deletedAt = await deletedAtOf(d, list);
      if (what === 'restores the list') expect(deletedAt).toBeNull();
      if (what === 'empties the trash') expect(deletedAt).toBe(GONE);
    }
  });

  it.each(['a', 'b'] as const)('restores it too, %s syncing first: one task', async (first) => {
    const { a, b, inbox, task } = await deletedList();
    await restoreItem(a, task);
    await restoreItem(b, task);
    await settle(...(first === 'a' ? [a, b] : [b, a]));
    // Copies in the trash are never joined, so "Tie" may be there twice: in the trash, as it was.
    for (const d of [a, b]) {
      const here = await items(d);
      expect([...new Set(here)]).toEqual(whole(inbox));
      expect(here.filter((i) => !i.endsWith('trashed'))).toHaveLength(2);
    }
  });

  it.each([
    ['restores the list', 'as its files are copied'],
    ['restores it', 'as its files are copied'],
    ['restores the list', 'as it is written'],
  ] as const)('%s, heard of %s: looked at again', async (what, when) => {
    let meanwhile = async () => {};
    const files = fileServer(() => (when === 'as its files are copied' ? meanwhile() : wait()));
    const wait = () => Promise.resolve();
    const { a, b, inbox, list, task } = await deletedList({ files });
    let heard = 0;
    meanwhile = async () => {
      meanwhile = wait;
      heard++;
      if (what === 'restores the list') await updateList(b, list, { deletedAt: null });
      else await restoreItem(b, task);
      await b.sync();
      await a.sync();
    };
    if (when === 'as it is written') {
      // The Inbox is looked up once more after the copies are there.
      const get = a.storage.get.bind(a.storage);
      vi.spyOn(a.storage, 'get').mockImplementation(async (id) => {
        if (
          id === inbox &&
          (await a.storage.all()).some((r) => r.payload?.type === 'item' && r.spaceId === inbox)
        )
          await meanwhile();
        return get(id);
      });
    }
    const restored = await restoreItem(a, task);
    expect(heard).toBe(1);
    if (what === 'restores the list') expect(restored).toEqual({ id: task, inbox: null });
    else expect(restored).toBeNull();
    await settle(a, b);
    const there = what === 'restores the list' ? list : inbox;
    for (const d of [a, b]) expect(await items(d)).toEqual(whole(there));
  });

  it('restores it, heard of as this one looks at it: one task', async () => {
    // jJkcOMJ9: a sync took it away between two reads, and its second copy was joined into nothing.
    const { a, b, inbox, task } = await deletedList();
    await restoreItem(b, task);
    await b.sync();
    const get = a.storage.get.bind(a.storage);
    let syncing: Promise<unknown> | undefined;
    vi.spyOn(a.storage, 'get').mockImplementation(async (id) => {
      const found = await get(id);
      const copied = async () =>
        (await a.storage.all()).some((r) => r.payload?.type === 'item' && r.spaceId === inbox);
      if (id === task && !syncing && (await copied())) {
        syncing = a.sync();
        while (await get(task)) await Promise.resolve();
      }
      return found;
    });
    const moved: string[] = [];
    const restored = await restoreItem(a, task, (from) => void moved.push(from));
    expect(syncing).toBeDefined();
    await syncing;
    await settle(a, b);
    for (const d of [a, b])
      expect((await items(d)).filter((i) => i.startsWith('Pack'))).toEqual([`Pack ${inbox}`]);
    expect(restored).toEqual({ id: expect.any(String), inbox });
    expect(moved[0]).toBe(task);
  });

  it('adds a subtask to the trash as its files are copied: it goes along', async () => {
    let meanwhile = async () => {};
    const { a, b, inbox, list, task } = await deletedList({ files: fileServer(() => meanwhile()) });
    meanwhile = async () => {
      meanwhile = async () => {};
      await createItem(b, list, { title: 'Hat', order: 'a2', parent: task, deletedAt: GONE });
      await b.sync();
      await a.sync();
    };
    await restoreItem(a, task);
    // With the restore itself: a device without a server has no later sync to do it.
    expect(await items(a)).toEqual([`Hat ${inbox} trashed`, ...whole(inbox)]);
    await settle(a, b);
    for (const d of [a, b])
      expect(await items(d)).toEqual([`Hat ${inbox} trashed`, ...whole(inbox)]);
  });
});

/** Storage whose writes stop for good after `left` more: the app closed */
class Cut extends MemoryStorage {
  left = Infinity;
  private write<T>(done: () => Promise<T>): Promise<T> {
    return this.left-- > 0 ? done() : new Promise<T>(() => {});
  }
  override modify(...args: Parameters<MemoryStorage['modify']>) {
    return this.write(() => super.modify(...args));
  }
  override remove(...args: Parameters<MemoryStorage['remove']>) {
    return this.write(() => super.remove(...args));
  }
  override removeUnchanged(...args: Parameters<MemoryStorage['removeUnchanged']>) {
    return this.write(() => super.removeUnchanged(...args));
  }
  override setMeta(...args: Parameters<MemoryStorage['setMeta']>) {
    return this.write(() => super.setMeta(...args));
  }
  override updateMeta(...args: Parameters<MemoryStorage['updateMeta']>) {
    return this.write(() => super.updateMeta(...args));
  }
}

/** Whether the app was closed before `done` was, and can be opened again */
async function cutOff(storage: Cut, done: Promise<unknown>) {
  const closed = new Promise<true>((resolve) => {
    const look = () => (storage.left < 0 ? resolve(true) : setTimeout(look, 1));
    look();
  });
  const cut = await Promise.race([done.then(() => false), closed]);
  storage.left = Infinity;
  return cut;
}

describe('a restore the app is closed in the middle of', () => {
  it.each(['before the next start', 'as it was written'] as const)(
    'while another device restores the list and the task, heard of %s: one task',
    async (when) => {
      let cuts = 0;
      for (let writes = 0, cut = true; cut; writes++) {
        const storage = new Cut();
        const { a, b, inbox, list, task, device } = await deletedList({ storage });
        await updateList(b, list, { deletedAt: null });
        await updateItem(b, task, { deletedAt: null });
        if (when === 'before the next start') storage.left = writes;
        else {
          const get = storage.get.bind(storage);
          let heard = false;
          vi.spyOn(storage, 'get').mockImplementation(async (id) => {
            const copied = async () =>
              (await storage.all()).some((r) => r.payload?.type === 'item' && r.spaceId === inbox);
            if (id === inbox && !heard && (await copied())) {
              heard = true;
              await b.sync();
              await a.sync();
              storage.left = writes;
            }
            return get(id);
          });
        }
        cut = await cutOff(storage, restoreItem(a, task));
        vi.restoreAllMocks();
        await b.sync();

        const again = await device(storage);
        await settle(again, b);
        for (const d of [again, b]) {
          const packs = (await items(d)).filter((i) => i.startsWith('Pack'));
          expect(packs, `cut after ${writes} writes`).toHaveLength(1);
          expect(packs[0]).not.toMatch(/trashed$/);
        }
        if (cut) cuts++;
      }
      expect(cuts).toBeGreaterThan(1);
    },
  );

  it.each([true, false])('has happened or not, whole (synced: %s)', async (synced) => {
    const seen = new Set<string>();
    let cuts = 0;
    for (let writes = 0, cut = true; cut; writes++) {
      const storage = new Cut();
      const { a, b, inbox, list, task, device } = await deletedList({ storage, synced });
      storage.left = writes;
      cut = await cutOff(storage, restoreItem(a, task));

      const again = await device(storage);
      if (synced) await settle(again, b);
      const here = await items(again);
      const where = `cut after ${writes} writes`;
      expect([untouched(list), whole(inbox)], where).toContainEqual(here);
      if (!cut) expect(here).toEqual(whole(inbox));
      expect(await deletedAtOf(again, list), where).toBe(GONE);
      if (synced) expect(await items(b), where).toEqual(here);
      seen.add(here[0]!.endsWith('trashed') ? 'not begun' : 'done');
      if (cut) cuts++;
    }
    expect(cuts).toBeGreaterThan(3);
    expect(seen.size).toBe(2);
  });
});
