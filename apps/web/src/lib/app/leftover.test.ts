import 'fake-indexeddb/auto';
import {
  createItem,
  createList,
  generateKey,
  LocalDecryptionError,
  SyncEngine,
} from '@ensydo/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryServer } from '../motion-lab/memory-server';
import { keyring } from '../local-key';
import { DexieStorage, EnsydoDb } from '../storage';
import { dropLeftover, leftoverOf } from './leftover';

const userId = '00000000-0000-4000-8000-000000000001';
const open: EnsydoDb[] = [];
const opened = (name: string) => {
  const db = new EnsydoDb(name);
  open.push(db);
  return db;
};
afterEach(() => open.splice(0).forEach((db) => db.close()));

const engineOn = async (db: EnsydoDb, server: MemoryServer, masterKey: Uint8Array) =>
  SyncEngine.create({
    storage: new DexieStorage(db),
    transport: server.transport(),
    userId,
    masterKey,
  });

/** A database with a synced task, then without its local key (`lost`), opened anew */
async function database(o: { lost: boolean; before?: (s: DexieStorage) => Promise<void> }) {
  const name = `leftover-${Math.random()}`;
  const db = opened(name);
  const [server, mk] = [new MemoryServer(userId), await generateKey()];
  const engine = await engineOn(db, server, mk);
  const list = await createList(engine, { name: 'Work', order: 'a' });
  await createItem(engine, list, { title: 'Call', order: 'a' });
  await engine.historyWritten();
  await engine.sync();
  await db.records.toCollection().modify((r) => {
    r.dirty = false;
    delete (r as { d?: 1 }).d;
  });
  await o.before?.(new DexieStorage(db));
  if (o.lost) await db.meta.bulkDelete(['localKey', 'localKeyMk']);
  db.close();
  return { db: opened(name), server, mk };
}

describe('what an earlier login left behind', () => {
  it('is known by records that nothing opens any more', async () => {
    const { db, server, mk } = await database({ lost: true });
    // What the app's start runs into: it has to be this very error (App.start).
    await expect(engineOn(db, server, mk)).rejects.toBeInstanceOf(LocalDecryptionError);
    expect(await leftoverOf(db)).toEqual({ unsent: false });
  });

  it("isn't a database that opens", async () => {
    const { db } = await database({ lost: false });
    expect(await leftoverOf(db)).toBeNull();
  });

  it('may hold an unsynced edit', async () => {
    const { db } = await database({ lost: true });
    const id = (await db.records.toCollection().first())!.id;
    await db.records.update(id, { dirty: true });
    expect(await leftoverOf(db)).toEqual({ unsent: true });
  });

  it('may hold a deletion on its way, not an empty queue of them', async () => {
    const queue = (value: string) => (s: DexieStorage) => s.setMeta('purges', value);
    const empty = await database({ lost: true, before: queue('[]') });
    expect(await leftoverOf(empty.db)).toEqual({ unsent: false });
    const full = await database({ lost: true, before: queue('[{"id":"a"}]') });
    expect(await leftoverOf(full.db)).toEqual({ unsent: true });
  });

  it('may hold what was typed as the page went away', async () => {
    const { db } = await database({ lost: true });
    vi.stubGlobal('localStorage', { [`ensydo:typed:${db.name}:page`]: 'lk1:AAAA' });
    try {
      expect(await leftoverOf(db)).toEqual({ unsent: true });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('may hold a draft', async () => {
    const { db } = await database({ lost: true });
    await db.table('drafts').put({ key: 'file:a:b', s: new Uint8Array(40) });
    expect(await leftoverOf(db)).toEqual({ unsent: true });
  });
});

describe('deleting it', () => {
  const names = async () => (await indexedDB.databases()).map((d) => d.name);
  const run = (db: EnsydoDb, o: Partial<Parameters<typeof dropLeftover>[2]> = {}) => {
    const calls = {
      who: vi.fn(o.who ?? (async () => ({ id: userId }))),
      ask: vi.fn(o.ask ?? (async () => true)),
      before: vi.fn(o.before ?? (async () => {})),
    };
    return { calls, gone: dropLeftover(db, userId, calls) };
  };
  const dirty = async (db: EnsydoDb) =>
    db.records.update((await db.records.toCollection().first())!.id, { dirty: true });
  /** The database is as it was, row for row, on a connection of its own */
  async function stays(db: EnsydoDb, act: () => Promise<void>) {
    const rows = async (of: EnsydoDb) => [await of.records.toArray(), await of.meta.toArray()];
    await keyring(db).get(); // (the start made it a new key before it failed)
    const before = await rows(db);
    expect(before[0]!.length).toBeGreaterThan(0);
    await act();
    db.close();
    expect(await names()).toContain(db.name);
    expect(await rows(opened(db.name))).toEqual(before);
  }

  it('happens without a question when nothing can be lost', async () => {
    const { db } = await database({ lost: true });
    const { gone, calls } = run(db);
    expect(await gone).toBe(true);
    expect(calls.ask).not.toHaveBeenCalled();
    expect(calls.before).toHaveBeenCalledOnce();
    expect(await names()).not.toContain(db.name);
  });

  it('happens after a yes when it may hold changes', async () => {
    const { db } = await database({ lost: true });
    await dirty(db);
    const { gone, calls } = run(db);
    expect(await gone).toBe(true);
    expect(calls.ask).toHaveBeenCalledOnce();
    expect(await names()).not.toContain(db.name);
  });

  it("doesn't happen after a no", async () => {
    const { db } = await database({ lost: true });
    await dirty(db);
    await stays(db, async () => {
      const { gone, calls } = run(db, { ask: async () => false });
      expect(await gone).toBe(false);
      expect(calls.ask).toHaveBeenCalledOnce();
      expect(calls.before).not.toHaveBeenCalled();
    });
  });

  it.each([
    ["the server can't be reached", () => Promise.reject(new Error('offline'))],
    ['nobody is signed in any more', async () => null],
    ['another user is signed in', async () => ({ id: '00000000-0000-4000-8000-000000000002' })],
  ])("doesn't happen when %s", async (_, who) => {
    const { db } = await database({ lost: true });
    await stays(db, async () => {
      const { gone, calls } = run(db, { who });
      expect(await gone).toBe(false);
      expect(calls.before).not.toHaveBeenCalled();
    });
  });

  it("doesn't happen when a single record opens", async () => {
    const { db, server, mk } = await database({ lost: true });
    // Written with the key the database has now, beside those of the lost one.
    const readable = await database({ lost: false });
    const row = (await readable.db.records.toCollection().first())!;
    const key = await readable.db.meta.bulkGet(['localKey', 'localKeyMk']);
    await db.records.put(row);
    await db.meta.bulkPut(key.filter((k) => k !== undefined));
    await expect(engineOn(db, server, mk)).rejects.toThrow();
    await stays(db, async () => {
      const { gone, calls } = run(db);
      expect(await gone).toBe(false);
      expect(calls.who).not.toHaveBeenCalled();
    });
  });
});
