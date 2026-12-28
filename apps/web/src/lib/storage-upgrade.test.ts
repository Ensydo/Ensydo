// An app update opening a database an older release wrote (zrVb0iBW): each fixture in
// fixtures/upgrade/ is an IndexedDB written by that tag's own web storage, sealing and sync engine,
// with changes still waiting to be sent, what the tag read from it, and the server as it had last
// seen it (the README.md there says how they were made). Today's code must read exactly that, send
// what waits and lose nothing, also when the app is killed while it first works on the database.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import {
  commentTaskOf,
  isCold,
  MemoryStorage,
  parentOf,
  SyncEngine,
  type LocalRecord,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '@ensydo/test-support/fake-server';
import Dexie from 'dexie';
import { IDBObjectStore } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keyring } from './local-key';
import { sealed } from './sealed-store';
import { DexieStorage, EnsydoDb } from './storage';
import { countWaiting } from './waiting';

/** The releases whose databases are read. Add one with its fixture. */
const TAGS = ['v0.700.0', 'v0.719.0', 'v0.723.0', 'v0.725.1'];

/** The fixtures' throwaway master key */
const MASTER = new Uint8Array(32).fill(0x5c);
const CUTOFF = '2026-01-01T00:00:00.000Z';
/** A week after the fixtures were written: history held back is ripe */
const LATER = 1_765_600_000_000;

interface StoreDump {
  name: string;
  keyPath: string;
  autoIncrement: boolean;
  indexes: { name: string; keyPath: string | string[]; unique: boolean; multiEntry: boolean }[];
  rows: Record<string, unknown>[];
}
interface Read {
  records: LocalRecord[];
  hot: string[];
  meta: Record<string, string>;
  calendars: unknown[];
  drafts: unknown[];
  previews: unknown[];
  files: unknown[];
}
interface Fixture {
  database: { name: string; version: number; stores: StoreDump[] };
  read: Read;
  server: {
    seq: number;
    spaces: string[];
    fixed: string[];
    records: [string, Record<string, unknown>][];
  };
}

/** A dumped value back: bytes and Blobs from their tags */
function decode(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decode);
  if (v === null || typeof v !== 'object') return v;
  const o = v as Record<string, unknown>;
  if (typeof o.$u8 === 'string') {
    const bytes = new Uint8Array(Buffer.from(o.$u8, 'base64'));
    return typeof o.$blob === 'string' ? new Blob([bytes], { type: o.$blob }) : bytes;
  }
  return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, decode(x)]));
}

/** A value as the fixtures write it, to compare with what a fixture says */
async function encode(v: unknown): Promise<unknown> {
  if (v instanceof Uint8Array) return { $u8: Buffer.from(v).toString('base64') };
  if (v instanceof Blob)
    return { $blob: v.type, $u8: Buffer.from(await v.arrayBuffer()).toString('base64') };
  if (Array.isArray(v)) return Promise.all(v.map(encode));
  if (v === null || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = await encode(x);
  return out;
}

const load = (tag: string): Fixture =>
  JSON.parse(
    readFileSync(new URL(`fixtures/upgrade/${tag}.fixture.json`, import.meta.url), 'utf8'),
  );

const request = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, fail) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });

const open: EnsydoDb[] = [];

/** The tag's database as it left it: its stores, indexes, version and rows */
async function restore(f: Fixture) {
  const { name, version, stores } = f.database;
  const req = indexedDB.open(name, version);
  req.onupgradeneeded = () => {
    for (const s of stores) {
      const store = req.result.createObjectStore(s.name, {
        keyPath: s.keyPath,
        autoIncrement: s.autoIncrement,
      });
      for (const { name: index, keyPath, unique, multiEntry } of s.indexes)
        store.createIndex(index, keyPath, { unique, multiEntry });
    }
  };
  const db = await request(req);
  const tx = db.transaction(
    stores.map((s) => s.name),
    'readwrite',
  );
  const done = new Promise<void>((ok, fail) => {
    tx.oncomplete = () => ok();
    tx.onerror = () => fail(tx.error);
  });
  for (const s of stores) for (const row of s.rows) tx.objectStore(s.name).put(decode(row));
  await done;
  db.close();
}

/** Today's app on the database: a new connection, its key opened by the master key as at unlock */
async function start(f: Fixture) {
  const db = new EnsydoDb(f.database.name);
  open.push(db);
  const storage = new DexieStorage(db);
  await keyring(db).keepWith(MASTER);
  return { db, storage };
}

