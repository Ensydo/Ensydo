import 'fake-indexeddb/auto';
import {
  coldCutoff,
  createItem,
  createList,
  fromBase64,
  generateKey,
  isCold,
  isLater,
  LocalCrypto,
  readHot,
  startKey,
  SyncEngine,
  toBase64,
  updateItem,
  type ItemPayload,
  type LocalRecord,
} from '@ensydo/kernel';
import { FakeServer, FAKE_USER_ID } from '@ensydo/test-support/fake-server';
import {
  checkColdCutoffDay,
  checkChildrenOf,
  checkColdReads,
  checkQuickAddReads,
  checkRemoveUnchanged,
} from '@ensydo/test-support/storage-cases';
import Dexie, { RangeSet } from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keyring, LocalKeyLockedError, useKeyVault, type KeyVault } from './local-key';
import {
  anyoneHere,
  DB_VERSION,
  dbName,
  deleteUserDbs,
  DexieStorage,
  EnsydoDb,
  keysOf,
  onHotRead,
  REOPEN_MS,
  slowRead,
  spacesIn,
  type HotRead,
} from './storage';

/** The ids of the records opened from here on, one by one or many at once; `each` for each. */
function openings(each: () => void = () => {}) {
  const opened: string[] = [];
  const { openRecord, openRows } = LocalCrypto.prototype;
  const one = vi.spyOn(LocalCrypto.prototype, 'openRecord').mockImplementation(function (
    this: LocalCrypto,
    k,
    row,
  ) {
    opened.push(row.id);
    each();
    return openRecord.call(this, k, row);
  });
  const many = vi.spyOn(LocalCrypto.prototype, 'openRows').mockImplementation(function (
    this: LocalCrypto,
    k,
    rows,
  ) {
    for (const row of rows) {
      opened.push(row.id);
      each();
    }
    return openRows.call(this, k, rows);
  });
  const stop = () => {
    one.mockRestore();
    many.mockRestore();
  };
  return { opened, stop };
}

describe('EnsydoDb', () => {
  it('is at DB_VERSION (the desktop app copies its data before another one)', () => {
    expect(new EnsydoDb('db-version').verno).toBe(DB_VERSION);
  });
});

describe('keysOf', () => {
  it('names the records a change event names, or null for a range', () => {
    expect(keysOf(new RangeSet().addKeys(['b', 'a', 'c']))?.sort()).toEqual(['a', 'b', 'c']);
    // As another tab's event arrives: a plain object.
    expect(keysOf(JSON.parse(JSON.stringify(new RangeSet().addKeys(['x', 'y']))))?.sort()).toEqual([
      'x',
      'y',
    ]);
    expect(keysOf(new RangeSet())).toEqual([]);
    expect(keysOf(new RangeSet('a', 'z'))).toBeNull();
  });
  it('says whether the stored spaces are in it', () => {
    const at = (part: RangeSet) => spacesIn({ 'idb://me/meta/': part }, 'me');
    expect(at(new RangeSet().addKeys(['cursors', 'spaces']))).toBe(true);
    expect(at(new RangeSet('a', 'z'))).toBe(true);
    expect(at(new RangeSet().addKeys(['cursors']))).toBe(false);
    expect(spacesIn({ 'idb://me/records/': new RangeSet().addKeys(['spaces']) }, 'me')).toBe(false);
    expect(spacesIn({ 'idb://other/meta/': new RangeSet().addKeys(['spaces']) }, 'me')).toBe(false);
  });
});

describe('DexieStorage', () => {
  it('keeps what was sent without an answer with its record, sealed, for the next start (Zyx6h8Tk)', async () => {
    const name = `sent-${Math.random()}`;
    const [record] = laterShaped(Date.now());
    const version = (body: string) =>
      ({ type: 'item', t: '1', fields: { body } }) as unknown as NonNullable<
        LocalRecord['payload']
      >;
    let db = new EnsydoDb(name);
    const sent = [{ push: 'p1', version: version('typed on the train') }];
    await new DexieStorage(db).modify([record!.id], () => ({ ...record!, sent }));
    expect(JSON.stringify(await db.table('records').toArray())).not.toContain('train');
    db.close();
    db = new EnsydoDb(name);
    const storage = new DexieStorage(db);
    expect((await storage.get(record!.id))?.sent).toEqual(sent);
    // Carried along by a change, gone when it's emptied: as a row without any.
    await storage.modify([record!.id], (cur) => ({ ...cur!, rev: cur!.rev + 1 }));
    expect((await storage.get(record!.id))?.sent).toEqual(sent);
    await storage.modify([record!.id], (cur) => ({ ...cur!, sent: [] }));
    expect(await storage.get(record!.id)).not.toHaveProperty('sent');
    db.close();
  });

  it('a line sent without an answer before the app closed is there once when it was typed on (Zyx6h8Tk)', async () => {
    const server = new FakeServer();
    const masterKey = await generateKey();
    const name = `typed-on-${Math.random()}`;
    const start = async (db: EnsydoDb, transport = server.transport()) =>
      SyncEngine.create({
        storage: new DexieStorage(db),
        transport,
        userId: FAKE_USER_ID,
        masterKey,
      });
    const transport = server.transport();
    const { push } = transport;
    let db = new EnsydoDb(name);
    const a = await start(db, transport);
    const list = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
    const id = await createItem(a, list, { title: 'x', order: 'a0', body: 'one' });
    await a.sync();
    await updateItem(a, id, { body: 'one\nso' });
    // The server takes it; the app is closed before it hears.
    transport.push = async (req) => {
      await push(req);
      throw new Error('closed');
    };
    await a.sync().catch(() => undefined);
    db.close();
    db = new EnsydoDb(name);
    const again = await start(db);
    const noted = (await again.storage.get(id))?.sent?.map((s) => s.version as ItemPayload);
    expect(noted?.map((v) => v.fields.body)).toEqual(['one\nso']);
    await updateItem(again, id, { body: 'one\nsoil' });
    await again.sync();
    const b = await start(new EnsydoDb(`${name}-b`));
    await b.sync();
    for (const e of [again, b]) {
      expect(((await e.storage.get(id))?.payload as ItemPayload).fields.body).toBe('one\nsoil');
    }
    expect(await again.storage.get(id)).not.toHaveProperty('sent');
  });
  it('reads cold records apart, by its indexes', async () => {
    const db = new EnsydoDb(`cold-${Math.random()}`);
    await checkColdReads(new DexieStorage(db));
    db.close();
  });
  it('splits the cutoff day by the exact time', async () => {
    const db = new EnsydoDb(`cutoff-${Math.random()}`);
    await checkColdCutoffDay(new DexieStorage(db));
    db.close();
  });
  it('reads only what quick add needs', async () => {
    const db = new EnsydoDb(`quick-${Math.random()}`);
    await checkQuickAddReads(new DexieStorage(db));
    db.close();
  });
  it("opens no list's cold tasks, comments or history for quick add (boJce3yp)", async () => {
    const db = new EnsydoDb(`quick-open-${Math.random()}`);
    const storage = new DexieStorage(db);
    const now = Date.now();
    // The list's own record too (a list's ID is its space's)
    const records = [...laterShaped(now), { ...laterShaped(now)[0]!, id: 'S' }];
    await storage.modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
    await storage.tagLater();
    const { opened, stop } = openings();
    const hot = (await storage.hotOf('S', coldCutoff(now))).map((r) => r.id).sort();
    expect(hot).toEqual(['L', 'S', 'open', 'openChild', 'recent']);
    expect(opened.sort()).toEqual(hot);
    opened.length = 0;
    expect((await storage.listRecords()).map((r) => r.id)).toEqual(['S']);
    expect(opened).toEqual(['S']);
    stop();
    db.close();
  });
  it('counts the time spent opening records, for the "data read" span (Ec2snmeh)', async () => {
    const db = new EnsydoDb(`open-ms-${Math.random()}`);
    const storage = new DexieStorage(db);
    const records = laterShaped(Date.now());
    await storage.modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
    let now = 0;
    // Opening a record takes 2 ms of the (faked) clock.
    const { stop } = openings(() => (now += 2));
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const before = storage.openMs;
    const got = await storage.getMany(records.map((r) => r.id));
    expect(storage.openMs - before).toBe(2 * got.filter(Boolean).length);
    expect(got.filter(Boolean).length).toBe(records.length);
    const all = await storage.all();
    expect(storage.openMs - before).toBe(2 * (records.length + all.length));
    stop();
    vi.restoreAllMocks();
    db.close();
  });
  it("reads what the daily clean-ups look at in steps, the page's turn between them (zQK6zDIE)", async () => {
    const db = new EnsydoDb(`clean-${Math.random()}`);
    const storage = new DexieStorage(db);
    const shape = laterShaped(Date.now())[0]!;
    const records = Array.from({ length: 1100 }, (_, i) => {
      const extra =
        i % 100 === 1
          ? { deletedAt: '2026-10-01T00:00:00.000Z' }
          : i % 100 === 2
            ? { attachments: { f: { t: '', fields: {} } } }
            : {};
      const p = shape.payload as { fields: object };
      const payload = { ...p, fields: { ...p.fields, ...extra } };
      return { ...shape, id: `r${String(i).padStart(5, '0')}`, payload } as LocalRecord;
    });
    await storage.modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
    let sinceTurn = 0;
    let most = 0;
    let now = 0;
    const { stop } = openings(() => {
      now += 1; // opening a record takes 1 ms of the (faked) clock
      most = Math.max(most, ++sinceTurn);
    });
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const got = await storage.trashedOrFiled(async () => void (sinceTurn = 0));
    stop();
    vi.restoreAllMocks();
    expect(got.map((r) => r.id)).toEqual(
      records.flatMap((r, i) => ([1, 2].includes(i % 100) ? [r.id] : [])),
    );
    expect(most).toBeLessThanOrEqual(50);
    db.close();
  });
  it('removes only unchanged records, in one transaction', async () => {
    const db = new EnsydoDb(`unchanged-${Math.random()}`);
    await checkRemoveUnchanged(new DexieStorage(db));
    db.close();
  });
  it('finds subtasks and comments by their task, by their tag', async () => {
    const db = new EnsydoDb(`children-${Math.random()}`);
    const storage = new DexieStorage(db);
    await storage.sealAll();
    const all = vi.spyOn(storage, 'all');
    const bySpace = vi.spyOn(storage, 'bySpace');
    await checkChildrenOf(storage);
    expect(all).not.toHaveBeenCalled();
    expect(bySpace).not.toHaveBeenCalled();
    db.close();
  });
  it('finds them before sealing is done too (reading all)', async () => {
    const db = new EnsydoDb(`children-plain-${Math.random()}`);
    await checkChildrenOf(new DexieStorage(db));
    db.close();
  });
});

