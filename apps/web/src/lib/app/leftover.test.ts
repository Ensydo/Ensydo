import 'fake-indexeddb/auto';
import {
  createItem,
  createList,
  generateKey,
  LocalDecryptionError,
  SyncEngine,
} from '@ensydo/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryServer } from '../motion-lab/memory-server';
import { DexieStorage, EnsydoDb } from '../storage';
import { leftoverOf } from './leftover';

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

  it('may hold a draft', async () => {
    const { db } = await database({ lost: true });
    await db.table('drafts').put({ key: 'file:a:b', s: new Uint8Array(40) });
    expect(await leftoverOf(db)).toEqual({ unsent: true });
  });
});