const closeAll = () => open.splice(0).forEach((db) => db.close());

afterEach(async () => {
  vi.restoreAllMocks();
  closeAll();
  await Dexie.delete(`ensydo-${FAKE_USER_ID}`);
});

const ids = (records: { id: string }[]) => records.map((r) => r.id).sort();
const byId = <T>(rows: T[]) => {
  const of = (r: T) =>
    String((r as { id?: string; key?: string }).id ?? (r as { key: string }).key);
  return [...rows].sort((a, b) => of(a).localeCompare(of(b)));
};

/** Every store's rows as they are */
async function rows(db: EnsydoDb) {
  const out: Record<string, unknown> = {};
  for (const table of db.tables) out[table.name] = await encode(await table.toArray());
  return out;
}

/** Today's code reads what the tag read, by every way of reading */
async function expectReads(tag: string, db: EnsydoDb, storage: DexieStorage, read: Read) {
  const want = read.records;
  expect(byId(await storage.all()), tag).toEqual(want);
  expect((await storage.hot(CUTOFF)).map((r) => r.id).sort(), `${tag}: hot`).toEqual(read.hot);
  const many = await storage.getMany(ids(want));
  expect(many, `${tag}: getMany`).toEqual(byId(want));
  expect(ids(await storage.dirty()), `${tag}: dirty`).toEqual(ids(want.filter((r) => r.dirty)));
  expect(ids(await storage.pending()), `${tag}: pending`).toEqual(
    ids(want.filter((r) => r.pending)),
  );
  const cold = want.filter((r) => isCold(r, CUTOFF));
  expect(cold.length, `${tag}: the fixture has no cold record`).toBeGreaterThan(0);
  expect(ids(await storage.cold(CUTOFF)), `${tag}: cold`).toEqual(ids(cold));
  expect(await storage.coldCount(CUTOFF), `${tag}: coldCount`).toBe(cold.length);
  const parents = [...new Set(want.flatMap((r) => parentOf(r) ?? commentTaskOf(r) ?? []))];
  expect(parents.length, `${tag}: no subtasks or comments`).toBeGreaterThan(0);
  expect(ids(await storage.childrenOf(parents)), `${tag}: childrenOf`).toEqual(
    ids(want.filter((r) => parents.includes(parentOf(r) ?? commentTaskOf(r) ?? ''))),
  );
  expect(ids(await storage.coldChildren(CUTOFF, parents)), `${tag}: coldChildren`).toEqual(
    ids(cold.filter((r) => parents.includes(parentOf(r) ?? ''))),
  );
  for (const space of new Set(want.map((r) => r.spaceId)))
    expect(ids(await storage.bySpace(space)), `${tag}: bySpace ${space}`).toEqual(
      ids(want.filter((r) => r.spaceId === space)),
    );
  expect(ids(await storage.listRecords()), `${tag}: listRecords`).toEqual(
    ids(want.filter((r) => r.payload?.type === 'list')),
  );
  await expectLocal(tag, db, storage, read);
}

/** What isn't a record: meta values, and what only this device has */
async function expectLocal(tag: string, db: EnsydoDb, storage: DexieStorage, read: Read) {
  const keys = ((await db.meta.toCollection().primaryKeys()) as string[]).sort();
  expect(keys, `${tag}: meta keys`).toEqual(Object.keys(read.meta).sort());
  for (const [k, v] of Object.entries(read.meta))
    expect(await storage.getMeta(k), `${tag}: meta ${k}`).toBe(v);
  const s = sealed(db);
  expect(await encode(byId(await s.calendars.toArray())), `${tag}: calendars`).toEqual(
    read.calendars,
  );
  expect(await encode(byId(await s.drafts.toArray())), `${tag}: drafts`).toEqual(read.drafts);
  expect(await encode(byId(await s.previews.toArray())), `${tag}: previews`).toEqual(read.previews);
  expect(await encode(byId(await db.files.toArray())), `${tag}: files`).toEqual(read.files);
  // The drawing not uploaded yet is still known to be waiting.
  expect(await countWaiting(db), `${tag}: waiting files`).toBe(1);
}

/** The tag's server, as it was after the last sync */
function serverOf(f: Fixture) {
  const server = new FakeServer();
  server.seq = f.server.seq;
  server.spaces = new Set(f.server.spaces);
  server.fixed = new Set(f.server.fixed);
  server.records = new Map(f.server.records.map(([k, v]) => [k, decode(v) as never]));
  return server;
}