const DAY_MS = 24 * 60 * 60 * 1000;

/** The schema of version 10, as a device has it before this one: what the upgrade starts from */
class V10Db extends Dexie {
  constructor(name: string) {
    super(name);
    this.version(10).stores({
      records:
        'id, spaceId, d, p, payload.fields.completedAt, [spaceId+payload.fields.completedAt], payload.fields.parent',
      meta: 'key',
      files: 'id, at',
      calendars: 'id',
      drafts: 'key',
      previews: 'id',
    });
  }
}

const SECRET = 'Zebra-secret';

/** Records shaped like a real account's: lists, open and done tasks, subtasks, a pending version */
function realShaped(now: number): LocalRecord[] {
  const ago = (days: number) => new Date(now - days * DAY_MS).toISOString();
  const rec = (id: string, spaceId: string, payload: unknown, over: Partial<LocalRecord> = {}) =>
    ({
      id,
      spaceId,
      keyId: `${spaceId}:1`,
      payload,
      seq: 5,
      dirty: false,
      rev: 1,
      synced: payload,
      pending: null,
      ...over,
    }) as LocalRecord;
  const item = (title: string, f: Record<string, unknown> = {}) => ({
    type: 'item',
    schema: 4,
    ts: { title: '0001' },
    fields: { title: `${title} ${SECRET}`, order: 'a0', completedAt: null, ...f },
  });
  return [
    rec('list1', 'S', { type: 'list', schema: 4, ts: {}, fields: { name: `Groceries ${SECRET}` } }),
    rec('open', 'S', item('Open')),
    rec('dirty', 'S', item('Edited offline'), {
      dirty: true,
      rev: 4,
      synced: item('Before') as never,
    }),
    rec('recent', 'S', item('Recent', { completedAt: ago(3) })),
    rec('old', 'S', item('Old', { completedAt: ago(70) })),
    rec('oldChild', 'S', item('Old child', { completedAt: ago(70), parent: 'open' })),
    rec('waiting', 'T', null, {
      seq: 0,
      pending: {
        space_id: 'T',
        id: 'waiting',
        key_id: 'T:2',
        seq: 9,
        ciphertext: new Uint8Array([7, 8, 9]),
      },
    }),
  ];
}

/** A v10 database with that data in it, plain, as a device has it */
async function v10Database(name: string, now: number) {
  const old = new V10Db(name);
  await old.table('records').bulkPut(
    realShaped(now).map((r) => ({
      ...r,
      ...(r.dirty && r.payload ? { d: 1 } : {}),
      ...(r.pending ? { p: 1 } : {}),
    })),
  );
  await old.table('meta').bulkPut([
    { key: 'sealedMasterKey', value: '{"nonce":"n","ciphertext":"c"}' },
    { key: 'idKey', value: 'aWRrZXk=' },
    { key: 'rescued', value: JSON.stringify([{ id: 'x', title: SECRET }]) },
    { key: 'cursors', value: '{"S":5}' },
  ]);
  old.close();
}

/** Everything the database holds, raw, as text: what a copy of the device's files would show */
async function rawText(name: string) {
  const db = new Dexie(name);
  await db.open();
  const text = JSON.stringify(
    await Promise.all(db.tables.map((t) => t.toArray())),
    (_k, v: unknown) => (v instanceof Uint8Array ? new TextDecoder().decode(v) : v),
  );
  db.close();
  return text;
}

const byId = (rs: (LocalRecord | undefined)[]) => Object.fromEntries(rs.map((r) => [r!.id, r]));

