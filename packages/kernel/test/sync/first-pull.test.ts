import {
  createComment,
  createHabit,
  createItem,
  createList,
  deleteItem,
  deriveOldIdKey,
  encryptJson,
  generateKey,
  hashId,
  MemoryStorage,
  setCheckin,
  SyncEngine,
} from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';

/**
 * After its first pull a device looks once for records under earlier IDs, and for ones in the
 * trash the server hasn't marked. A new device noted those as they came: it doesn't read the
 * whole account for them again. What it ends with is the same as if it did.
 */
const userId = FAKE_USER_ID;

/** Counts the reads of everything, and of a whole list, once a list's records are stored (the
 * personal space, where the keys are, is small). */
class CountedStorage extends MemoryStorage {
  wholeReads = 0;
  /** Fails the write of this one, once */
  failOn: string | undefined;
  private async holdsLists() {
    return (await super.listRecords()).length > 0;
  }
  override async modify(...args: Parameters<MemoryStorage['modify']>) {
    if (this.failOn && args[0].includes(this.failOn)) {
      this.failOn = undefined;
      throw new Error('disk full');
    }
    return super.modify(...args);
  }
  override async all() {
    if (await this.holdsLists()) this.wholeReads++;
    return super.all();
  }
  /** Everything, uncounted. */
  everything() {
    return super.all();
  }
  override async bySpace(id: string) {
    if (id !== userId && (await this.holdsLists())) this.wholeReads++;
    return super.bySpace(id);
  }
}

/** An account as older apps left it: trash without marks, comments that come long before their
 * tasks, a key record and a habit's log under IDs of the generation before. */
async function account() {
  const masterKey = await generateKey();
  const server = new FakeServer(7);
  server.epoch = 'epoch-1';
  const engine = (storage: MemoryStorage, on = server) =>
    SyncEngine.create({
      storage,
      transport: on.transport(),
      userId,
      masterKey,
      historyHoldMs: 0,
    });
  const a = await engine(new MemoryStorage());
  const work = await createList(a, { name: 'Work', order: 'a0' });
  const seen = await createList(a, { name: 'Only seen', order: 'a1' });
  const old = await createList(a, { name: 'Its key under an old ID', order: 'a2' });
  await createItem(a, old, { title: 'Task', order: 'a0' });
  const trashed: string[] = [];
  const comments: string[] = [];
  for (const list of [work, seen])
    for (let n = 0; n < 6; n++) {
      const task = await createItem(a, list, { title: `Task ${n}`, order: 'a0' });
      const comment = await createComment(a, task, { body: 'hi', author: userId });
      comments.push(`${list}/${comment}`);
      if (n % 2) {
        await deleteItem(a, task);
        trashed.push(`${list}/${task}`, `${list}/${comment}`);
      }
    }
  const habit = await createHabit(a, { name: 'Run', startDate: '2026-12-01', order: 'a0' }, work);
  await setCheckin(a, habit, '2026-12-01', { count: 1 });
  await a.sync();
  expect(trashed.every((k) => server.records.get(k)?.trashed)).toBe(true);

  // No marks on half of the trash, one on a comment whose task isn't in it; every comment comes
  // before its task.
  trashed.forEach((k, i) => {
    if (i % 4 < 2) delete server.records.get(k)!.trashed;
  });
  server.records.get(comments[0]!)!.trashed = true;
  for (const [key, r] of server.records)
    if (!comments.includes(key)) server.records.set(key, { ...r, seq: r.seq + 1000 });
  server.seq += 1000;

  // The key record of one list under its ID of the generation before.
  const oldIdKey = await deriveOldIdKey(masterKey);
  let moved = 0;
  for (const r of await a.storage.bySpace(userId)) {
    const p = r.payload;
    if (p?.type !== 'key' || p.spaceId !== old) continue;
    const id = await hashId(oldIdKey, 'todo key record', `${p.spaceId}:${p.version}`, 0xe0, 0x1f);
    const cur = server.records.get(`${userId}/${r.id}`)!;
    server.records.delete(`${userId}/${r.id}`);
    server.fixed.delete(`${userId}/${r.id}`);
    const ciphertext = await encryptJson({ spaceId: userId, id, keyId: 'master' }, masterKey, p);
    server.records.set(`${userId}/${id}`, { ...cur, id, ciphertext });
    moved++;
  }
  expect(moved).toBe(1);
  server.roles.set(seen, 'viewer');

  /** The same server again, on its own from here on. */
  const copy = () => {
    const other = new FakeServer(7);
    other.epoch = server.epoch;
    other.seq = server.seq;
    other.spaces = new Set(server.spaces);
    other.roles = new Map(server.roles);
    other.fixed = new Set(server.fixed);
    other.records = new Map([...server.records].map(([k, r]) => [k, { ...r }]));
    return other;
  };
  return { copy, engine, masterKey, trashed, comments, work, seen };
}

const stored = async (storage: CountedStorage) =>
  (await storage.everything())
    .map((r) => ({ id: r.id, space: r.spaceId, key: r.keyId, dirty: r.dirty, payload: r.payload }))
    .sort((x, y) => (x.id < y.id ? -1 : 1));
