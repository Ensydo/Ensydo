import { describe, expect, it, vi } from 'vitest';
import {
  BackupFormatError,
  BackupTooNewError,
  decryptJson,
  openBackupKey,
  readBackup,
  writeBackup,
} from '@ensydo/kernel';
import type { BackupFile, BackupHead } from '../src/types/backup';
import {
  generateKey,
  generateRecoveryKey,
  keyRecordId,
  listLayoutRecordId,
  notifyRecordId,
  ownerRecordId,
  readRecordId,
  settingsRecordId,
  wrapWithRecoveryKey,
  WrongRecoveryKeyError,
} from '@ensydo/kernel';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import {
  completeItem,
  createArea,
  createComment,
  createHabit,
  createItem,
  createList,
  createSection,
  followRecordId,
  getAgent,
  getContact,
  habitPrefsRecordId,
  joinHabit,
  listOwner,
  markRead,
  markReminderSeen,
  profileKeyRecordId,
  project,
  purgeItems,
  reminderSeenRecordId,
  rotateSpaceKey,
  saveAgent,
  setCheckin,
  setFollow,
  setListLayout,
  setListOwner,
  setNotifyLevel,
  setPlacement,
  storeProfileKey,
  toBase64,
  trustContact,
  updateItem,
  updateList,
  updateSettings,
} from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { ensurePersonalArea } from '@ensydo/kernel';
import { encode } from '@msgpack/msgpack';
import { inboxIdOf, MemoryStorage } from '@ensydo/kernel';
import { FakeServer } from '../../test-support/src/fake-server';
import type { Transport } from '../src/types/sync/transport';

const alice = '00000000-0000-4000-8000-000000000001';
const fresh = '00000000-0000-4000-8000-000000000002';

/** No server: the backup must work without one. */
const offline: Transport = {
  pull: () => Promise.reject(new TypeError('offline')),
  push: () => Promise.reject(new TypeError('offline')),
};

const engine = (userId: string, masterKey: Uint8Array, storage = new MemoryStorage()) =>
  SyncEngine.create({ storage, transport: offline, userId, masterKey });

async function* once<T>(...items: T[]) {
  for (const x of items) yield x;
}

/** A backup's bytes, in pieces of `size` (a picked file is read like that). */
async function* pieces(data: Uint8Array, size = 1000) {
  for (let at = 0; at < data.length; at += size) yield data.slice(at, at + size);
}

async function backupOf(e: SyncEngine, recoveryKey: string, mk: Uint8Array, files: BackupFile[]) {
  const { records } = await e.backupRecords();
  const parts: Uint8Array[] = [];
  const written = await writeBackup(
    {
      userId: e.personalSpace,
      recovery: await wrapWithRecoveryKey(mk, recoveryKey),
      spaces: [],
      records,
      files: once(...files),
    },
    (c) => void parts.push(c),
  );
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) bytes.set(p, (at += p.length) - p.length);
  return { bytes, written };
}

async function read(bytes: Uint8Array) {
  let head: BackupHead | undefined;
  const files: BackupFile[] = [];
  await readBackup(pieces(bytes), {
    head: async (h) => void (head = h),
    file: async (f) => void files.push(f),
  });
  return { head: head!, files };
}

async function sample(e: SyncEngine) {
  const list = await createList(e, { name: 'Groceries', order: 'a0' });
  const open = await createItem(e, list, { title: 'Buy oat milk', order: 'a0', tags: ['home'] });
  const done = await createItem(e, list, { title: 'Call the plumber', order: 'a1' });
  await completeItem(e, done);
  await updateItem(e, open, { assignee: e.personalSpace });
  const comment = await createComment(e, open, { body: 'Two cartons', author: e.personalSpace });
  await markRead(e, open);
  await updateSettings(e, { weekStart: 'mon' });
  return { list, open, done, comment };
}

const payloads = async (e: SyncEngine) =>
  new Map((await e.storage.all()).map((r) => [r.id, r.payload]));