describe('records sealed at rest (version 11)', () => {
  it('stores records and meta values sealed: no content in the database', async () => {
    const name = `sealed-${Math.random()}`;
    const db = new EnsydoDb(name);
    const storage = new DexieStorage(db);
    const records = realShaped(Date.now());
    await storage.modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
    await storage.setMeta('rescued', JSON.stringify([{ title: SECRET }]));
    expect(byId(await storage.all())).toEqual(byId(records));
    expect(await storage.getMeta('rescued')).toContain(SECRET);
    const raw = await rawText(name);
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toContain('Groceries');
    db.close();
  });

  it('upgrades a v10 database without losing anything, offline, then seals it', async () => {
    const name = `upgrade-${Math.random()}`;
    const now = Date.now();
    await v10Database(name, now);
    const expected = byId(realShaped(now));
    const db = new EnsydoDb(name);
    const storage = new DexieStorage(db);
    // Right after the upgrade, before sealing: every record and value reads as before.
    expect(byId(await storage.all())).toEqual(expected);
    expect(await storage.getMeta('idKey')).toBe('aWRrZXk=');
    expect(await storage.plainLeft()).toBe(true);
    const cutoff = coldCutoff(now);
    const ids = (rs: LocalRecord[]) => rs.map((r) => r.id).sort();
    const hotBefore = ids(await readHot(storage, cutoff));
    expect(ids(await storage.cold(cutoff))).toEqual(['old', 'oldChild']);
    // An edit before sealing writes sealed; the rest stays plain until sealAll.
    await storage.modify(['open'], (cur) => cur && { ...cur, rev: 2 });
    expected.open = { ...expected.open!, rev: 2 };
    expect(await storage.sealAll()).toBe(realShaped(now).length - 1);
    expect(await storage.plainLeft()).toBe(false);
    // The same data, the same cold reads, nothing readable left in the files.
    expect(byId(await storage.all())).toEqual(expected);
    expect(ids(await readHot(storage, cutoff))).toEqual(hotBefore);
    expect(ids(await storage.cold(cutoff))).toEqual(['old', 'oldChild']);
    expect(ids(await storage.cold(cutoff, 'S'))).toEqual(['old', 'oldChild']);
    expect(await storage.coldCount(cutoff, 'S')).toBe(2);
    expect(ids(await storage.coldChildren(cutoff, ['open']))).toEqual(['oldChild']);
    expect(ids(await storage.dirty())).toEqual(['dirty']);
    expect(ids(await storage.pending())).toEqual(['waiting']);
    expect(await storage.getMeta('idKey')).toBe('aWRrZXk=');
    expect(await storage.getMeta('cursors')).toBe('{"S":5}');
    expect(await storage.getMeta('rescued')).toContain(SECRET);
    // What unlocking reads before the local key stays as it was.
    expect(await storage.getMeta('sealedMasterKey')).toBe('{"nonce":"n","ciphertext":"c"}');
    const raw = await rawText(name);
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toContain('aWRrZXk=');
    expect((await db.meta.get('sealedMasterKey'))!.value).toBe('{"nonce":"n","ciphertext":"c"}');
    // Again: nothing left to do, nothing changes.
    expect(await storage.sealAll()).toBe(0);
    expect(byId(await storage.all())).toEqual(expected);
    db.close();
  });

  it('opens the same database in another connection with the same key', async () => {
    const name = `two-${Math.random()}`;
    const a = new EnsydoDb(name);
    const b = new EnsydoDb(name);
    // Both make a key at once: one wins, both use it.
    await Promise.all([new DexieStorage(a).getMeta('x'), new DexieStorage(b).getMeta('x')]);
    await new DexieStorage(a).setMeta('cursors', 'from a');
    expect(await new DexieStorage(b).getMeta('cursors')).toBe('from a');
    expect(keyring(a).now()!.k.key).toEqual(keyring(b).now()!.k.key);
    a.close();
    b.close();
  });

  it('reads a plain record an old tab wrote after the upgrade, and seals it', async () => {
    const name = `old-write-${Math.random()}`;
    const db = new EnsydoDb(name);
    const storage = new DexieStorage(db);
    await storage.sealAll();
    const [r] = realShaped(Date.now());
    await db.records.put(r as never);
    expect(await storage.get(r!.id)).toEqual(r);
    await storage.sealAll();
    expect(await rawText(name)).not.toContain(SECRET);
    expect(await storage.get(r!.id)).toEqual(r);
    db.close();
  });

  it('makes a tab of the version before close: it sees the upgrade', async () => {
    const name = `old-tab-${Math.random()}`;
    await v10Database(name, Date.now());
    const old = new V10Db(name);
    await old.open();
    let told = false;
    // As boot.svelte.ts does: close for good, then reload.
    old.on('versionchange', () => {
      told = true;
      old.close({ disableAutoOpen: true });
      return false;
    });
    const db = new EnsydoDb(name);
    await db.open();
    expect(told).toBe(true);
    expect(db.verno).toBe(DB_VERSION);
    expect(await new DexieStorage(db).all()).toHaveLength(realShaped(0).length);
    db.close();
  });
});

/** An account shaped for what a start reads (ZnGKmo13): tasks of each age, their comments, history */
function laterShaped(now: number): LocalRecord[] {
  const ago = (days: number) => new Date(now - days * DAY_MS).toISOString();
  const rec = (id: string, payload: unknown) =>
    ({
      id,
      spaceId: 'S',
      keyId: 'S:1',
      payload,
      seq: 3,
      dirty: false,
      rev: 1,
      synced: payload,
      pending: null,
    }) as LocalRecord;
  const item = (f: Record<string, unknown> = {}) => ({
    type: 'item',
    schema: 4,
    ts: {},
    fields: { title: `Task ${SECRET}`, order: 'a0', completedAt: null, ...f },
  });
  const comment = (task: string) => ({
    type: 'comment',
    schema: 4,
    ts: {},
    fields: { item: task, body: `Said ${SECRET}`, author: 'u1', createdAt: ago(60) },
  });
  const log = {
    type: 'log',
    schema: 4,
    by: 'u1',
    t: '0001',
    entries: [{ at: 1, item: 'old', k: 'completed', title: SECRET }],
  };
  return [
    rec('L', { type: 'list', schema: 4, ts: {}, fields: { name: 'List' } }),
    rec('open', item()),
    rec('recent', item({ completedAt: ago(3) })),
    rec('old', item({ completedAt: ago(60) })),
    // An open subtask of a long-done task: hot, with its parent (it shows under it).
    rec('openChild', item({ parent: 'old' })),
    rec('c-open', comment('open')),
    rec('c-recent', comment('recent')),
    rec('c-old', comment('old')),
    rec('c-openChild', comment('openChild')),
    rec('history', log),
  ];
}

/** Stores records as a client before version 12 sealed them: without the `l` marker, comments without `pa` */
async function sealedBefore12(db: EnsydoDb, records: LocalRecord[]) {
  const storage = new DexieStorage(db);
  await storage.modify(
    records.map((r) => r.id),
    (_, id) => records.find((r) => r.id === id),
  );
  await db.records.toCollection().modify((stored) => {
    const row = stored as unknown as Record<string, unknown>;
    if (!row.l) return;
    delete row.l;
    delete row.pa;
    // As version 13's upgrade gives such a row (it looks like any other)
    row.h = startKey(row);
  });
  await db.meta.delete('laterTagged');
  return storage;
}

describe('a read of rows read before (jwrTKxzX)', () => {
  it('hands back the record it gave, unopened, until its row changes', async () => {
    const db = new EnsydoDb(`known-${Math.random()}`);
    const storage = new DexieStorage(db);
    const records = realShaped(Date.now());
    const ids = records.map((r) => r.id);
    await storage.modify(ids, (_, id) => records.find((r) => r.id === id));
    const first = await storage.getMany(ids);
    const had = new Map(first.map((r) => [r!.id, r!]));
    const { opened, stop } = openings();
    const again = await storage.getMany(ids, (id) => had.get(id));
    expect(opened).toEqual([]);
    again.forEach((r, i) => expect(r).toBe(first[i]));
    // Changed (sealed anew), or only its rev or dirty flag: opened again, a new object.
    const [a, b] = ids;
    await storage.modify([a!], (cur) => cur && { ...cur, rev: cur.rev + 1 });
    await db.records.update(b!, { dirty: true });
    opened.length = 0;
    const third = await storage.getMany(ids, (id) => had.get(id));
    expect([...opened].sort()).toEqual([a, b].sort());
    expect(third[0]).not.toBe(first[0]);
    expect(third[0]!.rev).toBe(first[0]!.rev + 1);
    expect(third[1]).not.toBe(first[1]);
    expect(third[1]!.dirty).toBe(true);
    third.slice(2).forEach((r, i) => expect(r).toBe(first[i + 2]));
    // Without what the caller has: opened, as before.
    const fresh = await storage.getMany(ids);
    expect(fresh[2]).not.toBe(first[2]);
    expect(fresh[2]).toEqual(first[2]);
    stop();
    db.close();
  });
});