async function sync(storage: DexieStorage, server: FakeServer) {
  let clock = LATER;
  const engine = await SyncEngine.create({
    storage,
    transport: server.transport(),
    userId: FAKE_USER_ID,
    masterKey: MASTER,
    clock: () => (clock += 1),
  });
  await engine.sync();
  return engine;
}

/**
 * The one thing today's engine adds by itself: the settings name the user's Inbox, one of the
 * lists marked as it. A payload without that, for the rest to be the same as it was.
 */
function withoutInbox(
  payload: LocalRecord['payload'] | undefined,
  was: LocalRecord['payload'],
  before: LocalRecord[],
) {
  if (payload?.type !== 'settings' || was?.type !== 'settings' || was.fields.inbox) return payload;
  const { inbox, ...fields } = payload.fields;
  if (!inbox) return payload;
  const list = before.find((r) => r.id === inbox && r.spaceId === inbox)?.payload;
  expect(list?.type === 'list' && list.fields.inbox).toBe(true);
  // Each field keeps its time: as `ts`, now that the record's own is the Inbox's.
  const { ts, ...rest } = payload;
  if (was.ts) return { ...payload, t: was.t, fields };
  expect(new Set(Object.values(ts ?? {}))).toEqual(new Set([was.t]));
  return { ...rest, t: was.t, fields };
}

/** After a sync: all of it on this device and, decrypted, on another one; nothing left to send */
async function expectSent(tag: string, f: Fixture, storage: DexieStorage, server: FakeServer) {
  const before = f.read.records;
  expect(ids(await storage.dirty()), `${tag}: still dirty`).toEqual([]);
  expect(JSON.parse((await storage.getMeta('purges')) ?? '[]'), `${tag}: purges`).toEqual([]);
  const doomed = [...server.records.values()].find((r) => r.id === 'doomed');
  expect(doomed?.ciphertext, `${tag}: the deletion for good never arrived`).toBeNull();

  const here = new Map((await storage.all()).map((r) => [r.id, r]));
  const elsewhere = new MemoryStorage();
  const other = await SyncEngine.create({
    storage: elsewhere,
    transport: server.transport(),
    userId: FAKE_USER_ID,
    masterKey: MASTER,
    clock: () => LATER + 1_000_000,
  });
  await other.sync();
  const there = new Map((await elsewhere.all()).map((r) => [r.id, r]));
  for (const r of before) {
    const what = `${tag}: ${r.payload!.type} ${r.id}`;
    const read = (from: Map<string, LocalRecord>) =>
      withoutInbox(from.get(r.id)?.payload, r.payload, before);
    expect(read(here), `${what} here`).toEqual(r.payload);
    expect(read(there), `${what} on another device`).toEqual(r.payload);
  }
}

/**
 * Lets the next `budget` writes through, then fails each one and aborts its transaction, as if
 * the app had died there. Counts the writes.
 */
function dieAfter(budget: number) {
  const writes = { count: 0 };
  for (const method of ['put', 'add', 'delete'] as const) {
    const real = IDBObjectStore.prototype[method] as (...args: unknown[]) => unknown;
    vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (
      this: InstanceType<typeof IDBObjectStore>,
      ...args: unknown[]
    ) {
      if (++writes.count > budget) {
        this.transaction.abort();
        throw new Error('killed');
      }
      return real.apply(this, args) as never;
    });
  }
  return writes;
}

/**
 * The database as an earlier start may have left it: sealing and tagging not finished, so some
 * records and meta values are still plain (from before sealing) and some sealed rows lack `h`
 * (from before version 13).
 */
async function halfSealed(f: Fixture) {
  const db = new Dexie(f.database.name);
  await db.open();
  const records = db.table('records');
  await db.table('meta').bulkDelete(['atRest', 'laterTagged']);
  const stored = (await records.toArray()) as Record<string, unknown>[];
  const read = new Map(f.read.records.map((r) => [r.id, r]));
  for (const [i, row] of byId(stored).entries()) {
    const id = row.id as string;
    if (i % 2 === 0) {
      const r = read.get(id)!;
      await records.put({ ...r, ...(r.dirty ? { d: 1 } : {}), ...(r.pending ? { p: 1 } : {}) });
    } else if (i % 3 === 0) {
      const { h: _, ...rest } = row;
      await records.put(rest);
    }
  }
  for (const key of ['appNote', 'purges', 'cursors'])
    await db.table('meta').put({ key, value: f.read.meta[key]! });
  db.close();
}