const marks = (server: FakeServer) =>
  [...server.records].map(([k, r]) => [k, !!r.trashed, r.ciphertext === null]).sort();

describe("a new device's first pull", () => {
  it('ends as one that reads the whole account again, without reading it', async () => {
    const { copy, engine, trashed, comments, work } = await account();
    const [fast, slow] = [new CountedStorage(), new CountedStorage()];
    // A device that heard of the epoch before isn't new: it reads everything once.
    const [one, other] = [copy(), copy()];
    const reader = await engine(slow, other);
    await slow.setMeta('syncEpoch', 'epoch-1');
    await (await engine(fast, one)).sync();
    await reader.sync();
    expect(slow.wholeReads).toBeGreaterThan(fast.wholeReads);
    expect(await stored(fast)).toEqual(await stored(slow));
    expect(one.forgets.length).toBeGreaterThan(0);
    expect(one.forgets.flatMap((f) => f.records.map((r) => r.id))).toEqual(
      other.forgets.flatMap((f) => f.records.map((r) => r.id)),
    );
    // Every mark is right in the list it may write: also the one that said too much, which the
    // other device leaves.
    for (const k of trashed.filter((k) => k.startsWith(work)))
      expect(one.records.get(k)?.trashed).toBe(true);
    expect(other.records.get(comments[0]!)?.trashed).toBe(true);
    expect(one.records.get(comments[0]!)?.trashed).toBeUndefined();
    delete other.records.get(comments[0]!)!.trashed;
    expect(marks(one)).toEqual(marks(other));
  });

  it('reads nothing as a whole where no key moved, and nothing again later', async () => {
    const server = new FakeServer(7);
    server.epoch = 'epoch-1';
    const masterKey = await generateKey();
    const make = (storage: MemoryStorage) =>
      SyncEngine.create({
        storage,
        transport: server.transport(),
        userId,
        masterKey,
        historyHoldMs: 0,
      });
    const a = await make(new MemoryStorage());
    const list = await createList(a, { name: 'Work', order: 'a0' });
    for (let n = 0; n < 20; n++) await createItem(a, list, { title: `Task ${n}`, order: 'a0' });
    const habit = await createHabit(a, { name: 'Run', startDate: '2026-12-01', order: 'a0' }, list);
    await setCheckin(a, habit, '2026-12-01', { count: 1 });
    await a.sync();
    const from = server.pushes.length;
    const storage = new CountedStorage();
    const b = await make(storage);
    await b.sync();
    expect(storage.wholeReads).toBe(0);
    expect(await stored(storage)).toHaveLength((await a.storage.all()).length);
    expect(server.pushes.slice(from).flatMap((p) => p.records)).toEqual([]);
    await b.sync();
    expect(storage.wholeReads).toBe(0);
  });

  it('with a second tab pulling into the same storage, both read everything they must', async () => {
    const { copy, engine, masterKey, trashed, work } = await account();
    const server = copy();
    const storage = new CountedStorage();
    const transport = server.transport();
    let release = () => {};
    const waits = new Promise<void>((r) => (release = r));
    const [tab, other] = await Promise.all([
      SyncEngine.create({
        storage,
        // Its first page comes late: it started before the other tab stored anything.
        transport: {
          ...transport,
          pull: async (...args) => {
            const page = await transport.pull(...args);
            await waits;
            return page;
          },
        },
        userId,
        masterKey,
        historyHoldMs: 0,
      }),
      engine(storage, server),
    ]);
    const first = tab.sync();
    await new Promise((r) => setTimeout(r, 20));
    // The other one stores some pages, then it's closed.
    storage.failOn = trashed
      .filter((k) => k.startsWith(work))
      .at(-2)!
      .split('/')[1];
    await expect(other.sync()).rejects.toThrow('disk full');
    expect((await storage.everything()).length).toBeGreaterThan(0);
    release();
    await first;
    for (const k of trashed.filter((k) => k.startsWith(work)))
      expect(server.records.get(k)?.trashed).toBe(true);
  });

  it('that broke off is no first one any more: the next one reads everything once', async () => {
    const { copy, engine, trashed, work } = await account();
    const server = copy();
    const storage = new CountedStorage();
    const last = trashed.filter((k) => k.startsWith(work)).at(-2)!;
    storage.failOn = last.split('/')[1];
    await expect((await engine(storage, server)).sync()).rejects.toThrow('disk full');
    expect((await storage.all()).length).toBeGreaterThan(0);
    // The app was closed: what it noted is gone.
    const reads = storage.wholeReads;
    await (await engine(storage, server)).sync();
    expect(storage.wholeReads).toBeGreaterThan(reads);
    const whole = new CountedStorage();
    const reader = await engine(whole, copy());
    await whole.setMeta('syncEpoch', 'epoch-1');
    await reader.sync();
    expect(await stored(storage)).toEqual(await stored(whole));
    for (const k of trashed.filter((k) => k.startsWith(work)))
      expect(server.records.get(k)?.trashed).toBe(true);
  });
});