describe('records read after the first screen (version 12)', () => {
  const ids = (rs: (LocalRecord | undefined)[]) => rs.map((r) => r!.id).sort();

  it('leaves out history and comments of cold tasks at start, by the marker alone', async () => {
    const name = `later-${Math.random()}`;
    const db = new EnsydoDb(name);
    const storage = new DexieStorage(db);
    const now = Date.now();
    const records = laterShaped(now);
    await storage.modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
    const cutoff = coldCutoff(now);
    expect(ids(await readHot(storage, cutoff, true))).toEqual(
      // The open subtask's parent comes with it; its own comments not (it's cold).
      ['L', 'c-open', 'c-openChild', 'c-recent', 'old', 'open', 'openChild', 'recent'],
    );
    // Without defer, as before: everything not cold.
    expect(ids(await readHot(storage, cutoff))).toEqual(ids(records));
    // What the pass after the first screen reads: every marked one (the hot ones are skipped there).
    expect(ids(await storage.later())).toEqual([
      'c-old',
      'c-open',
      'c-openChild',
      'c-recent',
      'history',
    ]);
    expect((await storage.laterIds()).sort()).toEqual(ids(await storage.later()));
    expect(await storage.later('other')).toEqual([]);
    // A cold task opened by a link reads its comments by its tag.
    expect(ids(await storage.laterOf(['old']))).toEqual(['c-old']);
    expect(await storage.laterOf([])).toEqual([]);
    // Read back as they were written.
    expect(byId(await storage.all())).toEqual(byId(records));
    // What the rows show: the marker, a comment's task by keyed hash; no dates, no content.
    const row = (id: string) => db.records.get(id) as unknown as Promise<Record<string, unknown>>;
    const cOld = await row('c-old');
    expect(cOld.l).toBe(1);
    expect(cOld.pa).toBe((await row('openChild')).pa);
    expect(cOld.c).toBeUndefined();
    const history = await row('history');
    expect(history.l).toBe(1);
    expect(history.pa).toBeUndefined();
    expect(history.c).toBeUndefined();
    expect((await row('openChild')).l).toBeUndefined();
    expect(await rawText(name)).not.toContain(SECRET);
    db.close();
  });

  it("reads a reopened task's comments at start again", async () => {
    const db = new EnsydoDb(`reopen-${Math.random()}`);
    const storage = new DexieStorage(db);
    const now = Date.now();
    const records = laterShaped(now);
    await storage.modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
    const cutoff = coldCutoff(now);
    expect(ids(await readHot(storage, cutoff, true))).not.toContain('c-old');
    await storage.modify(['old'], (cur) =>
      cur?.payload?.type === 'item'
        ? {
            ...cur,
            payload: { ...cur.payload, fields: { ...cur.payload.fields, completedAt: null } },
          }
        : undefined,
    );
    expect(ids(await readHot(storage, cutoff, true))).toContain('c-old');
    db.close();
  });

  it('reads rows sealed before the marker at start, as before, until tagLater marked them', async () => {
    const name = `tag-${Math.random()}`;
    const db = new EnsydoDb(name);
    const now = Date.now();
    const records = laterShaped(now);
    const storage = await sealedBefore12(db, records);
    const cutoff = coldCutoff(now);
    const everything = ids(await readHot(storage, cutoff));
    expect(ids(await readHot(storage, cutoff, true))).toEqual(everything);
    expect(await storage.later()).toEqual([]);
    expect(await storage.untaggedLeft()).toBe(true);
    expect(await storage.tagLater()).toBe(5);
    expect(await storage.untaggedLeft()).toBe(false);
    // Every row reads back the same; the start now leaves them out.
    expect(byId(await storage.all())).toEqual(byId(records));
    expect(ids(await readHot(storage, cutoff, true))).not.toContain('c-old');
    expect(ids(await readHot(storage, cutoff, true))).not.toContain('history');
    expect(ids(await storage.laterOf(['old']))).toEqual(['c-old']);
    expect(await rawText(name)).not.toContain(SECRET);
    // Again: nothing to do.
    expect(await storage.tagLater()).toBe(0);
    expect(byId(await storage.all())).toEqual(byId(records));
    db.close();
  });

  it('stopped halfway, loses nothing: tagged pages stay, the rest reads as before, a rerun ends it', async () => {
    const db = new EnsydoDb(`tag-stop-${Math.random()}`);
    const now = Date.now();
    const base = laterShaped(now);
    // Over two pages (SEAL_PAGE 500): many comments on the open task, and on the old one.
    const many = Array.from({ length: 1200 }, (_, i) => {
      const r = structuredClone(base[i % 2 ? 5 : 7]!);
      return { ...r, id: `m${String(i).padStart(4, '0')}` };
    });
    const records = [...base, ...many];
    const storage = await sealedBefore12(db, records);
    const cutoff = coldCutoff(now);
    const everything = ids(await readHot(storage, cutoff));
    let pages = 0;
    await expect(
      storage.tagLater(async () => {
        if (++pages === 1) throw new Error('page closed');
      }),
    ).rejects.toThrow('page closed');
    const later = records.filter(isLater).length;
    const tagged = await db.records.where('l').equals(1).count();
    expect(tagged).toBeGreaterThan(0);
    expect(tagged).toBeLessThan(later);
    expect(await storage.untaggedLeft()).toBe(true);
    expect(byId(await storage.all())).toEqual(byId(records));
    // What's untagged still comes at start, what's tagged with the pass after it: nothing missing.
    const start = new Set(ids(await readHot(storage, cutoff, true)));
    for (const r of await storage.later()) start.add(r.id);
    expect([...start].sort()).toEqual(everything);
    expect(await storage.tagLater()).toBe(later - tagged);
    expect(await storage.untaggedLeft()).toBe(false);
    expect(byId(await storage.all())).toEqual(byId(records));
    db.close();
  }, 30_000);

  it('an edit while it runs is kept: the page waits for it, or it waits for the page', async () => {
    const db = new EnsydoDb(`tag-edit-${Math.random()}`);
    const now = Date.now();
    const records = laterShaped(now);
    const storage = await sealedBefore12(db, records);
    const edited = (r: LocalRecord | undefined) =>
      r?.payload?.type === 'comment'
        ? {
            ...r,
            rev: r.rev + 1,
            dirty: true,
            payload: { ...r.payload, fields: { ...r.payload.fields, body: 'edited' } },
          }
        : undefined;
    await Promise.all([storage.tagLater(), storage.modify(['c-old'], edited)]);
    const got = await storage.get('c-old');
    expect(got?.payload?.type === 'comment' && got.payload.fields.body).toBe('edited');
    expect(((await db.records.get('c-old')) as unknown as { l?: 1 }).l).toBe(1);
    db.close();
  });
});

/** The schema of version 12, as a device has it before version 13 */
class V12Db extends Dexie {
  constructor(name: string) {
    super(name);
    this.version(12).stores({
      records:
        'id, spaceId, d, p, c, [spaceId+c], pa, l, payload.fields.completedAt, [spaceId+payload.fields.completedAt], payload.fields.parent',
      meta: 'key',
      files: 'id, at',
      calendars: 'id',
      drafts: 'key',
      previews: 'id',
    });
  }
}

/** A v12 database holding these records sealed, as version 12 sealed them: without `h` */
async function v12Database(name: string, records: LocalRecord[]) {
  // Made under the same name: the local key is bound to it.
  const made = new EnsydoDb(name);
  await new DexieStorage(made).modify(
    records.map((r) => r.id),
    (_, id) => records.find((r) => r.id === id),
  );
  const rows = (await made.records.toArray()).map((row) => {
    const { h: _h, ...rest } = row as typeof row & { h?: string };
    return rest;
  });
  const meta = await made.meta.toArray();
  made.close();
  await Dexie.delete(name);
  const old = new V12Db(name);
  await old.table('records').bulkPut(rows);
  await old.table('meta').bulkPut(meta);
  old.close();
}