/** The reads of a half-sealed database once sealAll and tagLater are through */
const finished = (read: Read): Read => ({
  ...read,
  meta: { ...read.meta, atRest: '1', laterTagged: '1' },
});

describe.each(TAGS)('a database of %s', (tag) => {
  const f = load(tag);

  it('reads as the tag read it, and opening it writes nothing', async () => {
    const want = f.read;
    expect(want.records.some((r) => r.dirty)).toBe(true);
    expect(want.records.some((r) => !r.dirty)).toBe(true);
    expect(want.meta.purges).toContain('doomed');
    await restore(f);
    const first = await start(f);
    await expectReads(tag, first.db, first.storage, want);
    const stored = await rows(first.db);
    expect(stored).toEqual(Object.fromEntries(f.database.stores.map((s) => [s.name, s.rows])));
    closeAll();
    const second = await start(f);
    await expectReads(tag, second.db, second.storage, want);
    expect(await rows(second.db)).toEqual(stored);
  });

  it('sends what waited, readable elsewhere, and keeps the rest', async () => {
    await restore(f);
    const { db, storage } = await start(f);
    const server = serverOf(f);
    await sync(storage, server);
    const pushed = server.pushes.flatMap((p) => p.records);
    for (const r of f.read.records.filter((r) => r.dirty))
      expect(
        pushed.find((p) => p.id === r.id),
        `${tag}: ${r.payload!.type} ${r.id} never sent`,
      ).toMatchObject({ space_id: r.spaceId, key_id: r.keyId, base_seq: r.seq });
    await expectSent(tag, f, storage, server);
    await expectLocalAfterSync(tag, db, storage);
  });

  /** What only this device has stays through a sync */
  async function expectLocalAfterSync(name: string, db: EnsydoDb, storage: DexieStorage) {
    const s = sealed(db);
    expect(await encode(byId(await s.drafts.toArray())), name).toEqual(f.read.drafts);
    expect(await encode(byId(await s.calendars.toArray())), name).toEqual(f.read.calendars);
    expect(await encode(byId(await db.files.toArray())), name).toEqual(f.read.files);
    for (const k of ['appNote', 'lastBackup', 'idKey2', 'deviceId'])
      expect(await storage.getMeta(k), `${name}: ${k}`).toBe(f.read.meta[k]);
  }

  it('loses nothing when killed at any write of the first sync', async () => {
    await restore(f);
    const whole = await start(f);
    const counted = dieAfter(Infinity);
    await sync(whole.storage, serverOf(f));
    const total = counted.count;
    expect(total).toBeGreaterThan(10);
    for (let budget = 0; budget < total; budget++) {
      vi.restoreAllMocks();
      closeAll();
      await Dexie.delete(f.database.name);
      await restore(f);
      const server = serverOf(f);
      const dying = await start(f);
      dieAfter(budget);
      await sync(dying.storage, server).catch(() => {});
      vi.restoreAllMocks();
      closeAll();
      const again = await start(f);
      await sync(again.storage, server);
      await expectSent(`${tag}, killed after ${budget} writes`, f, again.storage, server);
    }
  }, 60_000);

  it('loses nothing when killed at any write of sealing and tagging', async () => {
    const upgrade = async (storage: DexieStorage) => {
      // As a start does (sync-loop's sealPlain)
      if (await storage.plainLeft()) await storage.sealAll();
      await storage.tagLater();
    };
    const want = finished(f.read);
    await restore(f);
    await halfSealed(f);
    const whole = await start(f);
    const counted = dieAfter(Infinity);
    await upgrade(whole.storage);
    const total = counted.count;
    vi.restoreAllMocks();
    expect(total).toBeGreaterThan(10);
    await expectReads(tag, whole.db, whole.storage, want);
    for (let budget = 0; budget < total; budget++) {
      closeAll();
      await Dexie.delete(f.database.name);
      await restore(f);
      await halfSealed(f);
      const dying = await start(f);
      dieAfter(budget);
      await upgrade(dying.storage).catch(() => {});
      vi.restoreAllMocks();
      closeAll();
      const again = await start(f);
      // Read as it is after the kill, before the upgrade is finished
      expect(byId(await again.storage.all()), `${tag}: after ${budget}`).toEqual(f.read.records);
      await upgrade(again.storage);
      await expectReads(`${tag}, killed after ${budget}`, again.db, again.storage, want);
    }
    const server = serverOf(f);
    const last = await start(f);
    await sync(last.storage, server);
    await expectSent(tag, f, last.storage, server);
  }, 60_000);
});