describe('backup', () => {
  it('round-trips records and files, encrypted, through any chunking', async () => {
    const mk = await generateKey();
    const recoveryKey = await generateRecoveryKey();
    const a = await engine(alice, mk);
    const ids = await sample(a);
    const file: BackupFile = {
      space: ids.list,
      id: '11111111-1111-4111-8111-111111111111',
      item: ids.open,
      data: new Uint8Array(300_000).map((_, i) => i % 251),
    };
    const { bytes, written } = await backupOf(a, recoveryKey, mk, [file]);
    expect(written).toMatchObject({ files: 1, missing: 0 });
    // Nothing in the clear but what the server sees: no titles, comments, names or tags.
    const text = Array.from(bytes, (b) => String.fromCharCode(b)).join('');
    for (const secret of ['oat milk', 'plumber', 'Two cartons', 'Groceries', 'home'])
      expect(text).not.toContain(secret);

    const { head, files } = await read(bytes);
    expect(head.manifest.userId).toBe(alice);
    expect(head.records).toHaveLength((await a.storage.all()).length);
    expect(files).toEqual([file]);
    expect(await openBackupKey(head.manifest, recoveryKey)).toEqual(mk);
    await expect(openBackupKey(head.manifest, await generateRecoveryKey())).rejects.toThrow(
      WrongRecoveryKeyError,
    );
  });

  it('restores everything on a wiped device of the same account, done tasks and comments too', async () => {
    const mk = await generateKey();
    const recoveryKey = await generateRecoveryKey();
    const a = await engine(alice, mk);
    await sample(a);
    const { bytes } = await backupOf(a, recoveryKey, mk, []);
    const { head } = await read(bytes);

    const b = await engine(alice, await openBackupKey(head.manifest, recoveryKey));
    const res = await b.restoreBackup(head.records, head.manifest);
    expect(res).toMatchObject({ unchanged: 0, skipped: 0 });
    expect(await payloads(b)).toEqual(await payloads(a));
    // New here: pushed with the next sync like records made offline.
    for (const r of await b.storage.all()) expect(r).toMatchObject({ dirty: true, seq: 0 });

    // Again: nothing changes.
    expect(await b.restoreBackup(head.records, head.manifest)).toMatchObject({ restored: 0 });
  });

  it("merges into what's here: newer changes on this device stay", async () => {
    const mk = await generateKey();
    const recoveryKey = await generateRecoveryKey();
    const storage = new MemoryStorage();
    const a = await engine(alice, mk, storage);
    const { open } = await sample(a);
    const { bytes } = await backupOf(a, recoveryKey, mk, []);
    await updateItem(a, open, { title: 'Buy soy milk' });
    const extra = await createItem(a, (await a.storage.get(open))!.spaceId, {
      title: 'New since',
      order: 'a2',
    });
    const { head } = await read(bytes);
    const res = await a.restoreBackup(head.records, head.manifest);
    expect(res.restored).toBe(0);
    const p = (await a.storage.get(open))!.payload!;
    expect(p.type === 'item' && p.fields.title).toBe('Buy soy milk');
    expect((await a.storage.get(extra))?.payload).toBeTruthy();
  });

  it('keeps the lines another device added to a note at the same time (zrVb0iBW)', async () => {
    const server = new FakeServer();
    const mk = await generateKey();
    const recoveryKey = await generateRecoveryKey();
    const device = () =>
      SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId: alice,
        masterKey: mk,
      });
    const [phone, laptop] = [await device(), await device()];
    const list = await createList(phone, { name: 'Groceries', order: 'a0' });
    const note = await createItem(phone, list, { title: 'Shop', order: 'a0', body: 'milk\neggs' });
    await phone.sync();
    await laptop.sync();
    const body = async (e: SyncEngine) =>
      ((await e.storage.get(note))!.payload as { fields: { body: string } }).fields.body;

    // Both change it before hearing of each other; the laptop's backup has only its own line.
    await updateItem(phone, note, { body: 'milk\nbread\neggs' });
    await updateItem(laptop, note, { body: 'milk\neggs\nsoap' });
    const { bytes } = await backupOf(laptop, recoveryKey, mk, []);
    for (const e of [phone, laptop, phone, laptop]) await e.sync();
    const both = 'milk\nbread\neggs\nsoap';
    expect([await body(phone), await body(laptop)]).toEqual([both, both]);

    const { head } = await read(bytes);
    await laptop.restoreBackup(head.records, head.manifest);
    for (const e of [laptop, phone, laptop]) await e.sync();
    expect([await body(phone), await body(laptop)]).toEqual([both, both]);
  });

  it('moves everything to a new account, lists to new spaces', async () => {
    const mk = await generateKey();
    const recoveryKey = await generateRecoveryKey();
    const a = await engine(alice, mk);
    const ids = await sample(a);
    const sub = await createList(a, { name: 'Sub', order: 'a1' });
    await updateList(a, sub, { parent: ids.list });
    const { records } = await a.backupRecords();
    const { bytes } = await backupOf(a, recoveryKey, mk, []);
    const { head } = await read(bytes);

    const b = await engine(fresh, mk);
    const res = await b.restoreBackup(head.records, head.manifest);
    expect(res).toMatchObject({ restored: records.length, skipped: 0 });
    const list = res.spaces[ids.list]!;
    expect(list).toBeTruthy();
    expect(list).not.toBe(ids.list);
    expect(Object.keys(res.spaces).sort()).toEqual([ids.list, sub].sort());
    // The list's record is its space's.
    const l = (await b.storage.get(list))!;
    expect(l).toMatchObject({ spaceId: list, keyId: `${list}:1` });
    expect(l.payload?.type === 'list' && l.payload.fields.name).toBe('Groceries');
    const s = (await b.storage.get(res.spaces[sub]!))!.payload!;
    expect(s.type === 'list' && s.fields.parent).toBe(list);
    const item = (await b.storage.get(ids.open))!;
    expect(item).toMatchObject({ spaceId: list, keyId: `${list}:1` });
    expect(item.payload?.type === 'item' && item.payload.fields.assignee).toBe(fresh);
    expect(item.payload?.type === 'item' && item.payload.fields.createdBy).toBe(fresh);
    const done = (await b.storage.get(ids.done))!.payload!;
    expect(done.type === 'item' && done.fields.completedAt).toBeTruthy();
    expect((await b.storage.get(ids.comment))?.payload?.type).toBe('comment');
    // Derived IDs follow the new personal space and list.
    expect(await b.storage.get(await keyRecordId(b, list, 1))).toMatchObject({ spaceId: fresh });
    expect(await b.storage.get(await keyRecordId(b, ids.list, 1))).toBeUndefined();
    const settings = await b.storage.get(await settingsRecordId(b));
    expect(settings).toMatchObject({ spaceId: fresh, keyId: 'master' });
    expect((await b.storage.get(await readRecordId(b, ids.open)))?.spaceId).toBe(fresh);
    for (const r of await b.storage.all()) {
      expect([fresh, list, res.spaces[sub]]).toContain(r.spaceId);
      expect(JSON.stringify(r.payload)).not.toContain(alice);
      expect(JSON.stringify(r.payload)).not.toContain(ids.list);
    }
    // Writing works with the restored keys.
    await createItem(b, list, { title: 'After', order: 'a3' });
    // Again (to retry its attachments, say): the same spaces, nothing new.
    const again = await b.restoreBackup(head.records, head.manifest);
    expect(again).toMatchObject({ restored: 0, spaces: res.spaces });
  });

  // Someone else's list is where the user put it, in their own records.
  it('keeps where the user put someone else’s list, and how much it notifies', async () => {
    const key = await generateKey();
    const a = await engine(alice, key);
    const area = await createArea(a, { name: 'Friends', order: 'a0' });
    const list = await createList(a, { name: 'Trip', order: 'a1' });
    await setPlacement(a, list, area);
    await setNotifyLevel(a, list, 'all');
    const { records } = await a.backupRecords();

    const b = await engine(fresh, key);
    const { spaces } = await b.restoreBackup(records, {
      userId: alice,
      spaces: [
        { id: area, kind: 'list', role: 'owner' },
        { id: list, kind: 'list', role: 'editor' },
      ],
    });
    const about = (await b.storage.all())
      .map((r) => r.payload as unknown as { type: string; fields: Record<string, unknown> })
      .filter((p) => ['placement', 'notify'].includes(p?.type));
    expect(about).toHaveLength(2);
    expect(about.find((p) => p.type === 'placement')?.fields).toMatchObject({
      list: spaces[list],
      parent: spaces[area],
    });
    expect(about.find((p) => p.type === 'notify')?.fields).toMatchObject({ list: spaces[list] });
  });

  it("brings a list's view type along, under the new list's ID (6zRmgfRH)", async () => {
    const mk = await generateKey();
    const recoveryKey = await generateRecoveryKey();
    const a = await engine(alice, mk);
    const list = await createList(a, { name: 'Trip', order: 'a0' });
    await setListLayout(a, list, 'board');
    const { head } = await read((await backupOf(a, recoveryKey, mk, [])).bytes);
    const b = await engine(fresh, mk);
    const res = await b.restoreBackup(head.records, head.manifest);
    const now = res.spaces[list]!;
    const rec = (await b.storage.get(await listLayoutRecordId(b, now)))!;
    expect(rec).toMatchObject({ spaceId: fresh, keyId: 'master' });
    expect(rec.payload?.type === 'listLayout' && rec.payload.fields).toMatchObject({
      list: now,
      layout: 'board',
    });
    expect(await b.storage.get(await listLayoutRecordId(b, list))).toBeUndefined();
  });

  it('leaves the user in the routines they took part in, and out of the ones they left', async () => {
    const mk = await generateKey();
    const rk = await generateRecoveryKey();
    const a = await engine(alice, mk);
    const list = await createList(a, { name: 'Home', order: 'a0' });
    const each = { startDate: '2026-10-01', mode: 'each' } as const;
    const run = await createHabit(a, { ...each, name: 'Run', order: 'a0' }, list);
    const swim = await createHabit(a, { ...each, name: 'Swim', order: 'a1' }, list);
    await setCheckin(a, run, '2026-10-02', { count: 1 });
    await joinHabit(a, swim, false);
    const { head } = await read((await backupOf(a, rk, mk, [])).bytes);
    const joined = async (e: SyncEngine, id: string) =>
      (
        (await e.storage.get(id))!.payload as unknown as {
          fields: { joined: Record<string, { t: string; fields: { on: boolean } }> };
        }
      ).fields.joined;
    const was = { run: await joined(a, run), swim: await joined(a, swim) };

    // (A new account with the backup's key, and one that has a key and data of its own.)
    for (const join of [false, true]) {
      const key = join ? await generateKey() : mk;
      const b = await engine(fresh, key);
      const from = { userId: alice, spaces: head.manifest.spaces };
      const restore = () =>
        b.restoreBackup(head.records, from, join ? { masterKey: mk, join } : {});
      await restore();
      const habits = async () =>
        new Map(
          project(await b.storage.all(), { me: () => fresh }).habits.map((h) => [h.id, h] as const),
        );
      const now = await habits();
      expect(now.get(run)).toMatchObject({ takesPart: true, joined: [fresh] });
      expect(now.get(run)!.byPerson[fresh]).toMatchObject({ '2026-10-02': { count: 1 } });
      expect(now.get(swim)).toMatchObject({ takesPart: false, joined: [] });
      // As it was written, not as something done now.
      expect(await joined(b, run)).toEqual({ [fresh]: was.run[alice] });
      expect(await joined(b, swim)).toEqual({ [fresh]: was.swim[alice] });

      // What they chose since is newer than the backup.
      await joinHabit(b, run, false);
      await joinHabit(b, swim, true);
      await restore();
      expect((await habits()).get(run)).toMatchObject({ takesPart: false });
      expect((await habits()).get(swim)).toMatchObject({ takesPart: true, joined: [fresh] });
    }
  });

  it('puts the user back in a routine an earlier version restored without them', async () => {
    const mk = await generateKey();
    const rk = await generateRecoveryKey();
    const a = await engine(alice, mk);
    const list = await createList(a, { name: 'Home', order: 'a0' });
    const run = await createHabit(
      a,
      { name: 'Run', order: 'a0', startDate: '2026-10-01', mode: 'each' },
      list,
    );
    const { head } = await read((await backupOf(a, rk, mk, [])).bytes);
    const from = { userId: alice, spaces: head.manifest.spaces };
    const takesPart = async (e: SyncEngine) =>
      project(await e.storage.all(), { me: () => fresh }).habits[0]!.takesPart;
    type Joined = { fields: { joined: object } };
    // As it was restored then: the one who takes part is the old user.
    const broken = async () => {
      const b = await engine(fresh, mk);
      await b.restoreBackup(head.records, from);
      const old = (await a.storage.get(run))!.payload as unknown as Joined;
      await b.storage.modify([run], (r) => {
        const p = structuredClone(r!.payload) as unknown as Joined;
        p.fields.joined = old.fields.joined;
        return { ...r!, payload: p as never };
      });
      expect(await takesPart(b)).toBe(false);
      return b;
    };
    const again = await broken();
    await again.restoreBackup(head.records, from);
    expect(await takesPart(again)).toBe(true);
    const pressed = await broken();
    await joinHabit(pressed, run, true);
    expect(await takesPart(pressed)).toBe(true);
  });

  it("brings others' lists back as the new account's own, with a key of their own", async () => {
    const mk = await generateKey();
    const recoveryKey = await generateRecoveryKey();
    const a = await engine(alice, mk);
    const mine = await createList(a, { name: 'Mine', order: 'a0' });
    const theirs = await createList(a, { name: 'Theirs', order: 'a1' });
    const task = await createItem(a, theirs, { title: 'x', order: 'a0' });
    const { bytes } = await backupOf(a, recoveryKey, mk, []);
    const { head } = await read(bytes);
    head.manifest.spaces = [
      { id: mine, kind: 'list', role: 'owner' },
      { id: theirs, kind: 'list', role: 'editor' },
    ];
    const b = await engine(fresh, mk);
    const res = await b.restoreBackup(head.records, head.manifest);
    expect(res.skipped).toBe(0);
    const copy = res.spaces[theirs]!;
    expect(copy).toBeTruthy();
    expect(copy).not.toBe(theirs);
    expect(await b.storage.get(task)).toMatchObject({ spaceId: copy, keyId: `${copy}:1` });
    expect(await b.spaceKey(copy, 1)).toBeTruthy();
    expect(await b.spaceKey(copy, 1)).not.toEqual(await a.spaceKey(theirs, 1));
    const owner = (await b.storage.get(await ownerRecordId(b, copy)))?.payload;
    expect(owner?.type === 'owner' && owner.fields.user).toBe(fresh);
    expect(await b.storage.get(res.spaces[mine]!)).toBeTruthy();
    expect(await b.storage.bySpace(theirs)).toEqual([]);
    // Again: the same copy.
    expect(await b.restoreBackup(head.records, head.manifest)).toMatchObject({
      restored: 0,
      spaces: res.spaces,
    });
  });

  it('leaves the people and agents of the old server behind, and keeps what one follows', async () => {
    const mk = await generateKey();
    const a = await engine(alice, mk);
    const bo = '00000000-0000-4000-8000-0000000000b0';
    const agent = '00000000-0000-4000-8000-0000000000c0';
    const { list, open } = await sample(a);
    await trustContact(
      a,
      { id: bo, email: 'bo@example.org', publicKey: await toBase64(await generateKey()) },
      true,
    );
    await saveAgent(a, agent, 'Helper', await generateKey());
    await setListOwner(a, list, alice);
    await setNotifyLevel(a, list, 'all');
    await setFollow(a, open, true);
    await markReminderSeen(a, open, 5);
    const start = { order: 'a0', startDate: '2026-11-01' };
    const habit = await createHabit(a, { name: 'Run', ...start, reminders: ['08:00'] });
    const { records } = await a.backupRecords();

    const b = await engine(fresh, mk);
    const { spaces } = await b.restoreBackup(records, { userId: alice, spaces: [] });
    // Whoever has these IDs on the new server is someone else.
    expect(await getContact(b, bo)).toBeNull();
    expect(await getAgent(b, agent)).toBeNull();
    const types = (await b.storage.all()).map((r) => r.payload?.type);
    for (const type of ['contact', 'agent']) expect(types).not.toContain(type);

    const fieldsAt = async (id: string) =>
      ((await b.storage.get(id))?.payload as { fields?: unknown } | undefined)?.fields;
    expect(await listOwner(b, spaces[list]!)).toMatchObject({ user: fresh });
    expect(await fieldsAt(await notifyRecordId(b, spaces[list]!))).toMatchObject({ level: 'all' });
    expect(await fieldsAt(await followRecordId(b, open))).toMatchObject({ item: open });
    expect(await fieldsAt(await reminderSeenRecordId(b, open))).toMatchObject({ item: open });
    expect(await fieldsAt(await habitPrefsRecordId(b, habit))).toMatchObject({
      reminders: ['08:00'],
    });
  });

  // Whoever shares their profile names the space it's in: one could name a list of the user's.
  it.each(['as stored now', 'from an app that didn’t mark it'])(
    'a key that came with someone’s profile doesn’t take a list’s place: %s',
    async (how) => {
      const mk = await generateKey();
      const a = await engine(alice, mk);
      const { list, open } = await sample(a);
      await storeProfileKey(a, { spaceId: list, key: await toBase64(await generateKey()) });
      const id = await profileKeyRecordId(a, list);
      if (how !== 'as stored now')
        await a.storage.modify([id], (r) => {
          const { from: _, ...payload } = r!.payload as unknown as Record<string, unknown>;
          return { ...r!, payload: payload as never };
        });
      const { records } = await a.backupRecords();
      expect(records.some((r) => r.id === id)).toBe(true);
      const b = await engine(fresh, mk);
      await b.restoreBackup(records, { userId: alice, spaces: [] });
      const task = (await b.storage.get(open))?.payload;
      expect(task?.type === 'item' && task.fields.title).toBe('Buy oat milk');
    },
  );

  // Their key is kept apart from the lists' keys (tD53bfvE).
  it('has the names and pictures of the people one shares with, and says nothing is missing', async () => {
    const mk = await generateKey();
    const a = await engine(alice, mk);
    const key = await generateKey();
    const profile = '00000000-0000-4000-8000-0000000000d0';
    await storeProfileKey(a, { spaceId: profile, key: await toBase64(key) });
    await a.storage.modify([profile], () => ({
      id: profile,
      spaceId: profile,
      keyId: `${profile}:1`,
      payload: { type: 'profile', schema: 4, t: '', fields: { name: 'Bo' } } as never,
      seq: 7,
      dirty: false,
      rev: 1,
    }));
    const { records, skipped } = await a.backupRecords();
    expect(skipped).toBe(0);
    const its = records.find((r) => r.id === profile)!;
    const at = { spaceId: profile, id: profile, keyId: `${profile}:1` };
    expect(await decryptJson(at, key, its.ciphertext)).toMatchObject({ fields: { name: 'Bo' } });
  });

  it('says how much of a damaged backup it left out, and restores the rest', async () => {
    const mk = await generateKey();
    const a = await engine(alice, mk);
    const { list, open, done, comment } = await sample(a);
    const { records, skipped } = await a.backupRecords();
    expect(skipped).toBe(0);
    const damaged = records.map((r) => {
      if (r.id === open) return { ...r, ciphertext: r.ciphertext.map((x) => x ^ 1) };
      return r.id === comment ? { ...r, key_id: `${list}:7` } : r;
    });
    const b = await engine(alice, mk);
    const manifest = { userId: alice, spaces: [] };
    const rest = records.length - 2;
    expect(await b.restoreBackup(damaged, manifest)).toMatchObject({
      restored: rest,
      unchanged: 0,
      skipped: 2,
    });
    expect(await b.storage.get(done)).toBeDefined();
    expect(await b.restoreBackup(damaged, manifest)).toMatchObject({
      restored: 0,
      unchanged: rest,
      skipped: 2,
    });
  });

  it('what is changed after a restore wins, though the backup’s device had a fast clock', async () => {
    const mk = await generateKey();
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    const a = await engine(alice, mk);
    const { open } = await sample(a);
    const { records } = await a.backupRecords();
    clock.mockRestore();
    const b = await engine(alice, mk);
    const manifest = { userId: alice, spaces: [] };
    await b.restoreBackup(records, manifest);
    await updateItem(b, open, { title: 'Changed since' });
    await b.restoreBackup(records, manifest);
    const p = (await b.storage.get(open))!.payload!;
    expect(p.type === 'item' && p.fields.title).toBe('Changed since');
  });

  describe('into an account with keys and data of its own (VF8OYsDA)', () => {
    const account = '00000000-0000-4000-8000-0000000000a1';

    /** A local profile (its own user ID and master key) with an Inbox, a list and settings */
    async function localProfile() {
      const mk = await generateKey();
      const recoveryKey = await generateRecoveryKey();
      const a = await engine(alice, mk);
      const inbox = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
      const section = await createSection(a, inbox, { name: 'Soon', order: 'a0' });
      const inboxTask = await createItem(a, inbox, { title: 'Water the ferns', order: 'a0' });
      await updateItem(a, inboxTask, { section });
      const ids = await sample(a);
      // Its own "Personal" area (every profile gets one), with the list in it.
      const area = (await ensurePersonalArea(a, 'Personal'))!.id;
      await updateList(a, ids.list, { parent: area });
      const { head } = await read((await backupOf(a, recoveryKey, mk, [])).bytes);
      return { mk, head, inbox, section, inboxTask, area, ...ids };
    }

    /** The account on a device: its own Inbox (unless `noInbox`), a list, a task, settings */
    async function accountDevice(server: FakeServer, mk: Uint8Array, noInbox = false) {
      const b = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId: account,
        masterKey: mk,
      });
      const inbox = noInbox
        ? null
        : await createList(b, { name: 'Inbox', order: 'a0', inbox: true });
      const area = noInbox ? null : (await ensurePersonalArea(b, 'Personal'))!.id;
      const work = await createList(b, { name: 'Work', order: 'a1' });
      const task = await createItem(b, work, { title: 'Send the invoice', order: 'a0' });
      await updateSettings(b, { weekStart: 'sun' });
      await b.sync();
      return { b, inbox, area, work, task };
    }

    const areas = async (e: SyncEngine) =>
      (await e.storage.listRecords()).filter(
        (r) => r.id === r.spaceId && r.payload?.type === 'list' && r.payload.fields.kind === 'area',
      );
    const inboxes = async (e: SyncEngine) =>
      (await e.storage.listRecords()).filter(
        (r) => r.id === r.spaceId && r.payload?.type === 'list' && r.payload.fields.inbox,
      );
    const settingsOf = async (e: SyncEngine) => {
      const p = (await e.storage.get(await settingsRecordId(e)))?.payload;
      return p?.type === 'settings' ? p.fields : null;
    };

    it("adds everything, re-encrypted under the account's key: Inbox tasks into its Inbox, nothing of its own changed", async () => {
      const local = await localProfile();
      const server = new FakeServer(500, account);
      const mk = await generateKey();
      const { b, inbox, area, work, task } = await accountDevice(server, mk);
      const before = new Map((await b.storage.all()).map((r) => [r.id, r.payload]));

      const res = await b.restoreBackup(local.head.records, local.head.manifest, {
        masterKey: local.mk,
        join: true,
      });
      expect(res.skipped).toBe(0);
      expect(res.restored).toBeGreaterThan(0);
      // The Inbox's tasks and sections are in the account's Inbox, under its key; no second Inbox.
      expect(res.spaces[local.inbox]).toBe(inbox);
      expect(await inboxes(b)).toHaveLength(1);
      const inboxKey = await b.currentKeyId(inbox!);
      expect(await b.storage.get(local.inboxTask)).toMatchObject({
        spaceId: inbox,
        keyId: inboxKey,
      });
      const moved = (await b.storage.get(local.inboxTask))!.payload!;
      expect(moved.type === 'item' && moved.fields.section).toBe(local.section);
      expect(await b.storage.get(local.section)).toMatchObject({ spaceId: inbox, keyId: inboxKey });
      // The list comes over as it is, in a new space next to the account's own.
      const list = res.spaces[local.list]!;
      expect(list).not.toBe(local.list);
      const l = (await b.storage.get(list))!.payload!;
      expect(l.type === 'list' && l.fields.name).toBe('Groceries');
      expect(await b.storage.get(local.open)).toMatchObject({ spaceId: list });
      // Its "Personal" area joins the account's: the list is in that one, no second area.
      expect(res.spaces[local.area]).toBe(area);
      expect((await areas(b)).map((r) => r.id)).toEqual([area]);
      expect(l.type === 'list' && l.fields.parent).toBe(area);
      // Nothing of the account's own changed: its settings, Inbox, lists and tasks are as they were.
      expect((await settingsOf(b))?.weekStart).toBe('sun');
      for (const [id, payload] of before)
        expect((await b.storage.get(id))?.payload).toEqual(payload);
      expect(await b.storage.get(work)).toBeTruthy();
      expect(await b.storage.get(task)).toBeTruthy();

      // Pushed and read on another device of the account, which only has the account's key.
      await b.sync();
      const c = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId: account,
        masterKey: mk,
      });
      await c.sync();
      const there = (await c.storage.get(local.inboxTask))?.payload;
      expect(there?.type === 'item' && there.fields.title).toBe('Water the ferns');
      expect((await c.storage.get(local.inboxTask))?.spaceId).toBe(inbox);
      const groceries = (await c.storage.get(list))?.payload;
      expect(groceries?.type === 'list' && groceries.fields.name).toBe('Groceries');
      const milk = (await c.storage.get(local.open))?.payload;
      expect(milk?.type === 'item' && milk.fields.title).toBe('Buy oat milk');
      expect(await inboxes(c)).toHaveLength(1);
      expect((await areas(c)).map((r) => r.id)).toEqual([area]);
      expect(groceries?.type === 'list' && groceries.fields.parent).toBe(area);
      expect((await settingsOf(c))?.weekStart).toBe('sun');
      expect(JSON.stringify((await c.storage.all()).map((r) => r.payload))).not.toContain(alice);

      // Again (to retry its attachments, say): the same spaces, nothing new.
      const again = await b.restoreBackup(local.head.records, local.head.manifest, {
        masterKey: local.mk,
        join: true,
      });
      expect(again).toMatchObject({ restored: 0, spaces: res.spaces });
    });

    it("only the profile's own Inbox joins the account's: a list of someone else in it comes as a list", async () => {
      const local = await localProfile();
      const a = await engine(alice, local.mk);
      const opts = { masterKey: local.mk };
      await a.restoreBackup(local.head.records, local.head.manifest, opts);
      const party = await createList(a, { name: 'Party', order: 'Z0', inbox: true });
      const cake = await createItem(a, party, { title: 'Cake', order: 'a0' });
      const { head } = await read(
        (await backupOf(a, await generateRecoveryKey(), local.mk, [])).bytes,
      );
      head.manifest.spaces = [
        { id: local.inbox, kind: 'list', role: 'owner' },
        { id: party, kind: 'list', role: 'editor' },
      ];
      for (const noInbox of [false, true]) {
        const { b, inbox } = await accountDevice(
          new FakeServer(500, account),
          await generateKey(),
          noInbox,
        );
        const res = await b.restoreBackup(head.records, head.manifest, { ...opts, join: true });
        const own = inbox ?? res.spaces[local.inbox]!;
        expect(res.spaces[local.inbox]).toBe(own);
        expect((await b.storage.get(local.inboxTask))?.spaceId).toBe(own);
        const copy = res.spaces[party]!;
        expect(copy).not.toBe(own);
        expect((await b.storage.get(cake))?.spaceId).toBe(copy);
        const l = (await b.storage.get(copy))?.payload;
        expect(l?.type === 'list' && l.fields.name).toBe('Party');
        expect((await inboxes(b)).map((r) => r.id)).toEqual([own]);
      }
    });

    it("the Inbox the backup's settings name joins, not another list marked as one", async () => {
      const local = await localProfile();
      const a = await engine(alice, local.mk);
      const opts = { masterKey: local.mk };
      await a.restoreBackup(local.head.records, local.head.manifest, opts);
      const party = await createList(a, { name: 'Party', order: 'Z0', inbox: true });
      await updateSettings(a, { inbox: local.inbox });
      const { head } = await read(
        (await backupOf(a, await generateRecoveryKey(), local.mk, [])).bytes,
      );
      // Into an empty account, its settings come too, naming the list as it's called there.
      const c = await engine(account, await generateKey());
      const all = await c.restoreBackup(head.records, head.manifest, opts);
      expect((await settingsOf(c))?.inbox).toBe(all.spaces[local.inbox]);
      for (const noInbox of [false, true]) {
        const { b, inbox } = await accountDevice(
          new FakeServer(500, account),
          await generateKey(),
          noInbox,
        );
        const res = await b.restoreBackup(head.records, head.manifest, { ...opts, join: true });
        const own = inbox ?? res.spaces[local.inbox]!;
        expect(res.spaces[local.inbox]).toBe(own);
        expect(res.spaces[party]).not.toBe(own);
        await b.sync();
        await b.sync();
        expect((await settingsOf(b))?.inbox).toBe(own);
        expect(inboxIdOf(await b.storage.all(), await b.spaces())).toBe(own);
      }
    });

    it("the account's Inbox and area keep their names and places, also when restored again", async () => {
      const server = new FakeServer(500, account);
      const accountKey = await generateKey();
      const { b, inbox, area } = await accountDevice(server, accountKey);
      const before = [await b.storage.get(inbox!), await b.storage.get(area!)];
      // The profile's were named after the account's: newer, but not what was asked for.
      const mk = await generateKey();
      const a = await engine(alice, mk);
      const localInbox = await createList(a, { name: 'Pile', order: 'b0', inbox: true });
      const localArea = (await ensurePersonalArea(a, 'Mine'))!.id;
      const backup = async () =>
        (await read((await backupOf(a, await generateRecoveryKey(), mk, [])).bytes)).head;
      const restore = async (head: BackupHead) =>
        b.restoreBackup(head.records, head.manifest, { masterKey: mk, join: true });

      const first = await createItem(a, localInbox, { title: 'one', order: 'a0' });
      await restore(await backup());
      const second = await createItem(a, localInbox, { title: 'two', order: 'a1' });
      await updateList(a, localInbox, { name: 'Heap' });
      const { spaces } = await restore(await backup());
      expect(spaces).toMatchObject({ [localInbox]: inbox, [localArea]: area });
      for (const [n, id] of [inbox, area].entries())
        expect((await b.storage.get(id!))?.payload).toEqual(before[n]!.payload);
      const inboxKey = await b.currentKeyId(inbox!);
      for (const id of [first, second])
        expect(await b.storage.get(id)).toMatchObject({ spaceId: inbox, keyId: inboxKey });

      // Another device can open what came in second, too.
      await b.sync();
      const c = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId: account,
        masterKey: accountKey,
      });
      await c.sync();
      const there = (await c.storage.get(second))?.payload;
      expect(there?.type === 'item' && there.fields.title).toBe('two');
    });

    it("without an Inbox in the account, the backup's comes as it is, also when restored again", async () => {
      const local = await localProfile();
      const server = new FakeServer(500, account);
      const { b } = await accountDevice(server, await generateKey(), true);
      const opts = { masterKey: local.mk, join: true };
      const res = await b.restoreBackup(local.head.records, local.head.manifest, opts);
      const inbox = res.spaces[local.inbox]!;
      expect(inbox).not.toBe(local.inbox);
      expect((await inboxes(b)).map((r) => r.id)).toEqual([inbox]);
      expect(await b.storage.get(local.inboxTask)).toMatchObject({ spaceId: inbox });
      expect((await settingsOf(b))?.weekStart).toBe('sun');
      const again = await b.restoreBackup(local.head.records, local.head.manifest, opts);
      expect(again).toMatchObject({ restored: 0, spaces: res.spaces });
      expect(await inboxes(b)).toHaveLength(1);
      // Nor a "Personal" area here: the backup's comes as it is, the list in it.
      const area = res.spaces[local.area]!;
      expect((await areas(b)).map((r) => r.id)).toEqual([area]);
    });

    it("a task whose ID the account has already, in another list, comes over under a new one; the account's stays", async () => {
      // The account's own backup, restored into a local profile (a new user, the same task IDs),
      // then added back to the account.
      const server = new FakeServer(500, account);
      const accountMk = await generateKey();
      const { b, work, task } = await accountDevice(server, accountMk);
      const accountKey = await generateRecoveryKey();
      const ownBackup = (await read((await backupOf(b, accountKey, accountMk, [])).bytes)).head;
      const mk = await generateKey();
      const a = await engine(alice, mk);
      const copied = await a.restoreBackup(ownBackup.records, ownBackup.manifest, {
        masterKey: accountMk,
      });
      const localWork = copied.spaces[work]!;
      expect(localWork).not.toBe(work);
      expect(await a.storage.get(task)).toMatchObject({ spaceId: localWork });
      const local = (await read((await backupOf(a, await generateRecoveryKey(), mk, [])).bytes))
        .head;
      const before = (await b.storage.get(task))!;

      const opts = { masterKey: mk, join: true };
      const res = await b.restoreBackup(local.records, local.manifest, opts);
      const newId = res.items[task]!;
      expect(newId).toBeTruthy();
      expect(newId).not.toBe(task);
      const copy = (await b.storage.get(newId))!;
      expect(copy.spaceId).toBe(res.spaces[localWork]);
      expect(copy.spaceId).not.toBe(work);
      expect(copy.payload?.type === 'item' && copy.payload.fields.title).toBe('Send the invoice');
      // The account's own task is as it was.
      expect(await b.storage.get(task)).toMatchObject({ spaceId: work, payload: before.payload });
      // Again: the same new ID, nothing new.
      const again = await b.restoreBackup(local.records, local.manifest, opts);
      expect(again).toMatchObject({ restored: 0, items: res.items });

      await b.sync();
      const c = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId: account,
        masterKey: accountMk,
      });
      await c.sync();
      const there = (await c.storage.get(newId))?.payload;
      expect(there?.type === 'item' && there.fields.title).toBe('Send the invoice');
      expect((await c.storage.get(task))?.spaceId).toBe(work);

      // Nor does a second copy come once the account's own is deleted for good.
      await purgeItems(b, [task]);
      await b.sync();
      expect(await b.restoreBackup(local.records, local.manifest, opts)).toMatchObject({
        restored: 0,
        items: res.items,
      });
      expect(await b.storage.get(task)).toBeUndefined();
    });

    // A key is changed when someone is taken out of a list: they still have the one before.
    it("what comes into the account's Inbox is under its newest key", async () => {
      const local = await localProfile();
      const { b, inbox } = await accountDevice(new FakeServer(500, account), await generateKey());
      expect(await rotateSpaceKey(b, inbox!)).toBe(2);
      await b.restoreBackup(local.head.records, local.head.manifest, {
        masterKey: local.mk,
        join: true,
      });
      for (const id of [local.inboxTask, local.section])
        expect(await b.storage.get(id)).toMatchObject({ spaceId: inbox, keyId: `${inbox!}:2` });
    });

    // The key has the account Inbox's ID and the next version: taken over, the app would write
    // with it from then on, and the account's other devices couldn't read what's new.
    it("the account's Inbox keeps its key when the profile's Inbox had a newer one", async () => {
      const mk = await generateKey();
      const a = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: new FakeServer(500, alice).transport(),
        userId: alice,
        masterKey: mk,
      });
      const localInbox = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
      await a.sync();
      expect(await rotateSpaceKey(a, localInbox)).toBe(2);
      const task = await createItem(a, localInbox, { title: 'Water the ferns', order: 'a0' });
      const { records } = await a.backupRecords();
      const { b, inbox } = await accountDevice(new FakeServer(500, account), await generateKey());
      const manifest = { userId: alice, spaces: [] };
      const res = await b.restoreBackup(records, manifest, { masterKey: mk, join: true });
      expect(res.skipped).toBe(0);
      expect(await b.storage.get(task)).toMatchObject({ spaceId: inbox, keyId: `${inbox!}:1` });
      expect(await b.currentKeyId(inbox!)).toBe(`${inbox!}:1`);
      expect(await b.spaceKey(inbox!, 2)).toBeUndefined();
    });

    it('a profile key that names the Inbox doesn’t bring a second Inbox', async () => {
      const mk = await generateKey();
      const a = await engine(alice, mk);
      const localInbox = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
      const task = await createItem(a, localInbox, { title: 'Water the ferns', order: 'a0' });
      await storeProfileKey(a, { spaceId: localInbox, key: await toBase64(await generateKey()) });
      const { records } = await a.backupRecords();
      const { b, inbox } = await accountDevice(new FakeServer(500, account), await generateKey());
      const manifest = { userId: alice, spaces: [] };
      await b.restoreBackup(records, manifest, { masterKey: mk, join: true });
      expect((await inboxes(b)).map((r) => r.id)).toEqual([inbox]);
      expect(await b.storage.get(task)).toMatchObject({ spaceId: inbox });
    });

    it("a backup under another master key opens with it only when it's given", async () => {
      const local = await localProfile();
      const { b } = await accountDevice(new FakeServer(500, account), await generateKey());
      const without = await b.restoreBackup(local.head.records, local.head.manifest);
      expect(without.restored).toBe(0);
      expect(await b.storage.get(local.open)).toBeUndefined();
    });

    it("a list's view type comes along under the new list's ID, and the account's own stays (6zRmgfRH)", async () => {
      const mk = await generateKey();
      const a = await engine(alice, mk);
      const trip = await createList(a, { name: 'Trip', order: 'a0' });
      await setListLayout(a, trip, 'notebook');
      // The backup's Inbox joins the account's: its view type stays the account's (none picked).
      const localInbox = await createList(a, { name: 'Inbox', order: 'a1', inbox: true });
      await setListLayout(a, localInbox, 'board');
      const { head } = await read((await backupOf(a, await generateRecoveryKey(), mk, [])).bytes);
      const server = new FakeServer(500, account);
      const { b, work, inbox } = await accountDevice(server, await generateKey());
      await setListLayout(b, work, 'board');
      const res = await b.restoreBackup(head.records, head.manifest, { masterKey: mk, join: true });
      const now = res.spaces[trip]!;
      const rec = (await b.storage.get(await listLayoutRecordId(b, now)))!;
      expect(rec).toMatchObject({ spaceId: account, keyId: 'master' });
      expect(rec.payload?.type === 'listLayout' && rec.payload.fields).toMatchObject({
        list: now,
        layout: 'notebook',
      });
      const own = (await b.storage.get(await listLayoutRecordId(b, work)))?.payload;
      expect(own?.type === 'listLayout' && own.fields.layout).toBe('board');
      expect(res.spaces[localInbox]).toBe(inbox);
      expect(await b.storage.get(await listLayoutRecordId(b, inbox!))).toBeUndefined();
      const layouts = (await b.storage.all()).filter((r) => r.payload?.type === 'listLayout');
      expect(layouts).toHaveLength(2);
    });
  });

  it("refuses what isn't a backup, or a newer one", async () => {
    const reading = (data: Uint8Array) => readBackup(once(data), { head: async () => {} });
    await expect(reading(new TextEncoder().encode('hello'))).rejects.toThrow(BackupFormatError);
    await expect(reading(new Uint8Array())).rejects.toThrow(BackupFormatError);
    const zip = (manifest: unknown) => {
      const parts: Uint8Array[] = [];
      const z = new Zip((_, c) => void parts.push(c));
      const f = new ZipPassThrough('backup.json');
      z.add(f);
      f.push(new TextEncoder().encode(JSON.stringify(manifest)), true);
      z.end();
      return parts.reduce((a, b) => {
        const out = new Uint8Array(a.length + b.length);
        out.set(a);
        out.set(b, a.length);
        return out;
      }, new Uint8Array());
    };
    await expect(reading(zip({ format: 'ensydo-backup', v: 2 }))).rejects.toThrow(
      BackupTooNewError,
    );
    // Backups made before the rename to Ensydo get past the format check too.
    await expect(reading(zip({ format: 'todo-backup', v: 2 }))).rejects.toThrow(BackupTooNewError);
    await expect(reading(zip({ format: 'other' }))).rejects.toThrow(BackupFormatError);
  });

  describe('entries it reads', () => {
    /** A zip of these entries, deflated or stored. */
    const zipOf = (entries: [string, Uint8Array][], deflate = false) => {
      const parts: Uint8Array[] = [];
      const z = new Zip((_, c) => void parts.push(c));
      for (const [name, data] of entries) {
        const f = deflate ? new ZipDeflate(name, { level: 9 }) : new ZipPassThrough(name);
        z.add(f);
        f.push(data, true);
      }
      z.end();
      const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) out.set(p, (at += p.length) - p.length);
      return out;
    };
    const manifest = async (extra = '') =>
      new TextEncoder().encode(
        JSON.stringify({
          format: 'ensydo-backup',
          v: 1,
          createdAt: new Date().toISOString(),
          userId: alice,
          recovery: await wrapWithRecoveryKey(await generateKey(), await generateRecoveryKey()),
          spaces: [],
          extra,
        }),
      );
    const records = encode([]);

    it('reads a backup as the writer makes it', async () => {
      const { head } = await read(
        zipOf([
          ['backup.json', await manifest()],
          ['records.msgpack', records],
        ]),
      );
      expect(head.records).toEqual([]);
    });

    it('refuses a compressed entry instead of inflating it', async () => {
      // 16 MiB of zeros in a few KiB: inflated, the reader would hold all of it.
      const bomb = zipOf(
        [
          ['backup.json', await manifest()],
          ['records.msgpack', records],
          [`files/${alice}/${fresh}/${alice}`, new Uint8Array(16 * 1024 * 1024)],
        ],
        true,
      );
      expect(bomb.length).toBeLessThan(1024 * 1024);
      await expect(read(bomb)).rejects.toThrow(BackupFormatError);
    });

    it('stops reading an entry once it passes its cap', async () => {
      const big = zipOf([
        ['backup.json', await manifest('x'.repeat(8 * 1024 * 1024))],
        ['records.msgpack', records],
      ]);
      let taken = 0;
      async function* counted() {
        for await (const p of pieces(big, 64 * 1024)) {
          taken += p.length;
          yield p;
        }
      }
      await expect(readBackup(counted(), { head: async () => {} })).rejects.toThrow(
        BackupFormatError,
      );
      expect(taken).toBeLessThan(2 * 1024 * 1024);
    });
  });
});