describe('the start read by index (version 13, 6XlCkb0G)', () => {
  const ids = (rs: (LocalRecord | undefined)[]) => rs.map((r) => r!.id).sort();
  /** The rows each start read looked at */
  const looking = () => {
    const looked: number[] = [];
    const stop = onHotRead((r) => looked.push(r.looked));
    return { looked, stop };
  };
  const later = (r: LocalRecord) => r.payload?.type === 'log';

  it('upgrades a v12 database: reads as before until tagLater gave every row its start key', async () => {
    const name = `v12-${Math.random()}`;
    const now = Date.now();
    const records = laterShaped(now);
    const cutoff = coldCutoff(now);
    await v12Database(name, records);
    const db = new EnsydoDb(name);
    const storage = new DexieStorage(db);
    const { looked, stop } = looking();
    const expected = [
      'L',
      'c-open',
      'c-openChild',
      'c-recent',
      'old',
      'open',
      'openChild',
      'recent',
    ];
    // Right after the upgrade the rows have no `h` yet: every row is looked at, as before.
    expect(ids(await readHot(storage, cutoff, true))).toEqual(expected);
    expect(looked.at(-1)).toBe(records.length);
    expect(await storage.untaggedLeft()).toBe(true);
    // The pass after the first screen gives it from what each row shows (and the marker to
    // later rows sealed before version 12, none here).
    expect(await storage.tagLater()).toBe(records.length - 5);
    expect(await storage.untaggedLeft()).toBe(false);
    // The same records, by index: the cold task and the history not looked at.
    expect(ids(await readHot(storage, cutoff, true))).toEqual(expected);
    expect(looked.at(-1)).toBe(records.length - 2);
    stop();
    expect(ids(await readHot(storage, cutoff))).toEqual(ids(records));
    for (const row of await db.records.toArray()) {
      const r = row as unknown as { id: string; c?: string; l?: 1; h?: string };
      expect([r.id, r.h]).toEqual([r.id, startKey(r)]);
      // Nothing new readable: the day `c` shows, or that there is none.
      expect(r.h === undefined || r.h === r.c || (r.h === '~' && r.c === undefined)).toBe(true);
    }
    expect(byId(await storage.all())).toEqual(byId(records));
    expect(await rawText(name)).not.toContain(SECRET);
    db.close();
  });

  it('misses no row an older version of the app wrote without it: reads all, then tagLater fixes it', async () => {
    const db = new EnsydoDb(`older-${Math.random()}`);
    const storage = new DexieStorage(db);
    const now = Date.now();
    const records = laterShaped(now);
    await storage.modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
    await storage.tagLater();
    expect(await storage.untaggedLeft()).toBe(false);
    const cutoff = coldCutoff(now);
    // An open task and a recent comment of a cold task, written by version 12 (no `h`)
    const task = { ...records[1]!, id: 'fromOld' };
    await storage.modify(['fromOld'], () => task);
    await db.records.toCollection().modify((row) => {
      if (row.id === 'fromOld') delete (row as { h?: string }).h;
    });
    const { looked, stop } = looking();
    expect(ids(await readHot(storage, cutoff, true))).toContain('fromOld');
    expect(looked.at(-1)).toBe(records.length + 1);
    expect(await storage.untaggedLeft()).toBe(true);
    const nonce = async () => ((await db.records.get('fromOld')) as unknown as { n: Uint8Array }).n;
    const before = await nonce();
    expect(await storage.tagLater()).toBe(1);
    // Given as it was, not sealed again: nothing opened
    expect(await nonce()).toEqual(before);
    expect(await storage.untaggedLeft()).toBe(false);
    expect(ids(await readHot(storage, cutoff, true))).toContain('fromOld');
    expect(looked.at(-1)).toBe(records.length + 1 - 2);
    stop();
    expect(byId(await storage.all())).toEqual(byId([...records, task]));
    db.close();
  });

  it('opens the rows while the whole account is still being counted (zQK6zDIE)', async () => {
    const db = new EnsydoDb(`counting-${Math.random()}`);
    const storage = new DexieStorage(db);
    const now = Date.now();
    const cutoff = coldCutoff(now);
    const all = realShaped(now);
    await storage.modify(
      all.map((r) => r.id),
      (_, id) => all.find((r) => r.id === id),
    );
    const ids = (rs: LocalRecord[]) => rs.map((r) => r.id).sort();
    const hot = ids(await storage.hot(cutoff, true));
    const count = db.records.count.bind(db.records);
    let counted!: (off: number) => void;
    const counting = new Promise<number>((ok) => (counted = ok));
    // Keeps the transaction open until the count is answered, `off` rows out.
    vi.spyOn(db.records, 'count').mockImplementation((() =>
      Dexie.waitFor(counting).then((off) =>
        count().then((n) => n + off),
      )) as unknown as typeof db.records.count);
    const { looked, stop } = looking();
    storage.openMs = 0;
    let done = false;
    const read = storage.hot(cutoff, true).then((rs) => ((done = true), rs));
    await vi.waitFor(() => expect(storage.openMs).toBeGreaterThan(0));
    expect(done).toBe(false);
    // They don't add up (a row without a key): all rows are read, and none comes twice.
    counted(1);
    expect(ids(await read)).toEqual(hot);
    expect(looked).toEqual([all.length]);
    stop();
    // A read that fails while counting fails the start's read, it doesn't hang.
    vi.spyOn(db.records, 'count').mockImplementation((() =>
      Dexie.Promise.reject(new Error('no count'))) as unknown as typeof db.records.count);
    await expect(storage.hot(cutoff, true)).rejects.toThrow('no count');
    db.close();
  });

  it('reads plain rows from before sealing at start, until sealAll sealed them', async () => {
    const name = `plain13-${Math.random()}`;
    const now = Date.now();
    await v10Database(name, now);
    const db = new EnsydoDb(name);
    const storage = new DexieStorage(db);
    const cutoff = coldCutoff(now);
    const all = realShaped(now);
    const hot = all
      .filter((r) => !isCold(r, cutoff) && !later(r))
      .map((r) => r.id)
      .sort();
    const { looked, stop } = looking();
    expect(ids(await storage.hot(cutoff, true))).toEqual(hot);
    expect(looked.at(-1)).toBe(all.length);
    await storage.sealAll();
    expect(ids(await storage.hot(cutoff, true))).toEqual(hot);
    // Sealed, by index: the two cold tasks not looked at.
    expect(looked.at(-1)).toBe(all.length - 2);
    stop();
    db.close();
  });

  it('finds the cold subtasks of many open tasks by one range, the same as of a few', async () => {
    const db = new EnsydoDb(`children-${Math.random()}`);
    const storage = new DexieStorage(db);
    const now = Date.now();
    const ago = (days: number) => new Date(now - days * DAY_MS).toISOString();
    const item = (id: string, f: Record<string, unknown> = {}) =>
      ({
        id,
        spaceId: 'S',
        keyId: 'S:1',
        payload: {
          type: 'item',
          schema: 4,
          ts: {},
          fields: { title: id, order: 'a0', completedAt: null, ...f },
        },
        seq: 1,
        dirty: false,
        rev: 1,
        synced: null,
        pending: null,
      }) as LocalRecord;
    const parents = Array.from({ length: 40 }, (_, i) => `p${String(i).padStart(2, '0')}`);
    const records = [
      ...parents.flatMap((p) => [
        item(p),
        item(`${p}-cold`, { parent: p, completedAt: ago(60) }),
        item(`${p}-recent`, { parent: p, completedAt: ago(2) }),
        item(`${p}-open`, { parent: p }),
      ]),
      // A long-done task's subtask, of a task not asked for
      item('other', { completedAt: ago(90) }),
      item('other-cold', { parent: 'other', completedAt: ago(60) }),
      item('loose-cold', { completedAt: ago(60) }),
    ];
    await storage.modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
    const cutoff = coldCutoff(now);
    expect(ids(await storage.coldChildren(cutoff, parents))).toEqual(
      parents.map((p) => `${p}-cold`),
    );
    expect(ids(await storage.coldChildren(cutoff, parents.slice(0, 3)))).toEqual(
      parents.slice(0, 3).map((p) => `${p}-cold`),
    );
    // What the start keeps: none of the cold ones but its open tasks' subtasks
    const start = ids(await readHot(storage, cutoff, true));
    expect(start).toContain('p07-cold');
    expect(start).not.toContain('other-cold');
    expect(start).not.toContain('loose-cold');
    db.close();
  });
});

describe('the local key', () => {
  /** A vault like the Keystore's: wraps with a secret only this "phone" has */
  const phone = (secret: string): KeyVault => ({
    wrap: async (plain) => `ks1:${secret}:${plain}`,
    unwrap: async (stored) =>
      stored.startsWith(`ks1:${secret}:`) ? stored.slice(`ks1:${secret}:`.length) : null,
    isWrapped: (stored) => stored.startsWith('ks1:'),
  });
  afterEach(() => useKeyVault(null));

  it('is wrapped by the vault; a key kept plain from before gets wrapped', async () => {
    const name = `vault-${Math.random()}`;
    const plainDb = new EnsydoDb(name);
    await new DexieStorage(plainDb).setMeta('cursors', 'v');
    const before = (await plainDb.meta.get('localKey'))!.value;
    plainDb.close();
    useKeyVault(phone('A'));
    const db = new EnsydoDb(name);
    expect(await new DexieStorage(db).getMeta('cursors')).toBe('v');
    await vi.waitFor(async () =>
      expect((await db.meta.get('localKey'))!.value).toBe(`ks1:A:${before}`),
    );
    db.close();
  });

  it("a start reads the rows while the vault opens the key, and opens them once it's there (Rh80b3g4)", async () => {
    const name = `early-${Math.random()}`;
    const ids = (rs: LocalRecord[]) => rs.map((r) => r.id).sort();
    const now = Date.now();
    useKeyVault(phone('A'));
    const a = new EnsydoDb(name);
    const records = realShaped(now);
    await new DexieStorage(a).modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
    const cutoff = coldCutoff(now);
    const hot = ids(await new DexieStorage(a).hot(cutoff, true));
    a.close();
    // The Keystore answers late (a start: the native parts still starting).
    let answer!: () => void;
    const answered = new Promise<void>((ok) => (answer = ok));
    let opened = false;
    useKeyVault({
      ...phone('A'),
      unwrap: async (stored) => {
        await answered;
        opened = true;
        return phone('A').unwrap(stored);
      },
    });
    const b = new EnsydoDb(name);
    const reads = vi.spyOn(b.records, 'where');
    const read = new DexieStorage(b).hot(cutoff, true);
    await vi.waitFor(() => expect(reads).toHaveBeenCalled());
    expect(opened).toBe(false);
    answer();
    expect(ids(await read)).toEqual(hot);
    b.close();
    // Another phone's vault: the read fails as before, with nothing left unhandled.
    useKeyVault(phone('B'));
    const c = new EnsydoDb(name);
    await expect(new DexieStorage(c).hot(cutoff, true)).rejects.toBeInstanceOf(LocalKeyLockedError);
    c.close();
  });

  it("checks the master key's copy while the vault opens the key, not after (NyeOW4tD)", async () => {
    const name = `overlap-${Math.random()}`;
    const mk = await generateKey();
    useKeyVault(phone('A'));
    const a = new EnsydoDb(name);
    await new DexieStorage(a).setMeta('cursors', 'x');
    await keyring(a).keepWith(mk);
    a.close();
    // The copy's read answers late: the vault is asked meanwhile, as at a start, where both are
    // round trips (IndexedDB, the Keystore) that used to add up.
    let answer!: () => void;
    const answered = new Promise<void>((ok) => (answer = ok));
    const unwrap = vi.fn(phone('A').unwrap);
    useKeyVault({ ...phone('A'), unwrap });
    const b = new EnsydoDb(name);
    const get = b.meta.get.bind(b.meta);
    vi.spyOn(b.meta, 'get').mockImplementation(((key: string) =>
      key === 'localKeyMk' ? answered.then(() => get(key)) : get(key)) as typeof b.meta.get);
    const kept = keyring(b).keepWith(mk);
    await vi.waitFor(() => expect(unwrap).toHaveBeenCalled());
    answer();
    await kept;
    expect(await new DexieStorage(b).getMeta('cursors')).toBe('x');
    expect(unwrap).toHaveBeenCalledTimes(1);
    b.close();
  });

  it('moved to another phone: locked until the master key opens it, then wrapped there', async () => {
    const name = `moved-${Math.random()}`;
    const mk = await generateKey();
    useKeyVault(phone('A'));
    const a = new EnsydoDb(name);
    const records = realShaped(Date.now());
    await new DexieStorage(a).modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
    await keyring(a).keepWith(mk);
    a.close();
    // Phone B (the files copied over): its vault doesn't open A's key.
    useKeyVault(phone('B'));
    const b = new EnsydoDb(name);
    await expect(new DexieStorage(b).all()).rejects.toBeInstanceOf(LocalKeyLockedError);
    // A wrong master key doesn't open it either; nothing is made or dropped meanwhile.
    await expect(keyring(b).keepWith(await generateKey())).rejects.toBeInstanceOf(
      LocalKeyLockedError,
    );
    expect(await b.records.count()).toBe(records.length);
    await keyring(b).keepWith(mk);
    expect(byId(await new DexieStorage(b).all())).toEqual(byId(records));
    expect((await b.meta.get('localKey'))!.value).toMatch(/^ks1:B:/);
    b.close();
    // And from then on without the master key
    const again = new EnsydoDb(name);
    expect(await new DexieStorage(again).all()).toHaveLength(records.length);
    again.close();
  });

  it('local mode on a phone whose Keystore lost the key: its own master key opens it again', async () => {
    const name = `local-moved-${Math.random()}`;
    const mk = await generateKey();
    useKeyVault(phone('A'));
    const a = new EnsydoDb(name);
    const records = realShaped(Date.now());
    const kept = JSON.stringify({
      masterKey: await toBase64(mk),
      recovery: {},
      recoveryKnown: true,
    });
    // As local mode keeps its keys (account.svelte.ts keepLocal), then starts (sync-loop start)
    await new DexieStorage(a).setMeta('localKeys', kept);
    await keyring(a).keepWith(mk);
    await new DexieStorage(a).modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
    a.close();
    useKeyVault(phone('B'));
    const b = new EnsydoDb(name);
    const storage = new DexieStorage(b);
    await expect(storage.all()).rejects.toBeInstanceOf(LocalKeyLockedError);
    // What local mode's start reads first opens without the storage key, and its master key
    // opens the storage key: nothing is lost.
    const keys = JSON.parse((await storage.getMeta('localKeys'))!) as { masterKey: string };
    await keyring(b).keepWith(await fromBase64(keys.masterKey));
    expect(byId(await storage.all())).toEqual(byId(records));
    b.close();
  });

  it('never makes a new key over records sealed with a lost one', async () => {
    const name = `lost-${Math.random()}`;
    useKeyVault(phone('A'));
    const a = new EnsydoDb(name);
    await new DexieStorage(a).setMeta('cursors', 'x');
    a.close();
    useKeyVault(phone('B'));
    const b = new EnsydoDb(name);
    await expect(new DexieStorage(b).getMeta('cursors')).rejects.toBeInstanceOf(
      LocalKeyLockedError,
    );
    expect((await b.meta.get('localKey'))!.value).toMatch(/^ks1:A:/);
    b.close();
  });
});

describe('the local key against a planted one', () => {
  const phone = (secret: string, failFirst = 0): KeyVault => {
    let fails = failFirst;
    return {
      wrap: async (plain) => (fails-- > 0 ? null : `ks1:${secret}:${plain}`),
      unwrap: async (stored) =>
        stored.startsWith(`ks1:${secret}:`) ? stored.slice(`ks1:${secret}:`.length) : null,
      isWrapped: (stored) => stored.startsWith('ks1:'),
    };
  };
  afterEach(() => useKeyVault(null));
  const planted = async () => toBase64(await generateKey());
  /** The local key the master key's copy holds */
  const mkCopy = async (db: EnsydoDb) => (await db.meta.get('localKeyMk'))?.value;

  it('a plain key put where the vault and a master key copy exist gives way to the copy at the unlock', async () => {
    const name = `planted-${Math.random()}`;
    const mk = await generateKey();
    useKeyVault(phone('A'));
    const a = new EnsydoDb(name);
    await new DexieStorage(a).setMeta('cursors', 'v');
    await keyring(a).keepWith(mk);
    const copy = await mkCopy(a);
    a.close();
    // Someone with the device's files swaps in a key they know.
    const evil = await planted();
    const raw = new EnsydoDb(name);
    await raw.meta.put({ key: 'localKey', value: evil });
    raw.close();
    const b = new EnsydoDb(name);
    // Without the master key it's used for now (it opens nothing sealed with the real one), but
    // never wrapped or sealed with the master key.
    await expect(new DexieStorage(b).getMeta('cursors')).rejects.toThrow();
    expect((await b.meta.get('localKey'))!.value).toBe(evil);
    expect(await mkCopy(b)).toBe(copy);
    await keyring(b).keepWith(mk);
    expect(await new DexieStorage(b).getMeta('cursors')).toBe('v');
    expect(await mkCopy(b)).toBe(copy);
    const stored = (await b.meta.get('localKey'))!.value;
    expect(stored).toMatch(/^ks1:A:/);
    expect(stored).not.toContain(evil);
    b.close();
    // From then on the real one opens without the master key.
    const c = new EnsydoDb(name);
    expect(await new DexieStorage(c).getMeta('cursors')).toBe('v');
    c.close();
  });

  it('a plain key with a master key copy that does not open is never sealed over it', async () => {
    const name = `planted-copy-${Math.random()}`;
    const mk = await generateKey();
    useKeyVault(phone('A'));
    const a = new EnsydoDb(name);
    await new DexieStorage(a).setMeta('cursors', 'v');
    await keyring(a).keepWith(mk);
    const copy = await mkCopy(a);
    a.close();
    const raw = new EnsydoDb(name);
    await raw.meta.put({ key: 'localKey', value: await planted() });
    raw.close();
    const b = new EnsydoDb(name);
    // Another master key (or a copy that was damaged) can't tell whose the plain key is.
    await expect(keyring(b).keepWith(await generateKey())).rejects.toThrow(/master key copy/);
    expect(await mkCopy(b)).toBe(copy);
    b.close();
  });

  it("keepWith never puts a key over a master key copy that holds another one (a browser's planted key)", async () => {
    const name = `planted-web-${Math.random()}`;
    const mk = await generateKey();
    const a = new EnsydoDb(name);
    await new DexieStorage(a).setMeta('cursors', 'v');
    await keyring(a).keepWith(mk);
    const copy = await mkCopy(a);
    a.close();
    const raw = new EnsydoDb(name);
    await raw.meta.put({ key: 'localKey', value: await planted() });
    raw.close();
    const b = new EnsydoDb(name);
    await expect(keyring(b).keepWith(mk)).rejects.toThrow(/master key/);
    expect(await mkCopy(b)).toBe(copy);
    b.close();
  });

  it('a key kept plain before the vault existed, with a master key copy: wrapped at the next unlock, nothing lost', async () => {
    const name = `plain-then-vault-${Math.random()}`;
    const mk = await generateKey();
    const a = new EnsydoDb(name);
    await new DexieStorage(a).setMeta('cursors', 'v');
    await keyring(a).keepWith(mk);
    const before = (await a.meta.get('localKey'))!.value;
    a.close();
    useKeyVault(phone('A'));
    const b = new EnsydoDb(name);
    await keyring(b).keepWith(mk);
    expect(await new DexieStorage(b).getMeta('cursors')).toBe('v');
    expect((await b.meta.get('localKey'))!.value).toBe(`ks1:A:${before}`);
    b.close();
  });

  it('a wrap that failed once: wrapped at the next start, nothing lost', async () => {
    const name = `wrap-failed-${Math.random()}`;
    const mk = await generateKey();
    useKeyVault(phone('A', 1));
    const a = new EnsydoDb(name);
    await new DexieStorage(a).setMeta('cursors', 'v');
    await keyring(a).keepWith(mk);
    const plain = (await a.meta.get('localKey'))!.value;
    expect(plain).not.toMatch(/^ks1:/);
    a.close();
    useKeyVault(phone('A'));
    const b = new EnsydoDb(name);
    await keyring(b).keepWith(mk);
    expect(await new DexieStorage(b).getMeta('cursors')).toBe('v');
    expect((await b.meta.get('localKey'))!.value).toBe(`ks1:A:${plain}`);
    b.close();
    // And from then on without the master key
    const again = new EnsydoDb(name);
    expect(await new DexieStorage(again).getMeta('cursors')).toBe('v');
    again.close();
  });

  it('a key kept plain before the vault existed opens without the master key (an offline start)', async () => {
    const name = `plain-offline-${Math.random()}`;
    const mk = await generateKey();
    const a = new EnsydoDb(name);
    await new DexieStorage(a).setMeta('cursors', 'v');
    await keyring(a).keepWith(mk);
    const before = (await a.meta.get('localKey'))!.value;
    a.close();
    useKeyVault(phone('A'));
    // A start with no master key at hand (offline, the session not opened on the device), a
    // quick-add window, the background page: the data opens, and the key isn't wrapped yet.
    const b = new EnsydoDb(name);
    expect(await new DexieStorage(b).getMeta('cursors')).toBe('v');
    await new DexieStorage(b).setMeta('cursors', 'w');
    expect((await b.meta.get('localKey'))!.value).toBe(before);
    b.close();
    // The next unlock confirms it with the master key's copy and wraps it; nothing is lost.
    const c = new EnsydoDb(name);
    await keyring(c).keepWith(mk);
    expect(await new DexieStorage(c).getMeta('cursors')).toBe('w');
    expect((await c.meta.get('localKey'))!.value).toBe(`ks1:A:${before}`);
    c.close();
  });

  it('a vault that can never wrap (no keyring): every start opens without the master key', async () => {
    const name = `no-keyring-${Math.random()}`;
    const mk = await generateKey();
    useKeyVault(phone('A', Infinity));
    const a = new EnsydoDb(name);
    await new DexieStorage(a).setMeta('cursors', 'v');
    await keyring(a).keepWith(mk);
    a.close();
    for (let start = 0; start < 2; start++) {
      const b = new EnsydoDb(name);
      expect(await new DexieStorage(b).getMeta('cursors')).toBe('v');
      await keyring(b).keepWith(mk);
      expect((await b.meta.get('localKey'))!.value).not.toMatch(/^ks1:/);
      b.close();
    }
  });

  it("the vault lost its key, the master key's copy is there: opened with it", async () => {
    const name = `vault-lost-${Math.random()}`;
    const mk = await generateKey();
    useKeyVault(phone('A'));
    const a = new EnsydoDb(name);
    await new DexieStorage(a).setMeta('cursors', 'v');
    await keyring(a).keepWith(mk);
    a.close();
    useKeyVault(phone('B'));
    const b = new EnsydoDb(name);
    await expect(new DexieStorage(b).getMeta('cursors')).rejects.toBeInstanceOf(
      LocalKeyLockedError,
    );
    await keyring(b).keepWith(mk);
    expect(await new DexieStorage(b).getMeta('cursors')).toBe('v');
    b.close();
  });

  it('a browser with no vault: the plain key opens without the master key, and keepWith keeps its copy', async () => {
    const name = `browser-${Math.random()}`;
    const mk = await generateKey();
    const a = new EnsydoDb(name);
    await new DexieStorage(a).setMeta('cursors', 'v');
    await keyring(a).keepWith(mk);
    const copy = await mkCopy(a);
    a.close();
    const b = new EnsydoDb(name);
    expect(await new DexieStorage(b).getMeta('cursors')).toBe('v');
    await keyring(b).keepWith(mk);
    expect(await mkCopy(b)).toBe(copy);
    b.close();
  });
});

describe('the slow storage report (a0A0osC8)', () => {
  it("says what a start read kept and looked at, not what's stored", async () => {
    const db = new EnsydoDb(`hot-read-${Math.random()}`);
    const storage = new DexieStorage(db);
    const now = Date.now();
    const records = laterShaped(now);
    await storage.modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
    const reads: HotRead[] = [];
    const stop = onHotRead((r) => reads.push(r));
    const before = performance.now();
    const hot = await storage.hot(coldCutoff(now), true);
    stop();
    await storage.hot(coldCutoff(now), true);
    expect(reads).toHaveLength(1);
    // The cold task's comments are looked at, not kept; history and the cold task itself aren't
    // even looked at (6XlCkb0G).
    expect(reads[0]).toMatchObject({ records: hot.length, looked: records.length - 2 });
    expect(hot.length).toBeLessThan(records.length);
    expect(reads[0]!.began).toBeGreaterThanOrEqual(before);
    expect(reads[0]!.ms).toBeGreaterThanOrEqual(0);
    db.close();
  });

  it('reports a slow read in the foreground, not one that slept or went to the background', () => {
    const read = { records: 2512, looked: 14198, ms: 3535.4, began: 1000 };
    const shown = () => false;
    expect(slowRead(read, shown)).toBe(
      'reading 2512 local records (of 14198 looked at) took 3535 ms',
    );
    // Quick enough
    expect(slowRead({ ...read, ms: 900 }, shown)).toBeNull();
    // The page was hidden (or frozen) since the read began
    expect(slowRead(read, (since) => since <= 1000)).toBeNull();
    // A laptop waking: the read took its sleep
    expect(slowRead({ ...read, ms: 12.8 * 3600_000 }, shown)).toBeNull();
  });
});

describe('modifyInSteps (a0A0osC8)', () => {
  const setup = async () => {
    const db = new EnsydoDb(`steps-${Math.random()}`);
    const storage = new DexieStorage(db);
    const records = laterShaped(Date.now());
    await storage.modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
    return { db, storage, records };
  };
  const retitle = (to: string) => (cur: LocalRecord | undefined) =>
    cur?.payload?.type === 'item'
      ? {
          ...cur,
          rev: cur.rev + 1,
          payload: {
            ...cur.payload,
            fields: { ...cur.payload.fields, title: `${cur.payload.fields.title} ${to}` },
          },
        }
      : undefined;
  const titles = async (storage: DexieStorage) =>
    Object.fromEntries(
      (await storage.all())
        .filter((r) => r.payload?.type === 'item')
        .map((r) => [r.id, r.payload?.type === 'item' ? r.payload.fields.title : null]),
    );

  it('writes what modify writes, in one write, pausing between slices', async () => {
    const a = await setup();
    const b = await setup();
    const ids = a.records.map((r) => r.id);
    await a.storage.modify(ids, retitle('merged'));
    let writes = 0;
    const count = () => writes++;
    Dexie.on('storagemutated', count);
    let pauses = 0;
    // Each record takes 3 ms: a slice (8 ms) holds 3, so there are pauses.
    const slow = (cur: LocalRecord | undefined) => {
      const until = performance.now() + 3;
      while (performance.now() < until);
      return retitle('merged')(cur);
    };
    await b.storage.modifyInSteps(ids, slow, async () => {
      pauses++;
    });
    Dexie.on('storagemutated').unsubscribe(count);
    expect(await titles(b.storage)).toEqual(await titles(a.storage));
    expect(writes).toBe(1);
    expect(pauses).toBeGreaterThanOrEqual(2);
    a.db.close();
    b.db.close();
  });

  it('reads many in steps: the same records, pausing once a slice took its time', async () => {
    const { db, storage, records } = await setup();
    const ids = [...records.map((r) => r.id), 'missing'];
    let pauses = 0;
    // Every page read looks slow (the clock jumps 10 ms per call), so each one pauses.
    const real = performance.now.bind(performance);
    let skew = 0;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => real() + (skew += 10));
    const got = await storage.getManyInSteps(
      [...ids, ...ids, ...ids, ...ids, ...ids, ...ids],
      async () => {
        pauses++;
      },
    );
    spy.mockRestore();
    expect(got.slice(0, ids.length)).toEqual(await storage.getMany(ids));
    expect(got).toHaveLength(ids.length * 6);
    expect(pauses).toBeGreaterThanOrEqual(1);
    db.close();
  });

  it('does a record again from what was written meanwhile, so no edit is lost', async () => {
    const { db, storage, records } = await setup();
    const ids = records.map((r) => r.id);
    const calls: string[] = [];
    let edited = false;
    await storage.modifyInSteps(
      ids,
      (cur, id) => {
        calls.push(id);
        const until = performance.now() + 3;
        while (performance.now() < until);
        return retitle('merged')(cur);
      },
      async () => {
        // An edit here between two slices, of a record the steps already did
        if (edited) return;
        edited = true;
        await storage.modify(['open'], retitle('edited here'));
      },
    );
    const after = await titles(storage);
    expect(after.open).toBe(`Task ${SECRET} edited here merged`);
    expect(after.recent).toBe(`Task ${SECRET} merged`);
    // Done twice: once in the steps, once again in the write
    expect(calls.filter((id) => id === 'open')).toHaveLength(2);
    db.close();
  });
});

describe('change events of big writes (a0A0osC8)', () => {
  it('name every record written, not "everything", so readers read only those', async () => {
    const db = new EnsydoDb(`named-${Math.random()}`);
    const storage = new DexieStorage(db);
    const records = Array.from({ length: 120 }, (_, i) => ({
      ...laterShaped(Date.now())[1]!,
      id: `t${String(i).padStart(3, '0')}`,
    }));
    await storage.get('nothing');
    const parts: unknown[] = [];
    const seen = (p: Record<string, unknown>) => {
      const part = p[`idb://${db.name}/records/`];
      if (part) parts.push(part);
    };
    Dexie.on('storagemutated', seen);
    const ids = records.map((r) => r.id);
    await storage.modify(ids, (_, id) => records.find((r) => r.id === id));
    await storage.modifyInSteps(
      ids,
      (cur) => cur && { ...cur, rev: cur.rev + 1 },
      async () => {},
    );
    Dexie.on('storagemutated').unsubscribe(seen);
    // modify: one event; modifyInSteps: one per part. Each names its records.
    const named = parts.map((p) => keysOf(p));
    expect(named.every((keys) => keys !== null)).toBe(true);
    expect(named[0]!.sort()).toEqual(ids);
    expect(
      named
        .slice(1)
        .flatMap((keys) => keys!)
        .sort(),
    ).toEqual(ids);
    db.close();
  });
});

describe('older tasks read in steps (the Agents board, 21k records in one frame)', () => {
  it('opens cold, later and all records in steps, the page’s turn between, as at once', async () => {
    const now = Date.now();
    const db = new EnsydoDb(`cold-steps-${Math.random()}`);
    const storage = new DexieStorage(db);
    const ago = (days: number) => new Date(now - days * DAY_MS).toISOString();
    const records = Array.from(
      { length: 300 },
      (_, i) =>
        ({
          id: `t${String(i).padStart(3, '0')}`,
          spaceId: i % 2 ? 'S' : 'T',
          keyId: 'S:1',
          payload: {
            type: 'item',
            schema: 4,
            ts: {},
            fields: { title: `Task ${i}`, order: 'a0', completedAt: i % 3 ? ago(70) : null },
          },
          seq: 3,
          dirty: false,
          rev: 1,
          synced: null,
          pending: null,
        }) as unknown as LocalRecord,
    );
    await storage.modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
    const cutoff = coldCutoff(now);
    const ids = (rs: LocalRecord[]) => rs.map((r) => r.id).sort();
    const atOnce = {
      cold: ids(await storage.cold(cutoff)),
      coldT: ids(await storage.cold(cutoff, 'T')),
      all: ids(await storage.all()),
    };
    expect(atOnce.cold).toHaveLength(200);
    // Every call of the clock a millisecond on: a step of 50 is over the slice.
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1));
    let pauses = 0;
    const pause = async () => void pauses++;
    try {
      expect(ids(await storage.cold(cutoff, undefined, pause))).toEqual(atOnce.cold);
      expect(pauses).toBeGreaterThan(0);
      const before = pauses;
      expect(ids(await storage.cold(cutoff, 'T', pause))).toEqual(atOnce.coldT);
      expect(ids(await storage.all(pause))).toEqual(atOnce.all);
      expect(pauses).toBeGreaterThan(before);
    } finally {
      vi.restoreAllMocks();
      db.close();
    }
  });
});

describe('a database a full disk closed (zrVb0iBW)', () => {
  it('opens again by itself once there is room', async () => {
    const db = new EnsydoDb(`ensydo-full-${crypto.randomUUID()}`);
    await db.meta.put({ key: 'a', value: 'x' });
    db.close({ disableAutoOpen: false });
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      const req = {
        error: new DOMException('Internal error opening backing store', 'UnknownError'),
      } as IDBOpenDBRequest;
      queueMicrotask(() =>
        req.onerror?.({ target: req, preventDefault() {}, stopPropagation() {} } as never),
      );
      return req;
    });
    try {
      await expect(db.meta.get('a')).rejects.toThrow();
      open.mockRestore();
      // Not over and over: only after a while.
      await expect(db.meta.get('a')).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(REOPEN_MS);
      expect((await db.meta.get('a'))?.value).toBe('x');
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
      db.close();
    }
  });
});

describe('anyoneHere: whose data this browser keeps (AbsnXt3G)', () => {
  it('nobody without a database of theirs, nor once it is deleted', async () => {
    for (const { name } of await indexedDB.databases()) await Dexie.delete(name!);
    expect(await anyoneHere()).toBe(false);
    // Search by meaning's index alone is nobody's data.
    const other = new Dexie(`${dbName(FAKE_USER_ID)}-meaning`);
    other.version(1).stores({ a: 'id' });
    await other.open();
    expect(await anyoneHere()).toBe(false);
    const db = new EnsydoDb(dbName(FAKE_USER_ID));
    await db.open();
    expect(await anyoneHere()).toBe(true);
    db.close();
    other.close();
    await deleteUserDbs(dbName(FAKE_USER_ID));
    expect(await anyoneHere()).toBe(false);
  });
});
