import { newId } from '@ensydo/kernel';
import { describe, expect, it, vi } from 'vitest';
import {
  generateKey,
  keyRecordId,
  ownerRecordId,
  readRecordId,
  settingsRecordId,
} from '@ensydo/kernel';
import { toBase64 } from '@ensydo/kernel';
import { mergePayloads, normalize, setFields, timeOf } from '@ensydo/kernel';
import { decryptJson, encryptBytes, encryptJson } from '@ensydo/kernel';
import { RECORD_DICTIONARY } from '../../../test-support/src/record-dictionary';
import { MAX_PAYLOAD_BYTES } from '@ensydo/kernel';
import { deflateSync } from 'fflate';
import { openRecords } from '@ensydo/kernel';
import { canonicalJson } from '@ensydo/kernel';
import type { ItemPayload, Payload, Stamped } from '../../src/types/schema';
import { Hlc } from '@ensydo/kernel';
import { HttpError } from '@ensydo/kernel';
import { mergeIntoMoved, movedIds } from '../internal';
import { draftFate, drafts, letGoDraft, restoreDraft } from '@ensydo/kernel';
import {
  completeItem,
  skipItem,
  undoComplete,
  createHabit,
  setCheckin,
  habitOf,
  updateHabit,
  moveHabit,
  changeChecklist,
  createComment,
  deleteComment,
  editComment,
  markRead,
  markReminderSeen,
  markSeen,
  markLooked,
  registerDevice,
  setChecklistMode,
  updateChecklist,
  setAttachmentDeleted,
  PRUNED,
  createItem,
  createList,
  createSection,
  deleteItem,
  descendantIds,
  deleteSection,
  deleteList,
  moveItem,
  moveTree,
  PAYLOAD_SCHEMA,
  movedRecordId,
  changeItem,
  takeBackCopy,
  trashTree,
  purgeExpired,
  purgeItems,
  restoreFiles,
  purgeList,
  updateItem,
  updateItems,
  updateSettings,
  defaultReminder,
  settingsFields,
  defaultReminderOf,
  DEFAULT_REMINDER,
  createListFrom,
  createTemplate,
  duplicateItem,
  duplicateList,
  listContent,
  updateTemplate,
  withDefaultReminder,
  updateList,
} from '@ensydo/kernel';
import {
  checkKey,
  ensureProfile,
  updateProfile,
  openSpaceKey,
  rotateSpaceKey,
  sealSpaceKey,
  storeSpaceKey,
  trustContact,
} from '@ensydo/kernel';
import { completePendingInvites, nestList, noteInvited, removeFromList } from '@ensydo/kernel';
import type { SharingApi } from '../../src/types/nesting';
import { vouch } from '@ensydo/kernel';
import type { MembersResponse, UserInfo } from '../../src/types/protocol';
import { project } from '@ensydo/kernel';
import { assignedTasks } from '@ensydo/kernel';
import { ownEditsFrom } from '@ensydo/kernel';
import { HISTORY_HOLD_MS, historyEvents } from '@ensydo/kernel';
import {
  LockedError,
  META_REMINDERS_UPLOADED,
  META_RESCUED,
  NewerDataError,
  RecordTooLargeError,
  SyncEngine,
  unsyncedChanges,
} from '@ensydo/kernel';
import type { Received } from '../../src/types/sync/engine';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';
import type { LocalRecord } from '../../src/types/sync/storage';
import type { Transport } from '../../src/types/sync/transport';

const userId = FAKE_USER_ID;

class CountingStorage extends MemoryStorage {
  calls = { all: 0, dirty: 0, bySpace: 0 };
  async all() {
    this.calls.all++;
    return super.all();
  }
  async dirty() {
    this.calls.dirty++;
    return super.dirty();
  }
  async bySpace(spaceId: string) {
    this.calls.bySpace++;
    return super.bySpace(spaceId);
  }
}

/** Records other than activity history, which waits on the device a while (history.ts) */
const withoutHistory = (rs: LocalRecord[]) => rs.filter((r) => r.payload?.type !== 'log');

describe('SyncEngine', () => {
  describe('sync epoch', () => {
    const E1 = '00000000-0000-4000-8000-0000000000e1';
    const E2 = '00000000-0000-4000-8000-0000000000e2';

    it('takes the first epoch it hears of as its own: nothing is pulled or pushed again', async () => {
      const server = new FakeServer();
      const storage = new MemoryStorage();
      const engine = await SyncEngine.create({
        storage,
        transport: server.transport(),
        userId,
        masterKey: await generateKey(),
      });
      const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
      await createItem(engine, list, { title: 'x', order: 'a0' });
      await engine.sync();
      const pushes = server.pushes.length;
      server.epoch = E1;
      await engine.sync();
      expect(server.pushes.length).toBe(pushes);
      expect(await storage.getMeta('syncEpoch')).toBe(E1);
    });

    it('after a restore, pushes what the server lost in its own lists and drops lists it only edited', async () => {
      const server = new FakeServer();
      server.epoch = E1;
      const storage = new MemoryStorage();
      const engine = await SyncEngine.create({
        storage,
        transport: server.transport(),
        userId,
        masterKey: await generateKey(),
        historyHoldMs: 0,
      });
      const inbox = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
      const kept = await createItem(engine, inbox, { title: 'kept', order: 'a0' });
      await engine.sync();
      const restored = new Map(server.records);
      const seq = server.seq;

      // After the dump: a task here, a list of its own, a list someone else shared.
      const lost = await createItem(engine, inbox, { title: 'lost', order: 'a1' });
      const mine = await createList(engine, { name: 'Mine', order: 'a1' });
      const inMine = await createItem(engine, mine, { title: 'in mine', order: 'a0' });
      const shared = await createList(engine, { name: 'Shared', order: 'a2' });
      await createItem(engine, shared, { title: 'in shared', order: 'a0' });
      await engine.sync();
      server.roles.set(shared, 'editor');
      await engine.sync();

      // The restore: the server forgets all of that and starts a new epoch.
      server.records = restored;
      server.spaces = new Set([userId, inbox]);
      server.seq = seq;
      server.epoch = E2;
      await updateItem(engine, kept, { title: 'kept, edited' });
      const pushes = server.pushes.length;
      await engine.sync();

      const titles = (await storage.all())
        .filter((r) => r.payload?.type === 'item')
        .map((r) => (r.payload as ItemPayload).fields.title)
        .sort();
      expect(titles).toEqual(['in mine', 'kept, edited', 'lost']);
      expect(await storage.dirty()).toEqual([]);
      const sent = server.pushes.slice(pushes).flatMap((p) => p.records);
      expect(sent.some((r) => r.space_id === shared)).toBe(false);
      for (const id of [kept, lost, inMine])
        expect([...server.records.values()].some((r) => r.id === id)).toBe(true);
      expect(server.spaces.has(mine)).toBe(true);
      expect(await storage.getMeta('syncEpoch')).toBe(E2);
    });

    it('a line taken out after the dump stays out (zThK91NU)', async () => {
      const server = new FakeServer();
      server.epoch = E1;
      const engine = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId,
        masterKey: await generateKey(),
      });
      const inbox = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
      const id = await createItem(engine, inbox, { title: 'x', body: 'one\nout', order: 'a0' });
      await engine.sync();
      const [restored, seq] = [new Map(server.records), server.seq];
      await updateItem(engine, id, { body: 'one\nin' });
      await engine.sync();
      server.records = restored;
      server.seq = seq;
      server.epoch = E2;
      await engine.sync();
      await engine.sync();
      const fields = ((await engine.storage.get(id))!.payload as ItemPayload).fields;
      expect(fields.body).toBe('one\nin');
    });

    it('deletions made after the dump stay deleted: a purge, a move and a list, on this device or another', async () => {
      const server = new FakeServer();
      server.epoch = E1;
      const mk = await generateKey();
      let now = Date.parse('2026-10-01T12:00:00Z');
      const make = () =>
        SyncEngine.create({
          storage: new MemoryStorage(),
          transport: server.transport(),
          userId,
          masterKey: mk,
          historyHoldMs: 0,
          clock: () => now,
        });
      const a = await make();
      const b = await make();
      const inbox = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
      const other = await createList(a, { name: 'Other', order: 'a1' });
      const doomed = await createList(a, { name: 'Doomed', order: 'a2' });
      const purged = await createItem(a, inbox, { title: 'purged', order: 'a0' });
      const moved = await createItem(a, inbox, { title: 'moved', order: 'a1' });
      await createItem(a, doomed, { title: 'in doomed', order: 'a0' });
      const byB = await createItem(a, inbox, { title: 'purged by b', order: 'a2' });
      const kept = await createItem(a, inbox, { title: 'kept', order: 'a3' });
      await a.sync();
      await b.sync();
      const dump = {
        records: new Map(server.records),
        spaces: new Set(server.spaces),
        deleted: new Set(server.deleted),
        seq: server.seq,
      };

      // After the dump: a deletes for good, moves and deletes a list; b purges one more.
      await purgeItems(a, [purged]);
      const copy = await moveItem(a, moved, other);
      await purgeList(a, doomed);
      await a.sync();
      await b.sync();
      await purgeItems(b, [byB]);
      await b.sync();
      await a.sync();

      // The restore, a week later.
      now += 7 * 24 * 60 * 60 * 1000;
      server.records = dump.records;
      server.spaces = dump.spaces;
      server.deleted = dump.deleted;
      server.seq = dump.seq;
      server.epoch = E2;
      // Either device alone is enough: here b, which never saw the purge made on a as its own.
      await b.sync();
      const titles = async (e: SyncEngine) =>
        (await e.storage.all())
          .flatMap((r) => (r.payload?.type === 'item' ? [r.payload.fields.title] : []))
          .sort();
      expect(await titles(b)).toEqual(['kept', 'moved']);
      expect((await b.storage.get(copy))?.spaceId).toBe(other);
      expect(server.spaces.has(doomed)).toBe(false);
      for (const id of [purged, moved, byB])
        expect([...server.records.values()].find((r) => r.id === id)?.ciphertext).toBeNull();
      await a.sync();
      expect(await titles(a)).toEqual(['kept', 'moved']);
      expect((await a.storage.all()).some((r) => r.spaceId === doomed)).toBe(false);
      expect((await a.storage.get(kept))?.spaceId).toBe(inbox);
      // A new device gets the same.
      const c = await make();
      await c.sync();
      expect(await titles(c)).toEqual(['kept', 'moved']);
    });

    it('what one was not allowed to delete stays after a restore too, whatever one may do by then', async () => {
      const server = new FakeServer();
      server.epoch = E1;
      const mk = await generateKey();
      const make = () =>
        SyncEngine.create({
          storage: new MemoryStorage(),
          transport: server.transport(),
          userId,
          masterKey: mk,
        });
      const a = await make();
      const b = await make();
      const list = await createList(a, { name: 'Shared', order: 'a0' });
      const other = await createList(a, { name: 'Other', order: 'a1' });
      const item = await createItem(a, list, { title: 'x', order: 'a0' });
      await a.sync();
      await b.sync();
      // b deleted both before it heard that it may only view them: the server keeps them.
      for (const id of [list, other]) server.roles.set(id, 'viewer');
      await purgeItems(b, [item]);
      await purgeList(b, other);
      await b.sync();
      expect((await b.storage.get(item))?.payload?.type).toBe('item');

      server.roles.clear();
      server.epoch = E2;
      await b.sync();
      await b.sync();
      expect(server.records.get(`${list}/${item}`)?.ciphertext).toBeTruthy();
      expect(server.spaces.has(other)).toBe(true);
      expect((await b.storage.get(item))?.payload?.type).toBe('item');
      expect((await b.storage.get(other))?.payload?.type).toBe('list');
    });

    it("after a restore, seen marks of the old history don't hide news and reminders upload again", async () => {
      const server = new FakeServer();
      server.epoch = E1;
      const storage = new MemoryStorage();
      const mk = await generateKey();
      const engine = await SyncEngine.create({
        storage,
        transport: server.transport(),
        userId,
        masterKey: mk,
      });
      const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
      await createItem(engine, list, { title: 'x', order: 'a0' });
      await engine.sync();
      const dump = { records: new Map(server.records), spaces: new Set(server.spaces) };
      const seq = server.seq;
      for (let i = 1; i <= 5; i++)
        await createItem(engine, list, { title: `${i}`, order: `b${i}` });
      await engine.sync();
      await markSeen(engine, { [list]: server.seq });
      await markLooked(engine, { [list]: server.seq });
      await storage.setMeta(META_REMINDERS_UPLOADED, 'fingerprint');
      await engine.sync();
      const old = project(await storage.all()).seen.get(list);
      expect(old).toBeGreaterThan(seq);

      // The restore: the dump has the mark from before too (another device wrote it).
      server.records = dump.records;
      server.spaces = dump.spaces;
      server.seq = seq;
      server.epoch = E2;
      await engine.sync();
      expect(project(await storage.all()).seen.get(list)).toBeUndefined();
      expect(project(await storage.all()).looked.get(list)).toBeUndefined();
      expect(await storage.getMeta(META_REMINDERS_UPLOADED)).toBe('');
      // A new mark of the new history is kept, below the old one.
      await markSeen(engine, { [list]: seq + 1 });
      await engine.sync();
      expect(project(await storage.all()).seen.get(list)).toBe(seq + 1);
      const c = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId,
        masterKey: mk,
      });
      await c.sync();
      expect(project(await c.storage.all()).seen.get(list)).toBe(seq + 1);
    });

    it.each(['a new epoch', 'the same epoch'])(
      'after a restore (%s), texts changed since the dump stay as they are here, without the lines deleted since (S1AkmHuz)',
      async (kind) => {
        const server = new FakeServer();
        server.epoch = E1;
        let restart = false;
        const plain = server.transport();
        const engine = await SyncEngine.create({
          storage: new MemoryStorage(),
          transport: {
            ...plain,
            pull: async (cursors, epoch) => {
              const page = await plain.pull(cursors, epoch);
              if (!restart) return page;
              restart = false;
              return { ...page, restart: true };
            },
          },
          userId,
          masterKey: await generateKey(),
          historyHoldMs: 0,
        });
        const was = 'one\ntwo\nthree\nfour';
        const is = 'one\n2\nthree';
        const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
        await updateList(engine, list, { description: was });
        const task = await createItem(engine, list, { title: 'x', body: was, order: 'a0' });
        await engine.sync();
        const dump = { records: new Map(server.records), spaces: new Set(server.spaces) };
        const seq = server.seq;
        await updateItem(engine, task, { body: is });
        await updateList(engine, list, { description: is });
        await engine.sync();

        Object.assign(server, { ...dump, seq });
        if (kind === 'a new epoch') server.epoch = E2;
        else restart = true;
        await engine.sync();
        const text = async (e: SyncEngine) => {
          const fields = async (id: string) =>
            (await e.storage.get(id))?.payload?.fields as Record<string, unknown>;
          return [(await fields(task)).body, (await fields(list)).description];
        };
        expect(restart).toBe(false);
        expect(await text(engine)).toEqual([is, is]);
        expect(await engine.storage.dirty()).toEqual([]);
        expect(server.records.size).toBeGreaterThanOrEqual(dump.records.size);
        const pushes = server.pushes.length;
        await engine.sync();
        expect(server.pushes.length).toBe(pushes);
        expect(await text(engine)).toEqual([is, is]);
      },
    );

    it('forgets deletions after 40 days', async () => {
      const server = new FakeServer();
      server.epoch = E1;
      let now = Date.parse('2026-10-01T12:00:00Z');
      const storage = new MemoryStorage();
      const engine = await SyncEngine.create({
        storage,
        transport: server.transport(),
        userId,
        masterKey: await generateKey(),
        clock: () => now,
      });
      const inbox = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
      const old = await createItem(engine, inbox, { title: 'old', order: 'a0' });
      const recent = await createItem(engine, inbox, { title: 'recent', order: 'a1' });
      await engine.sync();
      await purgeItems(engine, [old]);
      await engine.sync();
      now += 41 * 24 * 60 * 60 * 1000;
      await purgeItems(engine, [recent]);
      await engine.sync();
      const log = JSON.parse((await storage.getMeta('purgeLog'))!) as { id: string }[];
      expect(log.map((e) => e.id)).not.toContain(old);
      expect(log.map((e) => e.id)).toContain(recent);
    });
  });

  it('an old version of a description the server brings back does not undo the newer one', async () => {
    const server = new FakeServer();
    const mk = await generateKey();
    const device = () =>
      SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId,
        masterKey: mk,
      });
    const a = await device();
    const list = await createList(a, { name: 'L', order: 'a0' });
    const item = await createItem(a, list, { title: 'x', order: 'a0', body: 'first' });
    await a.sync();
    const at = [...server.records.keys()].find((k) => k.endsWith(`/${item}`))!;
    const old = server.records.get(at)!;
    await updateItem(a, item, { body: 'second' });
    await a.sync();
    // The server replays the first version as a newer one.
    server.records.set(at, { ...old, seq: ++server.seq });
    for (const e of [a, await device()]) {
      await e.sync();
      await e.sync();
      const p = (await e.storage.get(item))?.payload;
      expect(p?.type === 'item' && p.fields.body).toBe('second');
    }
  });

  it('a sync called during one that fails gets its error, not a sync that went through', async () => {
    // The app's sync loop reads a TypeError as offline (a first sync's "Can't reach the server"):
    // a call that came in meanwhile and resolved instead read as synced.
    const offline = new TypeError('Failed to fetch');
    let fail!: () => void;
    const failed = new Promise<void>((r) => (fail = r));
    const inner = new FakeServer().transport();
    const transport: Transport = {
      ...inner,
      pull: async () => {
        await failed;
        throw offline;
      },
    };
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport,
      userId,
      masterKey: await generateKey(),
    });
    const first = engine.sync();
    const joined = engine.sync();
    fail();
    await Promise.all([expect(first).rejects.toBe(offline), expect(joined).rejects.toBe(offline)]);
  });

  it('what two devices hide in the calendar at once stays hidden on both (kSGRERfk)', async () => {
    const server = new FakeServer();
    const masterKey = await generateKey();
    const device = () =>
      SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId,
        masterKey,
      });
    const [phone, web] = [await device(), await device()];
    const hidden = async (e: SyncEngine) => (await settingsFields(e))?.calendarHidden;
    await updateSettings(phone, { calendarHidden: ['list:a', 'list:b'] });
    await phone.sync();
    await web.sync();
    // The phone hides a routine; the web, which hasn't heard of it, shows a list again.
    await updateSettings(phone, { calendarHidden: ['list:a', 'list:b', 'habit:x'] });
    await updateSettings(web, { calendarHidden: ['list:b'] });
    for (const e of [phone, web, phone, web]) await e.sync();
    expect(await hidden(phone)).toEqual(['list:b', 'habit:x']);
    expect(await hidden(web)).toEqual(['list:b', 'habit:x']);
  });

  it('a hide made before another device updated stays, though that device has no base for it', async () => {
    const server = new FakeServer();
    const masterKey = await generateKey();
    const storage = new MemoryStorage();
    const device = (storage: MemoryStorage) =>
      SyncEngine.create({ storage, transport: server.transport(), userId, masterKey });
    const [phone, web] = [await device(storage), await device(new MemoryStorage())];
    const hidden = async (e: SyncEngine) => (await settingsFields(e))?.calendarHidden;
    await updateSettings(phone, { calendarHidden: [] });
    for (const e of [phone, web]) await e.sync();
    await updateSettings(web, { calendarHidden: ['list:y'] });
    await updateSettings(phone, { calendarHidden: ['list:x'] });
    await phone.sync();
    // The phone's version from before sets kept no base for them.
    await storage.modify([await settingsRecordId(phone)], (r) => {
      const synced = r!.synced as { fields: Record<string, unknown> };
      expect(r!.dirty).toBe(false);
      delete synced.fields.calendarHidden;
      return r;
    });
    for (const e of [web, phone, web]) await e.sync();
    expect((await hidden(phone))?.toSorted()).toEqual(['list:x', 'list:y']);
    expect((await hidden(web))?.toSorted()).toEqual(['list:x', 'list:y']);
  });

  describe('records the server refuses', () => {
    /** A device whose server answers 400 to every push with one of `bad` in it */
    async function refusing(bad: Set<string>) {
      const server = new FakeServer();
      const inner = server.transport();
      const masterKey = await generateKey();
      let tries = 0;
      let refusals = 0;
      const transport: Transport = {
        ...inner,
        push: async (req) => {
          tries++;
          const ids = [...req.records, ...req.purges].map((r) => r.id);
          if ([...ids, ...req.delete_spaces].some((id) => bad.has(id))) {
            refusals++;
            throw new HttpError(400, 'invalid push');
          }
          return inner.push(req);
        },
      };
      const storage = new MemoryStorage();
      /** `step`: how much later every look at the clock is */
      const time = { ahead: 0, step: 0 };
      const clock = () => Date.now() + (time.ahead += time.step);
      /** What `onRefused` said after each sync */
      const told: number[] = [];
      const onRefused = (count: number) => told.push(count);
      const engine = await SyncEngine.create({
        storage,
        transport,
        userId,
        masterKey,
        clock,
        onRefused,
      });
      return { server, storage, engine, time, told, tries: () => tries, refusals: () => refusals };
    }

    it('one doesn’t stop the others, and goes out once the server takes it', async () => {
      const bad = new Set<string>();
      const { server, storage, engine, time, told, tries, refusals } = await refusing(bad);
      const list = await createList(engine, { name: 'L', order: 'a' });
      await engine.sync();
      const ids: string[] = [];
      for (let i = 0; i < 9; i++)
        ids.push(await createItem(engine, list, { title: `t${i}`, order: `a${i}` }));
      const refused = ids[4]!;
      bad.add(refused);
      const there = (id: string) => server.records.has(`${list}/${id}`);

      time.step = 1;
      await engine.sync();
      time.step = 0;
      expect(ids.filter(there)).toEqual(ids.filter((id) => id !== refused));
      // Found by halving, once: not sent again in the same sync's later rounds.
      expect(refusals()).toBeLessThanOrEqual(5);
      // Kept here, still to be sent, but not tried again on every sync.
      expect((await storage.get(refused))!.dirty).toBe(true);
      const before = tries();
      await engine.sync();
      expect(tries()).toBe(before);
      // The app is told after every sync, while it stays refused.
      expect(told).toEqual([0, 1, 1]);

      // Edited: tried again. The rest goes on meanwhile.
      await updateItem(engine, refused, { title: 'edited' });
      await updateItem(engine, ids[0]!, { title: 'other' });
      await engine.sync();
      expect((await storage.get(ids[0]!))!.dirty).toBe(false);
      expect(there(refused)).toBe(false);

      // And after a restart, unedited.
      bad.clear();
      time.ahead = 61 * 60 * 1000;
      await engine.sync();
      expect(there(refused)).toBe(true);
      expect((await storage.get(refused))!.dirty).toBe(false);
      expect(told.at(-1)).toBe(0);
    });

    it('one deleted since no longer counts towards the most that are set aside', async () => {
      const bad = new Set<string>();
      const { storage, engine } = await refusing(bad);
      const list = await createList(engine, { name: 'L', order: 'a' });
      const refuse = async (n: number) => {
        const ids: string[] = [];
        for (let i = 0; i < n; i++)
          ids.push(await createItem(engine, list, { title: `t${i}`, order: `a${i}` }));
        for (const id of ids) bad.add(id);
        return ids;
      };
      const first = await refuse(10);
      await engine.sync();
      await engine.purge(first);
      const [last] = await refuse(1);
      await engine.sync();
      expect((await storage.get(last!))!.dirty).toBe(true);
    });

    it('a purge it refuses doesn’t stop the others, nor a list’s deletion, nor new changes', async () => {
      const bad = new Set<string>();
      const { server, storage, engine, time, told, tries } = await refusing(bad);
      const list = await createList(engine, { name: 'L', order: 'a' });
      const gone = await createList(engine, { name: 'Gone', order: 'b' });
      const ids: string[] = [];
      for (let i = 0; i < 9; i++)
        ids.push(await createItem(engine, list, { title: `t${i}`, order: `a${i}` }));
      await engine.sync();
      const there = (id: string) => server.records.has(`${list}/${id}`);
      const refused = ids[4]!;
      bad.add(refused);
      await engine.purge(ids);
      await purgeList(engine, gone);
      const added = await createItem(engine, list, { title: 'new', order: 'b' });
      await engine.sync();
      expect(ids.filter((id) => server.records.get(`${list}/${id}`)!.ciphertext)).toEqual([
        refused,
      ]);
      expect(server.records.has(`${gone}/${gone}`)).toBe(false);
      expect(there(added)).toBe(true);
      // Still queued, but not tried again on every sync.
      expect(await storage.getMeta('purges')).toContain(refused);
      const before = tries();
      await engine.sync();
      expect(tries()).toBe(before);
      expect(told).toEqual([0, 1, 1]);

      bad.clear();
      time.ahead = 61 * 60 * 1000;
      await engine.sync();
      expect(server.records.get(`${list}/${refused}`)!.ciphertext).toBeNull();
      expect(told.at(-1)).toBe(0);
    });

    it('a server that refuses every purge fails the sync, and they stay queued', async () => {
      const bad = new Set<string>();
      const { storage, engine } = await refusing(bad);
      const list = await createList(engine, { name: 'L', order: 'a' });
      const ids: string[] = [];
      for (let i = 0; i < 20; i++)
        ids.push(await createItem(engine, list, { title: `t${i}`, order: `a${i}` }));
      await engine.sync();
      for (const id of ids) bad.add(id);
      await engine.purge(ids);
      await expect(engine.sync()).rejects.toMatchObject({ status: 400 });
      const queued = await storage.getMeta('purges');
      for (const id of ids) expect(queued).toContain(id);
    });

    it('a list’s deletion it refuses doesn’t stop the others, nor purges, nor new changes', async () => {
      const bad = new Set<string>();
      const { server, storage, engine, time, told, tries } = await refusing(bad);
      const list = await createList(engine, { name: 'L', order: 'a' });
      const old = await createItem(engine, list, { title: 'old', order: 'a' });
      const gone: string[] = [];
      for (let i = 0; i < 5; i++)
        gone.push(await createList(engine, { name: `G${i}`, order: `b${i}` }));
      const refused = gone[2]!;
      const inside = await createItem(engine, refused, { title: 'inside', order: 'a' });
      await engine.sync();
      const there = (id: string) => server.records.has(`${id}/${id}`);
      bad.add(refused);
      for (const id of gone) await purgeList(engine, id);
      await engine.purge([old]);
      const added = await createItem(engine, list, { title: 'new', order: 'b' });
      await engine.sync();
      expect(gone.filter(there)).toEqual([refused]);
      expect(server.records.get(`${list}/${old}`)!.ciphertext).toBeNull();
      expect(server.records.has(`${list}/${added}`)).toBe(true);
      // Still queued and gone here, but not tried again on every sync.
      expect(await storage.getMeta('spaceDeletes')).toBe(JSON.stringify([refused]));
      const before = tries();
      await engine.sync();
      expect(tries()).toBe(before);
      expect(await storage.get(refused)).toBeUndefined();
      expect(await storage.get(inside)).toBeUndefined();
      expect(told).toEqual([0, 1, 1]);

      bad.clear();
      time.ahead = 61 * 60 * 1000;
      await engine.sync();
      expect(there(refused)).toBe(false);
      expect(await storage.getMeta('spaceDeletes')).toBe('[]');
      expect(told.at(-1)).toBe(0);
    });

    it('a server that refuses every list’s deletion fails the sync, and they stay queued', async () => {
      const bad = new Set<string>();
      const { storage, engine } = await refusing(bad);
      const lists: string[] = [];
      for (let i = 0; i < 20; i++)
        lists.push(await createList(engine, { name: `L${i}`, order: `a${i}` }));
      await engine.sync();
      for (const id of lists) bad.add(id);
      for (const id of lists) await purgeList(engine, id);
      await expect(engine.sync()).rejects.toMatchObject({ status: 400 });
      const queued = await storage.getMeta('spaceDeletes');
      for (const id of lists) expect(queued).toContain(id);
    });

    it('a server that refuses everything fails the sync', async () => {
      const bad = new Set<string>();
      const { storage, engine } = await refusing(bad);
      const list = await createList(engine, { name: 'L', order: 'a' });
      for (let i = 0; i < 20; i++)
        bad.add(await createItem(engine, list, { title: `t${i}`, order: `a${i}` }));
      await expect(engine.sync()).rejects.toMatchObject({ status: 400 });
      for (const id of bad) expect((await storage.get(id))!.dirty).toBe(true);
    });
  });

  it('the identity generation never goes down, and a fresh device starts at this build’s', async () => {
    const server = new FakeServer();
    let identity: number | undefined;
    const inner = server.transport();
    const transport: Transport = {
      ...inner,
      pull: async (cursors) => ({
        ...(await inner.pull(cursors)),
        ...(identity ? { identity } : {}),
      }),
    };
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport,
      userId,
      masterKey: await generateKey(),
    });
    // A server that says no generation (1) to a fresh device.
    await engine.sync();
    expect(await engine.identityEpoch()).toBe(2);
    const anna = {
      id: '00000000-0000-4000-8000-0000000000a1',
      email: 'anna@example.org',
      publicKey: await toBase64(await generateKey()),
    };
    await trustContact(engine, anna, true);
    // The server swaps her key: a warning, not taken silently.
    const swapped = { ...anna, publicKey: await toBase64(await generateKey()) };
    expect((await checkKey(engine, swapped)).status).toBe('changed');
    // Said 2, then 1 again: still 2.
    identity = 2;
    await engine.sync();
    // Her pin was made in this generation: a swap now still warns.
    expect((await checkKey(engine, swapped)).status).toBe('changed');
    identity = 1;
    await engine.sync();
    expect(await engine.identityEpoch()).toBe(2);
  });

  describe('drops the server asks for', () => {
    const E1 = '00000000-0000-4000-8000-0000000000e1';
    const E2 = '00000000-0000-4000-8000-0000000000e2';

    it('a restore that no longer lists a list someone else owns keeps what was changed in it here', async () => {
      const server = new FakeServer();
      server.epoch = E1;
      const engine = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId,
        masterKey: await generateKey(),
        historyHoldMs: 0,
      });
      const shared = await createList(engine, { name: 'Shared', order: 'a0' });
      const task = await createItem(engine, shared, { title: 'x', order: 'a0' });
      await engine.sync();
      server.roles.set(shared, 'editor');
      await engine.sync();
      await updateItem(engine, task, { title: 'edited here' });
      const section = await createSection(engine, shared, { name: 'New', order: 'a0' });
      // A new epoch whose spaces leave the list out.
      server.spaces.delete(shared);
      server.epoch = E2;
      const warned: string[] = [];
      const warn = console.warn;
      console.warn = (msg: string) => void warned.push(msg);
      try {
        await engine.sync();
      } finally {
        console.warn = warn;
      }
      expect(await engine.storage.get(task)).toBeUndefined();
      const kept = (await engine.rescued()).find((k) => k.id === task);
      expect(kept?.payload.type === 'item' && kept.payload.fields.title).toBe('edited here');
      // What drafts can't hold isn't dropped without a word.
      expect(warned.some((w) => w.includes(`${section} (section)`))).toBe(true);
    });

    for (const path of ['records', 'deletions'] as const)
      it(`a push answered with a list still listed as deleted (${path}) keeps its key and owner records`, async () => {
        const server = new FakeServer();
        const lie: { space?: string } = {};
        const inner = server.transport();
        const transport: Transport = {
          ...inner,
          push: async (req) => {
            const res = await inner.push(req);
            return lie.space ? { ...res, deleted_spaces: [...res.deleted_spaces, lie.space] } : res;
          },
        };
        const engine = await SyncEngine.create({
          storage: new MemoryStorage(),
          transport,
          userId,
          masterKey: await generateKey(),
          historyHoldMs: 0,
        });
        const list = await createList(engine, { name: 'L', order: 'a0' });
        const task = await createItem(engine, list, { title: 'x', order: 'a0' });
        const other = await createList(engine, { name: 'Other', order: 'a1' });
        await engine.sync();
        lie.space = list;
        if (path === 'records') await updateItem(engine, task, { title: 'edited' });
        else await engine.deleteSpace(other);
        const warn = console.warn;
        console.warn = () => {};
        try {
          await engine.sync();
        } finally {
          console.warn = warn;
        }
        const keyId = await keyRecordId(engine, list, 1);
        const ownerId = await ownerRecordId(engine, list);
        for (const id of [keyId, ownerId]) {
          expect((await engine.storage.get(id))?.payload).toBeTruthy();
          expect(server.records.get(`${userId}/${id}`)?.ciphertext).toBeTruthy();
        }
      });
  });

  it('stops pushing when the only dirty records have no key yet', async () => {
    const storage = new CountingStorage();
    const engine = await SyncEngine.create({
      storage,
      transport: new FakeServer().transport(),
      userId,
      masterKey: await generateKey(),
    });
    const space = '00000000-0000-4000-8000-0000000000aa';
    await engine.write(
      { spaceId: space, id: await newId(), keyId: `${space}:1` },
      () =>
        ({
          type: 'item',
          schema: 4,
          t: '0',
          fields: {},
        }) as never,
    );
    // Its list's own record, as every list made on a device has.
    await engine.write(
      { spaceId: space, id: space, keyId: `${space}:1` },
      () =>
        ({
          type: 'list',
          schema: 4,
          t: '0',
          fields: {},
        }) as never,
    );
    storage.calls.dirty = 0;
    await engine.sync();
    // Once for what the pull asks about, once for the push: no second round of it.
    expect(storage.calls.dirty).toBe(2);
    expect(await storage.dirty()).toHaveLength(2);
  });

  it('tells onReceived what a sync brought in, not its own writes; items say who made and assigned them', async () => {
    const server = new FakeServer();
    const mk = await generateKey();
    const received: Received[][] = [];
    const first = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
      onReceived: (r) => received.push(r),
    });
    const list = await createList(first, { name: 'Inbox', order: 'a0', inbox: true });
    await first.sync();
    received.length = 0;
    const other = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
    });
    await other.sync();
    const id = await createItem(other, list, { title: 'x', order: 'a0' });
    await other.sync();
    await first.sync();
    const got = received.flat().filter((r) => r.id === id);
    expect(got).toHaveLength(1);
    expect(got[0]!.before).toBeNull();
    const made = got[0]!.after;
    expect(made.type === 'item' && made.fields.createdBy).toBe(userId);
    expect(made.type === 'item' && made.fields.assignedBy).toBeUndefined();

    // Assigning notes who did it, with the same timestamp; first's own writes aren't reported.
    await updateItem(other, id, { assignee: 'someone' });
    await other.sync();
    received.length = 0;
    await updateItem(first, id, { title: 'y' });
    await first.sync();
    const after = received.flat().find((r) => r.id === id)!.after;
    if (after.type !== 'item') throw new Error('not an item');
    expect(after.fields.assignedBy).toBe(userId);
    expect(timeOf(after, 'assignedBy')).toBe(timeOf(after, 'assignee'));
    received.length = 0;
    await first.sync();
    expect(received).toHaveLength(0);

    // The same assignee again changes nothing; completing notes who did it, reopening clears it.
    const local = async () => {
      const p = (await first.storage.get(id))!.payload!;
      if (p.type !== 'item') throw new Error('not an item');
      return p;
    };
    const stamp = timeOf(await local(), 'assignedBy');
    await updateItem(first, id, { assignee: 'someone', title: 'z' });
    expect(timeOf(await local(), 'assignedBy')).toBe(stamp);
    await updateItem(first, id, { completedAt: '2026-10-19T08:00:00.000Z' });
    expect((await local()).fields.completedBy).toBe(userId);
    await updateItem(first, id, { completedAt: null });
    expect((await local()).fields.completedBy ?? null).toBeNull();
  });

  it('starts without scanning the records, and keeps its clock above stored timestamps', async () => {
    const server = new FakeServer();
    const storage = new CountingStorage();
    const mk = await generateKey();
    const first = await SyncEngine.create({
      storage,
      transport: server.transport(),
      userId,
      masterKey: mk,
    });
    const list = await createList(first, { name: 'Inbox', order: 'a0', inbox: true });
    await first.sync();
    // A timestamp from a device that is ahead, merged on a pull.
    const ahead = Date.now() + 60_000;
    const other = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
      clock: () => ahead,
    });
    await other.sync();
    await updateItem(other, await createItem(other, list, { title: 'x', order: 'a0' }), {});
    await other.sync();
    await first.sync();
    const newest = first.hlc.latest()!;

    storage.calls.all = 0;
    const second = await SyncEngine.create({
      storage,
      transport: server.transport(),
      userId,
      masterKey: mk,
    });
    expect(storage.calls.all).toBe(0);
    expect(second.now() > newest).toBe(true);
  });

  it('scans once to find the clock of a database from before it was saved', async () => {
    const storage = new CountingStorage();
    const mk = await generateKey();
    const first = await SyncEngine.create({
      storage,
      transport: new FakeServer().transport(),
      userId,
      masterKey: mk,
    });
    await createList(first, { name: 'Inbox', order: 'a0', inbox: true });
    const newest = first.hlc.latest()!;
    await storage.setMeta('clock', '');
    storage.calls.all = 0;
    const again = await SyncEngine.create({
      storage,
      transport: new FakeServer().transport(),
      userId,
      masterKey: mk,
    });
    expect(storage.calls.all).toBe(1);
    expect(again.now() > newest).toBe(true);
    expect(await storage.getMeta('clock')).toBeTruthy();
  });

  it('deletes a space through the space index, not a scan', async () => {
    const storage = new CountingStorage();
    const engine = await SyncEngine.create({
      storage,
      transport: new FakeServer().transport(),
      userId,
      masterKey: await generateKey(),
    });
    const list = await createList(engine, { name: 'L', order: 'a0' });
    const item = await createItem(engine, list, { title: 't', order: 'a0' });
    storage.calls.all = 0;
    storage.calls.bySpace = 0;
    await engine.deleteSpace(list);
    expect(storage.calls.all).toBe(0);
    expect(storage.calls.bySpace).toBe(1);
    expect(await storage.get(item)).toBeUndefined();
    expect(await storage.get(list)).toBeUndefined();
  });

  it('a list deleted before it was ever synced leaves no key behind, here or on the server', async () => {
    const server = new FakeServer();
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: await generateKey(),
    });
    const kept = await createList(engine, { name: 'Kept', order: 'a0' });
    await engine.sync();
    const list = await createList(engine, { name: 'L', order: 'a1' });
    const keyId = await keyRecordId(engine, list, 1);
    expect(await engine.storage.get(keyId)).toBeTruthy();
    await engine.deleteSpace(list);
    expect(await engine.storage.get(keyId)).toBeUndefined();
    await engine.sync();
    expect(server.records.get(`${userId}/${keyId}`)?.ciphertext ?? null).toBeNull();
    expect(server.spaces.has(list)).toBe(false);
    expect(await engine.storage.get(await keyRecordId(engine, kept, 1))).toBeTruthy();
  });

  it("a list the server won't delete comes back readable, also when it was deleted while starting over", async () => {
    const server = new FakeServer();
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: await generateKey(),
    });
    const list = await createList(engine, { name: 'L', order: 'a0' });
    const item = await createItem(engine, list, { title: 't', order: 'a0' });
    await engine.sync();
    // Handed over on another device, and the server came back from a dump: this one pulls from
    // the start again (its cursors are gone), and hasn't got far yet.
    server.roles.set(list, 'editor');
    await engine.storage.setMeta('cursors', '{}');
    await engine.deleteSpace(list);
    await engine.sync();
    await engine.sync();
    expect((await engine.storage.get(item))?.payload).toMatchObject({ fields: { title: 't' } });
    const key = await keyRecordId(engine, list, 1);
    expect(server.records.get(`${userId}/${key}`)?.ciphertext).toBeTruthy();
  });

  it('counts deletions for good and list deletions waiting to go out as unsynced', async () => {
    const server = new FakeServer();
    const storage = new MemoryStorage();
    const engine = await SyncEngine.create({
      storage,
      transport: server.transport(),
      userId,
      masterKey: await generateKey(),
    });
    const list = await createList(engine, { name: 'L', order: 'a0' });
    const other = await createList(engine, { name: 'M', order: 'a1' });
    const item = await createItem(engine, list, { title: 't', order: 'a0' });
    await engine.sync();
    expect(await unsyncedChanges(storage)).toBe(0);
    // The server can't be reached: the records go here, the deletions wait in their queues.
    (engine as unknown as { transport: Transport }).transport = {
      ...server.transport(),
      push: () => Promise.reject(new Error('offline')),
    };
    await purgeItems(engine, [item]);
    expect(await storage.get(item)).toBeUndefined();
    expect(await unsyncedChanges(storage)).toBe(1);
    await engine.deleteSpace(other);
    expect(await unsyncedChanges(storage)).toBe(2);
  });

  it('says whether a sync would push: edits and deletions made here, not what came in', async () => {
    const server = new FakeServer();
    const opts = { transport: server.transport(), userId, masterKey: await generateKey() };
    const engine = await SyncEngine.create({ storage: new MemoryStorage(), ...opts });
    expect(await engine.hasChangesToPush()).toBe(false);
    const list = await createList(engine, { name: 'L', order: 'a0' });
    expect(await engine.hasChangesToPush()).toBe(true);
    await engine.sync();
    expect(await engine.hasChangesToPush()).toBe(false);
    await engine.deleteSpace(list);
    expect(await engine.hasChangesToPush()).toBe(true);
    await engine.sync();
    expect(await engine.hasChangesToPush()).toBe(false);

    // Another device's edit, pulled here: nothing to send back.
    const other = await SyncEngine.create({ storage: new MemoryStorage(), ...opts });
    await other.sync();
    const there = await createList(other, { name: 'There', order: 'a1' });
    await createItem(other, there, { title: 'there', order: 'a0' });
    await other.sync();
    await engine.sync();
    expect((await engine.spaces()).some((s) => s.id === there)).toBe(true);
    expect(await engine.hasChangesToPush()).toBe(false);
  });

  it('starts over from the server with local data from before schema 4', async () => {
    const storage = new MemoryStorage();
    await storage.setMeta('clock', '001792319834748-0000-211f3780643b822d');
    await storage.modify(['x'], () => ({
      id: 'x',
      spaceId: userId,
      keyId: 'master',
      payload: { type: 'item', schema: 3, fields: {} } as never,
      seq: 1,
      dirty: false,
      rev: 1,
      synced: null,
      pending: null,
    }));
    const opts = { storage, transport: new FakeServer().transport(), userId };
    const e = await SyncEngine.create(opts);
    expect(await storage.all()).toEqual([]);
    expect(await storage.getMeta('cursors')).toBe('{}');
    expect(e.now()).toMatch(/^[0-9a-z]+$/);
    // Once: what it writes now stays.
    await storage.modify(['y'], () => ({
      id: 'y',
      spaceId: userId,
      keyId: 'master',
      payload: null,
      seq: 0,
      dirty: false,
      rev: 0,
      synced: null,
      pending: null,
    }));
    await SyncEngine.create(opts);
    expect(await storage.get('y')).toBeDefined();
  });

  it('opens with one round of storage reads and no write when nothing changed (2Qf6W0KK)', async () => {
    // At an app start its reads wait behind the early read of the records: each one after
    // another waited again (unlocked→ready took hundreds of ms).
    class CountingStorage extends MemoryStorage {
      rounds = 0;
      reading = 0;
      writes: string[] = [];
      override async getMeta(key: string) {
        if (this.reading++ === 0) this.rounds++;
        await new Promise<void>((r) => setTimeout(r, 1));
        this.reading--;
        return super.getMeta(key);
      }
      override async setMeta(key: string, value: string) {
        this.writes.push(key);
        return super.setMeta(key, value);
      }
    }
    const storage = new CountingStorage();
    const opts = { storage, transport: new FakeServer().transport(), userId };
    const first = await SyncEngine.create({ ...opts, masterKey: await generateKey() });
    await createList(first, { name: 'A', order: 'a0' });
    const clock = (await storage.getMeta('clock'))!;
    expect(clock).toBeTruthy();
    storage.rounds = 0;
    storage.writes = [];
    // (Locked: an unlocked one rekeys the personal space meanwhile, sync's own business.)
    const again = await SyncEngine.create(opts);
    expect(storage.rounds).toBe(1);
    expect(storage.writes).toEqual([]);
    // Its clock goes on from the stored one.
    expect(again.now() > clock).toBe(true);
  });

  it('refuses to open local data of a newer schema, and keeps it as it is (0pTdpHbX)', async () => {
    // An older build (a cached tab, an old CLI, a desktop app put back) after a newer one.
    const storage = new MemoryStorage();
    await storage.setMeta('payloadSchema', '5');
    await storage.setMeta('cursors', '{"s":7}');
    await storage.modify(['x'], () => ({
      id: 'x',
      spaceId: userId,
      keyId: 'master',
      payload: { type: 'item', schema: 5, fields: {} } as never,
      seq: 0,
      dirty: true,
      rev: 1,
      synced: null,
      pending: null,
    }));
    const opts = { storage, transport: new FakeServer().transport(), userId };
    await expect(SyncEngine.create(opts)).rejects.toBeInstanceOf(NewerDataError);
    expect((await storage.get('x'))?.dirty).toBe(true);
    expect(await storage.getMeta('payloadSchema')).toBe('5');
    expect(await storage.getMeta('cursors')).toBe('{"s":7}');
  });

  it('waits for beforeMerge before merging (FexwPUA7); an edit made meanwhile is merged with', async () => {
    const server = new FakeServer();
    const mk = await generateKey();
    let open: () => void = () => {};
    let holding = false;
    let held = 0;
    const first = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
      beforeMerge: () => {
        if (!holding) return Promise.resolve();
        held++;
        return new Promise<void>((resolve) => (open = resolve));
      },
    });
    const list = await createList(first, { name: 'Inbox', order: 'a0', inbox: true });
    const task = await createItem(first, list, { title: 'Before', order: 'a0' });
    await first.sync();
    const other = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
    });
    await other.sync();
    await updateItem(other, task, { title: 'From the other device' });
    await other.sync();

    holding = true;
    const syncing = first.sync();
    for (let i = 0; i < 50 && !held; i++) await new Promise<void>((r) => setTimeout(() => r(), 0));
    expect(held).toBe(1);
    // Held: nothing pulled is stored yet, and this device's own edit goes in meanwhile.
    const fields = async () => ((await first.storage.get(task))?.payload as ItemPayload).fields;
    expect((await fields()).title).toBe('Before');
    await updateItem(first, task, { priority: 3 });
    holding = false;
    open();
    await syncing;
    expect(await fields()).toMatchObject({ title: 'From the other device', priority: 3 });
    // And both devices end up the same.
    await first.sync();
    await other.sync();
    expect(((await other.storage.get(task))?.payload as ItemPayload).fields).toMatchObject({
      title: 'From the other device',
      priority: 3,
    });
  });

  it("tells beforeMerge how long the merge waited already, over a big page's steps", async () => {
    class SteppedStorage extends MemoryStorage {
      async modifyInSteps(
        ids: string[],
        fn: (cur: LocalRecord | undefined, id: string) => LocalRecord | undefined,
        pause: () => Promise<void>,
      ) {
        for (let at = 0; at < ids.length; at += 100) {
          if (at) await pause();
          await this.modify(ids.slice(at, at + 100), fn);
        }
      }
    }
    const server = new FakeServer();
    const mk = await generateKey();
    let now = 1_000_000;
    const heldBefore: number[] = [];
    let holding = false;
    const first = await SyncEngine.create({
      storage: new SteppedStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
      clock: () => now,
      beforeMerge: async (held) => {
        if (!holding) return;
        heldBefore.push(held);
        // Each hold takes 50 ms.
        now += 50;
      },
    });
    const list = await createList(first, { name: 'Inbox', order: 'a0', inbox: true });
    await first.sync();
    const other = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
    });
    await other.sync();
    for (let i = 0; i < 250; i++) await createItem(other, list, { title: `t${i}`, order: `a${i}` });
    await other.sync();
    holding = true;
    await first.sync();
    // The merge of the 250 in three steps: held before it and before its second and third step,
    // told what it waited so far. (Another merge of the sync starts again from 0.)
    expect(heldBefore.slice(-3)).toEqual([0, 50, 100]);
  });

  it("counts pulled pages, empty ones and records, and their apply time without beforeMerge's waits", async () => {
    let now = 1_000_000;
    class SlowStorage extends MemoryStorage {
      override async modify(
        ids: string[],
        fn: (cur: LocalRecord | undefined, id: string) => LocalRecord | undefined,
      ) {
        // Each merge write takes 7 ms.
        now += 7;
        return super.modify(ids, fn);
      }
    }
    const server = new FakeServer();
    const mk = await generateKey();
    const first = await SyncEngine.create({
      storage: new SlowStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
      clock: () => now,
      // Each wait for a motion: 500 ms, not the page's.
      beforeMerge: async () => void (now += 500),
    });
    const list = await createList(first, { name: 'Inbox', order: 'a0', inbox: true });
    await first.sync();
    // (The next pulls bring its own records back once, the settings naming the Inbox last.)
    await first.sync();
    await first.sync();
    Object.assign(first.pulled, { pages: 0, empty: 0, records: 0, applyMs: 0, applyMaxMs: 0 });
    await first.sync();
    expect(first.pulled).toMatchObject({ pages: 1, empty: 1, records: 0 });
    const other = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
    });
    await other.sync();
    for (let i = 0; i < 3; i++) await createItem(other, list, { title: `t${i}`, order: `a${i}` });
    await other.sync();
    await first.sync();
    expect(first.pulled).toMatchObject({ pages: 2, empty: 1, records: 3 });
    expect(first.pulled.applyMaxMs).toBeGreaterThan(0);
    expect(first.pulled.applyMaxMs).toBeLessThan(500);
    expect(first.pulled.applyMs).toBe(first.pulled.applyMaxMs);
  });

  it('merges a big page in steps (a0A0osC8), a small one at once; each record told once', async () => {
    /** Steps as the app's storage takes them: every record merged once ahead, then again at the write */
    class SteppedStorage extends MemoryStorage {
      stepped: number[] = [];
      async modifyInSteps(
        ids: string[],
        fn: (cur: LocalRecord | undefined, id: string) => LocalRecord | undefined,
        pause: () => Promise<void>,
      ) {
        this.stepped.push(ids.length);
        for (const id of ids) fn(await this.get(id), id);
        await pause();
        await this.modify(ids, fn);
      }
    }
    const server = new FakeServer();
    const mk = await generateKey();
    const received: Received[] = [];
    const storage = new SteppedStorage();
    const first = await SyncEngine.create({
      storage,
      transport: server.transport(),
      userId,
      masterKey: mk,
      onReceived: (r) => received.push(...r),
    });
    const list = await createList(first, { name: 'Inbox', order: 'a0', inbox: true });
    await first.sync();
    const other = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
    });
    await other.sync();
    const ids: string[] = [];
    for (let i = 0; i < 150; i++)
      ids.push(await createItem(other, list, { title: `t${i}`, order: `a${i}` }));
    await other.sync();
    received.length = 0;
    await first.sync();
    expect(storage.stepped.some((n) => n >= 150)).toBe(true);
    const told = received.filter((r) => ids.includes(r.id));
    expect(told).toHaveLength(150);
    expect(told.every((r) => r.before === null)).toBe(true);
    expect((await first.storage.getMany(ids)).every((r) => r?.payload?.type === 'item')).toBe(true);
    // A few: at once.
    storage.stepped.length = 0;
    await updateItem(other, ids[0]!, { title: 'again' });
    await other.sync();
    received.length = 0;
    await first.sync();
    expect(storage.stepped).toEqual([]);
    expect(received.find((r) => r.id === ids[0])?.before).not.toBeNull();
  });

  it('merges items whose key arrives on a later page', async () => {
    const server = new FakeServer(2);
    const mk = await generateKey();
    const a = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
    });
    const list = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
    await a.sync();
    const ids = [];
    for (let i = 0; i < 3; i++)
      ids.push(await createItem(a, list, { title: `t${i}`, order: `a${i}` }));
    await a.sync();
    // Give the key record the highest seq (key records are never rewritten, so on the server):
    // b sees the items before the key.
    const keyId = await keyRecordId(a, list, 1);
    const keyRow = server.records.get(`${userId}/${keyId}`)!;
    server.records.set(`${userId}/${keyId}`, { ...keyRow, seq: ++server.seq });
    expect(server.records.get(`${userId}/${keyId}`)?.seq).toBe(server.seq);

    const storage = new MemoryStorage();
    const b = await SyncEngine.create({
      storage,
      transport: server.transport(),
      userId,
      masterKey: mk,
    });
    await b.sync();
    const titles = (await storage.all()).flatMap((r) =>
      r.payload?.type === 'item' ? [r.payload.fields.title] : [],
    );
    expect(titles.sort()).toEqual(['t0', 't1', 't2']);
    expect(await storage.pending()).toEqual([]);
  });

  it('keeps an edit made while a push is in flight', async () => {
    const server = new FakeServer();
    const mk = await generateKey();
    let id = '';
    let edited = false;
    const storage = new MemoryStorage();
    const engine: SyncEngine = await SyncEngine.create({
      storage,
      userId,
      masterKey: mk,
      transport: server.transport({
        beforePush: async () => {
          if (id && !edited) {
            edited = true;
            await updateItem(engine, id, { title: 'edited during push' });
          }
        },
      }),
    });
    const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
    id = await createItem(engine, list, { title: 'original', order: 'a0' });
    await engine.sync();
    expect(edited).toBe(true);
    // The edit is still marked dirty after the first push and goes out in the next round.
    expect(withoutHistory(await storage.dirty())).toEqual([]);
    const fresh = new MemoryStorage();
    const other = await SyncEngine.create({
      storage: fresh,
      transport: server.transport(),
      userId,
      masterKey: mk,
    });
    await other.sync();
    const rec = await fresh.get(id);
    expect(rec?.payload?.type === 'item' && rec.payload.fields.title).toBe('edited during push');
  });

  it('keeps records that fail validation pending and syncs everything else', async () => {
    const server = new FakeServer();
    const mk = await generateKey();
    const a = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
    });
    const list = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
    const ok = await createItem(a, list, { title: 'fine', order: 'a0' });
    // As a newer client (a value this one doesn't know) or a broken one (no HLC) would write them.
    const bad = [await newId(), await newId()];
    const fields = { kind: 'task', title: 'x', body: '', completedAt: null, order: 'a1' };
    await a.writeMany(
      bad.map((id) => ({ spaceId: list, id, keyId: `${list}:1` })),
      (_, ref) =>
        (ref.id === bad[0]
          ? { type: 'item', schema: 4, t: a.now(), fields: { ...fields, kind: 'calendar' } }
          : { type: 'item', schema: 4, t: 'not-an-hlc', fields }) as never,
    );
    await a.sync();
    const storage = new MemoryStorage();
    const b = await SyncEngine.create({
      storage,
      transport: server.transport(),
      userId,
      masterKey: mk,
    });
    await b.sync();
    await b.sync();
    const rec = await storage.get(ok);
    expect(rec?.payload?.type === 'item' && rec.payload.fields.title).toBe('fine');
    for (const id of bad) {
      const r = await storage.get(id);
      expect(r?.payload).toBeNull();
      expect(r?.pending).not.toBeNull();
    }
  });

  it('cannot read records with a different master key', async () => {
    const server = new FakeServer();
    const a = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: await generateKey(),
    });
    await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
    await a.sync();
    const storage = new MemoryStorage();
    const b = await SyncEngine.create({
      storage,
      transport: server.transport(),
      userId,
      masterKey: await generateKey(),
    });
    await b.sync();
    const all = await storage.all();
    // Key, owner and list record, and the settings, which name the Inbox.
    expect(all.length).toBe(4);
    for (const rec of all) {
      expect(rec.payload).toBeNull();
      expect(rec.pending).not.toBeNull();
    }
  });

  it('says once per record version why it cannot read it, not on every sync', async () => {
    const server = new FakeServer();
    const a = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: await generateKey(),
    });
    await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
    await a.sync();
    const b = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: await generateKey(),
    });
    const warned: string[] = [];
    const warn = console.warn;
    console.warn = (msg: string) => void warned.push(msg);
    try {
      await b.sync();
      await b.sync();
    } finally {
      console.warn = warn;
    }
    // The key, owner and settings records (master key); the list record waits for its key, unread.
    expect(warned).toHaveLength(3);
    for (const w of warned)
      expect(w).toMatch(
        /failed to decrypt: Record could not be decrypted \(master key, personal space, seq \d+\)$/,
      );
  });

  it('does not open a record that failed to unpack again at the next sync', async () => {
    const server = new FakeServer();
    const opened: string[] = [];
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: await generateKey(),
      openRecords: (jobs) => {
        opened.push(...jobs.map((j) => j.address.id));
        return openRecords(jobs);
      },
    });
    const list = await createList(engine, { name: 'Shared', order: 'a0' });
    const item = await createItem(engine, list, { title: 'x', order: 'a0' });
    await engine.sync();
    opened.length = 0;
    // A member writes a deflate bomb under the list's key.
    const keyId = `${list}:1`;
    const bomb = deflateSync(new Uint8Array(MAX_PAYLOAD_BYTES + 10).fill(32), {
      dictionary: RECORD_DICTIONARY,
    });
    const at = `${list}/${item}`;
    server.records.set(at, {
      ...server.records.get(at)!,
      key_id: keyId,
      ciphertext: await encryptBytes(
        { spaceId: list, id: item, keyId },
        (await engine.spaceKey(list, 1))!,
        bomb,
      ),
      seq: ++server.seq,
    });
    const warn = console.warn;
    console.warn = () => {};
    try {
      await engine.sync();
      expect(opened.filter((id) => id === item)).toHaveLength(1);
      expect((await engine.storage.get(item))?.pending).not.toBeNull();
      await engine.sync();
      await engine.sync();
    } finally {
      console.warn = warn;
    }
    // Still kept pending, never unpacked again.
    expect(opened.filter((id) => id === item)).toHaveLength(1);
    expect((await engine.storage.get(item))?.pending).not.toBeNull();
  });

  it('puts each list in its own space, with its key in the personal space', async () => {
    const server = new FakeServer();
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: await generateKey(),
    });
    const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
    const item = await createItem(engine, list, { title: 't', order: 'a0' });
    await engine.sync();
    const stored = [...server.records.values()].map((r) => [r.space_id, r.id, r.key_id]);
    expect(stored).toEqual(
      expect.arrayContaining([
        [userId, await keyRecordId(engine, list, 1), 'master'],
        [list, list, `${list}:1`],
        [list, item, `${list}:1`],
      ]),
    );
  });

  it('ignores a record whose key belongs to another space', async () => {
    const server = new FakeServer();
    const mk = await generateKey();
    const a = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
    });
    const list = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
    await a.sync();
    // The server moves the list record into the personal space.
    const rec = server.records.get(`${list}/${list}`)!;
    server.records.set(`${userId}/${list}`, { ...rec, space_id: userId, seq: ++server.seq });
    server.records.delete(`${list}/${list}`);
    const storage = new MemoryStorage();
    const b = await SyncEngine.create({
      storage,
      transport: server.transport(),
      userId,
      masterKey: mk,
    });
    await b.sync();
    expect((await storage.get(list))?.payload).toBeNull();
  });

  it('works locked: edits are kept, syncing waits for the master key', async () => {
    const server = new FakeServer();
    const mk = await generateKey();
    const storage = new MemoryStorage();
    // Unlocked once on this device: it kept the ID key, which personal record IDs are made with.
    const before = await SyncEngine.create({ storage, transport: server.transport(), userId });
    before.unlock(mk);
    await before.idKey();
    const a = await SyncEngine.create({ storage, transport: server.transport(), userId });
    expect(a.locked).toBe(true);
    const list = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
    await createItem(a, list, { title: 'offline', order: 'a0' });
    await expect(a.sync()).rejects.toBeInstanceOf(LockedError);
    a.unlock(mk);
    await a.sync();
    expect(withoutHistory(await storage.dirty())).toEqual([]);
    // Key, owner, list, task and settings (which list is the Inbox).
    expect(server.records.size).toBe(5);
  });

  it('splits pushes by size, so large records never exceed the request limit', async () => {
    const server = new FakeServer();
    const storage = new MemoryStorage();
    const engine = await SyncEngine.create({
      storage,
      transport: server.transport(),
      userId,
      masterKey: await generateKey(),
    });
    const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
    // Random text, which doesn't compress (records are compressed before they're encrypted).
    const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const big = Array.from(
      { length: 400 * 1024 },
      () => letters[Math.floor(Math.random() * letters.length)],
    ).join('');
    for (let i = 0; i < 20; i++)
      await createItem(engine, list, { title: `t${i}`, body: big, order: `a${i}` });
    await engine.sync();
    expect(withoutHistory(await storage.dirty())).toEqual([]);
    // The 20 tasks, the list, its key and owner records, the settings (which is the Inbox).
    expect(server.records.size).toBe(24);
    expect(server.pushes.length).toBeGreaterThan(1);
  });

  it('sends many changes in few requests, also after a large one', async () => {
    const server = new FakeServer();
    const storage = new MemoryStorage();
    const engine = await SyncEngine.create({
      storage,
      transport: server.transport(),
      userId,
      masterKey: await generateKey(),
    });
    const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
    // Fourteen of these are more than one request takes.
    const noise = () =>
      Array.from({ length: 100 }, () =>
        btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(3072)))),
      ).join('');
    for (let i = 0; i < 15; i++)
      await createItem(engine, list, { title: `t${i}`, body: noise(), order: `a${i}` });
    for (let i = 0; i < 300; i++)
      await createItem(engine, list, { title: `s${i}`, order: `b${i}` });
    await engine.sync();
    expect(withoutHistory(await storage.dirty())).toEqual([]);
    expect(server.pushes.length).toBeLessThanOrEqual(4);
  });

  it('refuses to save a record that is too large to sync', async () => {
    const server = new FakeServer();
    const storage = new MemoryStorage();
    const engine = await SyncEngine.create({
      storage,
      transport: server.transport(),
      userId,
      masterKey: await generateKey(),
    });
    const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
    const id = await createItem(engine, list, { title: 'ok', order: 'a0' });
    await expect(updateItem(engine, id, { body: 'x'.repeat(600 * 1024) })).rejects.toBeInstanceOf(
      RecordTooLargeError,
    );
    const rec = await storage.get(id);
    expect(rec?.payload?.type === 'item' && (rec.payload.fields.body ?? '')).toBe('');
    await engine.sync();
    expect(withoutHistory(await storage.dirty())).toEqual([]);
  });

  it('writes several items at once: all of them or none', async () => {
    const storage = new MemoryStorage();
    const engine = await SyncEngine.create({
      storage,
      transport: new FakeServer().transport(),
      userId,
      masterKey: await generateKey(),
    });
    const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
    const a = await createItem(engine, list, { title: 'a', order: 'a0' });
    const b = await createItem(engine, list, { title: 'b', order: 'a1' });
    const title = async (id: string) => {
      const rec = await storage.get(id);
      return rec?.payload?.type === 'item' ? rec.payload.fields.title : undefined;
    };
    await expect(
      updateItems(engine, [
        { id: a, changes: { title: 'a2' } },
        { id: b, changes: { body: 'x'.repeat(600 * 1024) } },
      ]),
    ).rejects.toBeInstanceOf(RecordTooLargeError);
    expect([await title(a), await title(b)]).toEqual(['a', 'b']);
    await updateItems(engine, [
      { id: a, changes: { title: 'a2', order: 'a2' } },
      { id: b, changes: { title: 'b2' } },
    ]);
    expect([await title(a), await title(b)]).toEqual(['a2', 'b2']);
  });

  it('a local edit wins over a value written by a device whose clock was far ahead', async () => {
    const server = new FakeServer();
    const mk = await generateKey();
    const now = 1_800_000_000_000;
    const a = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
      clock: () => now,
    });
    const b = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: mk,
      clock: () => now + 30 * 24 * 3600 * 1000,
    });
    const list = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
    const id = await createItem(a, list, { title: 'original', order: 'a0' });
    await a.sync();
    await b.sync();
    await updateItem(b, id, { title: 'from the future' });
    await b.sync();
    await a.sync();
    await updateItem(a, id, { title: 'fixed on a' });
    await a.sync();
    await b.sync();
    for (const e of [a, b]) {
      const rec = await e.storage.get(id);
      expect(rec?.payload?.type === 'item' && rec.payload.fields.title).toBe('fixed on a');
    }
  });

  describe('deleting for good', () => {
    async function twoDevices() {
      const server = new FakeServer();
      const mk = await generateKey();
      const make = () =>
        SyncEngine.create({
          storage: new MemoryStorage(),
          transport: server.transport(),
          userId,
          masterKey: mk,
        });
      const a = await make();
      const b = await make();
      const list = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
      return { server, a, b, list, mk };
    }
    const ids = async (e: SyncEngine) => (await e.storage.all()).map((r) => r.id).sort();

    it('a task moved to another list still says who added it', async () => {
      const { a, list } = await twoDevices();
      const work = await createList(a, { name: 'Work', order: 'a1' });
      const id = await createItem(a, list, { title: 'x', order: 'a0', createdBy: 'ben' });
      const p = (await a.storage.get(await moveItem(a, id, work)))?.payload;
      expect(p?.type === 'item' && p.fields).toMatchObject({ title: 'x', createdBy: 'ben' });
    });

    it('a task for this evening stays there when it gets a time, not when it moves a day', async () => {
      const { a, list } = await twoDevices();
      const start = { date: '2026-10-29', time: null };
      const id = await createItem(a, list, { title: 'x', order: 'a0', start, evening: true });
      const evening = async () => {
        const p = (await a.storage.get(id))?.payload;
        return p?.type === 'item' && !!p.fields.evening;
      };
      await changeItem(a, id, { start: { ...start, time: '19:00' } });
      expect(await evening()).toBe(true);
      await changeItem(a, id, { start: { ...start, date: '2026-10-30' } });
      expect(await evening()).toBe(false);
    });

    it('a new item leaves out fields at their default, and they still merge', async () => {
      const { a, b, list } = await twoDevices();
      const id = await createItem(a, list, { title: 'x', order: 'a0', priority: 2 });
      const fieldsOf = async (e: SyncEngine) => {
        const p = (await e.storage.get(id))?.payload;
        return p?.type === 'item' ? p.fields : undefined;
      };
      expect(Object.keys((await fieldsOf(a))!).sort()).toEqual([
        'createdBy',
        'order',
        'priority',
        'title',
      ]);
      // Setting a missing field to its default changes nothing.
      await updateItem(a, id, { tags: [], start: null });
      expect((await fieldsOf(a))!.tags).toBeUndefined();
      await a.sync();
      await b.sync();
      // Both set a field missing so far: they agree on one (the later, by HLC).
      await updateItem(b, id, { tags: ['b'] });
      await updateItem(a, id, { tags: ['a'] });
      await b.sync();
      await a.sync();
      await b.sync();
      const tags = (await fieldsOf(a))!.tags;
      expect([['a'], ['b']]).toContainEqual(tags);
      expect((await fieldsOf(b))!.tags).toEqual(tags);
      // What's kept of the synced version is only what text merges need.
      const synced = (await a.storage.get(id))?.synced;
      expect(synced?.type === 'item' && Object.keys(synced.fields)).toEqual([]);
    });

    it('purges a record on every device and keeps a tombstone on the server', async () => {
      const { server, a, b, list } = await twoDevices();
      const id = await createItem(a, list, { title: 'x', order: 'a0' });
      await a.sync();
      await b.sync();
      expect(await b.storage.get(id)).toBeDefined();
      await purgeItems(a, [id]);
      expect(await a.storage.get(id)).toBeUndefined();
      await a.sync();
      expect(server.records.get(`${list}/${id}`)?.ciphertext).toBeNull();
      await b.sync();
      expect(await b.storage.get(id)).toBeUndefined();
    });

    it("purge wins over a concurrent edit, and a pull doesn't bring the record back", async () => {
      const { a, b, list } = await twoDevices();
      const id = await createItem(a, list, { title: 'x', order: 'a0' });
      await a.sync();
      await b.sync();
      await updateItem(b, id, { title: 'edited' });
      await b.sync();
      await purgeItems(a, [id]); // a hasn't seen b's edit yet
      await a.sync();
      expect(await a.storage.get(id)).toBeUndefined();
      await updateItem(b, id, { title: 'edited again' });
      await b.sync();
      expect(await b.storage.get(id)).toBeUndefined();
    });

    it('what was deleted offline stays away while the server hasn’t heard of it', async () => {
      const { server, a: before, b, list, mk } = await twoDevices();
      const other = await createList(before, { name: 'Old trip', order: 'a1' });
      const milk = await createItem(before, list, { title: 'Milk', order: 'a0' });
      const tent = await createItem(before, other, { title: 'Tent', order: 'a0' });
      await before.sync();
      await b.sync();
      await purgeItems(before, [milk]);
      await purgeList(before, other);
      // (The app is opened again: only what it stored says what was deleted.)
      const a = await SyncEngine.create({
        storage: before.storage,
        transport: server.transport(),
        userId,
        masterKey: mk,
      });
      // Another device changes both, and the connection drops before the deletions go out.
      await updateItem(b, milk, { title: 'Oat milk' });
      await updateItem(b, tent, { title: 'Big tent' });
      await b.sync();
      const { push } = a.transport;
      a.transport.push = () => Promise.reject(new Error('offline'));
      await expect(a.sync()).rejects.toThrow('offline');
      for (const id of [milk, tent, other]) expect(await a.storage.get(id)).toBeUndefined();
      a.transport.push = push;
      await a.sync();
      expect(server.records.get(`${list}/${milk}`)?.ciphertext).toBeNull();
      expect(server.spaces.has(other)).toBe(false);
    });

    it('keeps a purge queued while the queue is being pushed', async () => {
      const server = new FakeServer();
      // A slow disk: queue reads take a while, so the purge and the push overlap.
      class Slow extends MemoryStorage {
        override async getMeta(key: string) {
          const value = await super.getMeta(key);
          for (let i = 0; i < 20; i++) await null;
          return value;
        }
      }
      let purging: Promise<void> | undefined;
      let later = '';
      let armed = false;
      const engine: SyncEngine = await SyncEngine.create({
        storage: new Slow(),
        userId,
        masterKey: await generateKey(),
        transport: server.transport({
          beforePush: async () => {
            if (armed && !purging) purging = engine.purge([later]);
          },
        }),
      });
      const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
      const first = await createItem(engine, list, { title: 'x', order: 'a0' });
      later = await createItem(engine, list, { title: 'y', order: 'a1' });
      await engine.sync();
      armed = true;
      await engine.purge([first]);
      await engine.sync();
      await purging;
      await engine.sync();
      expect(server.records.get(`${list}/${first}`)?.ciphertext).toBeNull();
      expect(server.records.get(`${list}/${later}`)?.ciphertext).toBeNull();
    });

    it('purges a record that was never pushed', async () => {
      const { server, a, list } = await twoDevices();
      const id = await createItem(a, list, { title: 'x', order: 'a0' });
      await purgeItems(a, [id]);
      await a.sync();
      expect(server.records.has(`${list}/${id}`)).toBe(false);
      expect(await a.storage.get(id)).toBeUndefined();
    });

    it('deletes a list space with its items and keys everywhere', async () => {
      const { server, a, b, list } = await twoDevices();
      const other = await createList(a, { name: 'Other', order: 'a1' });
      await createItem(a, list, { title: 'x', order: 'a0' });
      await a.sync();
      await b.sync();
      const before = await ids(b);
      await purgeList(a, list);
      await a.sync();
      expect(server.spaces.has(list)).toBe(false);
      await b.sync();
      const after = await ids(b);
      expect(after.length).toBe(before.length - 4); // list, item, key and owner records
      expect(await b.storage.get(other)).toBeDefined();
      expect(await b.storage.get(await keyRecordId(b, list, 1))).toBeUndefined();
      expect(await b.storage.get(await ownerRecordId(b, list))).toBeUndefined();
      // (Not the other list's history: it waits on a.)
      expect(
        withoutHistory(await a.storage.all())
          .map((r) => r.id)
          .sort(),
      ).toEqual(after);
    });

    it('drops edits to a deleted list instead of recreating it', async () => {
      const { server, a, b, list } = await twoDevices();
      const id = await createItem(a, list, { title: 'x', order: 'a0' });
      await a.sync();
      await b.sync();
      await purgeList(a, list);
      await a.sync();
      await updateItem(b, id, { title: 'offline edit' });
      await b.sync();
      expect(server.spaces.has(list)).toBe(false);
      expect(await b.storage.get(id)).toBeUndefined();
      expect(await b.storage.get(list)).toBeUndefined();
    });

    describe('in a list the user may not delete or write', () => {
      const month = 31 * 24 * 3600 * 1000;

      it("a member's device leaves a shared list's trash to the owner", async () => {
        const { server, a, b, list } = await twoDevices();
        const other = await createList(a, { name: 'Shared', order: 'a1' });
        const item = await createItem(a, other, { title: 'x', order: 'a0' });
        await deleteItem(a, item);
        await deleteList(a, other);
        await a.sync();
        await b.sync();
        // b is only an editor of `other` now; its trash expires on b first.
        server.roles.set(other, 'editor');
        await b.sync();
        expect(await purgeExpired(b)).toBe(0); // seen in the trash
        expect(await purgeExpired(b, Date.now() + month)).toBe(1); // the item, not the list
        expect(await b.storage.get(other)).toBeDefined();
        await b.sync();
        expect(server.spaces.has(other)).toBe(true);
        // A viewer purges nothing there. (Trashed before: the fake server has one user for both.)
        const y = await createItem(a, list, { title: 'y', order: 'a1' });
        await deleteItem(a, y);
        await a.sync();
        server.roles.set(list, 'viewer');
        await b.sync();
        expect(project(await b.storage.all()).tasks.get(y)?.deletedAt).toBeTruthy();
        await purgeExpired(b);
        expect(await purgeExpired(b, Date.now() + month)).toBe(0);
      });

      it('keeps changes in a paused list until its owner syncs again, pushing them once a sync', async () => {
        const server = new FakeServer();
        const reported: string[][] = [];
        const a = await SyncEngine.create({
          storage: new MemoryStorage(),
          transport: server.transport(),
          userId,
          masterKey: await generateKey(),
          onPaused: (ids) => reported.push(ids),
        });
        const list = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
        const other = await createList(a, { name: 'Other', order: 'a1' });
        server.paused.add(list);
        const item = await createItem(a, list, { title: 'x', order: 'a0' });
        await a.sync();
        expect(reported.at(-1)).toEqual([list]);
        expect((await a.storage.get(item))?.dirty).toBe(true);
        expect(server.records.has(`${list}/${item}`)).toBe(false);
        // The rest went through, and the paused list was pushed only once.
        expect(server.records.has(`${other}/${other}`)).toBe(true);
        const pushedItem = server.pushes.filter((p) => p.records.some((r) => r.id === item));
        expect(pushedItem).toHaveLength(1);

        server.paused.clear();
        await a.sync();
        expect(reported.at(-1)).toEqual([]);
        expect((await a.storage.get(item))?.dirty).toBe(false);
        expect(server.records.has(`${list}/${item}`)).toBe(true);
      });

      it("keeps changes in a list whose owner's storage is full until there's room, pushing them once a sync", async () => {
        const server = new FakeServer();
        const reported: { full: string[]; paused: string[] }[] = [];
        let paused: string[] = [];
        const a = await SyncEngine.create({
          storage: new MemoryStorage(),
          transport: server.transport(),
          userId,
          masterKey: await generateKey(),
          onPaused: (ids) => (paused = ids),
          onFull: (ids) => reported.push({ full: ids, paused }),
        });
        const list = await createList(a, { name: 'Shared', order: 'a0' });
        const other = await createList(a, { name: 'Other', order: 'a1' });
        server.full.add(list);
        const item = await createItem(a, list, { title: 'x', order: 'a0' });
        await a.sync();
        // Said as full, not as paused (that's the plan's banner).
        expect(reported.at(-1)).toEqual({ full: [list], paused: [] });
        expect((await a.storage.get(item))?.dirty).toBe(true);
        expect(await a.hasChangesToPush()).toBe(false);
        // The rest went through, and the full list was pushed only once.
        expect(server.records.has(`${other}/${other}`)).toBe(true);
        expect(server.pushes.filter((p) => p.records.some((r) => r.id === item))).toHaveLength(1);

        server.full.clear();
        await a.sync();
        expect(reported.at(-1)).toEqual({ full: [], paused: [] });
        expect((await a.storage.get(item))?.dirty).toBe(false);
        expect(server.records.has(`${list}/${item}`)).toBe(true);
      });

      it('a refused list deletion or purge drops out, and the records come back', async () => {
        const { server, a, b, list } = await twoDevices();
        const other = await createList(a, { name: 'Shared', order: 'a1' });
        const item = await createItem(a, list, { title: 'x', order: 'a0' });
        await a.sync();
        await b.sync();
        server.roles.set(other, 'editor');
        server.roles.set(list, 'viewer');
        // Queued by an older build, or before the role changed.
        await purgeList(b, other);
        await purgeItems(b, [item]);
        expect(await b.storage.get(other)).toBeUndefined();
        const later = await createList(b, { name: 'Later', order: 'a2' });
        await b.sync();
        // The rest of the push went through, and nothing was deleted on the server.
        expect(server.records.get(`${later}/${later}`)).toBeDefined();
        expect(server.spaces.has(other)).toBe(true);
        expect(server.records.get(`${list}/${item}`)?.ciphertext).not.toBeNull();
        // b pulled both spaces again, and still has the keys to read them.
        expect((await b.storage.get(other))?.payload?.type).toBe('list');
        expect((await b.storage.get(item))?.payload?.type).toBe('item');
        expect(await b.storage.get(await keyRecordId(b, other, 1))).toBeDefined();
        const pushes = server.pushes.length;
        await b.sync();
        expect(server.pushes.length).toBe(pushes);
      });

      it('drops queued deletions for a space the user was removed from', async () => {
        const { server, a, b, list } = await twoDevices();
        const other = await createList(a, { name: 'Shared', order: 'a1' });
        const item = await createItem(a, other, { title: 'x', order: 'a0' });
        const third = await createList(a, { name: 'Third', order: 'a2' });
        await a.sync();
        await b.sync();
        await purgeItems(b, [item]);
        await purgeList(b, third);
        // Removed from both while b was offline.
        server.roles.set(other, 'gone');
        server.roles.set(third, 'gone');
        const later = await createItem(b, list, { title: 'later', order: 'a1' });
        await b.sync();
        expect(server.records.get(`${list}/${later}`)).toBeDefined();
        expect(server.records.get(`${other}/${item}`)?.ciphertext).not.toBeNull();
        expect(server.spaces.has(third)).toBe(true);
        const gone = (id: string) => id === other || id === third;
        expect(
          server.pushes.some(
            (p) => p.purges?.some((x) => gone(x.space_id)) || p.delete_spaces?.some(gone),
          ),
        ).toBe(false);
        expect(await b.storage.bySpace(other)).toEqual([]);
      });

      it('removed between pull and push: the refused purge drops out too', async () => {
        const server = new FakeServer();
        const mk = await generateKey();
        const make = (beforePush?: () => Promise<void>) =>
          SyncEngine.create({
            storage: new MemoryStorage(),
            transport: server.transport({ beforePush }),
            userId,
            masterKey: mk,
          });
        const removal: { space?: string } = {};
        const a = await make();
        const b = await make(async () => {
          if (removal.space) server.roles.set(removal.space, 'gone');
        });
        const list = await createList(a, { name: 'Shared', order: 'a1' });
        const item = await createItem(a, list, { title: 'x', order: 'a0' });
        await a.sync();
        await b.sync();
        await purgeItems(b, [item]);
        removal.space = list;
        await b.sync();
        expect(server.records.get(`${list}/${item}`)?.ciphertext).not.toBeNull();
        expect(await b.storage.bySpace(list)).toEqual([]);
        const pushes = server.pushes.length;
        await b.sync();
        expect(server.pushes.length).toBe(pushes);
      });

      /** Device b of a two-device setup whose transport can fail a pull, and its storage a drop */
      async function flakyDevices() {
        const server = new FakeServer(3);
        const mk = await generateKey();
        const fail = { pull: 0, push: false, remove: false };
        /** Runs once, just before b's storage next drops records */
        const dropping: { then?: () => Promise<unknown> } = {};
        let pulls = 0;
        const plain = server.transport();
        class Flaky extends MemoryStorage {
          async remove(ids: string[]) {
            if (fail.remove && ids.length) {
              fail.remove = false;
              throw new Error('disk full');
            }
            return super.remove(ids);
          }
          async removeUnchanged(revs: Map<string, number>) {
            if (fail.remove && revs.size) {
              fail.remove = false;
              throw new Error('disk full');
            }
            const then = revs.size ? dropping.then : undefined;
            if (then) {
              dropping.then = undefined;
              await then();
            }
            return super.removeUnchanged(revs);
          }
        }
        const a = await SyncEngine.create({
          storage: new MemoryStorage(),
          transport: plain,
          userId,
          masterKey: mk,
        });
        const b = await SyncEngine.create({
          storage: new Flaky(),
          transport: {
            ...plain,
            pull: (cursors, epoch) =>
              ++pulls === fail.pull
                ? Promise.reject(new TypeError('network lost'))
                : plain.pull(cursors, epoch),
            push: (...args) =>
              fail.push ? Promise.reject(new TypeError('network lost')) : plain.push(...args),
          },
          userId,
          masterKey: mk,
        });
        const inbox = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
        const shared = await createList(a, { name: 'Shared', order: 'a1' });
        const task = await createItem(a, shared, { title: 'x', order: 'a0' });
        await a.sync();
        await b.sync();
        /** Makes the pull after the next one fail: page 2 of b's next sync */
        const failPage2 = () => (fail.pull = pulls + 2);
        const failDrop = () => (fail.remove = true);
        return { server, a, b, inbox, shared, task, fail, failPage2, failDrop, dropping };
      }

      it('a pull broken off after its first page still drops a list the user was removed from (0pTdpHbX)', async () => {
        const { server, a, b, inbox, shared, task, failPage2 } = await flakyDevices();
        // Removed while b was offline, and the other lists got more than a page meanwhile.
        server.roles.set(shared, 'gone');
        for (let i = 0; i < 4; i++)
          await createItem(a, inbox, { title: `t${i}`, order: `a${i + 1}` });
        await a.sync();
        failPage2();
        await expect(b.sync()).rejects.toThrow('network lost');
        await b.sync();
        expect(await b.storage.get(task)).toBeUndefined();
        expect(await b.storage.bySpace(shared)).toEqual([]);
        const later = await createItem(b, inbox, { title: 'later', order: 'b0' });
        await b.sync();
        expect(server.records.get(`${inbox}/${later}`)).toBeDefined();
      });

      it('a list whose drop failed is dropped by the next pull (0pTdpHbX)', async () => {
        const { server, b, shared, task, failDrop } = await flakyDevices();
        server.roles.set(shared, 'gone');
        failDrop();
        await expect(b.sync()).rejects.toThrow('disk full');
        await b.sync();
        expect(await b.storage.get(task)).toBeUndefined();
      });

      it.each(['another list', 'the first sync'])(
        'a list the user was removed from is dropped after its first page was cut off: %s (AfgZ1ESQ)',
        async (when) => {
          const server = new FakeServer();
          const masterKey = await generateKey();
          class Killed extends MemoryStorage {
            /** Nothing is noted any more once this record is stored */
            killAfter: string | null = null;
            override async setMeta(key: string, value: string) {
              if (this.killAfter && (await this.get(this.killAfter))) throw new Error('killed');
              return super.setMeta(key, value);
            }
          }
          const storage = new Killed();
          const device = (storage: MemoryStorage) =>
            SyncEngine.create({ storage, transport: server.transport(), userId, masterKey });
          const a = await device(new MemoryStorage());
          await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
          await a.sync();
          if (when === 'another list') await (await device(storage)).sync();
          const shared = await createList(a, { name: 'Shared', order: 'a1' });
          const task = await createItem(a, shared, { title: 'x', order: 'a0' });
          await a.sync();
          // The app's end: the page's records are stored, but nothing after them.
          storage.killAfter = task;
          await expect((await device(storage)).sync()).rejects.toThrow('killed');
          expect(await storage.get(task)).toBeDefined();
          storage.killAfter = null;
          server.roles.set(shared, 'gone');
          const b = await device(storage);
          await b.sync();
          expect(await storage.bySpace(shared)).toEqual([]);
          expect(await b.rescued()).toEqual([]);
        },
      );

      describe('a list left here that the device never knew, from before AfgZ1ESQ', () => {
        const E1 = '00000000-0000-4000-8000-0000000000e1';
        const E2 = '00000000-0000-4000-8000-0000000000e2';
        /** b as a device was left: it has the shared list's records, but not that it's there. */
        async function left() {
          const all = await flakyDevices();
          const { b, shared } = all;
          const cursors = JSON.parse((await b.storage.getMeta('cursors'))!) as Record<
            string,
            number
          >;
          const spaces = JSON.parse((await b.storage.getMeta('spaces'))!) as { id: string }[];
          delete cursors[shared];
          await b.storage.setMeta('cursors', JSON.stringify(cursors));
          await b.storage.setMeta('spaces', JSON.stringify(spaces.filter((s) => s.id !== shared)));
          await b.storage.setMeta('unknownSpacesCleared', '');
          return all;
        }

        it('goes with the next whole pull that does not name it', async () => {
          const { server, b, inbox, shared } = await left();
          server.roles.set(shared, 'gone');
          await b.sync();
          expect(await b.storage.bySpace(shared)).toEqual([]);
          expect(await b.rescued()).toEqual([]);
          expect(await b.storage.get(inbox)).toBeDefined();
        });

        it('leaves what was changed in it and never synced as a draft', async () => {
          const { server, b, shared, task } = await left();
          server.roles.set(shared, 'gone');
          await updateItem(b, task, { title: 'changed here' });
          await b.sync();
          expect(await b.storage.bySpace(shared)).toEqual([]);
          expect((await b.rescued()).map((r) => r.id)).toEqual([task]);
        });

        it('stays while a pull breaks off', async () => {
          const { server, a, b, inbox, shared, task, failPage2 } = await left();
          server.roles.set(shared, 'gone');
          for (let i = 0; i < 4; i++)
            await createItem(a, inbox, { title: `t${i}`, order: `a${i + 1}` });
          await a.sync();
          failPage2();
          await expect(b.sync()).rejects.toThrow('network lost');
          expect(await b.storage.get(task)).toBeDefined();
          await b.sync();
          expect(await b.storage.bySpace(shared)).toEqual([]);
        });

        it('stays, and is known again, when the user is in it', async () => {
          const { b, shared, task } = await left();
          await b.sync();
          expect(await b.storage.get(task)).toBeDefined();
          expect((await b.cursors())[shared]).toBeGreaterThan(0);
        });

        it('stays when the server started over', async () => {
          const { server, b, task } = await left();
          server.epoch = E1;
          await b.sync();
          await b.storage.setMeta('unknownSpacesCleared', '');
          const dump = new Map(server.records);
          const other = await createList(b, { name: 'Other', order: 'a2' });
          await b.sync();
          const cursors = JSON.parse((await b.storage.getMeta('cursors'))!) as Record<
            string,
            number
          >;
          delete cursors[other];
          await b.storage.setMeta('cursors', JSON.stringify(cursors));
          await b.storage.setMeta('unknownSpacesCleared', '');
          // The dump is from before the list.
          server.records = dump;
          server.spaces.delete(other);
          server.epoch = E2;
          await b.sync();
          expect(await b.storage.get(other)).toBeDefined();
          expect(await b.storage.get(task)).toBeDefined();
        });

        it('is no list that is only here', async () => {
          const { b, fail } = await left();
          const mine = await createList(b, { name: 'Mine', order: 'a2' });
          const task = await createItem(b, mine, { title: 'only here', order: 'a0' });
          fail.push = true;
          await expect(b.sync()).rejects.toThrow('network lost');
          expect(await b.storage.getMeta('unknownSpacesCleared')).toBe('1');
          expect(await b.storage.get(mine)).toBeDefined();
          expect(await b.storage.get(task)).toBeDefined();
          fail.push = false;
          await b.sync();
          expect((await b.storage.get(task))!.seq).toBeGreaterThan(0);
        });
      });

      it.each(['another list', 'the first sync'])(
        'knows a list may only be viewed when its first page was cut off: %s (AfgZ1ESQ)',
        async (when) => {
          const server = new FakeServer();
          const masterKey = await generateKey();
          let shared = '';
          class Killed extends MemoryStorage {
            kill = false;
            // The first thing stored after the page's records.
            override async setMeta(key: string, value: string) {
              if (this.kill && (await this.bySpace(shared)).length > 0) throw new Error('killed');
              return super.setMeta(key, value);
            }
          }
          const storage = new Killed();
          const device = (storage: MemoryStorage) =>
            SyncEngine.create({ storage, transport: server.transport(), userId, masterKey });
          const a = await device(new MemoryStorage());
          const inbox = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
          await a.sync();
          if (when === 'another list') await (await device(storage)).sync();
          shared = await createList(a, { name: 'Shared', order: 'a1' });
          const task = await createItem(a, shared, { title: 'x', order: 'a0' });
          await a.sync();
          server.roles.set(shared, 'viewer');
          // The app's end: the page's records are stored, but not yet the lists it names.
          storage.kill = true;
          await expect((await device(storage)).sync()).rejects.toThrow('killed');
          storage.kill = false;
          expect(await storage.get(task)).toBeDefined();
          const spaces = await (await device(storage)).spaces();
          expect(spaces.map((s) => [s.id, s.role]).sort()).toEqual(
            [
              [userId, 'owner'],
              [inbox, 'owner'],
              [shared, 'viewer'],
            ].sort(),
          );
        },
      );

      it("keeps a list's keys when its deletion is refused after its first page was cut off (AfgZ1ESQ)", async () => {
        const server = new FakeServer();
        const masterKey = await generateKey();
        class Killed extends MemoryStorage {
          kill = false;
          override setMeta(key: string, value: string) {
            if (this.kill && key === 'spaces') return Promise.reject(new Error('killed'));
            return super.setMeta(key, value);
          }
          override updateMeta(...args: Parameters<MemoryStorage['updateMeta']>) {
            if (this.kill && args[0] === 'spaces') return Promise.reject(new Error('killed'));
            return super.updateMeta(...args);
          }
        }
        const storage = new Killed();
        const device = (storage: MemoryStorage) =>
          SyncEngine.create({ storage, transport: server.transport(), userId, masterKey });
        const a = await device(new MemoryStorage());
        await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
        await a.sync();
        await (await device(storage)).sync();
        const shared = await createList(a, { name: 'Shared', order: 'a1' });
        const task = await createItem(a, shared, { title: 'x', order: 'a0' });
        await a.sync();
        server.roles.set(shared, 'editor');
        // The app's end: the page's records are stored, but not yet whose list it is.
        storage.kill = true;
        await expect((await device(storage)).sync()).rejects.toThrow('killed');
        storage.kill = false;
        const b = await device(storage);
        await purgeList(b, shared);
        await b.sync();
        // Only its owner may delete it: it's back here, and every device can still read it.
        expect(await storage.get(task)).toMatchObject({ payload: { fields: { title: 'x' } } });
        await a.sync();
        const fresh = new MemoryStorage();
        await (await device(fresh)).sync();
        expect(await fresh.get(task)).toMatchObject({ payload: { fields: { title: 'x' } } });
      });

      it('drops a list pushed from here and deleted elsewhere before this device pulled again (0pTdpHbX)', async () => {
        const { server, a, b } = await twoDevices();
        await a.sync();
        await b.sync();
        const made = await createList(b, { name: 'Made', order: 'a1' });
        const task = await createItem(b, made, { title: 'x', order: 'a0' });
        await b.sync();
        await a.sync();
        await purgeList(a, made);
        await a.sync();
        expect(server.deleted.has(made)).toBe(true);
        await b.sync();
        expect(await b.storage.get(task)).toBeUndefined();
        expect(await b.storage.bySpace(made)).toEqual([]);
      });

      it('an edit made just as a list the user was removed from is dropped is kept, and the rest syncs', async () => {
        const { server, b, inbox, shared, task, dropping } = await flakyDevices();
        server.roles.set(shared, 'gone');
        dropping.then = () => updateItem(b, task, { title: 'edited just then' });
        await b.sync();
        expect(dropping.then).toBeUndefined();
        expect((await b.rescued()).map((k) => k.id)).toEqual([task]);
        // The edit's history entry is written after the list is gone.
        await b.historyWritten();
        const later = await createItem(b, inbox, { title: 'later', order: 'b0' });
        const pushes = server.pushes.length;
        await b.flushHistory();
        await b.sync();
        const sent = server.pushes.slice(pushes).flatMap((p) => p.records);
        expect(sent.map((r) => r.id)).toContain(later);
        expect(sent.some((r) => r.space_id === shared)).toBe(false);
        expect(await b.storage.bySpace(shared)).toEqual([]);
      });

      it('a task added to a list the user was just removed from is kept, and the rest syncs', async () => {
        const { server, b, inbox, shared } = await flakyDevices();
        server.roles.set(shared, 'gone');
        await b.sync();
        // From a screen that still showed the list.
        const added = await createItem(b, shared, { title: 'too late', order: 'a1' });
        const later = await createItem(b, inbox, { title: 'later', order: 'b0' });
        const pushes = server.pushes.length;
        await b.sync();
        const sent = server.pushes.slice(pushes).flatMap((p) => p.records);
        expect(sent.map((r) => r.id)).toContain(later);
        expect(sent.some((r) => r.space_id === shared)).toBe(false);
        expect(await b.storage.bySpace(shared)).toEqual([]);
        expect((await b.rescued()).map((k) => k.id)).toEqual([added]);
      });

      it('a move into a list the user was just removed from leaves the original where it is', async () => {
        const { server, b, inbox, shared } = await flakyDevices();
        const task = await createItem(b, inbox, { title: 'mine', order: 'b0' });
        const habit = await createHabit(b, { name: 'mine too', order: 'a0' });
        await setCheckin(b, habit, '2026-12-01', { count: 1 });
        await b.sync();
        server.roles.set(shared, 'gone');
        await b.sync();
        await expect(moveItem(b, task, shared)).rejects.toThrow('No list');
        await expect(moveTree(b, task, shared)).rejects.toThrow('No list');
        await expect(moveHabit(b, habit, shared)).rejects.toThrow('No list');
        await b.sync();
        await b.sync();
        expect((await b.storage.get(task))?.payload).toBeTruthy();
        expect((await b.storage.get(habit))?.payload).toBeTruthy();
        expect(server.records.get(`${inbox}/${task}`)?.ciphertext).toBeTruthy();
        expect(server.records.get(`${userId}/${habit}`)?.ciphertext).toBeTruthy();
        expect(await b.storage.bySpace(shared)).toEqual([]);
        expect(await b.rescued()).toEqual([]);
      });

      it('what was moved offline into a list the user was removed from meanwhile stays where it was (4ee1beFJ)', async () => {
        const { server, a, b, inbox, shared } = await flakyDevices();
        const other = await createList(b, { name: 'Other', order: 'a2' });
        const task = await createItem(b, inbox, { title: 'mine', order: 'b0' });
        const parent = await createItem(b, inbox, { title: 'whole', order: 'b1' });
        const sub = await createItem(b, inbox, { title: 'part', order: 'a0', parent });
        const twice = await createItem(b, inbox, { title: 'moved on', order: 'b2' });
        const habit = await createHabit(b, { name: 'mine too', order: 'a0' });
        await setCheckin(b, habit, '2026-12-01', { count: 1 });
        await b.sync();
        await moveItem(b, task, shared);
        await moveTree(b, parent, shared);
        await moveItem(b, await moveItem(b, twice, other), shared);
        await moveHabit(b, habit, shared);
        server.roles.set(shared, 'gone');
        await b.sync();
        await b.sync();
        for (const id of [task, parent, sub, twice]) {
          expect((await b.storage.get(id))?.payload).toBeTruthy();
          expect(server.records.get(`${inbox}/${id}`)?.ciphertext).toBeTruthy();
        }
        expect(server.records.get(`${userId}/${habit}`)?.ciphertext).toBeTruthy();
        const habits = (await b.storage.all()).filter((r) => r.payload?.type === 'habitLog');
        expect(habits).toHaveLength(1);
        expect(await b.hasChangesToPush()).toBe(false);
        // They move as ever afterwards.
        const moved = await moveItem(b, task, other);
        await b.sync();
        await a.sync();
        expect(await a.storage.get(task)).toBeUndefined();
        expect((await a.storage.get(moved))?.payload).toBeTruthy();
      });

      it('what was moved into a list that is gone stays, whatever becomes of its draft, and other moves go on (4ee1beFJ)', async () => {
        const { server, a, b, inbox, shared, failPage2 } = await flakyDevices();
        const other = await createList(b, { name: 'Other', order: 'a2' });
        const task = await createItem(b, inbox, { title: 'mine', order: 'b0' });
        const elsewhere = await createItem(b, inbox, { title: 'moved', order: 'b1' });
        await b.sync();
        await a.sync();
        await moveItem(b, task, shared);
        const copy = await moveItem(b, elsewhere, other);
        for (let i = 0; i < 4; i++) await createItem(a, inbox, { title: `t${i}`, order: `a${i}` });
        await a.sync();
        server.roles.set(shared, 'gone');
        // The sync breaks off once the list is dropped, before anything goes out.
        failPage2();
        await expect(b.sync()).rejects.toThrow('network lost');
        // They discard what the app shows of that list, before the next sync.
        const shown = (await b.rescued()).filter((k) => k.spaceId === shared);
        expect(shown).toHaveLength(1);
        await b.forgetRescued(shown.map((k) => k.id));
        await updateItem(a, elsewhere, { title: 'renamed on the other device' });
        await a.sync();
        for (const e of [b, a, b]) await e.sync();
        const title = async (e: SyncEngine, id: string) =>
          ((await e.storage.get(id))?.payload as ItemPayload | undefined)?.fields.title;
        for (const e of [a, b]) {
          expect(await title(e, task)).toBe('mine');
          expect(await title(e, elsewhere)).toBeUndefined();
          expect(await title(e, copy)).toBe('renamed on the other device');
        }
      });

      it('a list the user is removed from in the middle of a move leaves the original on the server (4ee1beFJ)', async () => {
        const { server, b, inbox, shared } = await flakyDevices();
        const task = await createItem(b, inbox, { title: 'mine', order: 'b0' });
        await b.sync();
        await moveTree(b, task, shared, undefined, async () => {
          server.roles.set(shared, 'gone');
          await b.sync();
        });
        await b.sync();
        await b.sync();
        expect(server.records.get(`${inbox}/${task}`)?.ciphertext).toBeTruthy();
        expect((await b.storage.get(task))?.payload).toBeTruthy();
        expect(await b.hasChangesToPush()).toBe(false);
      });

      it('a move an older build left with its copy dropped leaves the original on the server (4ee1beFJ)', async () => {
        const { server, b, inbox, shared } = await flakyDevices();
        const task = await createItem(b, inbox, { title: 'mine', order: 'b0' });
        await b.sync();
        await moveItem(b, task, shared);
        // That build dropped the copy but kept the purge.
        const purges = (await b.storage.getMeta('purges'))!;
        server.roles.set(shared, 'gone');
        await b.sync();
        await b.storage.remove([task]);
        await b.storage.setMeta('purges', purges);
        await b.sync();
        await b.sync();
        expect(server.records.get(`${inbox}/${task}`)?.ciphertext).toBeTruthy();
        expect((await b.storage.get(task))?.payload).toBeTruthy();
      });

      it('a task moved on from a list that is gone is deleted where it was only once its copy is on the server (4ee1beFJ)', async () => {
        const { server, b, inbox, shared, fail } = await flakyDevices();
        const other = await createList(b, { name: 'Other', order: 'a2' });
        const task = await createItem(b, inbox, { title: 'mine', order: 'b0' });
        await b.sync();
        const last = await moveItem(b, await moveItem(b, task, shared), other);
        server.roles.set(shared, 'gone');
        fail.push = true;
        await expect(b.sync()).rejects.toThrow('network lost');
        const purges = JSON.parse((await b.storage.getMeta('purges'))!) as {
          id: string;
          copies?: string[];
        }[];
        expect(purges.map((p) => [p.id, p.copies])).toEqual([[task, [last]]]);
        fail.push = false;
        await b.sync();
        expect(server.records.get(`${other}/${last}`)?.ciphertext).toBeTruthy();
        expect(server.records.get(`${inbox}/${task}`)?.ciphertext).toBeFalsy();
      });

      it('a task with subtasks moved on through a list the server never had waits for each copy once (4ee1beFJ)', async () => {
        const { b, inbox, fail } = await flakyDevices();
        const other = await createList(b, { name: 'Other', order: 'a2' });
        const task = await createItem(b, inbox, { title: 'whole', order: 'b0' });
        for (let i = 0; i < 9; i++)
          await createItem(b, inbox, { title: `part ${i}`, order: `a${i}`, parent: task });
        await b.sync();
        const made = await createList(b, { name: 'New', order: 'a3' });
        await moveTree(b, await moveTree(b, task, made), other);
        const copies = (await b.storage.bySpace(other))
          .filter((r) => r.payload?.type === 'item')
          .map((r) => r.id);
        fail.push = true;
        await expect(b.sync()).rejects.toThrow('network lost');
        const purges = JSON.parse((await b.storage.getMeta('purges'))!) as { copies: string[] }[];
        expect(purges).toHaveLength(10);
        for (const p of purges) expect([...p.copies].sort()).toEqual([...copies].sort());
        fail.push = false;
        await b.sync();
        expect(await b.storage.getMeta('purges')).toBe('[]');
      });

      it('a task moved on from where the server has it goes back there only (4ee1beFJ)', async () => {
        const { server, b, inbox, shared, fail } = await flakyDevices();
        const other = await createList(b, { name: 'Other', order: 'a2' });
        const task = await createItem(b, inbox, { title: 'mine', order: 'b0' });
        await b.sync();
        const middle = await moveItem(b, task, other);
        await b.sync();
        // The purge of the first move is still to go out.
        await b.storage.setMeta(
          'purges',
          JSON.stringify([{ space_id: inbox, id: task, base_seq: 1, copies: [middle] }]),
        );
        await moveItem(b, middle, shared);
        server.roles.set(shared, 'gone');
        fail.push = true;
        await expect(b.sync()).rejects.toThrow('network lost');
        const purges = JSON.parse((await b.storage.getMeta('purges'))!) as { id: string }[];
        expect(purges.map((p) => p.id)).toEqual([task]);
        fail.push = false;
        await b.sync();
        expect((await b.storage.get(middle))?.payload).toBeTruthy();
        expect(server.records.get(`${other}/${middle}`)?.ciphertext).toBeTruthy();
      });

      it('what was moved offline into a list deleted for good stays where it was if the list has a new owner (AfgZ1ESQ)', async () => {
        const { server, a, b, inbox, shared, fail } = await flakyDevices();
        const other = await createList(b, { name: 'Other', order: 'a2' });
        const task = await createItem(b, inbox, { title: 'mine', order: 'b0' });
        const parent = await createItem(b, inbox, { title: 'whole', order: 'b1' });
        const sub = await createItem(b, inbox, { title: 'part', order: 'a0', parent });
        const twice = await createItem(b, inbox, { title: 'moved on', order: 'b2' });
        await b.sync();
        await moveItem(b, task, shared);
        await moveTree(b, parent, shared);
        await moveItem(b, await moveItem(b, twice, other), shared);
        await purgeList(b, shared);
        // Handed over on another device meanwhile. The first sync doesn't get through.
        server.roles.set(shared, 'editor');
        fail.push = true;
        await expect(b.sync()).rejects.toThrow('network lost');
        fail.push = false;
        await b.sync();
        await b.sync();
        await a.sync();
        expect(server.spaces.has(shared)).toBe(true);
        expect((await b.storage.get(shared))?.payload?.type).toBe('list');
        for (const id of [task, parent, sub, twice]) {
          expect(server.records.get(`${inbox}/${id}`)?.ciphertext).toBeTruthy();
          expect((await b.storage.get(id))?.payload).toBeTruthy();
          expect((await a.storage.get(id))?.payload).toBeTruthy();
        }
        expect(await b.hasChangesToPush()).toBe(false);
      });

      it('what was moved into a list deleted for good is deleted only once the list is (AfgZ1ESQ)', async () => {
        const { server, a, b, inbox, shared } = await flakyDevices();
        const other = await createList(b, { name: 'Other', order: 'a2' });
        const task = await createItem(b, inbox, { title: 'mine', order: 'b0' });
        const twice = await createItem(b, inbox, { title: 'moved on', order: 'b1' });
        const made = await createItem(b, inbox, { title: 'into a new list', order: 'b2' });
        await b.sync();
        await moveItem(b, task, shared);
        await moveItem(b, await moveItem(b, twice, other), shared);
        await purgeList(b, shared);
        // And one this device made since: it's gone at once.
        const own = await createList(b, { name: 'New', order: 'a3' });
        await moveItem(b, made, own);
        await purgeList(b, own);
        const pushes = server.pushes.length;
        await b.sync();
        const sent = server.pushes.slice(pushes);
        const list = sent.findIndex((p) => p.delete_spaces?.includes(shared));
        const at = (id: string) => sent.findIndex((p) => p.purges?.some((x) => x.id === id));
        expect(list).toBeGreaterThanOrEqual(0);
        for (const id of [task, twice]) expect(at(id)).toBeGreaterThan(list);
        await a.sync();
        for (const id of [task, twice, made]) {
          expect(server.records.get(`${inbox}/${id}`)?.ciphertext).toBeFalsy();
          expect(await a.storage.get(id)).toBeUndefined();
        }
        expect(await b.hasChangesToPush()).toBe(false);
        expect(await b.storage.getMeta('purges')).toBe('[]');
      });

      it('what was moved into a list deleted for good that the user was removed from stays where it was (AfgZ1ESQ)', async () => {
        const { server, b, inbox, shared } = await flakyDevices();
        const task = await createItem(b, inbox, { title: 'mine', order: 'b0' });
        await b.sync();
        await moveItem(b, task, shared);
        await purgeList(b, shared);
        server.roles.set(shared, 'gone');
        await b.sync();
        await b.sync();
        expect(server.records.get(`${inbox}/${task}`)?.ciphertext).toBeTruthy();
        expect((await b.storage.get(task))?.payload).toBeTruthy();
        expect(await b.hasChangesToPush()).toBe(false);
      });

      it("a list an older build kept after the user's removal doesn't stop the rest from syncing (0pTdpHbX)", async () => {
        const { server, a, b, list } = await twoDevices();
        const shared = await createList(a, { name: 'Shared', order: 'a1' });
        const task = await createItem(a, shared, { title: 'x', order: 'a0' });
        await a.sync();
        await b.sync();
        // What a pull broken off left on b before the fix: the list's records, but neither its
        // cursor nor its place in the spaces.
        server.roles.set(shared, 'gone');
        const cursors = JSON.parse((await b.storage.getMeta('cursors'))!) as Record<string, number>;
        delete cursors[shared];
        await b.storage.setMeta('cursors', JSON.stringify(cursors));
        const spaces = (await b.spaces()).filter((s) => s.id !== shared);
        await b.storage.setMeta('spaces', JSON.stringify(spaces));
        await updateItem(b, task, { title: 'edited there' });
        const later = await createItem(b, list, { title: 'later', order: 'a1' });
        const pushes = server.pushes.length;
        await b.sync();
        expect(server.records.get(`${list}/${later}`)).toBeDefined();
        const sent = server.pushes.slice(pushes).flatMap((p) => p.records);
        expect(sent.some((r) => r.space_id === shared)).toBe(false);
        // The push asked the next pull to look: it's gone, so it's dropped here too.
        expect(await b.storage.bySpace(shared)).toEqual([]);
        expect(await b.hasChangesToPush()).toBe(false);
      });

      it('an edit in a list the user may only view stays here, and the rest syncs (0pTdpHbX)', async () => {
        const { server, a, b, list } = await twoDevices();
        const shared = await createList(a, { name: 'Shared', order: 'a1' });
        const task = await createItem(a, shared, { title: 'x', order: 'a0' });
        await a.sync();
        await b.sync();
        await updateItem(b, task, { title: 'edited offline' });
        server.roles.set(shared, 'viewer');
        const later = await createItem(b, list, { title: 'later', order: 'a1' });
        const pushes = server.pushes.length;
        await b.sync();
        expect(server.records.get(`${list}/${later}`)).toBeDefined();
        const sent = server.pushes.slice(pushes).flatMap((p) => p.records);
        expect(sent.some((r) => r.space_id === shared)).toBe(false);
        expect((await b.storage.get(task))?.dirty).toBe(true);
        expect(await b.hasChangesToPush()).toBe(false);
      });
    });

    it('moves an item to another list', async () => {
      const { a, b, list } = await twoDevices();
      const other = await createList(a, { name: 'Other', order: 'a1' });
      const id = await createItem(a, list, { title: 'x', body: 'y', order: 'a0' });
      await a.sync();
      await b.sync();
      const moved = await moveItem(a, id, other);
      await a.sync();
      await b.sync();
      expect(await b.storage.get(id)).toBeUndefined();
      const rec = await b.storage.get(moved);
      expect(rec?.spaceId).toBe(other);
      expect(rec?.payload?.type === 'item' && rec.payload.fields.body).toBe('y');
      // It keeps the IDs it had, so links to it still open it.
      const third = await createList(a, { name: 'Third', order: 'a2' });
      const again = await moveItem(a, moved, third);
      const rec2 = await a.storage.get(again);
      expect(rec2?.payload?.type === 'item' && rec2.payload.fields.formerIds).toEqual([id, moved]);
    });

    it('keeps an assignee on a move only if they are in the list it goes to', async () => {
      const { server, a, list } = await twoDevices();
      const shared = await createList(a, { name: 'Shared', order: 'a1' });
      const mine = await createList(a, { name: 'Mine', order: 'a2' });
      const bob = '00000000-0000-4000-8000-0000000000b0';
      const top = await createItem(a, list, { title: 'top', order: 'a0', assignee: bob });
      await createItem(a, list, { title: 'kid', order: 'a0', parent: top, assignee: bob });
      await a.sync();
      server.members.set(list, 2);
      server.members.set(shared, 2);
      await a.sync();
      const assignees = async (listId: string) =>
        (await a.storage.bySpace(listId)).flatMap((r) =>
          r.payload?.type === 'item'
            ? [
                [
                  r.payload.fields.title,
                  r.payload.fields.assignee ?? null,
                  r.payload.fields.assignedBy ?? null,
                ],
              ]
            : [],
        );

      // Into a shared list with them in it: they stay, as does who assigned them.
      const there = await moveTree(a, top, shared, null, undefined, [userId, bob]);
      expect((await assignees(shared)).sort()).toEqual([
        ['kid', bob, userId],
        ['top', bob, userId],
      ]);
      // Members unknown (offline): a shared list keeps them too.
      const back = await moveTree(a, there, list);
      expect((await assignees(list)).map((x) => x[1])).toEqual([bob, bob]);
      // A shared list without them, and a list that isn't shared: dropped, on subtasks too.
      const other = await moveTree(a, back, shared, null, undefined, [userId]);
      expect((await assignees(shared)).map((x) => x[1])).toEqual([null, null]);
      await updateItem(a, other, { assignee: bob });
      await moveTree(a, other, mine);
      expect((await assignees(mine)).sort()).toEqual([
        ['kid', null, null],
        ['top', null, null],
      ]);
    });

    it("doesn't count an assignee left on a task in a list they aren't in", async () => {
      const { a, list } = await twoDevices();
      await createItem(a, list, { title: 'x', order: 'a0', assignee: userId });
      const view = project(await a.storage.all());
      expect(assignedTasks(view, userId).map((t) => t.title)).toEqual(['x']);
      expect(assignedTasks(view, userId, () => false)).toEqual([]);
    });

    it('trashes and moves a task with its subtasks; a change reopens and ends "This Evening"', async () => {
      const { a, list } = await twoDevices();
      const other = await createList(a, { name: 'Other', order: 'a1' });
      const top = await createItem(a, list, { title: 'top', order: 'a0' });
      const kid = await createItem(a, list, { title: 'kid', order: 'a0', parent: top });
      const grandkid = await createItem(a, list, { title: 'gk', order: 'a0', parent: kid });
      const sibling = await createItem(a, list, { title: 'sibling', order: 'a1' });
      const fields = async (id: string) => {
        const p = (await a.storage.get(id))?.payload;
        return p?.type === 'item' ? p.fields : undefined;
      };

      const copy = await moveTree(a, top, other);
      const inOther = project(await a.storage.all()).lists.find((l) => l.id === other)!;
      expect(inOther.open.map((t) => t.title).sort()).toEqual(['gk', 'kid', 'top']);
      const kidCopy = inOther.open.find((t) => t.title === 'kid')!;
      expect(kidCopy.parent).toBe(copy);
      expect(inOther.open.find((t) => t.title === 'gk')!.parent).toBe(kidCopy.id);
      for (const id of [top, kid, grandkid]) expect(await a.storage.get(id)).toBeUndefined();

      const trashed = await trashTree(a, copy);
      expect(trashed.sort()).toEqual(inOther.open.map((t) => t.id).sort());
      for (const id of trashed) expect((await fields(id))?.deletedAt).toBeTruthy();
      expect((await fields(sibling))?.deletedAt ?? null).toBeNull();

      const sec = await createSection(a, list, { name: 'Later', order: 'a0' });
      await updateItem(a, sibling, {
        completedAt: new Date().toISOString(),
        evening: true,
        start: { date: '2026-10-19', time: null },
      });
      await changeItem(a, sibling, { section: sec });
      expect((await fields(sibling))?.completedAt ?? null).toBeNull();
      expect((await fields(sibling))?.evening).toBe(true);
      await changeItem(a, sibling, { start: { date: '2026-10-20', time: null } });
      expect((await fields(sibling))?.evening ?? false).toBe(false);
    });

    it('a loop of parents is cut where the view cuts it: trash, move and duplicate end (0pTdpHbX)', async () => {
      /** Stops a walk that never ends (it used to starve the event loop: no timeout fired) */
      class Bounded extends MemoryStorage {
        reads = 0;
        async bySpace(spaceId: string) {
          if (++this.reads > 200) throw new Error('a walk that never ends');
          return super.bySpace(spaceId);
        }
      }
      const storage = new Bounded();
      const a = await SyncEngine.create({
        storage,
        transport: new FakeServer().transport(),
        userId,
        masterKey: await generateKey(),
      });
      const list = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
      const other = await createList(a, { name: 'Other', order: 'a1' });
      // Two devices made each of two tasks the other's subtask at once; x has the smaller ID
      // (random: titled after sorting).
      const [x, y] = [
        await createItem(a, list, { title: '', order: 'a0' }),
        await createItem(a, list, { title: '', order: 'a1' }),
      ].sort() as [string, string];
      await updateItem(a, x, { title: 'x', parent: y });
      await updateItem(a, y, { title: 'y', parent: x });
      const kid = await createItem(a, list, { title: 'kid', order: 'a0', parent: y });
      const self = await createItem(a, list, { title: 'self', order: 'a2' });
      await updateItem(a, self, { parent: self });
      const titleOf = async (id: string) => {
        const p = (await a.storage.get(id))?.payload;
        return p?.type === 'item' ? p.fields.title : undefined;
      };
      const tree = async (id: string) =>
        Promise.all([id, ...(await descendantIds(a, id))].map(titleOf));

      // What the view shows: x at the top, y under it, the self-parent at the top.
      const view = project(await a.storage.all());
      expect(view.tasks.get(x)!.parent).toBeNull();
      expect(view.tasks.get(y)!.parent).toBe(x);
      expect(view.tasks.get(self)!.parent).toBeNull();
      expect(view.subtasks.get(x)!.map((t) => t.id)).toEqual([y]);
      // The repo walks the same tree.
      expect(await descendantIds(a, x)).toEqual([y, kid]);
      expect(await descendantIds(a, y)).toEqual([kid]);
      expect(await descendantIds(a, self)).toEqual([]);
      // So does a copy of the list.
      const content = await listContent(a, list);
      const parentIn = (id: string) => content.tasks.find((t) => t.id === id)!.fields.parent;
      expect([x, y, kid, self].map(parentIn)).toEqual([null, x, y, null]);

      // Duplicating x copies the three of them once, as the view shows them.
      const items = async () =>
        (await a.storage.bySpace(list)).filter((r) => r.payload?.type === 'item').length;
      const before = await items();
      const { id: copy } = await duplicateItem(a, x);
      expect(await items()).toBe(before + 3);
      expect(await tree(copy)).toEqual(['x', 'y', 'kid']);
      const copied = project(await a.storage.all());
      expect(copied.tasks.get(copy)!.parent).toBeNull();
      expect(copied.subtasks.get(copy)!.map((t) => t.title)).toEqual(['y']);
      expect((await duplicateItem(a, self)).id).toBeTruthy();
      expect(await items()).toBe(before + 4);

      // Deleting y takes its subtask along, not x above it.
      expect((await trashTree(a, y)).sort()).toEqual([y, kid].sort());
      const trashed = project(await a.storage.all()).tasks;
      expect(trashed.get(x)!.deletedAt).toBeNull();
      await updateItems(
        a,
        [y, kid].map((id) => ({ id, changes: { deletedAt: null } })),
      );

      // Moving x takes y and the kid along, in the same shape.
      const moved = await moveTree(a, x, other);
      expect(await tree(moved)).toEqual(['x', 'y', 'kid']);
      expect(await a.storage.get(x)).toBeUndefined();
      expect(await a.storage.get(y)).toBeUndefined();
      const there = project(await a.storage.all());
      expect(
        there.lists
          .find((l) => l.id === other)!
          .open.map((t) => t.title)
          .sort(),
      ).toEqual(['kid', 'x', 'y']);
      expect(there.tasks.get(moved)!.parent).toBeNull();
    });

    it('pending shares: invites whoever is ready, trusting a new key, never a changed one', async () => {
      const { a: ann } = await twoDevices();
      const user = async (id: string): Promise<UserInfo> => {
        const { a } = await twoDevices();
        return {
          id,
          email: `${id}@example.org`,
          publicKey: (await a.identity()).publicKey,
          kemPublicKey: (await a.kemIdentity()).kemPublicKey,
        };
      };
      const [bob, cat, dan] = [await user('bob'), await user('cat'), await user('dan')];
      const list = await createList(ann, { name: 'Trip', order: 'a1' });
      const quiet = await createList(ann, { name: 'Quiet', order: 'a2' });
      // Cat's key changed since Ann last saw it.
      await trustContact(ann, { ...cat, publicKey: bob.publicKey }, true);
      const pending = (who: UserInfo | undefined, by = 'ann') => ({
        id: `p-${who?.id ?? 'x'}`,
        email: who?.email ?? 'x@example.org',
        via: 'email' as const,
        invitedBy: by,
        expiresAt: '2026-11-17T00:00:00Z',
        ...(who ? { user: who } : {}),
      });
      const people: MembersResponse = {
        members: [],
        invited: [],
        // Bob is ready, Cat's key changed, Dan was invited by someone else, one isn't ready yet.
        pending: [pending(bob), pending(cat), pending(dan, 'eve'), pending(undefined)],
      };
      // The addresses Ann's devices invited (cyy6scp7): not Dan's.
      for (const who of [bob, cat]) await noteInvited(ann, list, who.email!);
      const asked: string[] = [];
      const shares: { space: string; to: string; kind: string }[] = [];
      const api: SharingApi = {
        members: async (id) => {
          asked.push(id);
          return id === list ? people : { members: [], invited: [] };
        },
        shareKey: async (space, req) => void shares.push({ space, to: req.to, kind: req.kind }),
        makeOwner: async () => {},
        rekeyed: async () => {},
        getShares: async () => [],
        acceptShare: async () => true,
        declineShare: async () => {},
        removeMember: async () => {},
      };
      const spaces = await ann.spaces();
      await ann.storage.setMeta(
        'spaces',
        JSON.stringify([
          ...spaces,
          { id: list, kind: 'list', role: 'owner', members: 1, pendingReady: true },
          { id: quiet, kind: 'list', role: 'owner', members: 1 },
        ]),
      );
      expect(await completePendingInvites({ engine: ann, api, me: 'ann' })).toBe(1);
      // Only lists the pull marked are asked about.
      expect(asked).toEqual([list]);
      expect(shares).toEqual([{ space: list, to: 'bob', kind: 'invite' }]);
      // Bob's key is remembered (not as compared); Cat's stays as Ann knew it.
      expect(await checkKey(ann, bob)).toEqual({ status: 'known', verified: false });
      expect((await checkKey(ann, cat)).status).toBe('changed');
    });

    it('sharing lists inside lists: nesting shares with everyone in the parent, removal goes deep', async () => {
      const { a: ann, list: inbox } = await twoDevices();
      const annId = 'ann';
      const user = async (id: string): Promise<UserInfo> => {
        const { a } = await twoDevices();
        return {
          id,
          email: `${id}@example.org`,
          publicKey: (await a.identity()).publicKey,
          kemPublicKey: (await a.kemIdentity()).kemPublicKey,
        };
      };
      const [bob, cat] = [await user('bob'), await user('cat')];
      const parent = await createList(ann, { name: 'Project', order: 'a1' });
      const sub = await createList(ann, { name: 'Sub', order: 'a2' });
      const subsub = await createList(ann, { name: 'Subsub', order: 'a3' });
      // Someone the server says is in it, but no one in it vouched for (A57iWmtk).
      const mal = await user('mal');
      const people = new Map<string, MembersResponse>([
        // Bob is a member, Cat only invited.
        [
          parent,
          {
            members: [
              { ...bob, role: 'editor' },
              { ...mal, role: 'editor' },
            ],
            invited: [cat],
          } as MembersResponse,
        ],
      ]);
      // As inviting them wrote (members.ts).
      for (const p of [bob, cat]) await vouch(ann, parent, p);
      const shares: { space: string; to: string; kind: string }[] = [];
      const removed: [string, string][] = [];
      const api: SharingApi = {
        members: async (id) => people.get(id) ?? ({ members: [], invited: [] } as MembersResponse),
        shareKey: async (space, req) => {
          shares.push({ space, to: req.to, kind: req.kind });
          // Invited ones are members once they accepted (here at once, for the removal below).
          const cur = people.get(space) ?? ({ members: [], invited: [] } as MembersResponse);
          const who = [bob, cat].find((p) => p.id === req.to)!;
          if (req.kind === 'invite')
            people.set(space, { ...cur, members: [...cur.members, { ...who, role: 'editor' }] });
        },
        makeOwner: async () => {},
        rekeyed: async () => {},
        getShares: async () => [],
        acceptShare: async () => true,
        declineShare: async () => {},
        removeMember: async (space, userId) => {
          removed.push([space, userId]);
          const cur = people.get(space)!;
          people.set(space, {
            members: cur.members.filter((p) => p.id !== userId),
            invited: cur.invited.filter((p) => p.id !== userId),
          });
        },
      };
      const s = { engine: ann, api, me: annId };
      const lists = async () => project(await ann.storage.all()).lists;
      const find = async (id: string) => (await lists()).find((l) => l.id === id)!;

      await nestList(s, await lists(), await find(sub), parent);
      expect((await find(sub)).sharedParent).toBe(parent);
      // Invited ones count: Cat is asked too. Mal isn't: the parent doesn't say she's in it.
      expect(
        shares
          .filter((x) => x.space === sub)
          .map((x) => x.to)
          .sort(),
      ).toEqual(['bob', 'cat']);
      await nestList(s, await lists(), await find(subsub), sub);
      expect((await find(subsub)).sharedParent).toBe(sub);
      // A list put into one without other people only moves in this user's sidebar.
      const solo = await createList(ann, { name: 'Solo', order: 'a4' });
      await nestList(s, await lists(), await find(solo), inbox);
      expect((await find(solo)).sharedParent).toBeNull();
      expect((await find(solo)).parent).toBe(inbox);

      const keyBefore = await ann.currentKeyId(subsub);
      expect(await removeFromList(s, await lists(), await find(parent), 'bob')).toBe(true);
      // Out of the parent and every list shared inside it, at any depth, each with a new key.
      expect(
        removed
          .filter(([, u]) => u === 'bob')
          .map(([sp]) => sp)
          .sort(),
      ).toEqual([parent, sub, subsub].sort());
      expect(await ann.currentKeyId(subsub)).not.toBe(keyBefore);
      // The new keys go to who stays (Cat, in the lists inside), not to Bob.
      const keys = shares.filter((x) => x.kind === 'key');
      expect(keys.every((x) => x.to === 'cat')).toBe(true);
      expect(keys.map((x) => x.space).sort()).toEqual([sub, subsub].sort());
    });

    it('seen marks: by space, only forward, the furthest wins; what a sync brings carries its seq', async () => {
      const { a, b, list } = await twoDevices();
      const got: Received[] = [];
      b.onReceived = (records) => got.push(...records);
      await createItem(a, list, { title: 'x', order: 'a0' });
      await a.sync();
      await b.sync();
      const seq = (await b.cursors())[list]!;
      expect(seq).toBeGreaterThan(0);
      expect(got.find((r) => r.after.type === 'item')?.seq).toBe(seq);

      // Both devices mark at once, a further than b: whoever syncs last, the further one stays.
      await markSeen(a, { [list]: seq });
      await markSeen(b, { [list]: seq - 1 });
      await markSeen(a, { [list]: seq - 1 }); // behind what's known: nothing written
      await a.sync();
      await b.sync();
      await a.sync();
      for (const e of [a, b]) {
        const view = project(await e.storage.all());
        expect(view.seen.get(list)).toBe(seq);
      }
      // The personal space's own activity is never told: no mark for it.
      await markSeen(a, { [a.personalSpace]: 5 });
      expect(project(await a.storage.all()).seen.has(a.personalSpace)).toBe(false);

      await markReminderSeen(b, 'task', 2000);
      await markReminderSeen(a, 'task', 1000);
      await b.sync();
      await a.sync();
      await b.sync();
      for (const e of [a, b])
        expect(project(await e.storage.all()).remindersSeen.get('task')).toBe(2000);
    });

    it('looked marks (For you) are their own: seen marks leave them, the furthest wins', async () => {
      const { a, b, list } = await twoDevices();
      await createItem(a, list, { title: 'x', order: 'a0' });
      await a.sync();
      await b.sync();
      const seq = (await b.cursors())[list]!;

      // Using the app elsewhere moves only the seen mark.
      await markSeen(a, { [list]: seq });
      await a.sync();
      expect(project(await a.storage.all()).looked.has(list)).toBe(false);

      await markLooked(a, { [list]: seq });
      await markLooked(b, { [list]: seq - 1 });
      await a.sync();
      await b.sync();
      await a.sync();
      for (const e of [a, b]) {
        const view = project(await e.storage.all());
        expect(view.looked.get(list)).toBe(seq);
        expect(view.seen.get(list)).toBe(seq);
      }
      await markLooked(a, { [a.personalSpace]: 5 });
      expect(project(await a.storage.all()).looked.has(a.personalSpace)).toBe(false);
    });

    it("device records list the user's devices; their live edits arrive as own edits", async () => {
      const { a, b, list } = await twoDevices();
      await registerDevice(a, 'Android app');
      await registerDevice(b, 'Firefox · Windows');
      await registerDevice(b, 'Firefox · Windows'); // known: nothing written
      const id = await createItem(a, list, { title: 'Call the plumber', order: 'a0' });
      await a.sync();
      await b.sync();
      await a.sync();
      for (const e of [a, b])
        expect(project(await e.storage.all()).devices).toEqual(
          new Map([
            [a.hlc.device, 'Android app'],
            [b.hlc.device, 'Firefox · Windows'],
          ]),
        );
      const got: Received[] = [];
      b.onReceived = (records) => got.push(...records);
      await updateItem(a, id, { priority: 3 });
      await a.sync();
      await b.sync();
      const devices = project(await b.storage.all()).devices;
      const edits = ownEditsFrom(got, devices, b.hlc.device);
      expect(edits).toMatchObject([
        {
          device: a.hlc.device,
          itemId: id,
          changes: [{ kind: 'edited', field: 'priority', old: null, new: 3 }],
        },
      ]);
      // Not on the device that made it, nor from a device that isn't the user's.
      expect(ownEditsFrom(got, devices, a.hlc.device)).toEqual([]);
      expect(ownEditsFrom(got, new Map(), b.hlc.device)).toEqual([]);
      // A new kind is written again.
      await registerDevice(a, 'Android app 2');
      await a.sync();
      await b.sync();
      expect(project(await b.storage.all()).devices.get(a.hlc.device)).toBe('Android app 2');
    });

    it('comments: synced, edited, moved along with their task, purged with it; read markers', async () => {
      const { a, b, list } = await twoDevices();
      const other = await createList(a, { name: 'Other', order: 'a1' });
      const id = await createItem(a, list, { title: 'x', order: 'a0' });
      const c1 = await createComment(a, id, { body: 'First', author: userId });
      const c2 = await createComment(a, id, { body: 'Second', author: userId });
      await editComment(a, c1, 'First, edited');
      await deleteComment(a, c2, new Date().toISOString());
      await markRead(a, id, '2026-10-14T10:00:00.000Z');
      await markRead(a, id, '2026-10-14T09:00:00.000Z'); // earlier: no change
      await a.sync();
      await b.sync();
      const comments = (await b.storage.all()).filter((r) => r.payload?.type === 'comment');
      expect(comments.map((r) => r.spaceId)).toEqual([list, list]);
      const first = await b.storage.get(c1);
      expect(first?.payload?.type === 'comment' && first.payload.fields.body).toBe('First, edited');
      const read = (await b.storage.all()).find((r) => r.payload?.type === 'read');
      expect(read?.payload?.type === 'read' && read.payload.fields.at).toBe(
        '2026-10-14T10:00:00.000Z',
      );

      const moved = await moveItem(a, id, other);
      await a.sync();
      await b.sync();
      const after = (await b.storage.all()).filter((r) => r.payload?.type === 'comment');
      expect(after).toHaveLength(2);
      expect(after.every((r) => r.spaceId === other)).toBe(true);
      expect(after.map((r) => r.payload?.type === 'comment' && r.payload.fields.item)).toEqual([
        moved,
        moved,
      ]);
      expect(after.some((r) => r.payload?.type === 'comment' && r.payload.fields.deletedAt)).toBe(
        true,
      );

      await purgeItems(a, [moved]);
      await a.sync();
      await b.sync();
      expect((await b.storage.all()).filter((r) => r.payload?.type === 'comment')).toEqual([]);
    });

    it('habits: in the personal space, check-ins merge day by day, purged from the trash', async () => {
      const { a, b } = await twoDevices();
      const id = await createHabit(a, { name: 'Read', order: 'a0', startDate: '2026-10-01' });
      await a.sync();
      await b.sync();
      // Offline on both: different days, and the same day's count against a skip.
      await setCheckin(a, id, '2026-10-14', { count: 1 });
      await setCheckin(a, id, '2026-10-15', { count: 2 });
      await setCheckin(b, id, '2026-10-13', { skipped: true });
      await setCheckin(b, id, '2026-10-15', { skipped: true });
      await updateHabit(b, id, { goal: { per: 'week', count: 3 } });
      await a.sync();
      await b.sync();
      await a.sync();
      for (const engine of [a, b]) {
        const r = await engine.storage.get(id);
        expect(r?.spaceId).toBe(userId);
        const h = await habitOf(engine, id);
        expect(h?.data.goal).toEqual({ per: 'week', count: 3 });
        // One log for the year, written by both devices under the same ID.
        const logs = (await engine.storage.all()).filter((x) => x.payload?.type === 'habitLog');
        expect(logs.map((x) => x.spaceId)).toEqual([userId]);
        expect(h?.data.checkins).toEqual({
          '2026-10-13': { count: 0, skipped: true },
          '2026-10-14': { count: 1, skipped: false },
          '2026-10-15': { count: 2, skipped: true },
        });
      }
      await updateHabit(a, id, { deletedAt: '2026-01-01T00:00:00.000Z' });
      expect(await purgeExpired(a)).toBe(0); // seen in the trash just now
      // The habit, its log and the user's habitPrefs.
      expect(await purgeExpired(a, Date.now() + 31 * 24 * 3600 * 1000)).toBe(3);
      await a.sync();
      await b.sync();
      expect(await b.storage.get(id)).toBeUndefined();
      expect((await b.storage.all()).filter((x) => x.payload?.type.startsWith('habit'))).toEqual(
        [],
      );
    });

    it('notes: edits of two offline devices merge line by line, both versions of a clash kept', async () => {
      const { a, b, list } = await twoDevices();
      const id = await createItem(a, list, {
        kind: 'note',
        title: 'Packing',
        body: 'passport\ncharger\nsocks',
        order: 'a0',
      });
      await a.sync();
      await b.sync();
      await updateItem(a, id, { body: 'passport\nphone charger\nsocks\ntoothbrush' });
      await updateItem(b, id, { body: 'ID card\nlaptop charger\nsocks' });
      await a.sync();
      await b.sync();
      await a.sync();
      const bodies = new Set<string | undefined>();
      for (const engine of [a, b]) {
        const r = await engine.storage.get(id);
        const f = r?.payload?.type === 'item' ? r.payload.fields : null;
        bodies.add(f?.body);
        // The clashing line (2) keeps both versions, the older edit's first; on equal clocks the
        // order is decided by device, the same on both. Line 1, which only one changed, is its.
        expect([
          'ID card\nphone charger\nlaptop charger\nsocks\ntoothbrush',
          'ID card\nlaptop charger\nphone charger\nsocks\ntoothbrush',
        ]).toContain(f?.body);
        expect(r?.dirty).toBe(false);
      }
      expect(bodies.size).toBe(1);
    });

    it('sharing: a list key passes to another user, contacts flag changed keys, rotation', async () => {
      const { a: ann, list } = await twoDevices();
      const { a: bob } = await twoDevices();
      const bobId = await bob.identity();
      const annId = await ann.identity();
      const bobUser = {
        id: 'bob',
        email: 'bob@example.org',
        publicKey: bobId.publicKey,
        kemPublicKey: (await bob.kemIdentity()).kemPublicKey,
      };
      const annUser = {
        id: 'ann',
        email: 'ann@example.org',
        publicKey: annId.publicKey,
        kemPublicKey: (await ann.kemIdentity()).kemPublicKey,
      };

      expect((await checkKey(ann, bobUser)).status).toBe('new');
      await trustContact(ann, bobUser, false);
      expect(await checkKey(ann, bobUser)).toEqual({ status: 'known', verified: false });
      expect((await checkKey(ann, { ...bobUser, publicKey: annId.publicKey })).status).toBe(
        'changed',
      );

      const sealed = await sealSpaceKey(ann, list, bobUser, { name: 'Groceries' });
      const message = await openSpaceKey(bob, { spaceId: list, sealed, from: annUser });
      expect(message).toMatchObject({ spaceId: list, version: 1, name: 'Groceries' });
      await expect(
        openSpaceKey(bob, { spaceId: await newId(), sealed, from: annUser }),
      ).rejects.toThrow();
      await storeSpaceKey(bob, message);
      expect(await bob.spaceKey(list, 1)).toEqual(await ann.spaceKey(list, 1));
      expect(await bob.currentKeyId(list)).toBe(`${list}:1`);

      expect(await rotateSpaceKey(ann, list)).toBe(2);
      expect(await ann.currentKeyId(list)).toBe(`${list}:2`);
      expect(await ann.spaceKey(list, 2)).not.toEqual(await ann.spaceKey(list, 1));
    });

    it('sections: sync, delete keeps the tasks, moving a task leaves its section', async () => {
      const { a, b, list } = await twoDevices();
      const other = await createList(a, { name: 'Other', order: 'a1' });
      const sec = await createSection(a, list, { name: 'Later', order: 'a0' });
      const id = await createItem(a, list, { title: 'x', order: 'a0', section: sec });
      await a.sync();
      await b.sync();
      const rec = await b.storage.get(sec);
      expect(rec?.spaceId).toBe(list);
      expect(rec?.payload?.type === 'section' && rec.payload.fields.name).toBe('Later');
      await deleteSection(b, sec);
      await b.sync();
      await a.sync();
      const task = await a.storage.get(id);
      expect(task?.payload?.type === 'item' && task.payload.fields.section).toBe(sec);
      const moved = await moveItem(a, id, other);
      const copy = await a.storage.get(moved);
      expect(copy?.payload?.type === 'item' && (copy.payload.fields.section ?? null)).toBeNull();
      // Deleted sections are purged with the trash.
      await purgeExpired(a);
      expect(await purgeExpired(a, Date.now() + 31 * 24 * 3600 * 1000)).toBe(1);
      expect(await a.storage.get(sec)).toBeUndefined();
    });

    it('settings: one record per user, written from any device', async () => {
      const { a, b } = await twoDevices();
      await updateSettings(a, { accent: 'blue' });
      await updateSettings(b, { accent: 'rose' });
      await a.sync();
      await b.sync();
      await a.sync();
      const id = await settingsRecordId(a);
      const ra = await a.storage.get(id);
      const rb = await b.storage.get(id);
      expect(ra?.payload).toEqual(rb?.payload);
      // Concurrent writes: both devices settle on the same one.
      expect(['blue', 'rose']).toContain(
        ra?.payload?.type === 'settings' && ra.payload.fields.accent,
      );
      // A later change wins everywhere.
      await updateSettings(a, { accent: null });
      await a.sync();
      await b.sync();
      const later = await b.storage.get(id);
      expect(later?.payload?.type === 'settings' && later.payload.fields.accent).toBeNull();
    });

    it('completing a repeating task moves it on and keeps a completed copy', async () => {
      const { a, list } = await twoDevices();
      const once = await createItem(a, list, { title: 'once', order: 'a0' });
      const id = await createItem(a, list, {
        title: 'water plants',
        order: 'a1',
        start: { date: '2026-10-11', time: '09:00' },
        reminders: [-15],
        repeat: { freq: 'weekly', interval: 1 },
        priority: 2,
        tags: ['home'],
      });
      const now = new Date(2026, 9, 11, 12, 0);
      expect(await completeItem(a, once, now)).toBeNull();
      const copy = await completeItem(a, id, now);
      const fields = async (i: string) => {
        const r = await a.storage.get(i);
        return r?.payload?.type === 'item' ? r.payload.fields : undefined;
      };
      expect((await fields(once))?.completedAt).toBe(now.toISOString());
      const moved = await fields(id);
      expect(moved?.completedAt ?? null).toBeNull();
      expect(moved?.start).toEqual({ date: '2026-10-18', time: '09:00' });
      expect(moved?.reminders).toEqual([-15]);
      const done = await fields(copy!);
      expect(done?.title).toBe('water plants');
      expect(done?.completedAt).toBe(now.toISOString());
      expect(done?.start).toEqual({ date: '2026-10-11', time: '09:00' });
      expect(done?.repeat ?? null).toBeNull();
      expect(done?.reminders ?? []).toEqual([]);
      expect(done?.priority).toBe(2);
      expect(done?.tags).toEqual(['home']);
    });

    /** A push of `e` that the server stores, but whose answer is lost */
    async function answerLost(server: FakeServer, e: SyncEngine) {
      const real = server.transport();
      const at = e as unknown as { transport: Transport };
      const net = at.transport;
      at.transport = {
        ...real,
        push: async (...args: Parameters<Transport['push']>) => {
          await real.push(...args);
          throw new Error('offline');
        },
      };
      await e.sync().catch(() => undefined);
      at.transport = net;
    }

    it("a line typed on after a push whose answer was lost is there once, beside another device's (o0uKtzqE)", async () => {
      const { server, a, b, list } = await twoDevices();
      const id = await createItem(a, list, { title: 'x', body: 'one', order: 'a0' });
      await a.sync();
      await b.sync();
      const bodyOf = async (e: SyncEngine) =>
        ((await e.storage.get(id))?.payload as ItemPayload).fields.body;
      await updateItem(a, id, { body: 'one\nso' });
      await answerLost(server, a);
      await updateItem(a, id, { body: 'one\nsoi' });
      await answerLost(server, a);
      await updateItem(a, id, { body: 'one\nsoil' });
      for (const e of [a, b, a]) await e.sync();
      for (const e of [a, b]) expect(await bodyOf(e)).toBe('one\nsoil');

      // Another device's line, written on what the server stored, stays.
      await updateItem(a, id, { body: 'one\nsoil\npo' });
      await answerLost(server, a);
      await b.sync();
      await updateItem(b, id, { body: 'zero\none\nsoil\npo' });
      await b.sync();
      await updateItem(a, id, { body: 'one\nsoil\npots' });
      for (const e of [a, b, a]) await e.sync();
      for (const e of [a, b]) {
        expect(await bodyOf(e)).toContain('zero\none\nsoil');
        expect(await bodyOf(e)).toContain('pots');
      }
    });

    it("a change whose push never got to the server stays, beside another device's", async () => {
      const { a, b, list } = await twoDevices();
      const id = await createItem(a, list, { title: 'x', body: 'milk\neggs', order: 'a0' });
      await a.sync();
      await b.sync();
      // Cut off on the way there: A can't tell this from a lost answer.
      const at = a as unknown as { transport: Transport };
      const net = at.transport;
      at.transport = { ...net, push: () => Promise.reject(new Error('offline')) };
      await updateItem(a, id, { body: 'milk\neggs\nbread' });
      await expect(a.sync()).rejects.toThrow('offline');
      at.transport = net;
      await updateItem(b, id, { body: 'call mum\nmilk\neggs' });
      await b.sync();
      for (const e of [a, b, a]) await e.sync();
      for (const e of [a, b])
        expect(((await e.storage.get(id))?.payload as ItemPayload).fields.body).toBe(
          'call mum\nmilk\neggs\nbread',
        );
    });

    /** Two devices that complete the same occurrence, B later; `write` changes each one's copy */
    async function completedTwice(
      body: string,
      notes: { before?: string; a?: string; b?: string },
    ) {
      const { server, a, b, list } = await twoDevices();
      const tick = () => new Promise((r) => setTimeout(r, 5));
      const id = await createItem(a, list, {
        title: 'water plants',
        body,
        order: 'a0',
        start: { date: '2026-10-11', time: null },
        repeat: { freq: 'daily', interval: 1 },
      });
      await a.sync();
      await b.sync();
      const now = new Date(2026, 9, 11, 12, 0);
      if (notes.before !== undefined) await updateItem(a, id, { body: notes.before });
      const copy = (await completeItem(a, id, now))!;
      if (notes.a !== undefined) await updateItem(a, copy, { body: notes.a });
      await tick();
      expect(await completeItem(b, id, now)).toBe(copy);
      if (notes.b !== undefined) await updateItem(b, copy, { body: notes.b });
      const bodyOf = async (e: SyncEngine) => {
        const p = (await e.storage.get(copy))?.payload;
        return p?.type === 'item' ? p.fields.body : undefined;
      };
      return { server, a, b, copy, bodyOf };
    }

    it.each([
      ['a note in the older copy', { a: 'the big ones\nsoil' }, 'the big ones\nsoil'],
      ['a note in the newer copy', { b: 'the big ones\npots' }, 'the big ones\npots'],
      ['a note in the task, not synced', { before: 'the big ones\nsoil' }, 'the big ones\nsoil'],
      ['a line deleted in the task, not synced', { before: '' }, undefined],
      [
        'one of two lines deleted in the task, not synced',
        { before: 'the big ones' },
        'the big ones',
        'the big ones\nonly once',
      ],
      [
        'a note in both',
        { a: 'the big ones\nsoil', b: 'the big ones\npots' },
        'the big ones\nsoil\npots',
      ],
    ])(
      'two devices complete the same occurrence: %s stays (S1AkmHuz)',
      async (_, notes, body, was = 'the big ones') => {
        for (const first of ['a', 'b'] as const) {
          const { server, a, b, bodyOf } = await completedTwice(was, notes);
          const [x, y] = first === 'a' ? [a, b] : [b, a];
          for (const e of [x, y, x]) await e.sync();
          expect((await bodyOf(a)) || undefined).toBe(body);
          expect((await bodyOf(b)) || undefined).toBe(body);
          // Both have the same: nothing more to push.
          const pushes = server.pushes.length;
          for (const e of [a, b]) await e.sync();
          expect(server.pushes.length).toBe(pushes);
        }
      },
    );

    describe('a day finished on two devices, with notes from both (AfgZ1ESQ)', () => {
      const day = new Date(2026, 9, 11, 12, 0);
      const tick = () => new Promise((r) => setTimeout(r, 5));
      const bodyOf = async (e: SyncEngine, i: string) =>
        ((await e.storage.get(i))?.payload as ItemPayload | undefined)?.fields.body ?? '';
      /** A has `mine` in the task, unsynced, and then B `theirs`, synced: then A finishes the day. */
      async function notesOnBoth(was: string, mine: string, theirs: string) {
        const { server, a, b, list } = await twoDevices();
        const id = await createItem(a, list, {
          title: 'water plants',
          body: was,
          order: 'a0',
          start: { date: '2026-10-11', time: null },
          repeat: { freq: 'daily', interval: 1 },
        });
        for (const e of [a, b]) await e.sync();
        await updateItem(a, id, { body: mine });
        await tick();
        await updateItem(b, id, { body: theirs });
        await b.sync();
        await tick();
        const copy = (await completeItem(a, id, day))!;
        await tick();
        return { server, a, b, id, copy };
      }

      it.each([
        [
          'a line added on each',
          'big ones',
          'big ones\nsoil',
          'big ones\npots',
          'big ones\nsoil\npots',
        ],
        ['the first notes on each', '', 'soil', 'pots', 'soil\npots'],
        [
          'a line removed on the one that synced',
          'big ones\nold',
          'big ones\nold\nsoil',
          'big ones',
          'big ones\nsoil',
        ],
        [
          'a line edited on the one that synced',
          'big ones\npot',
          'big ones\npot\nsoil',
          'big ones\npots',
          'big ones\npots\nsoil',
        ],
        [
          'nothing written on the other',
          'big ones',
          'big ones',
          'big ones\npots',
          'big ones\npots',
        ],
      ])('keeps both: %s', async (_, was, mine, theirs, both) => {
        for (const first of ['a', 'b'] as const) {
          const { a, b, id, copy } = await notesOnBoth(was, mine, theirs);
          expect(await completeItem(b, id, day)).toBe(copy);
          const [x, y] = first === 'a' ? [a, b] : [b, a];
          for (const e of [x, y, x]) await e.sync();
          for (const e of [a, b]) {
            expect((await bodyOf(e, copy)).split('\n').sort()).toEqual(both.split('\n').sort());
            expect((await bodyOf(e, id)).split('\n').sort()).toEqual(both.split('\n').sort());
          }
        }
      });

      it('keeps what was changed in the finished copy itself', async () => {
        const { a, b, id, copy } = await notesOnBoth(
          'big ones\nold',
          'big ones\nold',
          'big ones\nold\npots',
        );
        await updateItem(a, copy, { body: 'big ones\ndone early', priority: 2 });
        await tick();
        expect(await completeItem(b, id, day)).toBe(copy);
        for (const e of [a, b, a]) await e.sync();
        for (const e of [a, b]) {
          expect((await bodyOf(e, copy)).split('\n').sort()).toEqual([
            'big ones',
            'done early',
            'pots',
          ]);
          expect((await e.storage.get(copy))?.payload).toMatchObject({ fields: { priority: 2 } });
        }
      });

      it.each([
        ['the same notes', 'big ones\nsoil', 'big ones\nsoil', ['big ones', 'soil']],
        ['one with more', 'big ones\nsoil', 'big ones\nsoil\npots', ['big ones', 'pots', 'soil']],
        ['other ones', 'big ones\nsoil', 'big ones\npots', ['big ones', 'pots', 'soil']],
      ])(
        'has the notes of both once, moved on one before the other syncs: %s',
        async (_, mine, theirs, both) => {
          for (const swapped of [false, true]) {
            const { a, b, list } = await twoDevices();
            const other = await createList(a, { name: 'Other', order: 'a1' });
            const id = await createItem(a, list, {
              title: 'water plants',
              body: 'big ones',
              order: 'a0',
              start: { date: '2026-10-11', time: null },
              repeat: { freq: 'daily', interval: 1 },
            });
            for (const e of [a, b]) await e.sync();
            const copy = (await completeItem(a, id, day))!;
            expect(await completeItem(b, id, day)).toBe(copy);
            for (const [e, body] of swapped
              ? ([
                  [b, theirs],
                  [a, mine],
                ] as const)
              : ([
                  [a, mine],
                  [b, theirs],
                ] as const)) {
              await updateItem(e, copy, { body });
              await tick();
            }
            await b.sync();
            const moved = await moveTree(b, copy, other);
            await b.sync();
            // Again on both: nothing comes a second time.
            for (const e of [a, b, a, b, a, b]) {
              await e.sync();
              if (e === a) expect((await bodyOf(a, moved)).split('\n').sort()).toEqual(both);
            }
            expect(await bodyOf(b, moved)).toBe(await bodyOf(a, moved));
            for (const e of [a, b]) expect(await e.storage.get(copy)).toBeFalsy();
          }
        },
      );

      it.each(['moved to another list', 'deleted for good'] as const)(
        'keeps both where the task was %s since',
        async (how) => {
          for (const first of ['a', 'b'] as const) {
            const { a, b, id, copy } = await notesOnBoth('', '', 'pots');
            await updateItem(a, copy, { body: 'soil' });
            if (how === 'deleted for good') await purgeItems(a, [id]);
            else await moveItem(a, id, await createList(a, { name: 'Other', order: 'a1' }));
            await tick();
            await updateItem(b, id, { body: 'pots\nmore' });
            expect(await completeItem(b, id, day)).toBe(copy);
            const [x, y] = first === 'a' ? [a, b] : [b, a];
            for (const e of [x, y, x]) await e.sync();
            for (const e of [a, b])
              expect((await bodyOf(e, copy)).split('\n').sort()).toEqual(['more', 'pots', 'soil']);
          }
        },
      );

      it('leaves out what was written after the other device had moved on', async () => {
        const { a, b, id, copy } = await notesOnBoth('big ones', 'big ones\nsoil', 'big ones');
        expect(await completeItem(b, id, day)).toBe(copy);
        // Only the task: its copy of the day never gets to the server.
        await purgeItems(b, [copy]);
        await updateItem(b, id, { body: 'big ones\nfor tomorrow' });
        await b.sync();
        await a.sync();
        expect(await bodyOf(a, copy)).toBe('big ones\nsoil');
        expect((await bodyOf(a, id)).split('\n').sort()).toEqual([
          'big ones',
          'for tomorrow',
          'soil',
        ]);
      });

      it.each(['trashed', 'sent'] as const)('leaves a %s copy as it is', async (how) => {
        const { a, b, id, copy } = await notesOnBoth(
          'big ones',
          'big ones\nsoil',
          'big ones\npots',
        );
        if (how === 'trashed') await updateItem(a, copy, { deletedAt: day.toISOString() });
        else await a.sync();
        const before = await bodyOf(a, copy);
        await updateItem(b, id, { body: 'big ones\npots\nmore' });
        await b.sync();
        await a.sync();
        expect(await bodyOf(a, copy)).toBe(before);
      });

      it('has each line once when the push of the copy had no answer', async () => {
        const { server, a, b, id, copy } = await notesOnBoth(
          'big ones',
          'big ones\nsoil',
          'big ones',
        );
        await answerLost(server, a);
        await b.sync();
        await updateItem(b, copy, { body: 'big ones\nsoil\nfrom b' });
        await b.sync();
        for (const e of [a, b, a]) await e.sync();
        for (const e of [a, b]) {
          expect((await bodyOf(e, copy)).split('\n').sort()).toEqual([
            'big ones',
            'from b',
            'soil',
          ]);
          expect((await bodyOf(e, id)).split('\n').sort()).toEqual(['big ones', 'soil']);
        }
      });

      it('takes two versions of the task before the copy is sent, each once', async () => {
        const { a, b, id, copy } = await notesOnBoth(
          'big ones',
          'big ones\nsoil',
          'big ones\npots',
        );
        /** Pulls, and then the push doesn't get through. */
        const pull = async () => {
          const at = a as unknown as { transport: Transport };
          const net = at.transport;
          at.transport = { ...net, push: () => Promise.reject(new Error('offline')) };
          await expect(a.sync()).rejects.toThrow('offline');
          at.transport = net;
        };
        const lines = async (e: SyncEngine) => (await bodyOf(e, copy)).split('\n').sort();
        await pull();
        expect(await a.storage.get(copy)).toMatchObject({ seq: 0, dirty: true });
        expect(await lines(a)).toEqual(['big ones', 'pots', 'soil']);
        await pull();
        expect(await lines(a)).toEqual(['big ones', 'pots', 'soil']);
        await updateItem(b, id, { body: 'big ones\npots\nmore' });
        await b.sync();
        await pull();
        expect(await lines(a)).toEqual(['big ones', 'more', 'pots', 'soil']);
        await tick();
        expect(await completeItem(b, id, day)).toBe(copy);
        for (const e of [a, b, a]) await e.sync();
        for (const e of [a, b])
          expect(await lines(e)).toEqual(['big ones', 'more', 'pots', 'soil']);
      });
    });

    it.each([
      ['on the task, then completed', 'task'],
      ['on its completed copy', 'copy'],
    ] as const)(
      'a title changed %s stays when another device completes the occurrence later, from the task as it was (AfgZ1ESQ)',
      async (_, on) => {
        const { a, b, list } = await twoDevices();
        const tick = () => new Promise((r) => setTimeout(r, 5));
        const id = await createItem(a, list, {
          title: 'water plants',
          order: 'a0',
          priority: 1,
          start: { date: '2026-10-11', time: null },
          repeat: { freq: 'daily', interval: 1 },
        });
        for (const e of [a, b]) await e.sync();
        const now = new Date(2026, 9, 11, 12, 0);
        const changed = { title: 'water all plants', priority: 2 } as const;
        if (on === 'task') await updateItem(a, id, changed);
        const copy = (await completeItem(a, id, now))!;
        await tick();
        if (on === 'copy') await updateItem(a, copy, changed);
        await tick();
        expect(await completeItem(b, id, new Date(2026, 9, 11, 13, 0))).toBe(copy);
        for (const e of [a, b, a]) await e.sync();
        for (const e of [a, b]) {
          const fields = ((await e.storage.get(copy))?.payload as ItemPayload).fields;
          expect(fields).toMatchObject(changed);
          // When it was done is still the later one's.
          expect(fields.completedAt).toBe(new Date(2026, 9, 11, 13, 0).toISOString());
        }
      },
    );

    it("a completed copy's line edited after its first push, whose answer was lost, is there once (S1AkmHuz)", async () => {
      const { server, a, b, copy, bodyOf } = await completedTwice('the big ones', {
        a: 'the big ones\nsoi',
      });
      await answerLost(server, a);
      await updateItem(a, copy, { body: 'the big ones\nsoil' });
      for (const e of [a, b, a]) await e.sync();
      for (const e of [a, b]) expect(await bodyOf(e)).toBe('the big ones\nsoil');
    });

    it("undoing a repeating task's move on puts back its deadline, snooze and ticks", async () => {
      const { a, list } = await twoDevices();
      const fields = async (i: string) => {
        const r = await a.storage.get(i);
        if (r?.payload?.type !== 'item') throw new Error('no item');
        return r.payload.fields;
      };
      const id = await createItem(a, list, {
        title: 'report',
        order: 'a0',
        start: { date: '2026-10-11', time: null },
        deadline: { date: '2026-10-13', time: null },
        repeat: { freq: 'weekly', interval: 1 },
        repeatEnd: { left: 3 },
        snoozedUntil: '2026-10-11T15:00:00.000Z',
      });
      await updateChecklist(a, id, { l1: { text: 'draft', order: 'a0', done: 'x' } });
      const before = await fields(id);
      const copy = await completeItem(a, id, new Date(2026, 9, 11, 12, 0));
      expect((await fields(id)).deadline?.date).toBe('2026-10-20');
      await undoComplete(a, id, before, copy!);
      const back = await fields(id);
      expect(back.start).toEqual(before.start);
      expect(back.deadline).toEqual(before.deadline);
      expect(back.repeat).toEqual(before.repeat);
      expect(back.repeatEnd).toEqual(before.repeatEnd);
      expect(back.snoozedUntil).toBe('2026-10-11T15:00:00.000Z');
      expect(back.checklist?.l1?.fields.done).toBe('x');
      expect(await a.storage.get(copy!)).toBeUndefined();
    });

    /** A ticks a daily task and undoes it, B ticks the same date: `later` is whose word is the last. */
    async function undoneAndTicked(
      later: 'tick' | 'undo',
      how: 'offline' | 'lost' | 'synced',
      newKey = false,
    ) {
      const { server, a, b, list } = await twoDevices();
      const tick = () => new Promise((r) => setTimeout(r, 5));
      const id = await createItem(a, list, {
        title: 'water plants',
        order: 'a0',
        start: { date: '2026-10-11', time: null },
        repeat: { freq: 'daily', interval: 1 },
      });
      for (const e of [a, b]) await e.sync();
      const now = new Date(2026, 9, 11, 12, 0);
      const before = ((await a.storage.get(id))!.payload as ItemPayload).fields;
      const copy = (await completeItem(a, id, now))!;
      if (how === 'lost') await answerLost(server, a);
      if (how === 'synced') await a.sync();
      const ticked = async () => {
        await tick();
        if (newKey) expect(await rotateSpaceKey(b, list)).toBe(2);
        expect(await completeItem(b, id, now)).toBe(copy);
        await tick();
      };
      if (later === 'undo') await ticked();
      await undoComplete(a, id, before, copy);
      if (later === 'tick') await ticked();
      const state = async (e: SyncEngine) => {
        const fields = async (i: string) =>
          ((await e.storage.get(i))?.payload as ItemPayload | undefined)?.fields;
        return { start: (await fields(id))?.start?.date, copy: (await fields(copy))?.title };
      };
      return { server, a, b, id, copy, state };
    }

    it.each([
      ['offline', 'b'],
      ['offline', 'a'],
      ['lost', 'b'],
      ['synced', 'b'],
    ] as const)(
      "undoing a tick leaves the finished copy of another device's later tick (%s, %s first; DKxzZ0jS)",
      async (how, first) => {
        const { a, b, state } = await undoneAndTicked('tick', how);
        for (const e of first === 'a' ? [a, b, a, b] : [b, a, b, a]) await e.sync();
        for (const e of [a, b])
          expect(await state(e)).toEqual({ start: '2026-10-12', copy: 'water plants' });
        expect(await a.hasChangesToPush()).toBe(false);
      },
    );

    it.each(['offline', 'lost', 'synced'] as const)(
      'undoing a tick last takes the finished copies of both devices: the date is open again (%s; DKxzZ0jS)',
      async (how) => {
        const { a, b, state } = await undoneAndTicked('undo', how);
        for (const e of [b, a, b, a]) await e.sync();
        for (const e of [a, b])
          expect(await state(e)).toEqual({ start: '2026-10-11', copy: undefined });
        expect(await a.hasChangesToPush()).toBe(false);
      },
    );

    it("another device's later tick stays when it's pulled before its list's new key (DKxzZ0jS)", async () => {
      const { server, a, b, state } = await undoneAndTicked('tick', 'offline', true);
      await b.sync();
      // The key's record isn't in a's first pull; the copy is, and that pull goes past it.
      const at = a as unknown as { transport: Transport };
      const net = at.transport;
      const real = server.transport();
      let held = 0;
      at.transport = {
        ...real,
        pull: async (...args: Parameters<Transport['pull']>) => {
          const res = await real.pull(...args);
          const personal = res.records.filter((r) => r.space_id === userId);
          held += personal.length;
          return {
            ...res,
            records: res.records.filter((r) => r.space_id !== userId),
            cursors: { ...res.cursors, [userId]: args[0][userId] ?? 0 },
          };
        },
      };
      await a.sync();
      at.transport = net;
      expect(held).toBeGreaterThan(0);
      expect((await state(a)).copy).toBeUndefined();
      expect(await a.hasChangesToPush()).toBe(true);
      for (const e of [a, b, a]) await e.sync();
      for (const e of [a, b])
        expect(await state(e)).toEqual({ start: '2026-10-12', copy: 'water plants' });
    });

    it('a tick undone, then ticked again on both devices, leaves its finished copy, not in the trash (fhuqhhzN)', async () => {
      const { a, b, id, copy, state } = await undoneAndTicked('tick', 'offline');
      const again = (await completeItem(a, id, new Date(2026, 9, 11, 12, 0)))!;
      for (const e of [a, b, a, b]) await e.sync();
      for (const e of [a, b]) {
        expect(await state(e)).toEqual({ start: '2026-10-12', copy: 'water plants' });
        for (const i of [copy, again]) {
          const p = (await e.storage.get(i))?.payload as ItemPayload | undefined;
          expect(p?.fields.completedAt).toBeTruthy();
          expect(p?.fields.deletedAt).toBeFalsy();
        }
      }
    });

    // Not solved, but not lost without a word: the record's ID is used up on the server by then.
    it("a later tick whose finished copy's ID was deleted on the server already is kept aside (DKxzZ0jS)", async () => {
      const { a, b, copy, state } = await undoneAndTicked('tick', 'synced');
      for (const e of [a, b, a]) await e.sync();
      for (const e of [a, b])
        expect(await state(e)).toEqual({ start: '2026-10-12', copy: undefined });
      expect((await b.rescued()).map((r) => r.id)).toEqual([copy]);
    });

    it("a server restored from a dump doesn't take another device's later tick for the undone one (DKxzZ0jS)", async () => {
      // The undo's purge went out before the other tick came: it found nothing.
      const early = await undoneAndTicked('tick', 'offline');
      early.server.epoch = 'e1';
      for (const e of [early.a, early.b, early.a]) await e.sync();
      early.server.epoch = 'e2';
      for (const e of [early.b, early.a, early.b, early.a]) await e.sync();
      for (const e of [early.a, early.b])
        expect(await early.state(e)).toEqual({ start: '2026-10-12', copy: 'water plants' });
      // The purge still waits, of a version whose number the other copy may get after the restore.
      const late = await undoneAndTicked('tick', 'synced');
      late.server.epoch = 'e1';
      const real = late.server.transport();
      (late.a as unknown as { transport: Transport }).transport = {
        ...real,
        push: () => Promise.reject(new Error('offline')),
      };
      const bases = async () =>
        (
          JSON.parse((await late.a.storage.getMeta('purges')) ?? '[]') as { base_seq?: number }[]
        ).map((q) => q.base_seq);
      const known = [...late.server.records.values()].find((r) => r.id === late.copy)!.seq;
      expect(await bases()).toEqual([known]);
      late.server.records.delete([...late.server.records].find(([, r]) => r.id === late.copy)![0]);
      await late.a.storage.setMeta('syncEpoch', 'e0');
      await late.a.sync().catch(() => undefined);
      expect(await bases()).toEqual([1]);
    });

    it("undoing a tick leaves another device's later one that comes in between the pull and the purge (DKxzZ0jS)", async () => {
      const { server, a, b, state } = await undoneAndTicked('tick', 'offline');
      const at = a as unknown as { transport: Transport };
      const net = at.transport;
      const real = server.transport();
      let raced = false;
      at.transport = {
        ...real,
        push: async (...args: Parameters<Transport['push']>) => {
          if (!raced) {
            raced = true;
            await b.sync();
          }
          return real.push(...args);
        },
      };
      await a.sync();
      at.transport = net;
      expect(raced).toBe(true);
      for (const e of [b, a, b]) await e.sync();
      for (const e of [a, b])
        expect(await state(e)).toEqual({ start: '2026-10-12', copy: 'water plants' });
    });

    it('undoing a tick keeps what someone wrote in the done copy in the trash (wfgdxuBA)', async () => {
      const { a, b, list } = await twoDevices();
      const fields = async (e: SyncEngine, i: string) => {
        const p = (await e.storage.get(i))?.payload;
        return p?.type === 'item' ? p.fields : undefined;
      };
      const id = await createItem(a, list, {
        title: 'water',
        order: 'a0',
        start: { date: '2026-10-11', time: null },
        repeat: { freq: 'daily', interval: 1 },
      });
      const before = (await fields(a, id))!;
      const noon = new Date(2026, 9, 11, 12, 0);
      const copy = (await completeItem(a, id, noon))!;
      await a.sync();
      await b.sync();
      await updateChecklist(b, copy, { l1: { text: 'the cactus too', order: 'a0' } });
      await b.sync();
      await a.sync();
      await undoComplete(a, id, before, copy);
      const kept = await fields(a, copy);
      expect(kept?.deletedAt).toBeTruthy();
      expect(kept?.checklist?.l1?.fields.text).toBe('the cactus too');
      expect((await fields(a, id))?.start?.date).toBe('2026-10-11');

      // Ticked again, it leaves a done copy as ever.
      const again = await fields(a, (await completeItem(a, id, noon))!);
      expect(again).toMatchObject({ title: 'water', completedAt: noon.toISOString() });
      expect(again?.deletedAt ?? null).toBeNull();
    });

    // What one write changes has one time, like a new record's: that alone doesn't say it's as made.
    it('a copy changed all over, in one write or in several, goes to the trash as it is undone (wfgdxuBA)', async () => {
      const { a, list } = await twoDevices();
      const fields = async (i: string) => {
        const p = (await a.storage.get(i))?.payload;
        return p?.type === 'item' ? p.fields : undefined;
      };
      const tick = () => new Promise((r) => setTimeout(r, 5));
      const due = { date: '2026-10-11', time: null };
      const noon = new Date(2026, 9, 11, 12, 0);
      const all = {
        title: 'water it all',
        body: 'two cans',
        priority: 1,
        tags: ['home'],
        start: { date: '2026-10-20', time: null },
        deadline: '2026-10-21',
      };
      const wrote: ((copy: string) => Promise<unknown>)[] = [
        (copy) => updateItem(a, copy, all),
        async (copy) => {
          await updateItem(a, copy, { title: all.title });
          await tick();
          await updateItem(a, copy, { body: all.body });
          await tick();
          await updateItem(a, copy, { completedAt: null, start: all.start });
        },
      ];
      for (const write of [...wrote, null]) {
        // Each of the task's fields written at another time.
        const id = await createItem(a, list, { title: 'plants', order: 'a0', start: due });
        for (const change of [
          { repeat: { freq: 'daily', interval: 1 } as const },
          { title: 'water' },
          { body: 'one can' },
          { priority: 2 },
        ]) {
          await tick();
          await updateItem(a, id, change);
        }
        await tick();
        const before = (await fields(id))!;
        const done = (await completeItem(a, id, noon))!;
        const { id: copy } = await duplicateItem(a, id);
        await tick();
        await write?.(done);
        await write?.(copy);
        await undoComplete(a, id, before, done);
        await takeBackCopy(a, [copy]);
        for (const made of [done, copy]) {
          const kept = await fields(made);
          if (write) {
            expect(kept).toMatchObject({ title: all.title, body: all.body, start: all.start });
            expect(kept?.deletedAt).toBeTruthy();
          } else expect(kept).toBeUndefined();
        }
        expect(await fields(id)).toMatchObject({ title: 'water', start: due });
      }
    });

    it('a duplicate taken back is gone; one written in since is in the trash (wfgdxuBA)', async () => {
      const { a, list } = await twoDevices();
      const id = await createItem(a, list, { title: 'trip', order: 'a0' });
      await createItem(a, list, { title: 'pack', order: 'a0', parent: id });
      await updateChecklist(a, id, { l1: { text: 'passport', order: 'a0' } });
      const duplicate = async () => {
        const { id: copy } = await duplicateItem(a, id);
        return [copy, ...(await descendantIds(a, copy))] as [string, string];
      };
      const trashed = async (i: string) => {
        const p = (await a.storage.get(i))?.payload;
        return p?.type === 'item' ? !!p.fields.deletedAt : 'gone';
      };
      const plain = await duplicate();
      await takeBackCopy(a, plain);
      expect(await Promise.all(plain.map(trashed))).toEqual(['gone', 'gone']);

      const wrote: ((copy: string, kid: string) => Promise<unknown>)[] = [
        (copy) => updateChecklist(a, copy, { l2: { text: 'visa', order: 'a1' } }),
        (_, kid) => updateItem(a, kid, { body: 'two shirts' }),
        (copy) => createItem(a, list, { title: 'book', order: 'a1', parent: copy }),
        (_, kid) =>
          createComment(a, kid, { body: 'hi', author: userId, createdAt: '2026-10-19T00:00:00Z' }),
      ];
      for (const write of wrote) {
        const made = await duplicate();
        await write(...made);
        await takeBackCopy(a, made);
        expect(await Promise.all(made.map(trashed))).toEqual([true, true]);
      }
      expect(await trashed(id)).toBe(false);
    });

    /** A duplicates a task with a subtask; B writes in the copy, which A takes back unaware of it. */
    async function takenBackUnaware(
      write: ((b: SyncEngine, copy: string, kid: string, list: string) => Promise<unknown>) | null,
      how: 'offline' | 'lost' | 'synced' | 'later' | 'between',
      closed = false,
    ) {
      const { server, a, b, list, mk } = await twoDevices();
      const tick = () => new Promise((r) => setTimeout(r, 5));
      const id = await createItem(a, list, { title: 'trip', order: 'a0' });
      await createItem(a, list, { title: 'pack', order: 'a0', parent: id });
      await a.sync();
      const { id: copy } = await duplicateItem(a, id);
      const made = [copy, ...(await descendantIds(a, copy))] as [string, string];
      if (how === 'lost') await answerLost(server, a);
      else if (how !== 'offline') await a.sync();
      await b.sync();
      await tick();
      // After it: A was offline when it took the copy back, and stayed so.
      if (how === 'later') await takeBackCopy(a, made);
      await tick();
      await write?.(b, ...made, list);
      if (how !== 'between') await b.sync();
      await tick();
      if (how !== 'later') await takeBackCopy(a, made);
      const at = a as unknown as { transport: Transport };
      const net = at.transport;
      let raced = how !== 'between';
      let pushes = 0;
      at.transport = {
        ...net,
        push: async (...args: Parameters<Transport['push']>) => {
          if (!raced) {
            raced = true;
            await b.sync();
          }
          // Closed once the copy is in the trash there, before anything else.
          if (closed && pushes++) throw new Error('closed');
          return server.transport().push(...args);
        },
      };
      await a.sync().catch(() => undefined);
      at.transport = net;
      expect(raced).toBe(true);
      const a2 = closed
        ? await SyncEngine.create({
            storage: a.storage,
            transport: server.transport(),
            userId,
            masterKey: mk,
          })
        : a;
      for (const e of [b, a2, b, a2]) await e.sync();
      const fields = async (e: SyncEngine, i: string) =>
        ((await e.storage.get(i))?.payload as ItemPayload | undefined)?.fields;
      expect(await a2.hasChangesToPush()).toBe(false);
      expect(JSON.parse((await a2.storage.getMeta('takenBack')) ?? '[]')).toEqual([]);
      return { a: a2, b, made, fields };
    }

    const written = {
      line: (b, copy) => updateChecklist(b, copy, { l2: { text: 'visa', order: 'a1' } }),
      'line below': (b, _, kid) => updateItem(b, kid, { body: 'visa' }),
      subtask: (b, copy, _, list) =>
        createItem(b, list, { title: 'visa', order: 'a1', parent: copy }),
      comment: (b, copy) =>
        createComment(b, copy, { body: 'visa', author: userId, createdAt: '2026-10-19T00:00:00Z' }),
    } satisfies Record<string, NonNullable<Parameters<typeof takenBackUnaware>[0]>>;

    it.each(
      (['lost', 'synced', 'later'] as const).flatMap((how) =>
        (Object.keys(written) as (keyof typeof written)[]).flatMap((what) =>
          [false, true].map((closed) => [what, how, closed] as const),
        ),
      ),
    )(
      'a duplicate another device wrote in stays whole, in the trash, when it is taken back (%s, %s, closed: %s; fhuqhhzN)',
      async (what, how, closed) => {
        const { a, b, made, fields } = await takenBackUnaware(written[what], how, closed);
        for (const e of [a, b]) {
          for (const i of made) expect((await fields(e, i))?.deletedAt).toBeTruthy();
          // (Not in the history.)
          const all = (await e.storage.all())
            .filter((r) => r.payload?.type === 'item' || r.payload?.type === 'comment')
            .map((r) => JSON.stringify(r.payload));
          expect(all.filter((p) => p.includes('visa'))).toHaveLength(1);
        }
      },
    );

    it.each(
      (['offline', 'lost', 'synced', 'later'] as const).flatMap((how) =>
        [false, true].map((closed) => [how, closed] as const),
      ),
    )(
      'a duplicate taken back that nobody wrote in is gone everywhere (%s, closed: %s; fhuqhhzN)',
      async (how, closed) => {
        const { a, b, made, fields } = await takenBackUnaware(null, how, closed);
        for (const e of [a, b]) for (const i of made) expect(await fields(e, i)).toBeUndefined();
      },
    );

    /** The copy's state on both devices: 'live', 'trash' or 'gone', each record. */
    const whereabouts = async (es: SyncEngine[], ids: string[]) => {
      const at = await Promise.all(
        es.flatMap((e) =>
          ids.map(async (i) => {
            const r = await e.storage.get(i);
            if (!r?.payload) return 'gone';
            return (r.payload as ItemPayload).fields.deletedAt ? 'trash' : 'live';
          }),
        ),
      );
      return [...new Set(at)];
    };

    it.each(
      (Object.keys(written) as (keyof typeof written)[]).flatMap((what) =>
        [false, true].map((arrived) => [what, arrived] as const),
      ),
    )(
      'what is written after a cut off deletion of a duplicate taken back stays (%s, arrived: %s; fhuqhhzN)',
      async (what, arrived) => {
        const { a, b, list } = await twoDevices();
        const id = await createItem(a, list, { title: 'trip', order: 'a0' });
        await createItem(a, list, { title: 'pack', order: 'a0', parent: id });
        const { id: copy } = await duplicateItem(a, id);
        const made = [copy, ...(await descendantIds(a, copy))] as [string, string];
        for (const e of [a, b]) await e.sync();
        await takeBackCopy(a, made);
        const at = a as unknown as { transport: Transport };
        const net = at.transport;
        let cut = 0;
        at.transport = {
          ...net,
          push: async (req) => {
            if (!req.purges?.length) return net.push(req);
            cut++;
            // What B wrote just before it got there: of the version A saw, or beside it.
            if (arrived) {
              await written[what](b, ...made, list);
              await b.sync();
            }
            throw new Error('offline');
          },
        };
        await expect(a.sync()).rejects.toThrow();
        at.transport = net;
        expect(cut).toBe(1);
        expect(await whereabouts([a], made)).toEqual(['trash']);
        if (!arrived) {
          await written[what](b, ...made, list);
          await b.sync();
        }
        for (const e of [a, b, a, b]) await e.sync();
        expect(await whereabouts([a, b], made)).toEqual(['trash']);
        for (const e of [a, b]) {
          const all = (await e.storage.all())
            .filter((r) => r.payload?.type === 'item' || r.payload?.type === 'comment')
            .filter((r) => JSON.stringify(r.payload).includes('visa'));
          expect(all).toHaveLength(1);
        }
      },
    );

    it('a duplicate another window pushed without an answer keeps what was written in it, when it is taken back (fhuqhhzN)', async () => {
      const { server, a, b, list, mk } = await twoDevices();
      const id = await createItem(a, list, { title: 'trip', order: 'a0' });
      await a.sync();
      const { id: copy } = await duplicateItem(a, id);
      const tab = await SyncEngine.create({
        storage: a.storage,
        transport: server.transport(),
        userId,
        masterKey: mk,
      });
      await answerLost(server, tab);
      await b.sync();
      await written.line(b, copy);
      await b.sync();
      await takeBackCopy(a, [copy]);
      for (const e of [a, b, a, b]) await e.sync();
      expect(await whereabouts([a, b], [copy])).toEqual(['trash']);
      for (const e of [a, b])
        expect(JSON.stringify((await e.storage.get(copy))?.payload)).toContain('visa');
    });

    it('a duplicate taken back does not come back live with a server restored from before (fhuqhhzN)', async () => {
      const { server, a, b, list } = await twoDevices();
      server.epoch = '00000000-0000-4000-8000-000000000001';
      const id = await createItem(a, list, { title: 'trip', order: 'a0' });
      const { id: copy } = await duplicateItem(a, id);
      for (const e of [a, b]) await e.sync();
      const dump = {
        records: new Map(server.records),
        spaces: new Set(server.spaces),
        deleted: new Set(server.deleted),
        seq: server.seq,
      };
      await takeBackCopy(a, [copy]);
      const at = a as unknown as { transport: Transport };
      const net = at.transport;
      at.transport = {
        ...net,
        push: async (req) => {
          if (req.purges?.length) throw new Error('offline');
          return net.push(req);
        },
      };
      await expect(a.sync()).rejects.toThrow();
      at.transport = net;
      Object.assign(server, dump, { epoch: '00000000-0000-4000-8000-000000000002' });
      for (const e of [a, b, a, b]) await e.sync();
      expect(await whereabouts([a, b], [copy])).toEqual(['gone']);
    });

    // In the moment between the pull that showed the copy untouched and its deletion.
    it.each(['line', 'line below'] as const)(
      'a line written in a duplicate just as its deletion goes out stays, in the trash (%s; fhuqhhzN)',
      async (what) => {
        const { a, b, made } = await takenBackUnaware(written[what], 'between');
        const id = made[what === 'line' ? 0 : 1];
        expect(await whereabouts([a, b], [id])).toEqual(['trash']);
        for (const e of [a, b])
          expect(JSON.stringify((await e.storage.get(id))?.payload)).toContain('visa');
      },
    );

    it.each(['paused', 'full'] as const)(
      'a duplicate taken back in a list that is %s now is gone everywhere (fhuqhhzN)',
      async (now) => {
        const { server, a, b, list } = await twoDevices();
        const id = await createItem(a, list, { title: 'trip', order: 'a0' });
        const { id: copy } = await duplicateItem(a, id);
        for (const e of [a, b]) await e.sync();
        server[now].add(list);
        const { id: unsent } = await duplicateItem(a, id);
        await a.sync();
        await takeBackCopy(a, [copy]);
        await takeBackCopy(a, [unsent]);
        for (const e of [a, b]) await e.sync();
        expect(await whereabouts([a, b], [copy, unsent])).toEqual(['gone']);
        expect(await a.hasChangesToPush()).toBe(false);
        expect(await a.rescued()).toEqual([]);
      },
    );

    it('a duplicate taken back takes one pull and one push, and waits in a list to be viewed only (fhuqhhzN)', async () => {
      const { server, a, list } = await twoDevices();
      const id = await createItem(a, list, { title: 'trip', order: 'a0' });
      const { id: copy } = await duplicateItem(a, id);
      const { id: other } = await duplicateItem(a, id);
      await a.flushHistory();
      await a.sync();
      const at = a as unknown as { transport: Transport };
      const net = at.transport;
      let asked: string[] = [];
      at.transport = {
        ...net,
        pull: (...args: Parameters<Transport['pull']>) => {
          asked.push('pull');
          return net.pull(...args);
        },
        push: (...args: Parameters<Transport['push']>) => {
          asked.push('push');
          return net.push(...args);
        },
      };
      await takeBackCopy(a, [copy]);
      await a.sync();
      expect(asked).toEqual(['pull', 'push']);
      await takeBackCopy(a, [other]);
      server.roles.set(list, 'viewer');
      await a.sync();
      asked = [];
      await a.sync();
      expect(asked).toEqual(['pull']);
      expect(await whereabouts([a], [other])).toEqual(['trash']);
      server.roles.clear();
      await a.sync();
      expect(await whereabouts([a], [other])).toEqual(['gone']);
    });

    it.each(['copy', 'list'] as const)(
      'a duplicate taken back leaves no draft when another device deleted the %s for good (fhuqhhzN)',
      async (what) => {
        const { a, b } = await twoDevices();
        const list = await createList(a, { name: 'Trips', order: 'a1' });
        const id = await createItem(a, list, { title: 'trip', order: 'a0' });
        await createItem(a, list, { title: 'pack', order: 'a0', parent: id });
        const { id: copy } = await duplicateItem(a, id);
        const made = [copy, ...(await descendantIds(a, copy))];
        for (const e of [a, b]) await e.sync();
        if (what === 'copy') await purgeItems(b, made);
        else await purgeList(b, list);
        await b.sync();
        await takeBackCopy(a, made);
        for (const e of [a, b]) await e.sync();
        expect(await whereabouts([a, b], made)).toEqual(['gone']);
        expect(await a.rescued()).toEqual([]);
        // Undo, with the copy gone already.
        await takeBackCopy(a, made);
        expect(await a.hasChangesToPush()).toBe(false);
      },
    );

    it('a line written here in a duplicate taken back and restored stays when another device deleted it (fhuqhhzN)', async () => {
      const { a, b, list } = await twoDevices();
      const id = await createItem(a, list, { title: 'trip', order: 'a0' });
      const { id: copy } = await duplicateItem(a, id);
      for (const e of [a, b]) await e.sync();
      await purgeItems(b, [copy]);
      await b.sync();
      await takeBackCopy(a, [copy]);
      await updateItem(a, copy, { deletedAt: null });
      await updateItem(a, copy, { body: 'visa' });
      await a.sync();
      expect(JSON.stringify(await a.rescued())).toContain('visa');
    });

    it('a duplicate taken back, restored and put in the trash again before the next sync stays there (fhuqhhzN)', async () => {
      const { a, list } = await twoDevices();
      const id = await createItem(a, list, { title: 'trip', order: 'a0' });
      const { id: copy } = await duplicateItem(a, id);
      await a.sync();
      await takeBackCopy(a, [copy]);
      await updateItem(a, copy, { deletedAt: null });
      await updateItem(a, copy, { deletedAt: '2026-10-19T00:00:00.000Z' });
      for (let i = 0; i < 3; i++) await a.sync();
      expect((await a.storage.get(copy))?.payload).toMatchObject({
        fields: { deletedAt: '2026-10-19T00:00:00.000Z' },
      });
    });

    it('duplicates a task by the ID it had before it was moved (wfgdxuBA)', async () => {
      const { a, list } = await twoDevices();
      const other = await createList(a, { name: 'Other' });
      const id = await createItem(a, list, { title: 'trip', order: 'a0' });
      const moved = await moveItem(a, id, other);
      const { id: copy } = await duplicateItem(a, id, { next: null });
      const [there, made] = await Promise.all([moved, copy].map((i) => a.storage.get(i)));
      expect(made?.spaceId).toBe(there?.spaceId);
      expect(made?.payload).toMatchObject({ fields: { title: 'trip' } });
    });

    it("won't do: closed but not done; a repeating task leaves a won't-do copy; reopening clears it", async () => {
      const { a, list } = await twoDevices();
      const fields = async (i: string) => {
        const r = await a.storage.get(i);
        return r?.payload?.type === 'item' ? r.payload.fields : undefined;
      };
      const now = new Date(2026, 9, 11, 12, 0);
      const once = await createItem(a, list, { title: 'once', order: 'a0' });
      const id = await createItem(a, list, {
        title: 'water plants',
        order: 'a1',
        start: { date: '2026-10-11', time: null },
        repeat: { freq: 'weekly', interval: 1 },
      });
      expect(await completeItem(a, once, now, true)).toBeNull();
      expect(await fields(once)).toMatchObject({ completedAt: now.toISOString(), cancelled: true });
      const copy = await completeItem(a, id, now, true);
      expect(await fields(copy!)).toMatchObject({
        completedAt: now.toISOString(),
        cancelled: true,
      });
      expect((await fields(id))?.cancelled ?? false).toBe(false);
      expect((await fields(id))?.start?.date).toBe('2026-10-18');
      // Reopened (or ticked off) without a word on it: not won't do any more.
      await updateItem(a, once, { completedAt: null });
      expect(await fields(once)).toMatchObject({ completedAt: null, cancelled: false });
    });

    it('a repeat with a count ends with its last occurrence, skipping counts, pause stops it', async () => {
      const { a, list } = await twoDevices();
      const fields = async (i: string) => {
        const r = await a.storage.get(i);
        return r?.payload?.type === 'item' ? r.payload.fields : undefined;
      };
      const now = new Date(2026, 9, 11, 12, 0);
      const id = await createItem(a, list, {
        title: 'course',
        order: 'a0',
        start: { date: '2026-10-11', time: null },
        repeat: { freq: 'weekly', interval: 1 },
        repeatEnd: { left: 3 },
      });
      // Skip: moves on without a completed copy, and counts.
      expect(await skipItem(a, id, now)).toBe(true);
      expect((await fields(id))?.start?.date).toBe('2026-10-18');
      expect((await fields(id))?.repeatEnd?.left).toBe(2);
      expect((await fields(id))?.completedAt ?? null).toBeNull();
      // Completing the second moves on to the last.
      expect(await completeItem(a, id, now)).not.toBeNull();
      expect((await fields(id))?.start?.date).toBe('2026-10-25');
      expect((await fields(id))?.repeatEnd?.left).toBe(1);
      // Nothing to skip to on the last one; completing it completes for good.
      expect(await skipItem(a, id, now)).toBe(false);
      expect(await completeItem(a, id, now)).toBeNull();
      expect((await fields(id))?.completedAt).toBe(now.toISOString());
      expect((await fields(id))?.start?.date).toBe('2026-10-25');

      const until = await createItem(a, list, {
        title: 'until',
        order: 'a1',
        start: { date: '2026-10-11', time: null },
        repeat: { freq: 'daily', interval: 1 },
        repeatEnd: { until: '2026-10-12' },
      });
      expect(await completeItem(a, until, now)).not.toBeNull();
      expect(await completeItem(a, until, now)).toBeNull();
      expect((await fields(until))?.completedAt).not.toBeNull();

      const paused = await createItem(a, list, {
        title: 'paused',
        order: 'a2',
        start: { date: '2026-10-11', time: null },
        repeat: { freq: 'daily', interval: 1 },
        repeatEnd: { paused: true },
      });
      expect(await skipItem(a, paused, now)).toBe(false);
      expect(await completeItem(a, paused, now)).toBeNull();
      expect((await fields(paused))?.completedAt).not.toBeNull();
      expect((await fields(paused))?.repeatEnd?.paused).toBe(true);
    });

    it('a monthly task on the 31st comes back to the 31st after February (Pv2zZn6H)', async () => {
      const { a, list } = await twoDevices();
      const fields = async (i: string) => {
        const r = await a.storage.get(i);
        return r?.payload?.type === 'item' ? r.payload.fields : undefined;
      };
      const id = await createItem(a, list, {
        title: 'rent',
        order: 'a0',
        start: { date: '2027-01-31', time: null },
        repeat: { freq: 'monthly', interval: 1 },
        repeatEnd: { until: '2027-12-31' },
      });
      await completeItem(a, id, new Date(2027, 0, 31, 12));
      expect((await fields(id))?.start?.date).toBe('2027-02-28');
      expect((await fields(id))?.repeat).toEqual({ freq: 'monthly', interval: 1, day: 31 });
      expect(await skipItem(a, id, new Date(2027, 1, 28, 12))).toBe(true);
      expect((await fields(id))?.start?.date).toBe('2027-03-31');
      expect((await fields(id))?.repeat).toEqual({ freq: 'monthly', interval: 1 });
      // The end stays as it was.
      expect((await fields(id))?.repeatEnd).toEqual({ until: '2027-12-31' });
    });

    it("moves a repeating task's deadline along with its start date", async () => {
      const { a, list } = await twoDevices();
      const id = await createItem(a, list, {
        title: 'report',
        order: 'a0',
        start: { date: '2026-10-11', time: null },
        deadline: { date: '2026-10-13', time: '17:00' },
        repeat: { freq: 'weekly', interval: 1 },
      });
      const copy = await completeItem(a, id, new Date(2026, 9, 11, 12, 0));
      const fields = async (i: string) => {
        const r = await a.storage.get(i);
        return r?.payload?.type === 'item' ? r.payload.fields : undefined;
      };
      expect((await fields(id))?.start).toEqual({ date: '2026-10-18', time: null });
      expect((await fields(id))?.deadline).toEqual({ date: '2026-10-20', time: '17:00' });
      expect((await fields(copy!))?.deadline).toEqual({ date: '2026-10-13', time: '17:00' });
    });

    it('completing the same occurrence on two devices keeps one completed copy', async () => {
      const { a, b, list } = await twoDevices();
      const id = await createItem(a, list, {
        title: 'water plants',
        order: 'a0',
        start: { date: '2026-10-11', time: null },
        repeat: { freq: 'weekly', interval: 1 },
      });
      await a.sync();
      await b.sync();
      const now = new Date(2026, 9, 11, 12, 0);
      // Both offline: the same occurrence gets the same copy.
      const copyA = await completeItem(a, id, now);
      const copyB = await completeItem(b, id, now);
      expect(copyA).toBe(copyB);
      await a.sync();
      await b.sync();
      await a.sync();
      for (const e of [a, b]) {
        const items = (await e.storage.bySpace(list)).flatMap((r) =>
          r.payload?.type === 'item' ? [{ id: r.id, ...r.payload.fields }] : [],
        );
        expect(items.map((i) => i.id).sort()).toEqual([id, copyA].sort());
        expect(items.find((i) => i.id === id)?.start?.date).toBe('2026-10-18');
      }
    });

    it("a stale device's completion doesn't move a repeating task back (vtWFtUYK)", async () => {
      const { a, b, list } = await twoDevices();
      const id = await createItem(a, list, {
        title: 'water plants',
        order: 'a0',
        start: { date: '2026-10-11', time: null },
        deadline: { date: '2026-10-12', time: null },
        repeat: { freq: 'daily', interval: 1 },
        repeatEnd: { left: 5 },
      });
      await a.sync();
      await b.sync();
      const fields = async (e: typeof a) => {
        const r = await e.storage.get(id);
        return r?.payload?.type === 'item' ? r.payload.fields : undefined;
      };
      // A completes Sun and then Mon; B, offline and still on Sun, completes Sun later (newer HLC).
      await completeItem(a, id, new Date(2026, 9, 11, 12, 0));
      await completeItem(a, id, new Date(2026, 9, 12, 12, 0));
      await completeItem(b, id, new Date(2026, 9, 11, 12, 0));
      await a.sync();
      await b.sync();
      await a.sync();
      for (const e of [a, b]) {
        const f = await fields(e);
        expect(f?.start?.date).toBe('2026-10-13');
        expect(f?.deadline?.date).toBe('2026-10-14');
        expect(f?.repeatEnd).toEqual({ left: 3 });
        expect(f?.occurrence).toBe(2);
      }
      // Undo on B (actions.svelte.ts) still moves it back everywhere: it doesn't lower the count.
      await updateItem(b, id, { start: { date: '2026-10-12', time: null } });
      await b.sync();
      await a.sync();
      expect((await fields(a))?.start?.date).toBe('2026-10-12');
    });

    it('completes an occurrence again after its completion was undone', async () => {
      const { a, b, list } = await twoDevices();
      const due = { date: '2026-10-11', time: null };
      const repeat = { freq: 'weekly' as const, interval: 1 };
      const id = await createItem(a, list, {
        title: 'water plants',
        order: 'a0',
        start: due,
        repeat,
      });
      const now = new Date(2026, 9, 11, 12, 0);
      const first = await completeItem(a, id, now);
      await a.sync();
      // Undo (actions.svelte.ts): back to this occurrence, the copy purged for good.
      await updateItem(a, id, { start: due, repeat });
      await purgeItems(a, [first!]);
      await a.sync();
      const again = await completeItem(a, id, now);
      expect(again).not.toBe(first);
      await a.sync();
      await b.sync();
      const copy = await b.storage.get(again!);
      expect(copy?.payload?.type === 'item' && copy.payload.fields.completedAt).toBe(
        now.toISOString(),
      );
      expect(await b.storage.get(first!)).toBeUndefined();
    });

    it('edits checklist lines, and a repeating task starts its next one unchecked', async () => {
      const { a, b, list } = await twoDevices();
      const id = await createItem(a, list, {
        title: 'shopping',
        order: 'a0',
        checklistMode: true,
        start: { date: '2026-10-11', time: null },
        repeat: { freq: 'weekly', interval: 1 },
      });
      await updateChecklist(a, id, {
        l1: { text: 'milk', order: 'a0' },
        l2: { text: 'eggs', order: 'a1' },
      });
      await a.sync();
      await b.sync();
      // Both devices change the same line at once: one checks it, the other edits its text.
      await updateChecklist(a, id, { l1: { done: '2026-10-11T08:00:00.000Z' } });
      await updateChecklist(b, id, {
        l1: { text: 'oat milk' },
        l2: { deletedAt: new Date().toISOString() },
      });
      await a.sync();
      await b.sync();
      await a.sync();
      const lines = async (e: typeof a, i: string) => {
        const r = await e.storage.get(i);
        return r?.payload?.type === 'item' ? r.payload.fields.checklist : undefined;
      };
      for (const e of [a, b]) {
        const l = await lines(e, id);
        expect(l?.l1?.fields.text).toBe('oat milk');
        expect(l?.l1?.fields.done).toBe('2026-10-11T08:00:00.000Z');
        expect(l?.l2?.fields.deletedAt).not.toBeNull();
      }
      const copy = await completeItem(a, id, new Date(2026, 9, 11, 12, 0));
      expect((await lines(a, copy!))?.l1?.fields.done).toBe('2026-10-11T08:00:00.000Z');
      expect((await lines(a, id))?.l1?.fields.done).toBeNull();
      // Lines deleted long ago become tombstones with the next edit: deleted, content cleared.
      await updateChecklist(a, id, { l1: { text: 'milk' } }, Date.now() + 40 * 24 * 3600 * 1000);
      expect(Object.keys((await lines(a, id)) ?? {}).sort()).toEqual(['l1', 'l2']);
      expect((await lines(a, id))?.l2?.fields).toEqual({
        text: '',
        done: null,
        order: 'a1',
        deletedAt: PRUNED,
      });
    });

    describe('a checklist turned into text while another device wrote a line in it (kzi5E7I1)', () => {
      type Engine = Awaited<ReturnType<typeof twoDevices>>['a'];
      const fields = async (e: Engine, id: string) => {
        const p = (await e.storage.get(id))?.payload;
        if (p?.type !== 'item') throw new Error('No item');
        return p.fields;
      };
      const live = async (e: Engine, id: string) =>
        Object.values((await fields(e, id)).checklist ?? {})
          .filter((l) => !l.fields.deletedAt)
          .map((l) => l.fields.text);
      // Not a date written out: the next write clears a line deleted more than TRASH_DAYS ago.
      const deletedAt = new Date().toISOString();
      /** What the core's Mode event writes: the lines into the notes, and deleted */
      const toText = async (e: Engine, id: string, body: string, ids: string[]) => {
        await updateChecklist(e, id, Object.fromEntries(ids.map((l) => [l, { deletedAt }])));
        await updateItem(e, id, { body, checklistMode: false });
      };
      const start = async () => {
        const two = await twoDevices();
        const id = await createItem(two.a, two.list, {
          title: 'shopping',
          order: 'a0',
          checklistMode: true,
        });
        await updateChecklist(two.a, id, { l1: { text: 'milk', order: 'a0' } });
        await two.a.sync();
        await two.b.sync();
        return { ...two, id };
      };
      const settle = async (...es: Engine[]) => {
        for (let i = 0; i < 3; i++) for (const e of es) await e.sync();
      };

      it.each(['turned', 'wrote'])(
        'has it in the notes, the one that %s syncs first',
        async (who) => {
          const { a, b, id } = await start();
          await toText(a, id, '- [ ] milk', ['l1']);
          await updateChecklist(b, id, {
            l2: { text: 'eggs', order: 'a1' },
            l3: { text: 'ham', order: 'a2', done: '2026-12-29T08:00:00.000Z' },
          });
          await settle(...(who === 'turned' ? [a, b] : [b, a]));
          for (const e of [a, b]) {
            expect((await fields(e, id)).body).toBe('- [ ] milk\n- [ ] eggs\n- [x] ham');
            expect(await live(e, id)).toEqual([]);
          }
          // Taken out of the notes it stays out.
          await updateItem(a, id, { body: '- [ ] milk' });
          await updateItem(b, id, { title: 'food' });
          await settle(a, b);
          for (const e of [a, b]) expect((await fields(e, id)).body).toBe('- [ ] milk');
        },
      );

      it('keeps a line that says the same as one in the notes', async () => {
        const { a, b, id } = await start();
        await toText(a, id, '- [ ] milk', ['l1']);
        await updateChecklist(b, id, { l2: { text: 'milk', order: 'a1' } });
        await settle(a, b);
        for (const e of [a, b]) expect((await fields(e, id)).body).toBe('- [ ] milk\n- [ ] milk');
      });

      it('writes the lines of two devices once each, next to notes typed meanwhile', async () => {
        const { server, mk, a, b, id } = await start();
        const c = await SyncEngine.create({
          storage: new MemoryStorage(),
          transport: server.transport(),
          userId,
          masterKey: mk,
        });
        await c.sync();
        await toText(a, id, '- [ ] milk', ['l1']);
        await updateChecklist(b, id, { l2: { text: 'eggs', order: 'a1' } });
        await updateChecklist(c, id, { l3: { text: 'ham', order: 'a1' } });
        await updateItem(c, id, { body: 'For Sunday' });
        await settle(a, b, c);
        const bodies = await Promise.all([a, b, c].map(async (e) => (await fields(e, id)).body));
        expect(new Set(bodies).size).toBe(1);
        for (const text of ['milk', 'eggs', 'ham', 'For Sunday'])
          expect(bodies[0]!.split(text)).toHaveLength(2);
        expect(await live(a, id)).toEqual([]);
      });

      // Enter makes an empty line, which syncs before its words are typed.
      it.each([true, false])(
        'has the words typed into an empty line, which the one that turned it had: %s',
        async (had) => {
          const { a, b, id } = await start();
          await updateChecklist(b, id, { l2: { text: '', order: 'a1' } });
          await b.sync();
          if (had) await a.sync();
          await toText(a, id, '- [ ] milk', had ? ['l1', 'l2'] : ['l1']);
          await updateChecklist(b, id, { l2: { text: 'eggs' } });
          await settle(a, b);
          for (const e of [a, b]) {
            expect((await fields(e, id)).body).toBe('- [ ] milk\n- [ ] eggs');
            expect(await live(e, id)).toEqual([]);
          }
        },
      );

      it.each(['turned', 'wrote'])(
        'has the words changed in a line next to its box, the one that %s syncs first',
        async (who) => {
          const { a, b, id } = await start();
          await toText(a, id, 'Shop\n\n- [ ] milk\n- [ ] eggs', ['l1']);
          await updateChecklist(b, id, { l1: { text: 'milk, 2 l' } });
          await settle(...(who === 'turned' ? [a, b] : [b, a]));
          for (const e of [a, b]) {
            expect((await fields(e, id)).body).toBe(
              'Shop\n\n- [ ] milk\n- [ ] eggs\n- [ ] milk, 2 l',
            );
            expect(await live(e, id)).toEqual([]);
          }
        },
      );

      it('leaves a box somebody typed since that says what a changed line said', async () => {
        const { a, b, id } = await start();
        await toText(a, id, '- [ ] milk', ['l1']);
        await a.sync();
        await updateItem(a, id, { body: '' });
        await a.sync();
        await updateItem(a, id, { body: '- [ ] milk' });
        await updateChecklist(b, id, { l1: { text: 'bread' } });
        await settle(a, b);
        for (const e of [a, b]) expect((await fields(e, id)).body).toBe('- [ ] milk\n- [ ] bread');
      });

      // Moved by the one that made it text, or by the one that wrote on in the line.
      it.each([
        ['turned', true],
        ['turned', false],
        ['wrote', true],
        ['wrote', false],
      ])(
        'has the words changed in a line of a task that the one that %s moved, the other syncing first: %s',
        async (who, first) => {
          const { a, b, id } = await start();
          const other = await createList(a, { name: 'Other', order: 'a5' });
          await settle(a, b);
          const [mover, stayer] = who === 'turned' ? [a, b] : [b, a];
          const change = async (e: Engine) =>
            e === a
              ? toText(a, id, '- [ ] milk', ['l1'])
              : updateChecklist(b, id, { l1: { text: 'milk, 2 l' } });
          await change(mover);
          const copy = await moveItem(mover, id, other);
          await change(stayer);
          if (first) await stayer.sync();
          await settle(mover, stayer);
          for (const e of [a, b]) {
            expect((await fields(e, copy)).body).toBe('- [ ] milk\n- [ ] milk, 2 l');
            expect(await live(e, copy)).toEqual([]);
          }
        },
      );

      it('has a line whose deletion was undone', async () => {
        const { a, b, id } = await start();
        await updateChecklist(b, id, { l1: { deletedAt } });
        await settle(b, a);
        await toText(a, id, '', []);
        await updateChecklist(b, id, { l1: { deletedAt: null } });
        await settle(a, b);
        for (const e of [a, b]) {
          expect((await fields(e, id)).body).toBe('- [ ] milk');
          expect(await live(e, id)).toEqual([]);
        }
      });

      it.each([true, false])(
        'has a line of a task that moved to another list as well, known to the one that moved it: %s',
        async (first) => {
          const { a, b, id } = await start();
          const other = await createList(a, { name: 'Other', order: 'a5' });
          await toText(a, id, '- [ ] milk', ['l1']);
          const copy = await moveItem(a, id, other);
          await updateChecklist(b, id, { l2: { text: 'eggs', order: 'a1' } });
          if (first) await b.sync();
          await settle(a, b);
          for (const e of [a, b]) {
            expect((await fields(e, copy)).body).toBe('- [ ] milk\n- [ ] eggs');
            expect(await live(e, copy)).toEqual([]);
          }
        },
      );

      it('leaves a line deleted on purpose, and a checklist turned on again', async () => {
        const { a, b, id } = await start();
        await toText(a, id, '- [ ] milk', ['l1']);
        await updateChecklist(b, id, { l2: { text: 'eggs', order: 'a1' } });
        await updateChecklist(b, id, { l2: { deletedAt } });
        await settle(a, b);
        expect((await fields(b, id)).body).toBe('- [ ] milk');
        await updateItem(a, id, { checklistMode: true });
        await updateChecklist(b, id, { l3: { text: 'ham', order: 'a2' } });
        await settle(a, b);
        expect((await fields(b, id)).body).toBe('- [ ] milk');
        expect(await live(a, id)).toEqual(['ham']);
      });
    });

    it('a device that returns after 45 days brings back no deleted line or attachment', async () => {
      const { server, a, b, list, mk } = await twoDevices();
      const id = await createItem(a, list, { title: 'shopping', order: 'a0' });
      await updateChecklist(a, id, {
        l1: { text: 'milk', order: 'a0' },
        l2: { text: 'eggs', order: 'a1' },
      });
      await a.sync();
      await b.sync();
      // An attachment's entry as addAttachment writes it (the file itself doesn't matter here).
      const file = { name: 'a.txt', type: 'text/plain', size: 1, key: 'k', addedAt: 'x' };
      const r = (await a.storage.get(id))!;
      const next = a.editClock();
      await a.write({ spaceId: r.spaceId, id, keyId: r.keyId }, (cur) =>
        setFields(cur as ItemPayload, { attachments: { f1: { t: next(''), fields: file } } }, next),
      );
      await a.sync();
      await b.sync();
      // Tablet c last syncs now, then stays away.
      const c = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId,
        masterKey: mk,
      });
      await c.sync();
      await updateChecklist(a, id, { l2: { deletedAt: new Date().toISOString() } });
      await setAttachmentDeleted(a, id, 'f1', new Date().toISOString());
      await a.sync();
      // 31 days later b edits the checklist and the attachments (removing f1 once more), which
      // turns their deleted entries into tombstones.
      const later = Date.now() + 31 * 24 * 3600 * 1000;
      await b.sync();
      await updateChecklist(b, id, { l1: { done: '2026-11-20T00:00:00.000Z' } }, later);
      await setAttachmentDeleted(b, id, 'f1', PRUNED, later);
      await b.sync();
      // c comes back 45 days after the deletion with an edit of its stale copy, so it merges.
      await updateItem(c, id, { title: 'groceries' });
      await c.sync();
      await a.sync();
      await b.sync();
      for (const e of [a, b, c]) {
        const p = (await e.storage.get(id))?.payload;
        if (p?.type !== 'item') throw new Error('no item');
        expect(p.fields.title).toBe('groceries');
        expect(p.fields.checklist?.l1?.fields.done).toBe('2026-11-20T00:00:00.000Z');
        expect(p.fields.checklist?.l2?.fields).toMatchObject({ text: '', deletedAt: PRUNED });
        expect(p.fields.attachments?.f1?.fields).toMatchObject({ key: '', deletedAt: PRUNED });
        expect((await e.storage.get(id))?.dirty).toBeFalsy();
      }
      // Clients from before tombstones drop entries deleted more than 30 days ago; they keep these.
      expect(Date.parse(PRUNED)).toBeGreaterThan(later + 365 * 24 * 3600 * 1000);
    });

    it('duplicates a task with its subtasks right below it, open and without comments', async () => {
      const { a, list } = await twoDevices();
      const section = await createSection(a, list, { name: 'S', order: 'a0' });
      const id = await createItem(a, list, {
        title: 'trip',
        order: 'a0',
        section,
        tags: ['travel'],
        start: { date: '2026-10-20', time: '09:00' },
        pinnedAt: '2026-10-19T00:00:00.000Z',
        completedAt: '2026-10-19T00:00:00.000Z',
      });
      const after = await createItem(a, list, { title: 'after', order: 'a1', section });
      const kid = await createItem(a, list, { title: 'pack', order: 'a0', parent: id });
      await createItem(a, list, { title: 'socks', order: 'a0', parent: kid });
      await createComment(a, id, { body: 'hi', author: userId, createdAt: '2026-10-19T00:00:00Z' });
      const { id: copy, filesLeft } = await duplicateItem(a, id);
      expect(filesLeft).toBe(false);
      const items = (await a.storage.bySpace(list)).flatMap((r) =>
        r.payload?.type === 'item' ? [{ id: r.id, ...r.payload.fields }] : [],
      );
      const c = items.find((i) => i.id === copy)!;
      expect(c).toMatchObject({ title: 'trip', section, tags: ['travel'] });
      expect(c.completedAt ?? null).toBeNull();
      expect(c.pinnedAt ?? null).toBeNull();
      const orderOf = (i: string) => items.find((x) => x.id === i)!.order;
      expect(orderOf(id) < c.order && c.order < orderOf(after)).toBe(true);
      const kidCopy = items.find((i) => i.parent === copy)!;
      expect(kidCopy.title).toBe('pack');
      expect(items.find((i) => i.parent === kidCopy.id)?.title).toBe('socks');
      const comments = (await a.storage.bySpace(list)).filter((r) => r.payload?.type === 'comment');
      expect(comments).toHaveLength(1);
    });

    it('makes a template from a list and lists from it, with the dates moved along', async () => {
      const { a, list } = await twoDevices();
      const view = { group: 'none', sort: 'date' } as const;
      await updateList(a, list, { color: 'red', layout: 'board', description: 'About', view });
      const section = await createSection(a, list, { name: 'Packing', order: 'a0' });
      await createSection(a, list, { name: 'Afterwards', order: 'a2' });
      await createSection(a, list, { name: 'On the way', order: 'a1' });
      const parent = await createItem(a, list, {
        title: 'bag',
        order: 'a0',
        section,
        start: { date: '2026-10-20', time: '08:00' },
        deadline: { date: '2026-10-22', time: null },
        assignee: userId,
      });
      await createItem(a, list, { title: 'shoes', order: 'a0', parent });
      await createItem(a, list, {
        title: 'done',
        order: 'a1',
        completedAt: '2026-10-19T00:00:00Z',
      });
      const content = await listContent(a, list, '2026-10-20');
      expect(content.tasks.map((t) => t.fields.title).sort()).toEqual(['bag', 'shoes']);
      const tid = await createTemplate(a, { name: 'Trip', order: 'a0', content });
      const template = (await a.storage.get(tid))?.payload;
      expect(template?.type).toBe('template');
      if (template?.type !== 'template') return;
      const made = await createListFrom(
        a,
        { name: 'Trip to Rome', order: 'b0' },
        template.fields.content,
        '2026-11-01',
      );
      const records = await a.storage.bySpace(made);
      const l = records.find((r) => r.id === made)?.payload;
      expect(l?.type === 'list' && l.fields).toMatchObject({
        name: 'Trip to Rome',
        color: 'red',
        layout: 'board',
        description: 'About',
        view,
      });
      const sections = records
        .flatMap((r) => (r.payload?.type === 'section' ? [{ id: r.id, ...r.payload.fields }] : []))
        .sort((x, y) => ((x.order ?? '') < (y.order ?? '') ? -1 : 1));
      expect(sections.map((s) => s.name)).toEqual(['Packing', 'On the way', 'Afterwards']);
      const items = records.flatMap((r) =>
        r.payload?.type === 'item' ? [{ id: r.id, ...r.payload.fields }] : [],
      );
      const bag = items.find((i) => i.title === 'bag')!;
      expect(bag.section).toBe(sections[0]?.id);
      expect(bag.start).toEqual({ date: '2026-11-01', time: '08:00' });
      expect(bag.deadline).toEqual({ date: '2026-11-03', time: null });
      expect(bag.assignee ?? null).toBeNull();
      expect(items.find((i) => i.title === 'shoes')?.parent).toBe(bag.id);
      // Removed templates are purged like the rest.
      await updateTemplate(a, tid, { deletedAt: new Date().toISOString() });
      await purgeExpired(a);
      expect(await purgeExpired(a, Date.now() + 31 * 24 * 3600 * 1000)).toBe(1);
    });

    it("a template's tasks all come along, whatever their order in it", async () => {
      const { a } = await twoDevices();
      const task = (id: string, parent: string | null) => ({
        id,
        fields: { title: id, order: 'a0', parent },
      });
      const made = async (tasks: ReturnType<typeof task>[]) => {
        const content = { base: '2026-10-20', sections: [], tasks };
        const list = await createListFrom(
          a,
          { name: 'x', order: 'b0' },
          content as unknown as Parameters<typeof createListFrom>[2],
          '2026-11-01',
        );
        const items = (await a.storage.bySpace(list)).flatMap((r) =>
          r.payload?.type === 'item' ? [{ id: r.id, ...r.payload.fields }] : [],
        );
        const title = (id?: string | null) => items.find((i) => i.id === id)?.title ?? null;
        return items.map((i) => [i.title, title(i.parent)]).sort();
      };
      expect(await made([task('laces', 'shoes'), task('shoes', 'bag'), task('bag', null)])).toEqual(
        [
          ['bag', null],
          ['laces', 'shoes'],
          ['shoes', 'bag'],
        ],
      );
      // Under each other (two devices moved them at once): both at the top rather than lost.
      expect(await made([task('one', 'two'), task('two', 'one')])).toEqual([
        ['one', null],
        ['two', null],
      ]);
    });

    it('duplicates a list with its open tasks, dates unchanged', async () => {
      const { a, list } = await twoDevices();
      await createItem(a, list, {
        title: 'x',
        order: 'a0',
        start: { date: '2020-01-01', time: null },
      });
      const { id: copy, summary } = await duplicateList(a, list, {
        name: 'Inbox copy',
        order: 'a1',
      });
      expect(summary).toEqual({ copied: 1, done: 0, comments: 0, files: 0, assigned: 0 });
      const items = (await a.storage.bySpace(copy)).flatMap((r) =>
        r.payload?.type === 'item' ? [r.payload.fields] : [],
      );
      expect(items).toMatchObject([{ title: 'x', start: { date: '2020-01-01', time: null } }]);
      const l = (await a.storage.get(copy))?.payload;
      expect(l?.type === 'list' && l.fields.inbox).toBeFalsy();
    });

    it('duplicating a list counts what stays behind', async () => {
      const { a, list } = await twoDevices();
      const open = await createItem(a, list, { title: 'open', order: 'a0', assignee: userId });
      const done = await createItem(a, list, {
        title: 'done',
        order: 'a1',
        completedAt: '2026-10-20T00:00:00Z',
      });
      const gone = await createItem(a, list, { title: 'gone', order: 'a2' });
      await createComment(a, done, { body: 'hi', author: userId });
      await createComment(a, gone, { body: 'trashed with its task', author: userId });
      await deleteItem(a, gone);
      const file = { name: 'a.txt', type: 'text/plain', size: 1, key: 'k', addedAt: 'x' };
      const r = (await a.storage.get(open))!;
      const next = a.editClock();
      await a.write({ spaceId: r.spaceId, id: open, keyId: r.keyId }, (cur) =>
        setFields(cur as ItemPayload, { attachments: { f1: { t: next(''), fields: file } } }, next),
      );
      const { id: copy, summary } = await duplicateList(a, list, { name: 'Copy', order: 'a1' });
      expect(summary).toEqual({ copied: 1, done: 1, comments: 1, files: 1, assigned: 1 });
      const items = (await a.storage.bySpace(copy)).flatMap((r) =>
        r.payload?.type === 'item' ? [r.payload.fields] : [],
      );
      expect(items.map((f) => [f.title, f.assignee ?? null])).toEqual([['open', null]]);
    });

    it('purges what has been in the trash for more than 30 days', async () => {
      const { a, list } = await twoDevices();
      const old = await createItem(a, list, { title: 'old', order: 'a0' });
      const recent = await createItem(a, list, { title: 'recent', order: 'a1' });
      const kept = await createItem(a, list, { title: 'kept', order: 'a2' });
      const trashedList = await createList(a, { name: 'Gone', order: 'a1' });
      await deleteItem(a, old);
      await deleteItem(a, recent);
      await deleteList(a, trashedList);
      const day = 24 * 3600 * 1000;
      expect(await purgeExpired(a)).toBe(0);
      expect(await purgeExpired(a, Date.now() + 10 * day)).toBe(0);
      await updateItem(a, recent, { deletedAt: new Date(Date.now() + 20 * day).toISOString() });
      expect(await purgeExpired(a, Date.now() + 31 * day)).toBe(2);
      expect(await a.storage.get(old)).toBeUndefined();
      expect(await a.storage.get(trashedList)).toBeUndefined();
      expect(await a.storage.get(recent)).toBeDefined();
      expect(await a.storage.get(kept)).toBeDefined();
    });

    it("empties the trash without reading every record; what's restored meanwhile stays (zQK6zDIE)", async () => {
      const { a, list } = await twoDevices();
      const later = Date.now() + 31 * 24 * 3600 * 1000;
      const old = await createItem(a, list, { title: 'old', order: 'a0' });
      const comment = await createComment(a, old, { body: 'on it', author: userId });
      const back = await createItem(a, list, { title: 'back', order: 'a1' });
      const backList = await createList(a, { name: 'Back', order: 'a1' });
      await deleteItem(a, old);
      await deleteItem(a, back);
      await deleteList(a, backList);
      expect(await purgeExpired(a)).toBe(0); // seen in the trash
      const storage = a.storage as MemoryStorage;
      const all = storage.all.bind(storage);
      let read = 0;
      storage.all = () => (read++, all());
      // Read while they were in the trash; restored before they're purged.
      const found = (await all()).filter((r) => r.id !== comment);
      storage.trashedOrFiled = async () => found;
      await updateItem(a, back, { deletedAt: null });
      await updateList(a, backList, { deletedAt: null });
      expect(await purgeExpired(a, later)).toBe(2); // the task and its comment
      expect(read).toBe(0);
      expect(await a.storage.getMany([old, comment])).toEqual([undefined, undefined]);
      expect((await a.storage.getMany([back, backList])).map((r) => r?.id)).toEqual([back, backList]); // prettier-ignore
    });

    it("a clock a month off can't empty the trash early", async () => {
      const { server, a, list, mk } = await twoDevices();
      const day = 24 * 3600 * 1000;
      const id = await createItem(a, list, { title: 'x', order: 'a0' });
      await a.sync();
      // A device whose clock is 40 days behind trashes it.
      const behind = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId,
        masterKey: mk,
        clock: () => Date.now() - 40 * day,
      });
      await behind.sync();
      await updateItem(behind, id, { deletedAt: new Date(Date.now() - 40 * day).toISOString() });
      await behind.sync();
      await a.sync();
      // a has only just seen it in the trash.
      expect(await purgeExpired(a)).toBe(0);
      expect(await purgeExpired(a, Date.now() + 29 * day)).toBe(0);
      expect(await purgeExpired(a, Date.now() + 31 * day)).toBe(1);
      expect(await a.storage.get(id)).toBeUndefined();
    });

    it('a task trashed again by a device whose clock is behind gets its whole month too', async () => {
      const { a, list } = await twoDevices();
      const day = 24 * 3600 * 1000;
      const ago = (days: number) => new Date(Date.now() - days * day).toISOString();
      const id = await createItem(a, list, { title: 'x', order: 'a0' });
      await updateItem(a, id, { deletedAt: ago(0) });
      expect(await purgeExpired(a)).toBe(0); // seen in the trash
      // Restored, and trashed again before this device looks at its trash the next time.
      await updateItem(a, id, { deletedAt: null });
      await updateItem(a, id, { deletedAt: ago(40) });
      expect(await purgeExpired(a, Date.now() + 31 * day)).toBe(0);
      expect(await purgeExpired(a, Date.now() + 62 * day)).toBe(1);
    });

    it('a device whose clock is a month ahead purges only what it has seen for a month', async () => {
      const { a, list } = await twoDevices();
      const day = 24 * 3600 * 1000;
      const id = await createItem(a, list, { title: 'x', order: 'a0' });
      await deleteItem(a, id);
      expect(await purgeExpired(a, Date.now() + 40 * day)).toBe(0);
      // Restored and trashed again: its days start over.
      await updateItem(a, id, { deletedAt: null });
      expect(await purgeExpired(a, Date.now() + 41 * day)).toBe(0);
      await updateItem(a, id, { deletedAt: new Date().toISOString() });
      expect(await purgeExpired(a, Date.now() + 42 * day)).toBe(0);
      expect(await purgeExpired(a, Date.now() + 71 * day)).toBe(0);
      expect(await purgeExpired(a, Date.now() + 73 * day)).toBe(1);
    });
  });
});

describe('withDefaultReminder', () => {
  const at = (time: string | null) => ({ date: '2026-10-20', time });
  it('adds the reminder when a task gets a time and has none', () => {
    expect(withDefaultReminder(null, { start: at('09:00') }, -30)).toEqual({
      start: at('09:00'),
      reminders: [-30],
    });
    expect(
      withDefaultReminder({ start: at(null), reminders: [] }, { start: at('09:00') }, 0),
    ).toEqual({
      start: at('09:00'),
      reminders: [0],
    });
  });
  it('leaves tasks alone that had a time, have reminders, get none or have no time', () => {
    const c = { start: at('10:00') };
    expect(withDefaultReminder({ start: at('09:00'), reminders: [] }, c, -30)).toBe(c);
    expect(withDefaultReminder({ start: null, reminders: [-60] }, c, -30)).toBe(c);
    expect(withDefaultReminder(null, { start: at(null) }, -30)).toEqual({ start: at(null) });
    expect(
      withDefaultReminder(null, { start: at('09:00'), reminders: [5] }, -30).reminders,
    ).toEqual([5]);
    expect(withDefaultReminder(null, c, null)).toBe(c);
  });
});

describe('defaultReminder (93x0Zqy4)', () => {
  it('is at the time for someone who never picked one, else what they picked', () => {
    expect(DEFAULT_REMINDER).toBe(0);
    expect(defaultReminderOf(null)).toBe(0);
    expect(defaultReminderOf({})).toBe(0);
    expect(defaultReminderOf({ defaultReminder: -30 })).toBe(-30);
    // "None", picked, stays none.
    expect(defaultReminderOf({ defaultReminder: null })).toBeNull();
  });

  it('reads the settings record: missing means at the time, an explicit None is kept', async () => {
    const server = new FakeServer();
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: await generateKey(),
    });
    expect(await defaultReminder(engine)).toBe(0);
    expect(await settingsFields(engine)).toBeNull();
    // A record with other settings but no pick: still the default.
    await updateSettings(engine, { showCounts: false });
    expect(await defaultReminder(engine)).toBe(0);
    expect(await settingsFields(engine)).toEqual({ showCounts: false });
    expect(withDefaultReminder(null, { start: { date: '2026-10-30', time: '09:00' } }, 0)).toEqual({
      start: { date: '2026-10-30', time: '09:00' },
      reminders: [0],
    });
    await updateSettings(engine, { defaultReminder: null });
    expect(await defaultReminder(engine)).toBeNull();
    await updateSettings(engine, { defaultReminder: -15 });
    expect(await defaultReminder(engine)).toBe(-15);
  });
});

describe('activity history', () => {
  async function setup() {
    const server = new FakeServer();
    const mk = await generateKey();
    let now = Date.UTC(2026, 9, 20, 9);
    const clock = () => now;
    const storage = new MemoryStorage();
    const engine = await SyncEngine.create({
      storage,
      transport: server.transport(),
      userId,
      masterKey: mk,
      clock,
    });
    const other = new MemoryStorage();
    const device2 = await SyncEngine.create({
      storage: other,
      transport: server.transport(),
      userId,
      masterKey: mk,
      clock,
    });
    const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
    const logs = async (s = storage) => {
      await engine.historyWritten();
      return (await s.all()).flatMap((r) => (r.payload?.type === 'log' ? [r.payload] : []));
    };
    const tick = (ms: number) => (now += ms);
    return { server, storage, engine, other, device2, list, logs, tick };
  }
  const opts = { me: userId, shared: () => false };

  it('collects changes on the device, then pushes them as one record', async () => {
    const { storage, engine, other, device2, list, logs, tick } = await setup();
    const id = await createItem(engine, list, { title: 'Milk', order: 'a0' });
    tick(5 * 60_000);
    await updateItem(engine, id, { title: 'Oat milk' });
    await updateItem(engine, id, { priority: 3 });
    await engine.sync();
    // Held: the item went out, the history waits.
    await device2.sync();
    expect(await logs(other)).toEqual([]);
    expect((await logs()).flatMap((l) => l.entries.map((e) => [e.k, e.f, e.old, e.new]))).toEqual([
      ['created', undefined, undefined, undefined],
      ['set', 'title', 'Milk', 'Oat milk'],
      ['set', 'priority', 0, 3],
    ]);
    tick(HISTORY_HOLD_MS);
    await engine.sync();
    await device2.sync();
    expect(await logs(other)).toHaveLength(1);
    expect(withoutHistory(await storage.dirty())).toEqual([]);
    expect(await storage.dirty()).toEqual([]);
    // Pushed chunks don't change: the next edit starts another.
    await updateItem(engine, id, { title: 'Soy milk' });
    expect(await logs()).toHaveLength(2);
    const events = historyEvents(await other.all(), opts);
    expect(events.map((e) => [e.kind, e.field ?? ''])).toEqual([
      ['edited', 'priority'],
      ['edited', 'title'],
      ['created', ''],
    ]);
    expect(events.every((e) => e.by === userId && e.list === list && e.item === id)).toBe(true);
  });

  it("marks what came through an AI app (via), and never folds it into the person's own edits", async () => {
    const { storage, engine, other, device2, list, logs, tick } = await setup();
    const id = await createItem(engine, list, { title: 'Milk', order: 'a0' });
    tick(5 * 60_000);
    await updateItem(engine, id, { title: 'Oat milk' });
    // `ensydo mcp` on the same device: its own engine over the same local data.
    const ai = await SyncEngine.create({
      storage,
      transport: new FakeServer().transport(),
      userId,
      via: 'mcp',
      clock: () => Date.UTC(2026, 9, 20, 9, 6),
    });
    await updateItem(ai, id, { title: 'Soy milk' });
    await updateItem(ai, id, { priority: 3 });
    await createComment(ai, id, {
      body: 'Swapped it',
      author: userId,
      // A minute after its edits: events at the same time come in no set order.
      createdAt: new Date(Date.UTC(2026, 9, 20, 9, 7)).toISOString(),
    });
    await ai.historyWritten();
    tick(20 * 60_000);
    // Back by hand: the person's own entry again.
    await updateItem(engine, id, { title: 'Oat milk' });
    await createComment(engine, id, {
      body: 'Thanks',
      author: userId,
      createdAt: new Date(Date.UTC(2026, 9, 20, 9, 30)).toISOString(),
    });
    // One chunk per engine: in the order they happened.
    const entries = (await logs()).flatMap((l) => l.entries).sort((a, b) => a.at - b.at);
    expect(entries.map((e) => [e.k, e.f, e.old, e.new, e.via])).toEqual([
      ['created', undefined, undefined, undefined, undefined],
      ['set', 'title', 'Milk', 'Oat milk', undefined],
      ['set', 'title', 'Oat milk', 'Soy milk', 'mcp'],
      ['set', 'priority', 0, 3, 'mcp'],
      ['set', 'title', 'Soy milk', 'Oat milk', undefined],
    ]);
    // On the other device, as the timeline reads it.
    expect(await engine.flushHistory()).toBe(true);
    await engine.sync();
    await device2.sync();
    const events = historyEvents(await other.all(), opts);
    expect(events.map((e) => [e.kind, e.field ?? '', e.via ?? ''])).toEqual([
      ['comment', '', ''],
      ['edited', 'title', ''],
      ['comment', '', 'mcp'],
      ['edited', 'priority', 'mcp'],
      ['edited', 'title', 'mcp'],
      ['edited', 'title', ''],
      ['created', '', ''],
    ]);
  });

  it('pushes everything at once when flushed', async () => {
    const { engine, other, device2, list, logs } = await setup();
    await createItem(engine, list, { title: 'A', order: 'a0' });
    expect(await engine.flushHistory()).toBe(true);
    await engine.sync();
    await device2.sync();
    expect(await logs(other)).toHaveLength(1);
  });

  it('merges quick edits and drops what was undone', async () => {
    const { engine, list, logs, tick } = await setup();
    const id = await createItem(engine, list, { title: 'A', order: 'a0' });
    // Right after creating: part of it.
    await updateItem(engine, id, { title: 'AB' });
    tick(2 * 60_000);
    await updateItem(engine, id, { title: 'ABC' });
    tick(60_000);
    await updateItem(engine, id, { title: 'ABCD' });
    await updateItem(engine, id, { completedAt: new Date().toISOString() });
    await updateItem(engine, id, { completedAt: null });
    await updateItem(engine, id, { body: 'notes' });
    const [log] = await logs();
    expect(log!.entries.map((e) => [e.k, e.f, e.old, e.new, e.title])).toEqual([
      ['created', undefined, undefined, undefined, 'AB'],
      ['set', 'title', 'AB', 'ABCD', undefined],
      ['set', 'body', undefined, undefined, undefined],
    ]);
  });

  it("logs won't do as its own closing; done then won't do is one event", async () => {
    const { engine, list, logs, tick } = await setup();
    const id = await createItem(engine, list, { title: 'A', order: 'a0' });
    tick(10 * 60_000);
    await updateItem(engine, id, { completedAt: new Date().toISOString() });
    await updateItem(engine, id, { cancelled: true });
    const [log] = await logs();
    expect(log!.entries.map((e) => e.k)).toEqual(['created', 'cancelled']);
    // Undone right away: nothing happened.
    await updateItem(engine, id, { completedAt: null });
    const [again] = await logs();
    expect(again!.entries.map((e) => e.k)).toEqual(['created']);
  });

  // Waiting for the next sync, the history of what was done offline was in memory alone: gone with
  // the page (HAGBfzv4).
  it('is stored right behind the edit, without a sync', async () => {
    const { storage, engine, list, tick } = await setup();
    const id = await createItem(engine, list, { title: 'Milk', order: 'a0' });
    tick(5 * 60_000);
    await updateItem(engine, id, { title: 'Oat milk' });
    await vi.waitFor(async () => {
      const kept = (await storage.all()).flatMap((r) =>
        r.payload?.type === 'log' ? r.payload.entries : [],
      );
      expect(kept.map((e) => [e.k, e.f, e.old])).toEqual([
        ['created', undefined, undefined],
        ['set', 'title', 'Milk'],
      ]);
    });
  });

  it('records moves in both lists', async () => {
    const { engine, list, logs, storage } = await setup();
    const other = await createList(engine, { name: 'Work', order: 'a1' });
    const id = await createItem(engine, list, { title: 'Report', order: 'a0' });
    const moved = await moveItem(engine, id, other);
    const entries = (await logs()).flatMap((l) => l.entries.map((e) => ({ ...e, at: 0 })));
    expect(entries).toContainEqual({ at: 0, item: moved, k: 'moved', from: list, title: 'Report' });
    expect(entries).toContainEqual({ at: 0, item: id, k: 'movedOut', to: other, title: 'Report' });
    // Events about the old ID point to the task as it is now.
    const events = historyEvents(await engine.historyWritten().then(() => storage.all()), opts);
    expect(new Set(events.filter((e) => !e.on).map((e) => e.item))).toEqual(new Set([moved]));
  });

  it('spreads a big change over several chunks', async () => {
    const { engine, list, logs } = await setup();
    await engine.writeMany(
      await Promise.all(
        Array.from({ length: 500 }, async () => ({
          spaceId: list,
          id: await newId(),
          keyId: `${list}:1`,
        })),
      ),
      (_, ref) => ({
        type: 'item',
        schema: 4,
        t: engine.now(),
        fields: {
          kind: 'task',
          title: ref.id,
          body: '',
          completedAt: null,
          order: 'a0',
          deletedAt: null,
        },
      }),
    );
    const chunks = await logs();
    expect(chunks.reduce((n, c) => n + c.entries.length, 0)).toBe(500);
    expect(Math.max(...chunks.map((c) => c.entries.length))).toBeLessThanOrEqual(250);
  });

  it('keeps assigning right after creating, and tells each thing once', async () => {
    const { engine, list, storage } = await setup();
    const id = await createItem(engine, list, { title: 'Milk', order: 'a0' });
    await updateItem(engine, id, { assignee: 'bob' });
    await updateItem(engine, id, { completedAt: new Date().toISOString() });
    const events = historyEvents(await engine.historyWritten().then(() => storage.all()), opts);
    expect(events.map((e) => e.kind).sort()).toEqual(['assigned', 'completed', 'created']);
  });

  it('tells what happens to lists: made, renamed, archived, trashed', async () => {
    const { engine, storage, tick } = await setup();
    const id = await createList(engine, { name: 'Work', order: 'a1' });
    await updateList(engine, id, { name: 'Job' });
    tick(15 * 60_000);
    await updateList(engine, id, { name: 'Office' });
    await updateList(engine, id, { archivedAt: new Date().toISOString() });
    await updateList(engine, id, { archivedAt: null });
    await deleteList(engine, id);
    const events = historyEvents(await engine.historyWritten().then(() => storage.all()), opts);
    expect(events.map((e) => [e.on, e.kind, e.item, e.title ?? e.new])).toEqual([
      ['list', 'deleted', id, 'Office'],
      ['list', 'edited', id, 'Office'],
      ['list', 'created', id, 'Job'],
    ]);
    // Older lists: worked out from the list (the Inbox comes with the account).
    await storage.remove(
      (await storage.all()).filter((r) => r.payload?.type === 'log').map((r) => r.id),
    );
    const derived = historyEvents(await storage.all(), opts);
    expect(derived.map((e) => [e.on, e.kind, e.item, e.by])).toEqual([
      ['list', 'deleted', id, userId],
      ['list', 'created', id, userId],
    ]);
  });

  it('works out older history from the tasks themselves', async () => {
    const { engine, list, storage } = await setup();
    const id = await createItem(engine, list, { title: 'Old', order: 'a0' });
    await updateItem(engine, id, {
      completedAt: new Date(Date.UTC(2026, 9, 20, 10)).toISOString(),
    });
    // As if written before history existed.
    await engine.historyWritten();
    await storage.remove(
      (await storage.all()).filter((r) => r.payload?.type === 'log').map((r) => r.id),
    );
    const events = historyEvents(await engine.historyWritten().then(() => storage.all()), opts);
    expect(events.map((e) => [e.kind, e.by])).toEqual([
      ['completed', userId],
      ['created', userId],
    ]);
    // In a shared list, a change without an author is nobody's.
    const shared = historyEvents(await engine.historyWritten().then(() => storage.all()), {
      me: userId,
      shared: () => true,
    });
    expect(shared.map((e) => [e.kind, e.by])).toEqual([
      ['completed', userId],
      ['created', userId],
    ]);
  });
});

/**
 * The start date's two names (docs/decisions.md): new clients read whichever of
 * `start` and `due` was written last and write both; old clients read and write `due` only.
 */
describe('start and due', () => {
  const day = (date: string) => ({ date, time: null });

  async function setup() {
    const server = new FakeServer();
    const mk = await generateKey();
    const make = (storage = new MemoryStorage()) =>
      SyncEngine.create({ storage, transport: server.transport(), userId, masterKey: mk });
    const a = await make();
    const b = await make();
    const list = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
    return { server, a, b, list, make };
  }

  const startOf = async (e: SyncEngine, id: string) => {
    const p = (await e.storage.get(id))?.payload;
    return p?.type === 'item' ? (p.fields.start ?? null) : undefined;
  };

  /** The record as the server holds it, decrypted, as an old client would open it (no folding) */
  async function raw(server: FakeServer, e: SyncEngine, id: string) {
    const r = [...server.records.values()].find((x) => x.id === id)!;
    const address = { spaceId: r.space_id, id, keyId: r.key_id };
    const key = (await (e as unknown as { keyFor(k: string): Promise<Uint8Array> }).keyFor(
      r.key_id,
    ))!;
    const payload = (await decryptJson(address, key, r.ciphertext!)) as ItemPayload & Stamped;
    /** Pushes a change as a client from before the rename does: `due` only, no folding */
    const write = async (change: (p: ItemPayload & Stamped) => ItemPayload & Stamped) => {
      const ciphertext = await encryptJson(address, key, change(payload));
      server.records.set(`${r.space_id}/${id}`, { ...r, ciphertext, seq: ++server.seq });
    };
    return { payload, write };
  }

  it('writes only `start`, and drops the old name from records that had it', async () => {
    const { server, a, list } = await setup();
    const id = await createItem(a, list, { title: 'x', order: 'a0', start: day('2026-11-02') });
    await a.sync();
    let { payload } = await raw(server, a, id);
    expect(payload.fields).toMatchObject({ start: day('2026-11-02') });
    expect('due' in payload.fields).toBe(false);
    // A record from when both were written: the next change leaves `due` out.
    const both = await raw(server, a, id);
    await both.write((p) => setFields(p, { due: day('2026-11-02') }, () => timeOf(p, 'start')));
    await a.sync();
    await updateItem(a, id, { start: day('2026-11-05') });
    await a.sync();
    ({ payload } = await raw(server, a, id));
    expect(payload.fields).toMatchObject({ start: day('2026-11-05') });
    expect('due' in payload.fields).toBe(false);
    expect(payload.ts?.due).toBeUndefined();
    // Cleared: null (not left out), so the clearing keeps its time.
    await updateItem(a, id, { start: null });
    await a.sync();
    ({ payload } = await raw(server, a, id));
    expect(payload.fields).toMatchObject({ start: null });
  });

  it("an old client's newer change of due wins; every client then agrees", async () => {
    const { server, a, b, list } = await setup();
    const id = await createItem(a, list, { title: 'x', order: 'a0', start: day('2026-11-02') });
    await a.sync();
    const old = await raw(server, a, id);
    await old.write((p) => setFields(p, { due: day('2026-11-09') }, () => a.now()));
    await a.sync();
    await b.sync();
    expect(await startOf(a, id)).toEqual(day('2026-11-09'));
    expect(await startOf(b, id)).toEqual(day('2026-11-09'));
    // Clearing it on the old client clears it too.
    const again = await raw(server, a, id);
    await again.write((p) => setFields(p, { due: null }, () => a.now()));
    await a.sync();
    expect(await startOf(a, id)).toBeNull();
  });

  it("an old client's older change of due doesn't overwrite a newer start", async () => {
    const { server, a, b, list } = await setup();
    const id = await createItem(a, list, { title: 'x', order: 'a0', start: day('2026-11-02') });
    await a.sync();
    const old = await raw(server, a, id);
    // The old client changes the date offline, before this one does.
    const early = a.now();
    await updateItem(a, id, { start: day('2026-11-20') });
    await old.write((p) => setFields(p, { due: day('2026-11-09'), title: 'y' }, () => early));
    await a.sync();
    await b.sync();
    for (const e of [a, b]) {
      expect(await startOf(e, id)).toEqual(day('2026-11-20'));
      const p = (await e.storage.get(id))?.payload;
      expect(p?.type === 'item' && p.fields.title).toBe('y');
    }
    // The merged record went back to the server with `start` only.
    const { payload } = await raw(server, a, id);
    expect(payload.fields).toMatchObject({ start: day('2026-11-20') });
    expect('due' in payload.fields).toBe(false);
  });

  it('reads records from before the rename, and from old clients that drop `start`', async () => {
    const { server, a, b, list } = await setup();
    const id = await createItem(a, list, { title: 'x', order: 'a0', start: day('2026-11-02') });
    await a.sync();
    const old = await raw(server, a, id);
    await old.write((p) => {
      const { start: _, ...fields } = p.fields as Record<string, unknown>;
      const { start: __, ...ts } = p.ts ?? {};
      return setFields({ ...p, ts, fields } as typeof p, { due: day('2026-12-01') }, () => a.now());
    });
    await b.sync();
    expect(await startOf(b, id)).toEqual(day('2026-12-01'));
    await a.sync();
    expect(await startOf(a, id)).toEqual(day('2026-12-01'));
  });

  it('gives records stored before the rename `start` once, on start-up', async () => {
    const { a, list, make } = await setup();
    const storage = new MemoryStorage();
    await storage.setMeta('payloadSchema', '4');
    const t = a.now();
    const item = (fields: Record<string, unknown>) =>
      ({ type: 'item', schema: 4, t, fields: { title: 'x', order: 'a0', ...fields } }) as never;
    for (const [id, payload] of [
      ['old', item({ due: day('2026-11-02') })],
      ['none', item({})],
    ] as const)
      await storage.modify([id], () => ({
        id,
        spaceId: list,
        keyId: `${list}:1`,
        payload,
        seq: 3,
        dirty: false,
        rev: 1,
        synced: null,
        pending: null,
      }));
    await make(storage);
    const rec = await storage.get('old');
    expect(rec?.payload?.type === 'item' && rec.payload.fields.start).toEqual(day('2026-11-02'));
    expect(rec?.dirty).toBe(false);
    expect((await storage.get('none'))?.payload).toEqual(item({}));
    expect(await storage.getMeta('localFormat')).toBe('1');
  });

  it('reads a change an old client made in the same local storage after the start-up pass', async () => {
    const { a, list } = await setup();
    const id = await createItem(a, list, { title: 'x', order: 'a0', start: day('2026-11-02') });
    // As an old tab (or an old CLI binary) writes: `due` only, no folding.
    const later = a.now();
    await a.storage.modify([id], (cur) => ({
      ...cur!,
      payload: setFields(cur!.payload as ItemPayload, { due: day('2026-11-09') }, () => later),
    }));
    expect(await startOf(a, id)).toEqual(day('2026-11-09'));
    expect(project(await a.storage.all()).tasks.get(id)?.start).toEqual(day('2026-11-09'));
    // An edit of something else keeps it.
    await updateItem(a, id, { title: 'y' });
    expect(await startOf(a, id)).toEqual(day('2026-11-09'));
  });

  it('devices that stored both names before 2026-11-01 take a change without `due` once, not back and forth (hsgzrtg8)', async () => {
    const { server, a, b, list, make } = await setup();
    const id = await createItem(a, list, { title: 'x', order: 'a0', start: day('2026-11-02') });
    await a.sync();
    await b.sync();
    // As older devices stored it: `due` next to `start`, with its time, clean.
    for (const e of [a, b])
      await e.storage.modify([id], (cur) => {
        const p = cur!.payload as ItemPayload & Stamped;
        const time = timeOf(p, 'start');
        const ts = { ...p.ts, start: time, due: time };
        return { ...cur!, payload: { ...p, ts, fields: { ...p.fields, due: p.fields.start } } };
      });
    // Another client (the CLI, a newer device) changes something else: its record has no `due`.
    const c = await make();
    await c.sync();
    await updateItem(c, id, { title: 'y' });
    await c.sync();
    const before = server.pushes.length;
    // Each sync answers the other's push, as the server's "sync" events have them do.
    for (let round = 0; round < 5; round++) {
      await a.sync();
      await b.sync();
    }
    const sent = server.pushes.slice(before).flatMap((p) => p.records.filter((r) => r.id === id));
    // Two such devices pushed it ~13 times a second for minutes, the same content
    // every time: each one's merge kept its own `due`, which every opened record folds away.
    expect(sent.length).toBeLessThanOrEqual(2);
    for (const e of [a, b, c]) {
      expect(await startOf(e, id)).toEqual(day('2026-11-02'));
      expect(withoutHistory(await e.storage.dirty())).toEqual([]);
      const p = (await e.storage.get(id))?.payload;
      expect(p?.type === 'item' && p.fields.title).toBe('y');
    }
  });

  it('a copy made from the fields moves its start, not the old name along with it', async () => {
    const { a, list } = await setup();
    await createItem(a, list, { title: 'x', order: 'a0', start: day('2026-10-20') });
    const content = await listContent(a, list, '2026-10-20');
    const made = await createListFrom(a, { name: 'Copy', order: 'b0' }, content, '2026-10-25');
    const copy = (await a.storage.bySpace(made)).find((r) => r.payload?.type === 'item');
    const fields = copy?.payload?.type === 'item' ? copy.payload.fields : {};
    expect(fields).toMatchObject({ start: day('2026-10-25') });
    expect('due' in fields).toBe(false);
  });

  it('a template written by an old client reads its tasks` due', () => {
    const content = {
      base: '2026-10-20',
      sections: [],
      tasks: [{ id: 't', fields: { title: 'x', order: 'a0', start: day('1'), due: day('2') } }],
    };
    const p = normalize({
      type: 'template',
      schema: 4,
      t: '0',
      fields: { name: 'T', order: 'a0', content },
    } as never) as { fields: { content: typeof content } };
    expect(p.fields.content.tasks[0]!.fields).toEqual({ title: 'x', order: 'a0', start: day('2') });
  });

  it('merging and folding the two names agree in any order', () => {
    const at = (n: number) => `00000000000${n}-0000-aaaaaaaaaaaaaaaa`;
    const rec = (fields: Record<string, unknown>, ts: Record<string, string>) =>
      ({
        type: 'item',
        schema: 4,
        t: at(1),
        ts,
        fields: { title: 'x', order: 'a0', ...fields },
      }) as never;
    const versions = [
      rec({ start: day('a'), due: day('a') }, { start: at(2), due: at(2) }),
      rec({ start: day('a'), due: day('b') }, { start: at(2), due: at(5) }),
      rec({ start: day('c'), due: day('a') }, { start: at(4), due: at(2) }),
      rec({ due: day('d') }, { due: at(3) }),
    ];
    const results = new Set<string>();
    for (const order of [
      [0, 1, 2, 3],
      [3, 2, 1, 0],
      [2, 0, 3, 1],
    ]) {
      // Folded as each device opens it, merged one after the other.
      let m = normalize(versions[order[0]!]!) as ItemPayload;
      for (const i of order.slice(1)) m = mergePayloads(m, normalize(versions[i]!) as ItemPayload);
      results.add(canonicalJson(normalize(m)));
      // Merged first, folded once.
      let r = versions[order[0]!]! as ItemPayload;
      for (const i of order.slice(1)) r = mergePayloads(r, versions[i]! as ItemPayload);
      results.add(canonicalJson(normalize(r)));
    }
    expect(results.size).toBe(1);
    const [one] = [...results];
    expect(JSON.parse(one!).fields.start).toEqual(day('b'));
  });
});

/**
 * A member of a shared list squats the IDs of the user's own records, which are hashes of public
 * values (keyRecordId, settingsRecordId, ...): docs/decisions.md.
 */
describe('records squatted under predictable IDs', () => {
  /** The user on two devices, a shared list S and another list L. */
  async function setup() {
    const server = new FakeServer();
    const mk = await generateKey();
    const device = async () => {
      const storage = new MemoryStorage();
      const engine = await SyncEngine.create({
        storage,
        transport: server.transport(),
        userId,
        masterKey: mk,
        historyHoldMs: 0,
      });
      return { storage, engine };
    };
    const a = await device();
    const shared = await createList(a.engine, { name: 'Shared', order: 'a0' });
    const task = await createItem(a.engine, shared, { title: 'in shared', order: 'a0' });
    const other = await createList(a.engine, { name: 'Other', order: 'a1' });
    await a.engine.sync();
    server.roles.set(shared, 'editor');
    // What another member of S can do: push any record into S, encrypted with S's key.
    const sKey = (await a.engine.spaceKey(shared, 1))!;
    const squat = async (id: string, payload: unknown) => {
      const keyId = `${shared}:1`;
      const ciphertext = await encryptJson({ spaceId: shared, id, keyId }, sKey, payload);
      server.records.set(`${shared}/${id}`, {
        space_id: shared,
        id,
        key_id: keyId,
        ciphertext,
        seq: ++server.seq,
      });
    };
    const junkItem = (await a.storage.get(task))!.payload!;
    return { server, device, a, shared, other, squat, junkItem };
  }

  it('a junk record under the next key ID no longer blocks a rotation, on any device', async () => {
    const { device, a, other, squat, junkItem } = await setup();
    const next = await keyRecordId(a.engine, other, 2);
    await squat(next, junkItem);
    const b = await device();
    await b.engine.sync();
    expect((await b.storage.get(next))?.spaceId).not.toBe(userId);

    // The owner of L rotates and sends the user v2; device B stores it (this used to throw).
    const v2 = await generateKey();
    await storeSpaceKey(b.engine, { spaceId: other, version: 2, key: await toBase64(v2) });
    expect(await b.engine.currentKeyId(other)).toBe(`${other}:2`);
    expect((await b.storage.get(next))?.spaceId).toBe(userId);
    // A new task in L is written under v2, and device A, which got the junk later, reads it.
    const after = await createItem(b.engine, other, { title: 'after rotation', order: 'a0' });
    expect((await b.storage.get(after))?.keyId).toBe(`${other}:2`);
    await b.engine.sync();
    await a.engine.sync();
    expect(await a.engine.currentKeyId(other)).toBe(`${other}:2`);
    expect((await a.storage.get(after))?.payload?.type).toBe('item');

    // A third device that pulls the junk first still takes the user's own key record (this used
    // to be ignored as "exists in two spaces").
    const c = await device();
    await c.engine.sync();
    expect(await c.engine.currentKeyId(other)).toBe(`${other}:2`);
    expect((await c.storage.get(after))?.payload?.type).toBe('item');
    // And the member's later edits of its junk change nothing.
    await squat(next, junkItem);
    await c.engine.sync();
    expect((await c.storage.get(next))?.payload?.type).toBe('key');
  });

  it("a key record pushed into a shared list isn't taken for one of the user's keys", async () => {
    const { device, a, other, squat } = await setup();
    const next = await keyRecordId(a.engine, other, 2);
    const fake = await generateKey();
    await squat(next, {
      type: 'key',
      schema: 4,
      spaceId: other,
      version: 2,
      key: await toBase64(fake),
      t: a.engine.now(),
    });
    const b = await device();
    await b.engine.sync();
    expect(await b.engine.currentKeyId(other)).toBe(`${other}:1`);
    expect(await b.storage.get(next)).toBeUndefined();
  });

  it("personal records are the user's own: settings and read marks aren't blocked or replaced", async () => {
    const { device, a, shared, squat, junkItem } = await setup();
    const task = (await a.storage.bySpace(shared)).find((r) => r.payload?.type === 'item')!.id;
    const settingsId = await settingsRecordId(a.engine);
    const readId = await readRecordId(a.engine, task);
    // Junk under the IDs, and a settings record of the member's under a random one.
    await squat(settingsId, junkItem);
    await squat(readId, junkItem);
    const theirs = {
      type: 'settings',
      schema: 4,
      t: a.engine.now(),
      fields: { defaultReminder: -99 },
    };
    await squat(await newId(), theirs);
    const b = await device();
    await b.engine.sync();
    expect((await b.storage.all()).filter((r) => r.payload?.type === 'settings')).toEqual([]);
    // Not theirs, so not picked: the default, at the time.
    expect(await defaultReminder(b.engine)).toBe(0);

    await updateSettings(b.engine, { defaultReminder: -5 });
    await markRead(b.engine, task, '2026-10-22T00:00:00.000Z');
    expect(await defaultReminder(b.engine)).toBe(-5);
    await b.engine.sync();
    await a.engine.sync();
    expect(await defaultReminder(a.engine)).toBe(-5);
    expect((await a.storage.get(readId))?.payload?.type).toBe('read');
    expect((await a.storage.get(readId))?.spaceId).toBe(userId);
  });

  it('still refuses to write a shared record over one in another space', async () => {
    const { a, other, shared } = await setup();
    // An item can't displace anything: only the personal space's own types do.
    const listRec = (await a.storage.get(other))!;
    await expect(
      a.engine.write({ spaceId: shared, id: other, keyId: `${shared}:1` }, () => listRec.payload!),
    ).rejects.toThrow('in another space');
    await expect(
      a.engine.write({ spaceId: userId, id: other, keyId: 'master' }, () => listRec.payload!),
    ).rejects.toThrow('in another space');
  });
});

describe('two devices making the same key version (ujk5lmTL)', () => {
  /** The user on two devices that can each go offline. */
  async function setup() {
    const server = new FakeServer();
    const mk = await generateKey();
    const device = async () => {
      const net = { online: true, beforePush: undefined as (() => Promise<void>) | undefined };
      const inner = server.transport({ beforePush: () => net.beforePush?.() ?? Promise.resolve() });
      const transport: Transport = {
        ...inner,
        pull: (...args) =>
          net.online ? inner.pull(...args) : Promise.reject(new Error('offline')),
        push: (...args) =>
          net.online ? inner.push(...args) : Promise.reject(new Error('offline')),
      };
      const storage = new MemoryStorage();
      const engine = await SyncEngine.create({
        storage,
        transport,
        userId,
        masterKey: mk,
        historyHoldMs: 0,
      });
      return { storage, engine, net };
    };
    /** A device that pulls everything from the server afresh */
    const fresh = async () => {
      const engine = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId,
        masterKey: mk,
      });
      await engine.sync();
      return engine;
    };
    return { server, mk, a: await device(), b: await device(), fresh };
  }
  const keyOf = async (e: SyncEngine, space: string, version: number) =>
    toBase64((await e.spaceKey(space, version))!);
  const titles = async (storage: MemoryStorage, list: string) =>
    (await storage.bySpace(list))
      .flatMap((r) => (r.payload?.type === 'item' ? [r.payload.fields.title] : []))
      .sort();

  it('ensureProfile on two offline devices: one key wins, both read both profiles edits', async () => {
    const { server, a, b, fresh } = await setup();
    const profile = await newId();
    a.net.online = false;
    b.net.online = false;
    await ensureProfile(a.engine, profile);
    await updateProfile(a.engine, profile, { name: 'Ann' });
    await ensureProfile(b.engine, profile);
    await updateProfile(b.engine, profile, { color: 'blue' });
    // Two different v1 keys under the same record ID.
    expect(await keyOf(a.engine, profile, 1)).not.toBe(await keyOf(b.engine, profile, 1));

    a.net.online = true;
    b.net.online = true;
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();

    // The first key on the server stays; B took it and pushed its edit under it.
    expect(await keyOf(b.engine, profile, 1)).toBe(await keyOf(a.engine, profile, 1));
    expect(server.fixed.has(`${userId}/${await keyRecordId(a.engine, profile, 1)}`)).toBe(true);
    for (const d of [a, b]) {
      const p = (await d.storage.get(profile))?.payload;
      expect(p?.type === 'profile' && p.fields).toMatchObject({ name: 'Ann', color: 'blue' });
      expect(await d.storage.pending()).toEqual([]);
      expect(await d.storage.dirty()).toEqual([]);
    }
    // A third device reads everything from the server.
    const c = await fresh();
    const p = (await c.storage.get(profile))?.payload;
    expect(p?.type === 'profile' && p.fields).toMatchObject({ name: 'Ann', color: 'blue' });
    expect(await c.storage.pending()).toEqual([]);
  });

  it('a rotation on two offline devices: the later one adopts the first key and re-sends its writes', async () => {
    const { a, b, fresh } = await setup();
    const list = await createList(a.engine, { name: 'Shared', order: 'a0' });
    await createItem(a.engine, list, { title: 'before', order: 'a0' });
    await a.engine.sync();
    await b.engine.sync();
    a.net.online = false;
    b.net.online = false;
    // Both make v2 while offline (what rotateSpaceKey used to do without a pull), and write under it.
    for (const [d, title] of [
      [a, 'from A'],
      [b, 'from B'],
    ] as const) {
      await storeSpaceKey(d.engine, {
        spaceId: list,
        version: 2,
        key: await toBase64(await generateKey()),
      });
      await createItem(d.engine, list, { title, order: 'a1' });
    }
    expect(await keyOf(a.engine, list, 2)).not.toBe(await keyOf(b.engine, list, 2));

    // B comes back first: its key is the one on the server. Then A, then B again.
    b.net.online = true;
    await b.engine.sync();
    a.net.online = true;
    await a.engine.sync();
    await b.engine.sync();

    const key = await keyOf(b.engine, list, 2);
    expect(await keyOf(a.engine, list, 2)).toBe(key);
    for (const d of [a, b]) {
      expect(await titles(d.storage, list)).toEqual(['before', 'from A', 'from B']);
      expect(await d.storage.pending()).toEqual([]);
      expect(await d.storage.dirty()).toEqual([]);
    }
    // Everything on the server opens with the keys on the server.
    const c = await fresh();
    expect(await titles(c.storage as MemoryStorage, list)).toEqual(['before', 'from A', 'from B']);
    expect(await keyOf(c, list, 2)).toBe(key);
    expect(await c.storage.pending()).toEqual([]);
  });

  it('what an older app sent under the key that lost goes out again, and every device reads it', async () => {
    const { a, b, fresh } = await setup();
    const list = await createList(a.engine, { name: 'Shared', order: 'a0' });
    await a.engine.sync();
    await b.engine.sync();
    for (const d of [a, b]) {
      const key = await toBase64(await generateKey());
      await storeSpaceKey(d.engine, { spaceId: list, version: 2, key });
    }
    await createItem(a.engine, list, { title: 'from A', order: 'a0' });
    // Older apps didn't wait for the server to have the key: the task is there, A's key isn't.
    const id = await keyRecordId(a.engine, list, 2);
    const own = (await a.storage.get(id))!;
    await a.storage.modify([id], (r) => ({ ...r!, seq: 1, dirty: false }));
    await a.engine.sync();
    await a.storage.modify([id], () => own);
    // B's key gets there first, and doesn't open A's task.
    await b.engine.sync();
    expect(await titles(b.storage, list)).toEqual([]);

    await a.engine.sync();
    await b.engine.sync();
    expect(await keyOf(a.engine, list, 2)).toBe(await keyOf(b.engine, list, 2));
    const c = await fresh();
    for (const storage of [a.storage, b.storage, c.storage as MemoryStorage]) {
      expect(await titles(storage, list)).toEqual(['from A']);
      expect(await storage.pending()).toEqual([]);
    }
  });

  it('a synced key record stays when the server hands out another key for its version', async () => {
    const { server, mk, a } = await setup();
    const list = await createList(a.engine, { name: 'Shared', order: 'a0' });
    await createItem(a.engine, list, { title: 'before', order: 'a0' });
    await a.engine.sync();
    const mine = await keyOf(a.engine, list, 1);
    // A fresh device the server withheld the key record from stores another v1 (e.g. from a
    // planted invitation), and the server takes it over the fixed one.
    const evil = await toBase64(await generateKey());
    const inner = server.transport();
    const lying: Transport = {
      ...inner,
      pull: async (cursors) => {
        const res = await inner.pull(cursors);
        return { ...res, records: res.records.filter((r) => r.space_id !== userId) };
      },
      push: async (req) => {
        for (const r of req.records) {
          const at = `${r.space_id}/${r.id}`;
          server.fixed.delete(at);
          const cur = server.records.get(at);
          r.create_only = undefined;
          if (cur) r.base_seq = cur.seq;
        }
        return inner.push(req);
      },
    };
    const b = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: lying,
      userId,
      masterKey: mk,
    });
    await storeSpaceKey(b, { spaceId: list, version: 1, key: evil });
    await b.sync();
    expect(await keyOf(b, list, 1)).toBe(evil);

    const pushed = server.pushes.length;
    await a.engine.sync();
    // A keeps the key it synced and sends nothing out again under the server's.
    expect(await keyOf(a.engine, list, 1)).toBe(mine);
    expect(await a.storage.dirty()).toEqual([]);
    expect(server.pushes.slice(pushed).flatMap((p) => p.records)).toEqual([]);
    expect(await titles(a.storage, list)).toEqual(['before']);
  });

  it('nothing goes out under a key the server may still refuse', async () => {
    const { server, a } = await setup();
    const list = await createList(a.engine, { name: 'L', order: 'a0' });
    await createItem(a.engine, list, { title: 'x', order: 'a0' });
    await a.engine.sync();
    // The key record went in a push of its own, before the list and the item.
    const first = server.pushes.findIndex((p) => p.records.some((r) => r.space_id === list));
    const keyPush = server.pushes.findIndex((p) => p.records.some((r) => r.create_only));
    expect(keyPush).toBeGreaterThanOrEqual(0);
    expect(keyPush).toBeLessThan(first);
    expect(server.pushes[keyPush]!.records.every((r) => r.space_id === userId)).toBe(true);
  });

  it("rotateSpaceKey on a device that hasn't pulled the other rotation takes the next version", async () => {
    const { a, b } = await setup();
    const list = await createList(a.engine, { name: 'Shared', order: 'a0' });
    await a.engine.sync();
    await b.engine.sync();
    expect(await rotateSpaceKey(a.engine, list)).toBe(2);
    await createItem(a.engine, list, { title: 'under v2', order: 'a0' });
    await a.engine.sync();
    // B last synced before that: it pulls first and makes v3.
    expect(await rotateSpaceKey(b.engine, list)).toBe(3);
    await createItem(b.engine, list, { title: 'under v3', order: 'a1' });
    await b.engine.sync();
    await a.engine.sync();
    for (const d of [a, b]) {
      expect(await d.engine.currentKeyId(list)).toBe(`${list}:3`);
      expect(await titles(d.storage, list)).toEqual(['under v2', 'under v3']);
      expect(await d.storage.pending()).toEqual([]);
    }
    expect(await keyOf(a.engine, list, 2)).toBe(await keyOf(b.engine, list, 2));
  });

  it('rotateSpaceKey rotates again when another device took the version meanwhile', async () => {
    const { a, b } = await setup();
    const list = await createList(a.engine, { name: 'Shared', order: 'a0' });
    await a.engine.sync();
    await b.engine.sync();
    // A's rotation lands between B's pull and B's push: B's v2 loses to A's.
    let once = true;
    b.net.beforePush = async () => {
      if (!once) return;
      once = false;
      expect(await rotateSpaceKey(a.engine, list)).toBe(2);
    };
    const mine = await rotateSpaceKey(b.engine, list);
    expect(mine).toBe(3);
    await a.engine.sync();
    expect(await keyOf(a.engine, list, 2)).toBe(await keyOf(b.engine, list, 2));
    expect(await keyOf(a.engine, list, 3)).toBe(await keyOf(b.engine, list, 3));
    expect(await a.engine.currentKeyId(list)).toBe(`${list}:3`);
  });
});

describe('a move and what other devices did to the task meanwhile (W1W0v2AG)', () => {
  /** `ahead`: how far each device's clock is ahead (ms) */
  async function devices(n = 2, ahead: number[] = []) {
    const server = new FakeServer();
    const mk = await generateKey();
    const engines = await Promise.all(
      Array.from({ length: n }, (_, i) =>
        SyncEngine.create({
          storage: new MemoryStorage(),
          transport: server.transport(),
          userId,
          masterKey: mk,
          historyHoldMs: 0,
          ...(ahead[i] ? { clock: () => Date.now() + ahead[i]! } : {}),
        }),
      ),
    );
    const [a] = engines;
    const from = await createList(a!, { name: 'From', order: 'a0' });
    const to = await createList(a!, { name: 'To', order: 'a1' });
    return { server, engines, from, to, mk };
  }
  /** Another device, which does `hooks.push` before its next push goes out and so on */
  async function hooked(server: FakeServer, mk: Uint8Array) {
    const hooks: { push?: () => Promise<void>; pull?: () => Promise<void> } = {};
    const once = async (which: 'push' | 'pull') => {
      const run = hooks[which];
      delete hooks[which];
      await run?.();
    };
    const transport = server.transport({ beforePush: () => once('push') });
    const pull = transport.pull.bind(transport);
    transport.pull = async (...args) => {
      await once('pull');
      return pull(...args);
    };
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport,
      userId,
      masterKey: mk,
      historyHoldMs: 0,
    });
    return { hooks, engine };
  }
  const fieldsOf = async (e: SyncEngine, id: string) => {
    const p = (await e.storage.get(id))?.payload;
    if (p?.type !== 'item') throw new Error(`no item ${id}`);
    return p.fields;
  };
  /** What a device has, by type: [space, title or body, parent or item] */
  const contents = async (e: SyncEngine) =>
    (await e.storage.all())
      .flatMap((r) =>
        r.payload?.type === 'item'
          ? [['item', r.spaceId, r.payload.fields.title, r.payload.fields.parent ?? null]]
          : r.payload?.type === 'comment'
            ? [['comment', r.spaceId, r.payload.fields.body, r.payload.fields.item]]
            : [],
      )
      .sort((x, y) => canonicalJson(x).localeCompare(canonicalJson(y)));

  it('takes along what is done to a moved task between the push that finds it gone and the pull', async () => {
    const { server, engines, from, to, mk } = await devices(1);
    const [a] = engines as [SyncEngine];
    const x = await createItem(a, from, {
      title: 'Pack',
      body: 'notes',
      checklistMode: true,
      order: 'a0',
    });
    await a.sync();
    const { hooks, engine: b } = await hooked(server, mk);
    await b.sync();

    await updateItem(b, x, { title: 'Pack bags' });
    let moved = '';
    let between = 0;
    hooks.push = async () => {
      moved = await moveTree(a, x, to);
      await a.sync();
      hooks.pull = async () => {
        between++;
        expect(await changeChecklist(b, x, { op: 'add', text: 'socks', line: 'l1' })).toBe('l1');
        await changeChecklist(b, x, { op: 'tick', line: 'l1', done: true });
        await updateItem(b, x, { priority: 1 });
        await createComment(b, x, { body: 'by Friday', author: userId });
      };
    };
    await b.sync();
    await a.sync();
    expect(between).toBe(1);
    for (const e of [a, b]) {
      expect(await e.storage.get(x)).toBeUndefined();
      const f = await fieldsOf(e, moved);
      expect([f.title, f.priority]).toEqual(['Pack bags', 1]);
      expect(f.checklist?.l1?.fields).toMatchObject({ text: 'socks', done: expect.any(String) });
      expect(await contents(e)).toContainEqual(['comment', to, 'by Friday', moved]);
    }
    expect(await contents(b)).toEqual(await contents(a));
  });

  it('drops a task deleted for good that a push finds gone, once it has pulled', async () => {
    const { server, engines, from, mk } = await devices(1);
    const [a] = engines as [SyncEngine];
    const x = await createItem(a, from, { title: 'Pack', order: 'a0' });
    await a.sync();
    const { hooks, engine: b } = await hooked(server, mk);
    await b.sync();
    await updateItem(b, x, { title: 'Pack bags' });
    hooks.push = async () => {
      await a.purge([x]);
      await a.sync();
      hooks.pull = () => Promise.reject(new TypeError('offline'));
    };
    await expect(b.sync()).rejects.toThrow('offline');
    // Still here, to be read and changed offline.
    await updateItem(b, x, { priority: 1 });
    expect(await fieldsOf(b, x)).toMatchObject({ title: 'Pack bags', priority: 1 });
    await b.sync();
    expect(await b.storage.get(x)).toBeUndefined();
    const pushes = server.pushes.length;
    await b.sync();
    expect(server.pushes.length).toBe(pushes);
    // What was changed here is kept as a draft.
    expect(JSON.stringify(await b.rescued())).toContain('Pack bags');
  });

  /** A task `b` changed and its push found gone, the pull after it not through yet:
   *  `then` runs before that pull */
  async function foundGone(
    then: (server: FakeServer) => Promise<void>,
    how: 'moved' | 'deleted' = 'deleted',
  ) {
    const { server, engines, from, to, mk } = await devices(1);
    const [a] = engines as [SyncEngine];
    server.epoch = '00000000-0000-4000-8000-0000000000e1';
    await a.sync();
    const before = { records: new Map(server.records), seq: server.seq };
    const x = await createItem(a, from, { title: 'Pack', order: 'a0' });
    await a.sync();
    const { hooks, engine: b } = await hooked(server, mk);
    await b.sync();
    const dump = { records: new Map(server.records), seq: server.seq };
    const { records } = await b.backupRecords();
    await updateItem(b, x, { title: 'Pack bags' });
    hooks.push = async () => {
      if (how === 'moved') await moveTree(a, x, to);
      else await a.purge([x]);
      await a.sync();
      hooks.pull = () => then(server);
    };
    const restoreDump = (withTask = true) => {
      const { records, seq } = withTask ? dump : before;
      server.records = new Map(records);
      server.seq = seq;
      server.epoch = '00000000-0000-4000-8000-0000000000e2';
    };
    return { server, a, b, mk, from, x, records, restoreDump };
  }

  it('deletes a task again when the server is restored from a dump before the pull', async () => {
    const s = await foundGone(() => Promise.resolve(s.restoreDump()));
    await s.b.sync();
    await s.b.sync();
    expect(await s.b.storage.get(s.x)).toBeUndefined();
    expect(s.server.records.get(`${s.from}/${s.x}`)?.ciphertext ?? null).toBeNull();
  });

  // Another tab hears of it first, whether its push gets through or not; the dump may be from
  // before the task.
  it.each(
    (['moved', 'deleted'] as const).flatMap((how) =>
      [true, false].flatMap((pushes) => [true, false].map((had) => [how, pushes, had] as const)),
    ),
  )(
    'keeps the changes to a %s task when another tab starts over with a restored server (pushes: %s, server has it: %s)',
    async (how, pushes, had) => {
      const s = await foundGone(() => Promise.reject(new TypeError('offline')), how);
      await expect(s.b.sync()).rejects.toThrow('offline');
      s.restoreDump(had);
      const beforePush = () =>
        pushes ? Promise.resolve() : Promise.reject(new TypeError('offline'));
      const tab = await SyncEngine.create({
        storage: s.b.storage,
        transport: s.server.transport({ beforePush }),
        userId,
        masterKey: s.mk,
        historyHoldMs: 0,
      });
      await tab.sync().catch((err: unknown) => expect(String(err)).toContain('offline'));
      for (const e of [s.b, s.a, s.b, s.a, s.b]) await e.sync();
      for (const e of [s.a, s.b]) expect(await e.storage.get(s.x)).toBeUndefined();
      const kept = [await contents(s.b), await s.b.rescued()];
      expect(JSON.stringify(kept)).toContain('Pack bags');
      expect(await contents(s.a)).toEqual(await contents(s.b));
    },
  );

  it('brings a task back that a backup restored before the pull has', async () => {
    const s = await foundGone(() => Promise.reject(new TypeError('offline')));
    await expect(s.b.sync()).rejects.toThrow('offline');
    await s.b.restoreBackup(s.records, { userId, spaces: [] });
    await s.b.sync();
    await s.a.sync();
    for (const e of [s.a, s.b]) {
      expect(await contents(e)).toEqual([['item', s.from, 'Pack bags', null]]);
    }
  });

  it("keeps a device's unsynced edits to a task another one moved: description, checklist, dates, completion", async () => {
    const { engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, {
      title: 'Plan trip',
      body: 'flights\nhotel',
      order: 'a0',
      priority: 1,
    });
    await a.sync();
    await b.sync();
    // B, offline: notes in the description, a checklist line, a start date, ticked off.
    await updateItem(b, x, {
      body: 'flights\nhotel\nnotes from the train',
      start: { date: '2026-12-01', time: null },
      completedAt: '2026-11-03T10:00:00.000Z',
      tags: ['travel'],
    });
    await updateChecklist(b, x, { l1: { text: 'book seats', order: 'a0' } });
    // A, meanwhile: changes the title, moves it, then changes the priority where it is now.
    await updateItem(a, x, { title: 'Plan the trip' });
    const copy = await moveTree(a, x, to);
    await updateItem(a, copy, { priority: 3 });
    await a.sync();
    await b.sync();
    await a.sync();
    for (const e of [a, b]) {
      expect(await e.storage.get(x)).toBeUndefined();
      const f = await fieldsOf(e, copy);
      expect(f).toMatchObject({
        title: 'Plan the trip',
        body: 'flights\nhotel\nnotes from the train',
        start: { date: '2026-12-01', time: null },
        completedAt: '2026-11-03T10:00:00.000Z',
        tags: ['travel'],
        priority: 3,
        formerIds: [x],
      });
      expect(f.checklist?.l1?.fields.text).toBe('book seats');
      expect((await e.storage.get(copy))?.spaceId).toBe(to);
      expect(await e.rescued()).toEqual([]);
    }
    expect((await a.storage.get(copy))?.payload).toEqual((await b.storage.get(copy))?.payload);
  });

  it("two devices making the same copy (a subtask following its moved parent): the later copy doesn't undo an edit only the other had (iTyjV347)", async () => {
    // A's clock is ahead, so its copy is made later by any clock (as with phones minutes off).
    const { engines, from, to } = await devices(2, [5 * 60_000]);
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const parent = await createItem(a, to, { title: 'Parent', order: 'a0' });
    const x = await createItem(a, from, { title: 'x', body: 'one', order: 'a0' });
    const note = await createComment(a, x, { body: 'a note', author: userId });
    await a.sync();
    await b.sync();
    // B edits it and its comment, then follows it to where its parent went, under the IDs every
    // device derives (rejoinMoved): the copies carry the edits.
    await updateItem(b, x, { body: 'one\ntwo from B', title: 'x from B' });
    await editComment(b, note, 'a note, edited on B');
    const copy = await moveTree(b, x, to, parent, undefined, undefined, movedIds(b));
    // A, before hearing of it, does the same, from the version it has.
    expect(await moveTree(a, x, to, parent, undefined, undefined, movedIds(a))).toBe(copy);
    await a.sync();
    await b.sync();
    await a.sync();
    for (const e of [a, b]) {
      expect(await fieldsOf(e, copy)).toMatchObject({
        title: 'x from B',
        body: 'one\ntwo from B',
        parent,
        formerIds: [x],
      });
      expect(
        (await e.storage.all()).flatMap((r) =>
          r.payload?.type === 'comment' ? [[r.payload.fields.item, r.payload.fields.body]] : [],
        ),
      ).toEqual([[copy, 'a note, edited on B']]);
    }
    expect((await a.storage.get(copy))?.payload).toEqual((await b.storage.get(copy))?.payload);
  });

  it('merges a description both changed, and lets later changes made where it went win', async () => {
    const { engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', body: 'one\ntwo\nthree', order: 'a0' });
    await a.sync();
    await b.sync();
    await updateItem(b, x, { body: 'one\ntwo\nthree\nfour from B', title: 'title from B' });
    const copy = await moveTree(a, x, to);
    // A edits the moved task after B's edits: the newer title wins, the lines merge.
    await updateItem(a, copy, { body: 'zero from A\none\ntwo\nthree', title: 'title from A' });
    // Its section and order belong to the list it left: B's don't come along.
    await updateItem(b, x, { order: 'z9' });
    await a.sync();
    await b.sync();
    await a.sync();
    for (const e of [a, b])
      expect(await fieldsOf(e, copy)).toMatchObject({
        title: 'title from A',
        body: 'zero from A\none\ntwo\nthree\nfour from B',
        order: 'a0',
      });
  });

  // What the copy took over became part of the rename made right before: the own title was in no
  // entry (LJ3R4UAp).
  it("keeps a title given where it went in the history when another's, given where it was, wins", async () => {
    const { engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'Paint', order: 'a0' });
    await a.sync();
    await b.sync();
    const copy = await moveTree(a, x, to);
    await updateItem(a, copy, { title: 'Paint the door' });
    // (Later for sure: two devices' writes in one millisecond go by the device's ID.)
    await new Promise((r) => setTimeout(r, 5));
    await updateItem(b, x, { title: 'Paint the wall' });
    await b.sync();
    await a.sync();
    await a.historyWritten();
    expect((await fieldsOf(a, copy)).title).toBe('Paint the wall');
    const titles = (await a.storage.all()).flatMap((r) =>
      r.payload?.type === 'log'
        ? r.payload.entries.flatMap((e) => (e.item === copy && e.f === 'title' ? [e.old] : []))
        : [],
    );
    expect(titles).toEqual(['Paint', 'Paint the door']);
  });

  describe('what a push sent is known at the next start too (Zyx6h8Tk)', () => {
    /** Two devices of a user with a task, synced. `reopened` starts A's app again on its storage. */
    async function closing(fields: { body?: string }, storage?: MemoryStorage) {
      const server = new FakeServer();
      const masterKey = await generateKey();
      const start = (on: MemoryStorage) =>
        SyncEngine.create({ storage: on, transport: server.transport(), userId, masterKey });
      const a = await start(storage ?? new MemoryStorage());
      const b = await start(new MemoryStorage());
      const list = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
      const id = await createItem(a, list, { title: 'x', order: 'a0', ...fields });
      await a.sync();
      await b.sync();
      return { server, masterKey, a, b, id, reopened: () => start(a.storage as MemoryStorage) };
    }
    /** A sync whose push fails with `error`, once the server took it if `arrives` */
    async function unanswered(
      server: FakeServer,
      e: SyncEngine,
      arrives: boolean,
      error: Error = new Error('offline'),
    ) {
      const at = e as unknown as { transport: Transport };
      const net = at.transport;
      let pushed = 0;
      at.transport = {
        ...net,
        push: async (...args: Parameters<Transport['push']>) => {
          pushed++;
          if (arrives) await server.transport().push(...args);
          throw error;
        },
      };
      await e.sync().catch(() => undefined);
      at.transport = net;
      expect(pushed).toBeGreaterThan(0);
    }
    const of = async (e: SyncEngine, id: string) =>
      ((await e.storage.get(id))?.payload as ItemPayload).fields;
    const sentOf = async (e: SyncEngine, id: string) =>
      ((await e.storage.get(id))?.sent ?? []).map((s) => (s.version as ItemPayload).fields.body);

    it('a line typed on, and one taken out, after the app closed before the answer', async () => {
      const { server, a, b, id, reopened } = await closing({ body: 'one' });
      await updateItem(a, id, { body: 'one\nso\ntwo' });
      await unanswered(server, a, true);
      const again = await reopened();
      await updateItem(again, id, { body: 'one\nsoil' });
      for (const e of [again, b, again]) await e.sync();
      for (const e of [again, b]) expect((await of(e, id)).body).toBe('one\nsoil');
      expect(await sentOf(again, id)).toEqual([]);
    });

    it('a list shown in the calendar again after the app closed before the answer stays shown', async () => {
      const { server, a, b, reopened } = await closing({});
      const hidden = async (e: SyncEngine) => (await settingsFields(e))?.calendarHidden;
      await updateSettings(a, { calendarHidden: ['list:a'] });
      for (const e of [a, b]) await e.sync();
      await updateSettings(a, { calendarHidden: ['list:a', 'list:b'] });
      await unanswered(server, a, true);
      const again = await reopened();
      await updateSettings(again, { calendarHidden: ['list:a', 'list:c'] });
      for (const e of [again, b, again]) await e.sync();
      for (const e of [again, b]) expect(await hidden(e)).toEqual(['list:a', 'list:c']);
    });

    it("never arrived: another device's lines stay, beside the ones here", async () => {
      const { server, a, b, id, reopened } = await closing({ body: 'one' });
      await updateItem(a, id, { body: 'one\ntwo' });
      await unanswered(server, a, false);
      await updateItem(b, id, { body: 'zero\none' });
      await b.sync();
      const again = await reopened();
      await updateItem(again, id, { body: 'one\ntwo\nthree' });
      for (const e of [again, b, again]) await e.sync();
      for (const e of [again, b]) expect((await of(e, id)).body).toBe('zero\none\ntwo\nthree');
    });

    it.each(['the app open', 'the app closed'])(
      'never arrived, taken out again, and another device wrote the very same text: that stays (%s)',
      async (how) => {
        const { server, a, b, id, reopened } = await closing({ body: 'one' });
        await updateItem(a, id, { body: 'one\ntwo' });
        await unanswered(server, a, false);
        await new Promise((r) => setTimeout(r, 5));
        await updateItem(b, id, { body: 'one\ntwo' });
        await b.sync();
        const now = how === 'the app closed' ? await reopened() : a;
        await updateItem(now, id, { body: 'one' });
        for (const e of [now, b, now]) await e.sync();
        for (const e of [now, b]) expect((await of(e, id)).body).toBe('one\ntwo');
      },
    );

    it('one that never went out is no base for a draft', async () => {
      const { server, a, b, id: other, reopened } = await closing({ body: 'one' });
      const list = (await a.storage.get(other))!.spaceId;
      const id = await createItem(a, list, { title: 'new', body: 'first', order: 'a1' });
      await unanswered(server, a, true);
      await b.sync();
      const again = await reopened();
      await updateItem(again, id, { body: 'first\nsecond' });
      // Written down to be sent, and the app closes before it is.
      const { pull } = server.transport();
      const cut = again as unknown as { transport: Transport };
      cut.transport = {
        ...cut.transport,
        pull: async (...args) => ({ ...(await pull(...args)), records: [], purged: [] }),
      };
      await unanswered(server, again, false);
      expect(await sentOf(again, id)).toEqual(['first', 'first\nsecond']);
      await purgeItems(b, [id]);
      await b.sync();
      const last = await reopened();
      await last.sync();
      expect(await last.storage.get(id)).toBeUndefined();
      const [d] = drafts(await last.rescued(), await last.storage.all());
      expect(d).toMatchObject({ id, title: 'new' });
      expect(JSON.stringify(d)).toContain('second');
    });

    it('a refused push takes out only what it added, an accepted one all of it', async () => {
      const { server, a, id } = await closing({ body: 'one' });
      const refused = new HttpError(400, 'invalid push');
      await updateItem(a, id, { body: 'zero' });
      await unanswered(server, a, false, refused);
      expect(await sentOf(a, id)).toEqual([]);
      await updateItem(a, id, { body: 'two' });
      await unanswered(server, a, false);
      expect(await sentOf(a, id)).toEqual(['two']);
      // The same version again, refused this time: the first one may have got there.
      await unanswered(server, a, false, refused);
      expect(await sentOf(a, id)).toEqual(['two']);
      await updateItem(a, id, { body: 'three' });
      await unanswered(server, a, false, refused);
      expect(await sentOf(a, id)).toEqual(['two']);
      await updateItem(a, id, { body: 'four' });
      await a.sync();
      expect((await a.storage.get(id))!.dirty).toBe(false);
      expect(await a.storage.get(id)).not.toHaveProperty('sent');
    });

    it("one the server didn't take (its list is paused or full) is taken out, and goes out later", async () => {
      for (const why of ['paused', 'full'] as const) {
        const { server, a, b, id } = await closing({ body: 'one' });
        const { spaceId } = (await a.storage.get(id))!;
        await updateItem(a, id, { body: 'one\ntwo' });
        server[why].add(spaceId);
        await a.sync();
        expect((await a.storage.get(id))!.dirty, why).toBe(true);
        expect(await sentOf(a, id), why).toEqual([]);
        server[why].delete(spaceId);
        await a.sync();
        await b.sync();
        expect((await of(b, id)).body, why).toBe('one\ntwo');
      }
    });

    it("a version of another device's empties it", async () => {
      const { server, a, b, id } = await closing({ body: 'one' });
      await updateItem(a, id, { body: 'one\ntwo' });
      await unanswered(server, a, false);
      await updateItem(b, id, { priority: 2 });
      await b.sync();
      expect(await sentOf(a, id)).toEqual(['one\ntwo']);
      const at = a as unknown as { transport: Transport };
      at.transport = { ...at.transport, push: () => Promise.reject(new HttpError(400)) };
      await a.sync().catch(() => undefined);
      expect((await a.storage.get(id))!.dirty).toBe(true);
      expect(await sentOf(a, id)).toEqual([]);
    });

    it("a storage that can't take it doesn't stop the push", async () => {
      class Full extends MemoryStorage {
        on = false;
        override modify(...[ids, change]: Parameters<MemoryStorage['modify']>) {
          return super.modify(ids, (cur, id) => {
            const next = change(cur, id);
            if (this.on && next && 'sent' in next) {
              this.on = false;
              throw new Error('QuotaExceededError');
            }
            return next;
          });
        }
      }
      const storage = new Full();
      const { server, a, b, id } = await closing({ body: 'one' }, storage);
      await updateItem(a, id, { body: 'one\ntwo' });
      const before = server.pushes.length;
      storage.on = true;
      await a.sync();
      expect(storage.on).toBe(false);
      expect(server.pushes.length).toBe(before + 1);
      await b.sync();
      expect((await of(b, id)).body).toBe('one\ntwo');
    });

    it('two tabs: nothing is noted on a version the other one merged meanwhile', async () => {
      const { server, a, b, id, reopened } = await closing({ body: 'one' });
      const tab = await reopened();
      await updateItem(a, id, { body: 'one\ntwo' });
      await updateItem(b, id, { body: 'zero\none' });
      const storage = a.storage as MemoryStorage;
      const modify = storage.modify.bind(storage);
      const at = a as unknown as { transport: Transport };
      const net = at.transport;
      // Between A's reading what to push and its noting it, the other tab syncs.
      let raced = false;
      storage.modify = async (ids, change) => {
        const cur = ids.includes(id) ? await storage.get(id) : undefined;
        if (!raced && cur && change(cur, id)?.sent?.length) {
          raced = true;
          await b.sync();
          await tab.sync();
        }
        return modify(ids, change);
      };
      at.transport = { ...net, push: () => Promise.reject(new Error('offline')) };
      await a.sync().catch(() => undefined);
      storage.modify = modify;
      expect(raced).toBe(true);
      expect(await sentOf(a, id)).toEqual([]);
      at.transport = net;
      for (const e of [a, b, a]) await e.sync();
      for (const e of [a, b]) expect((await of(e, id)).body).toBe('zero\none\ntwo');
      expect(server.pushes.length).toBeGreaterThan(0);
    });

    describe('a new task whose sending could not be noted (zThK91NU)', () => {
      /** No write that notes what a push sends gets through while `on`. */
      class Full extends MemoryStorage {
        on = false;
        refused = 0;
        override modify(...[ids, change]: Parameters<MemoryStorage['modify']>) {
          return super.modify(ids, (cur, id) => {
            const next = change(cur, id);
            if (this.on && next && 'sent' in next) {
              this.refused++;
              throw new Error('QuotaExceededError');
            }
            return next;
          });
        }
      }
      /** A's new task is on the server, and its app started again never heard so. */
      async function unheard(fields: { body?: string }, full = true) {
        const storage = new Full();
        const d = await closing({}, storage);
        const list = (await d.a.storage.get(d.id))!.spaceId;
        const to = await createList(d.a, { name: 'To', order: 'a1' });
        await d.a.sync();
        const id = await createItem(d.a, list, { title: 'new', order: 'a1', ...fields });
        storage.on = full;
        await unanswered(d.server, d.a, true);
        storage.on = false;
        expect(storage.refused > 0).toBe(full);
        await d.b.sync();
        return { ...d, a: await d.reopened(), id, to };
      }
      const later = () => new Promise((r) => setTimeout(r, 2));
      const body = async (e: SyncEngine, id: string) => (await of(e, id)).body?.split('\n').sort();

      it.each(
        [true, false].flatMap((full) =>
          ['a', 'b'].flatMap((last) => ['a', 'b'].map((first) => ({ full, last, first }))),
        ),
      )(
        'keeps what both write on it: full $full, $last writes last, $first syncs first',
        async ({ full, last, first }) => {
          const { server, a, b, id } = await unheard({ body: 'both' }, full);
          const writes = [
            () => updateItem(a, id, { body: 'both\nours' }),
            () => updateItem(b, id, { body: 'both\ntheirs' }),
          ];
          for (const write of last === 'b' ? writes : writes.reverse()) {
            await write();
            await later();
          }
          for (const e of first === 'a' ? [a, b, a, b] : [b, a, b, a]) await e.sync();
          for (const e of [a, b]) expect(await body(e, id)).toEqual(['both', 'ours', 'theirs']);
          const pushes = server.pushes.length;
          for (const e of [a, b]) await e.sync();
          expect(server.pushes.length).toBe(pushes);
        },
      );

      it.each(['a', 'b'])(
        'keeps the checklist line of one and the notes of the other, %s last',
        async (last) => {
          const { a, b, id } = await unheard({});
          const writes = [
            () => changeChecklist(a, id, { op: 'add', text: 'ours' }),
            () => updateItem(b, id, { body: 'theirs' }),
          ];
          for (const write of last === 'b' ? writes : writes.reverse()) {
            await write();
            await later();
          }
          for (const e of [a, b, a, b]) await e.sync();
          for (const e of [a, b]) {
            const all = (await of(e, id)).body;
            expect(all?.split('ours')).toHaveLength(2);
            expect(all?.split('theirs')).toHaveLength(2);
          }
        },
      );

      it.each([undefined, 'one\ntheirs'])(
        'keeps a line added before it is moved, elsewhere: %s',
        async (theirs) => {
          const { a, b, id, to } = await unheard({ body: 'one' });
          if (theirs) await updateItem(b, id, { body: theirs });
          await b.sync();
          await updateItem(a, id, { body: 'one\nours' });
          const moved = await moveItem(a, id, to);
          for (const e of [a, b, a, b]) await e.sync();
          const all = theirs ? ['one', 'ours', 'theirs'] : ['one', 'ours'];
          for (const e of [a, b]) expect(await body(e, moved)).toEqual(all);
        },
      );

      it('keeps what both write after many pushes without an answer', async () => {
        const { server, a, b, id } = await unheard({ body: 'both' });
        for (let i = 0; i < 12; i++) {
          await updateItem(a, id, { title: `new ${i}`, body: `both\nours\n${i}` });
          await unanswered(server, a, false);
        }
        await updateItem(b, id, { body: 'both\ntheirs' });
        for (const e of [b, a, b]) await e.sync();
        for (const e of [a, b]) expect(await body(e, id)).toEqual(['11', 'both', 'ours', 'theirs']);
      });

      it.each([true, false])(
        'keeps what both write when a push arrives after a later one failed: full %s',
        async (full) => {
          const storage = new Full();
          const { server, a, b, id: other, reopened } = await closing({}, storage);
          const list = (await a.storage.get(other))!.spaceId;
          const id = await createItem(a, list, { title: 'new', body: 'both', order: 'a1' });
          storage.on = full;
          const at = a as unknown as { transport: Transport };
          const net = at.transport;
          const held: Parameters<Transport['push']>[] = [];
          at.transport = {
            ...net,
            push: (...args) => {
              held.push(args);
              return Promise.reject(new Error('offline'));
            },
          };
          await a.sync().catch(() => undefined);
          await updateItem(a, id, { body: 'both\nours' });
          await a.sync().catch(() => undefined);
          expect(held.length).toBeGreaterThan(1);
          await server.transport().push(...held[0]!);
          storage.on = false;
          await b.sync();
          await updateItem(b, id, { body: 'both\ntheirs' });
          const again = await reopened();
          for (const e of [b, again, b]) await e.sync();
          for (const e of [again, b]) expect(await body(e, id)).toEqual(['both', 'ours', 'theirs']);
        },
      );

      it.each([false, true])(
        'a line put back stays when a push came twice and its answer could not be stored, app started again: %s',
        async (again) => {
          const storage = new (class extends MemoryStorage {
            full = false;
            override modify(...[ids, change]: Parameters<MemoryStorage['modify']>) {
              return super.modify(ids, (cur, id) => {
                const next = change(cur, id);
                if (this.full && cur && next && next.seq > cur.seq) throw new Error('disk is full');
                return next;
              });
            }
          })();
          const { server, a, b, id, reopened } = await closing({ body: 'one\nout' }, storage);
          await updateItem(a, id, { body: 'one' });
          const at = a as unknown as { transport: Transport };
          const net = at.transport;
          at.transport = {
            ...net,
            push: async (...args) => {
              storage.full = true;
              await server.transport().push(...args);
              return net.push(...args);
            },
          };
          await expect(a.sync()).rejects.toThrow();
          at.transport = net;
          storage.full = false;
          const e = again ? await reopened() : a;
          await updateItem(e, id, { body: 'one\nout' });
          for (const x of [e, b, e]) await x.sync();
          for (const x of [e, b]) expect((await of(x, id)).body).toBe('one\nout');
        },
      );

      it("a backup's older version adds nothing to the server's", async () => {
        const { server, masterKey, a, b, id } = await closing({ body: 'one\nold' });
        const { records } = await a.backupRecords();
        await updateItem(b, id, { body: 'one\nnew' });
        await b.sync();
        const c = await SyncEngine.create({
          storage: new MemoryStorage(),
          transport: server.transport(),
          userId,
          masterKey,
        });
        const at = c as unknown as { transport: Transport };
        const net = at.transport;
        const asked: unknown[] = [];
        at.transport = {
          ...net,
          pull: (...args) => {
            asked.push(...(args[0].pushed ?? []));
            return net.pull(...args);
          },
        };
        await c.restoreBackup(records, { userId, spaces: [] });
        for (const e of [c, b, c]) await e.sync();
        for (const e of [b, c]) expect((await of(e, id)).body).toBe('one\nnew');
        expect(asked).toEqual([]);
      });
    });

    it('is in no backup', async () => {
      const { server, a, id } = await closing({ body: 'one' });
      await updateItem(a, id, { body: 'taken out again' });
      await unanswered(server, a, false);
      await updateItem(a, id, { body: 'one' });
      expect(await sentOf(a, id)).toEqual(['taken out again']);
      const { records } = await a.backupRecords();
      expect(records.length).toBeGreaterThan(0);
      expect(JSON.stringify(records)).not.toContain('taken out again');
    });
  });

  describe('the server says which push arrived (Zyx6h8Tk)', () => {
    /** Two devices of a user with a task, synced; each keeps its session over a restart. */
    async function sessions(body?: string) {
      const server = new FakeServer();
      const masterKey = await generateKey();
      const device = async () => {
        const [storage, transport] = [new MemoryStorage(), server.transport()];
        const start = () => SyncEngine.create({ storage, transport, userId, masterKey });
        return { transport, start, e: await start() };
      };
      const [a, b] = [await device(), await device()];
      const list = await createList(a.e, { name: 'Inbox', order: 'a0', inbox: true });
      const id = await createItem(a.e, list, { title: 'x', order: 'a0', body });
      await a.e.sync();
      await b.e.sync();
      return { server, a, b: b.e, list, id };
    }
    type Device = Awaited<ReturnType<typeof sessions>>['a'];
    /** A sync of `d` whose push gets no answer, though the server took it if `arrives` */
    async function unanswered(d: Device, arrives = true, error = new Error('offline')) {
      const at = d.e as unknown as { transport: Transport };
      let pushed = 0;
      at.transport = {
        ...d.transport,
        push: async (req) => {
          pushed++;
          if (arrives) await d.transport.push(req);
          throw error;
        },
      };
      await d.e.sync().catch(() => undefined);
      at.transport = d.transport;
      expect(pushed).toBeGreaterThan(0);
    }
    const bodyOf = async (e: SyncEngine, id: string) =>
      ((await e.storage.get(id))?.payload as ItemPayload).fields.body;
    /** Everyone has `body`, A with nothing left to send or ask */
    async function settled(a: SyncEngine, b: SyncEngine, id: string, body: string) {
      for (const e of [a, b, a]) await e.sync();
      for (const e of [a, b]) expect(await bodyOf(e, id)).toBe(body);
      expect(await a.storage.get(id)).toMatchObject({ dirty: false });
      expect(await a.storage.get(id)).not.toHaveProperty('sent');
    }

    it.each(['open', 'closed'])(
      'another device wrote on top of it: no line twice, half and whole (the app %s)',
      async (app) => {
        const { a, b, id } = await sessions('one');
        await updateItem(a.e, id, { body: 'one\nso\ntwo' });
        await unanswered(a);
        await b.sync();
        await updateItem(b, id, { body: 'zero\none\nso\ntwo' });
        await b.sync();
        const now = app === 'open' ? a.e : await a.start();
        await updateItem(now, id, { body: 'one\nsoil\ntwo' });
        await settled(now, b, id, 'zero\none\nsoil\ntwo');
      },
    );

    it.each(['open', 'closed'])(
      'a new task without notes keeps the first ones of both devices (the app %s)',
      async (app) => {
        const { a, b, list } = await sessions();
        const id = await createItem(a.e, list, { title: 'new', order: 'a1' });
        await unanswered(a);
        await b.sync();
        await updateItem(b, id, { body: 'theirs' });
        await b.sync();
        const now = app === 'open' ? a.e : await a.start();
        await updateItem(now, id, { body: 'ours' });
        for (const e of [now, b, now]) await e.sync();
        const got = [await bodyOf(now, id), await bodyOf(b, id)];
        expect(got[1]).toBe(got[0]);
        expect(got[0]?.split('\n').sort()).toEqual(['ours', 'theirs']);
      },
    );

    it("a new list's first description, and a new task's checklist lines, too", async () => {
      const { a, b, list } = await sessions();
      const next = await createList(a.e, { name: 'New', order: 'a1' });
      const id = await createItem(a.e, list, { title: 'new', order: 'a1' });
      // The new list goes out in a push after the first one: every one of them loses its answer.
      for (let i = 0; i < 2; i++) await unanswered(a);
      await b.sync();
      await updateList(b, next, { description: 'theirs' });
      await updateChecklist(b, id, { l1: { text: 'theirs', order: 'a0' } });
      await b.sync();
      const now = await a.start();
      await updateList(now, next, { description: 'ours' });
      await updateChecklist(now, id, { l2: { text: 'ours', order: 'a1' } });
      for (const e of [now, b, now]) await e.sync();
      for (const e of [now, b]) {
        const { description } = ((await e.storage.get(next))?.payload as ListPayload).fields;
        expect(description?.split('\n').sort()).toEqual(['ours', 'theirs']);
        const { checklist } = ((await e.storage.get(id))?.payload as ItemPayload).fields;
        expect(Object.keys(checklist ?? {}).sort()).toEqual(['l1', 'l2']);
      }
    });

    it('the first lists hidden in the calendar on both devices stay hidden', async () => {
      const server = new FakeServer();
      const masterKey = await generateKey();
      const [storage, transport] = [new MemoryStorage(), server.transport()];
      const start = () => SyncEngine.create({ storage, transport, userId, masterKey });
      const a = { transport, start, e: await start() };
      await updateSettings(a.e, { accent: 'red' });
      await unanswered(a);
      const b = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId,
        masterKey,
      });
      await b.sync();
      expect((await settingsFields(b))?.accent).toBe('red');
      await updateSettings(b, { calendarHidden: ['list:b'] });
      await b.sync();
      const now = await a.start();
      await updateSettings(now, { calendarHidden: ['list:a'] });
      for (const e of [now, b, now]) await e.sync();
      for (const e of [now, b])
        expect((await settingsFields(e))?.calendarHidden?.toSorted()).toEqual(['list:a', 'list:b']);
    });

    describe.each(['open', 'closed'])(
      'moved to another list before it was heard of (%s)',
      (app) => {
        /** A sends `sent` without an answer, `theirs` is B's on top of it; A writes `now` and moves */
        async function moved(synced: string | null, sent: string, now: string, theirs?: string) {
          const { a, b, list, id: task } = await sessions('one');
          const other = await createList(a.e, { name: 'Other', order: 'a1' });
          let id = task;
          if (synced !== null) await updateItem(a.e, id, { body: synced });
          await a.e.sync();
          await b.sync();
          if (synced === null)
            id = await createItem(a.e, list, { title: 'new', body: sent, order: 'a1' });
          else await updateItem(a.e, id, { body: sent });
          await unanswered(a);
          if (theirs !== undefined) {
            await b.sync();
            await updateItem(b, id, { body: theirs });
            await b.sync();
          }
          const e = app === 'open' ? a.e : await a.start();
          await updateItem(e, id, { body: now });
          const copy = await moveItem(e, id, other);
          for (const x of [e, b, e, b]) await x.sync();
          const got = [await bodyOf(e, copy), await bodyOf(b, copy)];
          expect(got[1]).toBe(got[0]);
          return got[0];
        }

        it('a new task keeps what was typed on', async () => {
          expect(await moved(null, 'so', 'soil')).toBe('soil');
        });

        it('a line taken out again stays out', async () => {
          expect(await moved('one', 'one\ntwo', 'one')).toBe('one');
        });

        it('a line typed on is there once', async () => {
          expect(await moved('one', 'one\nso', 'one\nsoil')).toBe('one\nsoil');
        });

        it('and once with what another device wrote on top of it', async () => {
          expect(await moved('one', 'one\nso', 'one\nsoil', 'zero\none\nso')).toBe(
            'zero\none\nsoil',
          );
        });

        it('a new one another device wrote on, too', async () => {
          expect(await moved(null, 'so', 'soil', 'zero\nso')).toBe('zero\nsoil');
        });
      },
    );

    it('a line of it another device took out stays out', async () => {
      const { a, b, id } = await sessions('one');
      await updateItem(a.e, id, { body: 'one\ntwo\nthree' });
      await unanswered(a);
      await b.sync();
      await updateItem(b, id, { body: 'one\nthree' });
      await b.sync();
      await updateItem(a.e, id, { body: 'one\ntwo\nthree\nfour' });
      await settled(a.e, b, id, 'one\nthree\nfour');
    });

    it('a task the server never had before, too', async () => {
      const { a, b, list } = await sessions();
      const id = await createItem(a.e, list, { title: 'new', body: 'so', order: 'a1' });
      await unanswered(a);
      await b.sync();
      await updateItem(b, id, { body: 'zero\nso' });
      await b.sync();
      const again = await a.start();
      await updateItem(again, id, { body: 'soil' });
      await settled(again, b, id, 'zero\nsoil');
    });

    it('the first of two that arrived, the second not', async () => {
      const { a, b, id } = await sessions('one');
      await updateItem(a.e, id, { body: 'one\ns' });
      await unanswered(a);
      // The next pull doesn't come through either, so the first is still not known of.
      const { pull } = a.transport;
      a.transport.pull = async (...args) => ({ ...(await pull(...args)), pushed: [] });
      await updateItem(a.e, id, { body: 'one\nso' });
      await unanswered(a, false);
      a.transport.pull = pull;
      await b.sync();
      await updateItem(b, id, { body: 'zero\none\ns' });
      await b.sync();
      await updateItem(a.e, id, { body: 'one\nsoil' });
      await settled(a.e, b, id, 'zero\none\nsoil');
    });

    it('never arrived: the other device never saw it, and what it wrote stays', async () => {
      const { a, b, id } = await sessions('one');
      await updateItem(a.e, id, { body: 'one\ntwo' });
      await unanswered(a, false);
      await updateItem(b, id, { body: 'zero\none' });
      await b.sync();
      await settled(a.e, b, id, 'zero\none\ntwo');
    });

    it('asks only about pushes without an answer, and once', async () => {
      const { a, b, id } = await sessions('one');
      const asked: (string[] | undefined)[] = [];
      const { pull, push } = a.transport;
      a.transport.pull = (cursors, epoch, pushed) => {
        asked.push(pushed);
        return pull(cursors, epoch, pushed);
      };
      const named: (string | undefined)[] = [];
      a.transport.push = (req) => {
        named.push(req.push_id);
        return push(req);
      };
      await updateItem(a.e, id, { priority: 2 });
      await a.e.sync();
      // No text or set in it: merged by its fields' times, whatever arrived.
      expect(named).toEqual([undefined]);
      await updateItem(a.e, id, { body: 'one\ntwo' });
      await unanswered(a);
      expect(asked.every((ids) => ids === undefined)).toBe(true);
      asked.length = 0;
      await settled(a.e, b, id, 'one\ntwo');
      expect(named[1]).toMatch(/^[0-9a-f-]{36}$/);
      expect(asked[0]).toEqual([named[1]]);
      expect(asked.slice(1).every((ids) => ids === undefined)).toBe(true);
    });

    it('one it was told of it asks about no more, with a later one still open', async () => {
      const { a, b, id } = await sessions('one');
      const asked: number[] = [];
      const { pull } = a.transport;
      a.transport.pull = (cursors, epoch, pushed) => {
        asked.push(pushed?.length ?? 0);
        return pull(cursors, epoch, pushed);
      };
      await updateItem(a.e, id, { body: 'one\ntwo' });
      await unanswered(a);
      await updateItem(a.e, id, { body: 'one\ntwo\nthree' });
      await unanswered(a, false);
      asked.length = 0;
      await unanswered(a, false);
      expect(asked[0]).toBe(1);
      await settled(a.e, b, id, 'one\ntwo\nthree');
    });

    it('given up on by something on the way (408): it may have arrived', async () => {
      const { a, b, id } = await sessions('one');
      await updateItem(a.e, id, { body: 'one\nso' });
      await unanswered(a, true, new HttpError(408));
      await b.sync();
      await updateItem(b, id, { body: 'zero\none\nso' });
      await b.sync();
      await updateItem(a.e, id, { body: 'one\nsoil' });
      await settled(a.e, b, id, 'zero\none\nsoil');
    });

    it("with more than it may ask about, each task's last push is among them", async () => {
      const { a, list } = await sessions();
      const noted = [['p10'], ['p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10'], ['p1']];
      const pushes: Record<string, string[]> = {};
      for (const names of noted) {
        const id = await createItem(a.e, list, { title: 'new', body: 'so', order: 'a1' });
        pushes[id] = names;
      }
      await a.e.storage.modify(Object.keys(pushes), (cur, id) => {
        if (!cur) return cur;
        const version = cur.payload as ItemPayload;
        return { ...cur, sent: pushes[id]!.map((push) => ({ push, version })) };
      });
      let asked: string[] | undefined;
      const { pull } = a.transport;
      a.transport.pull = (cursors, epoch, pushed) => {
        asked ??= pushed;
        return pull(cursors, epoch, pushed);
      };
      await a.e.sync();
      expect(asked).toHaveLength(8);
      expect(asked).toEqual(expect.arrayContaining(['p10', 'p1', 'p9']));
      expect(asked).not.toContain('p3');
    });

    it("a page read before it arrived isn't built on it: what it brought stays", async () => {
      const { server, a, b, id } = await sessions('one');
      await updateItem(a.e, id, { body: 'one\ntwo' });
      const at = a.e as unknown as { transport: Transport };
      const late: Parameters<Transport['push']>[0][] = [];
      at.transport = {
        ...a.transport,
        push: async (req) => {
          late.push(req);
          throw new Error('timeout');
        },
      };
      await a.e.sync().catch(() => undefined);
      expect(late).toHaveLength(1);
      await updateItem(b, id, { body: 'zero\none' });
      await b.sync();
      // The page has the other's version; that one then goes for good, and only now the push
      // comes through, to a server that has none.
      at.transport = {
        ...a.transport,
        pull: async (c, epoch, pushed) => {
          const page = await a.transport.pull(c, epoch);
          if (!late.length) return page;
          for (const key of server.records.keys()) {
            if (key.endsWith(`/${id}`)) server.records.delete(key);
          }
          await a.transport.push(late.pop()!);
          const { pushed: told } = await a.transport.pull(c, epoch, pushed);
          expect(told).toMatchObject([{ accepted: [{ id }] }]);
          return { ...page, pushed: told };
        },
      };
      await a.e.sync();
      at.transport = a.transport;
      expect(await bodyOf(a.e, id)).toBe('one\ntwo');
    });

    it('a server that says nothing of it (an older one), or names what it never got: nothing lost', async () => {
      for (const says of ['nothing', 'another space', 'an older seq', 'another push'] as const) {
        const { server, a, b, id } = await sessions('one');
        server.notesPushes = says !== 'nothing';
        await updateItem(a.e, id, { body: 'one\ntwo' });
        await unanswered(a, says === 'nothing');
        await b.sync();
        await updateItem(b, id, { body: `zero\n${await bodyOf(b, id)}` });
        await b.sync();
        await updateItem(a.e, id, { body: 'one\ntwo\nthree' });
        const { pull } = a.transport;
        const { spaceId } = (await a.e.storage.get(id))!;
        a.transport.pull = async (cursors, epoch, pushed) => {
          const page = await pull(cursors, epoch, pushed);
          if (says === 'nothing' || !pushed) return page;
          return {
            ...page,
            pushed: [
              {
                push_id: says === 'another push' ? crypto.randomUUID() : pushed[0]!,
                accepted: [
                  {
                    id,
                    space_id: says === 'another space' ? crypto.randomUUID() : spaceId,
                    seq: says === 'an older seq' ? 1 : 1000,
                  },
                ],
              },
            ],
          };
        };
        for (const e of [a.e, b, a.e]) await e.sync();
        for (const e of [a.e, b]) {
          const lines = (await bodyOf(e, id))!.split('\n');
          for (const line of ['zero', 'one', 'two', 'three']) expect(lines, says).toContain(line);
        }
      }
    });

    it('a database gone back to before it arrived: what it brought goes out again', async () => {
      const { server, a, b, id } = await sessions('one');
      server.epoch = crypto.randomUUID();
      for (const e of [a.e, b]) await e.sync();
      const dump = new Map(server.records);
      await updateItem(a.e, id, { body: 'one\ntwo' });
      await unanswered(a);
      server.records = dump;
      server.epoch = crypto.randomUUID();
      await updateItem(b, id, { priority: 2 });
      await b.sync();
      await updateItem(a.e, id, { body: 'one\ntwo\nthree' });
      for (const e of [a.e, b, a.e]) await e.sync();
      for (const e of [a.e, b]) expect(await bodyOf(e, id)).toBe('one\ntwo\nthree');
    });
  });

  /** Storage whose writes stop for good after `left` more: the app closed */
  class Cut extends MemoryStorage {
    left = Infinity;
    private async write<T>(done: () => Promise<T>): Promise<T> {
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
  /** What an app does once a move's copies are written: a write of its own, which can fail */
  const noted = (e: SyncEngine) => () => e.storage.modify(['noted'], () => undefined);
  const CLOSED = Symbol('closed');
  /** Runs `move` with `writes` more to storage: whether the app was closed before it was through */
  const closedAfter = async (storage: Cut, writes: number, move: () => Promise<unknown>) => {
    storage.left = writes;
    const closed = new Promise<typeof CLOSED>((done) => {
      const look = () => (storage.left < 0 ? done(CLOSED) : setTimeout(look, 1));
      look();
    });
    const cut = (await Promise.race([move(), closed])) === CLOSED;
    storage.left = Infinity;
    return cut;
  };

  describe('the version a copied task starts from (AfgZ1ESQ)', () => {
    const day = new Date(2026, 9, 11, 12, 0);
    const tick = () => new Promise((r) => setTimeout(r, 5));
    /** A repeating task with other first notes on `a`, which can be closed, and on `b`. */
    async function notesOnBoth() {
      const server = new FakeServer();
      const masterKey = await generateKey();
      const storage = new Cut();
      const start = (on: MemoryStorage) =>
        SyncEngine.create({ storage: on, transport: server.transport(), userId, masterKey });
      const a = await start(storage);
      const list = await createList(a, { name: 'List', order: 'a0' });
      const other = await createList(a, { name: 'Other', order: 'a1' });
      const id = await createItem(a, list, {
        title: 'water plants',
        order: 'a0',
        start: { date: '2026-10-11', time: null },
        repeat: { freq: 'daily', interval: 1 },
      });
      await a.sync();
      const b = await start(new MemoryStorage());
      await b.sync();
      await updateItem(a, id, { body: 'soil' });
      await tick();
      await updateItem(b, id, { body: 'pots' });
      await tick();
      return { storage, start, a, b, id, other };
    }

    it.each(['the one closed', 'the other'] as const)(
      'a day finished on two devices keeps the notes of both in the finished one: %s syncs first',
      async (first) => {
        let finished = 0;
        for (let writes = 0, cut = true; cut; writes++) {
          const { storage, start, a, b, id } = await notesOnBoth();
          cut = await closedAfter(storage, writes, () => completeItem(a, id, day));
          await tick();
          const copy = (await completeItem(b, id, day))!;
          const there = !!(await storage.get(copy));
          if (there) finished++;
          const again = await start(storage);
          const [x, y] = first === 'the other' ? [b, again] : [again, b];
          for (const e of [x, y, x]) await e.sync();
          for (const e of [again, b])
            for (const i of there ? [copy, id] : [id]) {
              const p = (await e.storage.get(i))?.payload as ItemPayload;
              expect(p.fields.body?.split('\n').sort(), `after ${writes} writes`).toEqual([
                'pots',
                'soil',
              ]);
            }
        }
        expect(finished).toBeGreaterThan(1);
      },
    );

    it.each([
      ['with its own', { seq: 4, synced: true }],
      ['without one', { seq: 0, synced: false }],
    ] as const)(
      'a finished day that is stored first, %s version to start from, keeps that',
      async (_, was) => {
        const { storage, a, b, id } = await notesOnBoth();
        const copy = (await completeItem(b, id, day))!;
        const made = (await b.storage.get(copy))!;
        const synced = made.synced && { ...made.synced, fields: { body: 'its own' } };
        const first = { ...made, seq: was.seq, synced: was.synced ? synced : null };
        // Another tab stores it just before this one writes.
        const modify = storage.modify.bind(storage);
        let stored = false;
        storage.modify = async (...args: Parameters<Cut['modify']>) => {
          if (!stored && args[0].includes(copy)) {
            stored = true;
            await modify([copy], () => first);
          }
          return modify(...args);
        };
        expect(await completeItem(a, id, day)).toBe(copy);
        expect(stored).toBe(true);
        const now = (await storage.get(copy))!;
        expect([now.payload, now.seq, now.synced ?? null, now.sent ?? []]).toEqual([
          first.payload,
          first.seq,
          first.synced ?? null,
          first.sent ?? [],
        ]);
        expect(now.dirty).toBe(true);
      },
    );

    it("a moved task's copy has the version it started from", async () => {
      let copied = 0;
      for (let writes = 0, cut = true; cut; writes++) {
        const { storage, a, id, other } = await notesOnBoth();
        cut = await closedAfter(storage, writes, () => moveItem(a, id, other));
        for (const r of await storage.all())
          if (r.spaceId === other && r.payload?.type === 'item') {
            copied++;
            expect(r.synced, `after ${writes} writes`).toBeTruthy();
          }
      }
      expect(copied).toBeGreaterThan(1);
    });
  });

  it.each(['a list', 'a task'] as const)(
    '%s deleted for good as the app is closed is gone at the next start, or can be restored for good (AfgZ1ESQ)',
    async (what) => {
      let [went, stayed] = [0, 0];
      for (let writes = 0, cut = true; cut; writes++) {
        const server = new FakeServer();
        const masterKey = await generateKey();
        const storage = new Cut();
        const start = (on: MemoryStorage) =>
          SyncEngine.create({ storage: on, transport: server.transport(), userId, masterKey });
        const a = await start(storage);
        const from = await createList(a, { name: 'From', order: 'a0' });
        const list = await createList(a, { name: 'List', order: 'a1' });
        const x = await createItem(a, from, { title: 'x', order: 'a0' });
        const y = await createItem(a, list, { title: 'y', order: 'a0' });
        await createComment(a, y, { body: 'on y', author: userId });
        await a.sync();
        const deletedAt = new Date().toISOString();
        if (what === 'a list') await deleteList(a, list);
        else await updateItem(a, y, { deletedAt });
        cut = await closedAfter(storage, writes, () =>
          what === 'a list' ? purgeList(a, list) : purgeItems(a, [y]),
        );

        const b = await start(storage);
        const titles = async (e: SyncEngine) =>
          ((await contents(e)) as unknown[][]).map((r) => r[2]).sort();
        // Whoever still sees it can restore it, and work with it.
        const there = !!(await b.storage.get(what === 'a list' ? list : y));
        if (there) {
          if (what === 'a list') {
            await updateList(b, list, { deletedAt: null });
            await moveTree(b, x, list);
          } else await updateItem(b, y, { deletedAt: null });
        }
        if (there) stayed++;
        else went++;
        await b.sync();
        const other = await start(new MemoryStorage());
        await other.sync();
        const left = there ? ['on y', 'x', 'y'] : ['x'];
        expect(await titles(b), `after ${writes} writes`).toEqual(left);
        expect(await titles(other), `after ${writes} writes`).toEqual(left);
      }
      expect(went).toBeGreaterThan(1);
      expect(stayed).toBeGreaterThan(0);
    },
  );

  it('a list restored after its deletion was cut off, before starts finished it, stays (AfgZ1ESQ)', async () => {
    const server = new FakeServer();
    const masterKey = await generateKey();
    const storage = new MemoryStorage();
    const start = () =>
      SyncEngine.create({ storage, transport: server.transport(), userId, masterKey });
    const a = await start();
    const list = await createList(a, { name: 'List', order: 'a1' });
    await createItem(a, list, { title: 'y', order: 'a0' });
    await a.sync();
    await storage.setMeta('spaceDeletes', JSON.stringify([list]));
    const b = await start();
    await b.sync();
    expect((await contents(b)) as unknown[][]).toHaveLength(1);
    expect(await storage.getMeta('spaceDeletes')).toBe('[]');
    expect(server.records.has(`${list}/${list}`)).toBe(true);
  });

  /** Takes `left` more writes, refuses the next, takes `then` more and none after them. */
  class Full extends MemoryStorage {
    left = Infinity;
    then = 0;
    /** What another tab, which has room, does just before a failed move is marked as taken back. */
    otherTab?: () => Promise<unknown>;
    private async write<T>(done: () => Promise<T>): Promise<T> {
      if (this.left > 0) this.left--;
      else if (this.left === 0) {
        this.left = -1;
        throw new Error('database or disk is full');
      } else if (this.then-- <= 0) throw new Error('database or disk is full');
      return done();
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
    override async updateMeta(...args: Parameters<MemoryStorage['updateMeta']>) {
      const tab = this.left < 0 && args[0] === 'cutMoves' ? this.otherTab : undefined;
      if (tab) {
        this.otherTab = undefined;
        this.left = Infinity;
        await tab();
        this.left = -1;
      }
      return this.write(() => super.updateMeta(...args));
    }
  }

  it('a move a full device could not make, nor take back, leaves the task in one list (zrVb0iBW)', async () => {
    const wrong: string[] = [];
    for (const [synced, goesOn] of [
      [true, true],
      [true, false],
      [false, true],
      [false, false],
    ] as const) {
      for (let then = 0; then < 8; then++) {
        // (A write refused may not fail the move, so not only up to the first that didn't.)
        for (let left = 0; left < 20; left++) {
          const server = new FakeServer();
          const masterKey = await generateKey();
          const storage = new Full();
          const start = () =>
            SyncEngine.create({
              storage,
              transport: server.transport(),
              userId,
              masterKey,
              historyHoldMs: 0,
            });
          const a = await start();
          const from = await createList(a, { name: 'From', order: 'a0' });
          const to = await createList(a, { name: 'To', order: 'a1' });
          const x = await createItem(a, from, { title: 'x', order: 'a0' });
          await createComment(a, x, { body: 'on x', author: userId });
          if (synced) await a.sync();

          storage.left = left;
          storage.then = then;
          const refused = await moveTree(a, x, to).then(
            () => false,
            () => true,
          );
          if (left === 19 && refused) wrong.push('left has to go further');
          // Room again: the app goes on, or starts anew, or both.
          storage.left = Infinity;
          if (goesOn) await a.sync();
          const b = await start();
          await b.sync();
          const other = await SyncEngine.create({
            storage: new MemoryStorage(),
            transport: server.transport(),
            userId,
            masterKey,
          });
          await other.sync();
          for (const [name, engine] of Object.entries(goesOn ? { a, b, other } : { b, other })) {
            const all = (await contents(engine)) as unknown[][];
            const here = `${[from, to].map((list) => all.filter((r) => r[1] === list).length)}`;
            if (here !== '2,0' && here !== '0,2')
              wrong.push(`${name}, ${synced ? 'synced' : 'new'}: ${left}, then ${then}: ${here}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it.each([
    ['edited', (e: SyncEngine, _: string, copy: string) => updateItem(e, copy, { body: 'more' })],
    [
      'commented on',
      (e: SyncEngine, _: string, copy: string) =>
        createComment(e, copy, { body: 'later', author: userId }),
    ],
    [
      'kept, the original deleted,',
      (e: SyncEngine, x: string) => updateItem(e, x, { deletedAt: new Date().toISOString() }),
    ],
    ['the only one left', (e: SyncEngine, x: string) => e.purge([x])],
  ])('a copy a failed move left behind stays when it was %s since (zrVb0iBW)', async (_, since) => {
    let leftBehind = 0;
    let queued = 0;
    for (let n = 0; n < 2 * 6 * 8; n++) {
      const pushed = n % 2 === 0;
      const server = new FakeServer();
      const masterKey = await generateKey();
      const storage = new Full();
      const start = () =>
        SyncEngine.create({
          storage,
          transport: server.transport(),
          userId,
          masterKey,
          historyHoldMs: 0,
        });
      const a = await start();
      const from = await createList(a, { name: 'From', order: 'a0' });
      const to = await createList(a, { name: 'To', order: 'a1' });
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await a.sync();
      const tab = await start();
      if (pushed) storage.otherTab = () => tab.sync();
      storage.left = Math.floor(n / 2) % 6;
      storage.then = 1 + Math.floor(n / 12);
      await moveTree(a, x, to, null, noted(a)).catch(() => {});
      storage.left = Infinity;
      const copy = (await storage.all()).find(
        (r) => r.spaceId === to && r.payload?.type === 'item',
      )?.id;
      // Only where taking the move back failed, before the copy's purge was queued or after.
      const undoing = (await storage.getMeta('cutMoves'))?.includes('"undoing"');
      if (!copy || !undoing) continue;
      if ((await storage.getMeta('purges'))?.includes(copy)) queued++;
      leftBehind++;
      await since(a, x, copy);
      const b = await start();
      await b.sync();
      await b.sync();
      expect(await b.storage.get(copy), `run ${n}`).toBeTruthy();
      expect(server.records.get(`${to}/${copy}`)?.ciphertext, `run ${n}`).toBeTruthy();
    }
    expect(queued).toBeGreaterThan(0);
    expect(leftBehind).toBeGreaterThan(queued);
  });

  it.each([
    ['edited it', (e: SyncEngine, copy: string) => updateItem(e, copy, { body: 'more' }), 'more'],
    [
      'commented on it',
      (e: SyncEngine, copy: string) => createComment(e, copy, { body: 'more', author: userId }),
      'more',
    ],
    [
      'deleted it',
      (e: SyncEngine, copy: string) =>
        updateItem(e, copy, { deletedAt: '2026-12-28T00:00:00.000Z' }),
      '2026-12-28T00:00:00.000Z',
    ],
  ])(
    'a copy a failed move left behind stays when another device %s (zrVb0iBW)',
    async (_, change, text) => {
      let changed = 0;
      for (let n = 0; n < 6 * 8; n++) {
        const server = new FakeServer();
        const masterKey = await generateKey();
        const storage = new Full();
        const start = (on: MemoryStorage) =>
          SyncEngine.create({
            storage: on,
            transport: server.transport(),
            userId,
            masterKey,
            historyHoldMs: 0,
          });
        const a = await start(storage);
        const from = await createList(a, { name: 'From', order: 'a0' });
        const to = await createList(a, { name: 'To', order: 'a1' });
        const x = await createItem(a, from, { title: 'x', order: 'a0' });
        await a.sync();
        storage.left = n % 6;
        storage.then = 1 + Math.floor(n / 6);
        await moveTree(a, x, to, null, noted(a)).catch(() => {});
        storage.left = Infinity;
        const copy = (await storage.all()).find(
          (r) => r.spaceId === to && r.payload?.type === 'item',
        )?.id;
        if (!copy || !(await storage.getMeta('cutMoves'))?.includes('"undoing"')) continue;
        if ((await storage.getMeta('purges'))?.includes(copy)) continue;
        // Taking it back fails once more, and the sync goes on to push the copy.
        const failing = vi
          .spyOn(storage, 'childrenOf')
          .mockRejectedValue(new Error('database or disk is full'));
        await a.sync();
        failing.mockRestore();
        const other = await start(new MemoryStorage());
        await other.sync();
        if (!(await other.storage.get(copy))) continue;
        changed++;
        await change(other, copy);
        await other.sync();
        const b = await start(storage);
        await b.sync();
        await b.sync();
        expect(await b.storage.get(copy), `run ${n}`).toBeTruthy();
        expect(await b.storage.get(x), `run ${n}`).toBeTruthy();
        const inTo = (await b.storage.all()).filter((r) => r.spaceId === to);
        expect(JSON.stringify(inTo.map((r) => r.payload)), `run ${n}`).toContain(`"${text}"`);
      }
      expect(changed).toBeGreaterThan(0);
    },
  );

  it('a failed move another tab finishes meanwhile is not taken back (zrVb0iBW)', async () => {
    let finished = 0;
    for (let left = 0; left < 20; left++) {
      const server = new FakeServer();
      const masterKey = await generateKey();
      const storage = new Full();
      const start = () =>
        SyncEngine.create({
          storage,
          transport: server.transport(),
          userId,
          masterKey,
          historyHoldMs: 0,
        });
      const a = await start();
      const from = await createList(a, { name: 'From', order: 'a0' });
      const to = await createList(a, { name: 'To', order: 'a1' });
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await a.sync();
      storage.left = left;
      storage.then = Infinity;
      let gone = false;
      storage.otherTab = async () => {
        const tab = await start();
        await tab.sync();
        gone = !(await storage.get(x));
      };
      const refused = await moveTree(a, x, to, null, noted(a)).then(
        () => false,
        () => true,
      );
      storage.left = Infinity;
      if (refused && gone) finished++;
      const items = async () =>
        (await storage.all()).filter((r) => r.payload?.type === 'item').length;
      expect(await items(), `run ${left}`).toBeGreaterThan(0);
      const b = await start();
      await b.sync();
      expect(await items(), `run ${left}, later`).toBe(1);
    }
    expect(finished).toBeGreaterThan(0);
  });

  it('a move being taken back is not finished when an older tab dropped its mark (zrVb0iBW)', async () => {
    let dropped = 0;
    for (let n = 0; n < 6 * 8; n++) {
      const server = new FakeServer();
      const masterKey = await generateKey();
      const storage = new Full();
      const start = () =>
        SyncEngine.create({
          storage,
          transport: server.transport(),
          userId,
          masterKey,
          historyHoldMs: 0,
        });
      const a = await start();
      const from = await createList(a, { name: 'From', order: 'a0' });
      const to = await createList(a, { name: 'To', order: 'a1' });
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await a.sync();
      storage.left = n % 6;
      storage.then = 1 + Math.floor(n / 6);
      await moveTree(a, x, to, null, noted(a)).catch(() => {});
      storage.left = Infinity;
      const notes = await storage.getMeta('cutMoves');
      const copy = (await storage.all()).find(
        (r) => r.spaceId === to && r.payload?.type === 'item',
      )?.id;
      if (!copy || !notes?.includes('"undoing"')) continue;
      if (!(await storage.getMeta('purges'))?.includes(copy)) continue;
      dropped++;
      const old = (JSON.parse(notes) as { undoing?: unknown }[]).map((m) => ({
        ...m,
        undoing: undefined,
      }));
      await storage.setMeta('cutMoves', JSON.stringify(old));
      const b = await start();
      await b.sync();
      await b.sync();
      expect(await storage.get(x), `run ${n}`).toBeTruthy();
    }
    expect(dropped).toBeGreaterThan(0);
  });

  it('a move the app is closed in the middle of leaves the task in one list, whole (mpSMH99I)', async () => {
    let cuts = 0;
    for (let n = 0, writes = 0; n < 2; writes++) {
      const synced = n === 0;
      const server = new FakeServer();
      const masterKey = await generateKey();
      const storage = new Cut();
      const start = () =>
        SyncEngine.create({
          storage,
          transport: server.transport(),
          userId,
          masterKey,
          historyHoldMs: 0,
        });
      const a = await start();
      const from = await createList(a, { name: 'From', order: 'a0' });
      const to = await createList(a, { name: 'To', order: 'a1' });
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await createComment(a, x, { body: 'on x', author: userId });
      const kid = await createItem(a, from, { title: 'kid', order: 'a0', parent: x });
      await createComment(a, kid, { body: 'on the kid', author: userId });
      if (synced) await a.sync();

      const cut = await closedAfter(storage, writes, () => moveTree(a, x, to));

      // Without a server at the next start; else after its first sync, and on another device too.
      const b = await start();
      if (synced) await b.sync();
      const where = `cut after ${writes} writes, ${synced ? 'synced' : 'no server'}`;
      const lists = async (engine: SyncEngine) => {
        const all = (await contents(engine)) as unknown[][];
        return [from, to].map((list) => all.filter((r) => r[1] === list).length);
      };
      const here = await lists(b);
      expect(
        [
          [4, 0],
          [0, 4],
        ],
        where,
      ).toContainEqual(here);
      if (!cut) expect(here).toEqual([0, 4]);
      await b.sync();
      const other = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId,
        masterKey,
      });
      await other.sync();
      for (const engine of [b, other]) expect(await lists(engine), where).toEqual(here);
      expect(await contents(other), where).toEqual(await contents(b));
      if (cut) cuts++;
      else [n, writes] = [n + 1, -1];
    }
    expect(cuts).toBeGreaterThan(6);
  });

  it('a task renamed in another tab after its move was cut off keeps the new name in the list it moved to', async () => {
    let bothThere = 0;
    for (let writes = 0, cut = true; cut; writes++) {
      const server = new FakeServer();
      const masterKey = await generateKey();
      const storage = new Cut();
      const start = (on: MemoryStorage) =>
        SyncEngine.create({
          storage: on,
          transport: server.transport(),
          userId,
          masterKey,
          historyHoldMs: 0,
        });
      const a = await start(storage);
      const from = await createList(a, { name: 'From', order: 'a0' });
      const to = await createList(a, { name: 'To', order: 'a1' });
      await a.sync();
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      const tab = await start(storage);
      cut = await closedAfter(storage, writes, () => moveTree(a, x, to));
      if (!(await storage.get(x))) continue;
      const copied = (await storage.all()).some(
        (r) => r.spaceId === to && r.payload?.type === 'item',
      );
      if (copied) bothThere++;
      await updateItem(tab, x, { title: 'renamed' });
      await tab.sync();
      const [again, other] = [await start(storage), await start(new MemoryStorage())];
      for (const e of [again, other, again, other]) await e.sync();
      for (const e of [again, other]) {
        const tasks = (await e.storage.all()).filter((r) => r.payload?.type === 'item');
        expect(
          tasks.map((r) => [r.spaceId, (r.payload as ItemPayload).fields.title]),
          `cut after ${writes} writes`,
        ).toEqual([[copied ? to : from, 'renamed']]);
      }
    }
    expect(bothThere).toBeGreaterThan(0);
  });

  describe('a move cut off once its copies were written (mpSMH99I)', () => {
    /** A task with a comment and a subtask, in both lists: the app closed before the purge */
    async function cutOff(synced: boolean | 'only the lists' = true, seq = 0) {
      const server = new FakeServer();
      server.seq = seq;
      const masterKey = await generateKey();
      const storage = new Cut();
      const start = (on: MemoryStorage = storage) =>
        SyncEngine.create({
          storage: on,
          transport: server.transport(),
          userId,
          masterKey,
          historyHoldMs: 0,
        });
      const a = await start();
      const from = await createList(a, { name: 'From', order: 'a0' });
      const to = await createList(a, { name: 'To', order: 'a1' });
      if (synced === 'only the lists') await a.sync();
      const x = await createItem(a, from, { title: 'x', body: 'one\ntwo', order: 'a0' });
      await createComment(a, x, { body: 'on x', author: userId });
      const kid = await createItem(a, from, { title: 'kid', order: 'a0', parent: x });
      if (synced === true) await a.sync();
      let copy = '';
      // Never returns: closed when the caller hears of the copies.
      void moveTree(a, x, to, null, (was, id) => {
        if (was === x) copy = id;
        return new Promise(() => {});
      });
      await vi.waitFor(() => expect(copy).not.toBe(''));
      expect(await a.storage.get(x)).toBeTruthy();
      expect(await a.storage.get(copy)).toBeTruthy();
      const titles = async (e: SyncEngine, list: string) =>
        ((await contents(e)) as unknown[][])
          .filter((r) => r[1] === list)
          .map((r) => r[2])
          .sort();
      return { server, masterKey, storage, start, tab: a, from, to, x, kid, copy, titles };
    }

    it('takes along what another tab did to the old task since', async () => {
      const d = await cutOff();
      // The other tab was open already: it still shows both.
      await updateItem(d.tab, d.x, { title: 'renamed', body: 'one\ntwo\nthree' });
      await createComment(d.tab, d.x, { body: 'later', author: userId });
      await createItem(d.tab, d.from, { title: 'late kid', order: 'a1', parent: d.x });
      await updateItem(d.tab, d.copy, { body: 'zero\none\ntwo' });
      const b = await d.start();
      await b.sync();
      expect(await d.titles(b, d.from)).toEqual([]);
      expect(await d.titles(b, d.to)).toEqual(['kid', 'late kid', 'later', 'on x', 'renamed']);
      expect((await fieldsOf(b, d.copy)).body).toBe('zero\none\ntwo\nthree');
      expect(await b.rescued()).toEqual([]);
    });

    it.each([
      ['stops', true],
      ['has no room for a moment', false],
    ])(
      'takes an edit sent before the purge along wherever the next start %s (M7peWenK)',
      async (_, killed) => {
        let at = 0;
        for (let hit = true; hit; at++) {
          const c = await cutOff('only the lists');
          await updateItem(c.tab, c.x, { title: 'renamed', body: 'one\nnoted\ntwo' });
          await changeChecklist(c.tab, c.x, { op: 'add', text: 'listed' });
          await c.tab.sync();
          let writes = 0;
          const stopping = new Proxy(c.storage, {
            get(on, name) {
              const value: unknown = Reflect.get(on, name, on);
              if (typeof value !== 'function') return value;
              const writing = /^(modify|remove|removeUnchanged|setMeta|updateMeta)$/.test(
                String(name),
              );
              return (...args: unknown[]): unknown => {
                if (writing && (killed ? writes++ >= at : writes++ === at))
                  return Promise.reject(new Error('database or disk is full'));
                return (value as (...args: unknown[]) => unknown).apply(on, args);
              };
            },
          });
          const e = await c.start(stopping).catch(() => undefined);
          await e?.sync().catch(() => undefined);
          hit = writes > at;
          const [a, b] = [await c.start(), await c.start(new MemoryStorage())];
          for (const e of [a, b, a]) await e.sync();
          for (const e of [a, b]) {
            const left = (await contents(e)) as unknown[][];
            expect(
              left.filter((r) => r[1] === c.from),
              `at ${at}`,
            ).toEqual([]);
            const { title, body } = await fieldsOf(e, c.copy);
            const lines = (body as string).split('\n').filter(Boolean);
            expect([title, ...lines], `at ${at}`).toEqual([
              'renamed',
              'one',
              'noted',
              'two',
              '- [ ] listed',
            ]);
          }
        }
        expect(at).toBeGreaterThan(10);
      },
    );

    it.each(['neither', 'the old one', 'the copy', 'both'])(
      'keeps what another device wrote on the old task meanwhile, edited here: %s (zThK91NU)',
      async (edited) => {
        const c = await cutOff('only the lists');
        await c.tab.sync();
        const other = await c.start(new MemoryStorage());
        await other.sync();
        await updateItem(other, c.x, { body: 'one\ntwo\ntheirs' });
        await changeChecklist(other, c.x, { op: 'add', text: 'listed' });
        await updateItem(other, c.x, { title: 'renamed' });
        await other.sync();
        const lines = ['one', 'two', 'theirs', '- [ ] listed'];
        for (const [which, id] of [
          ['the old one', c.x],
          ['the copy', c.copy],
        ] as const)
          if (edited === which || edited === 'both') {
            await updateItem(c.tab, id, { body: `one\ntwo\n${which}` });
            lines.push(which);
          }
        const a = await c.start();
        for (const e of [a, other, a, other]) await e.sync();
        for (const e of [a, other]) {
          expect(((await contents(e)) as unknown[][]).filter((r) => r[1] === c.from)).toEqual([]);
          const { title, body } = await fieldsOf(e, c.copy);
          expect(title).toBe('renamed');
          expect((body as string).split('\n').filter(Boolean).sort()).toEqual([...lines].sort());
        }
      },
    );

    it.each([
      ['on neither', []],
      ['on the copy', ['the copy']],
      ['on the old one', ['the old one']],
    ] as const)(
      'keeps a line of a new task its first sync did not bring there, a line added %s (zThK91NU)',
      async (_, edited) => {
        const storage = new MemoryStorage();
        const server = new FakeServer();
        const masterKey = await generateKey();
        const start = (on: MemoryStorage) =>
          SyncEngine.create({
            storage: on,
            transport: server.transport(),
            userId,
            masterKey,
            historyHoldMs: 0,
          });
        const tab = await start(storage);
        const from = await createList(tab, { name: 'From', order: 'a0' });
        const to = await createList(tab, { name: 'To', order: 'a1' });
        await tab.sync();
        const x = await createItem(tab, from, { title: 'x', body: 'one\ntwo', order: 'a0' });
        const at = tab as unknown as { transport: Transport };
        const net = at.transport;
        const lost = new Error('no answer');
        at.transport = {
          ...net,
          push: async (...args) => {
            await net.push(...args);
            throw lost;
          },
        };
        await expect(tab.sync()).rejects.toThrow('no answer');
        const other = await start(new MemoryStorage());
        await other.sync();
        await updateItem(other, x, { title: 'renamed', body: 'one\ntwo\ntheirs' });
        await changeChecklist(other, x, { op: 'add', text: 'listed' });
        await other.sync();
        await updateItem(tab, x, { body: 'mine\none\ntwo' });
        let copy = '';
        void moveTree(tab, x, to, null, (was, id) => {
          if (was === x) copy = id;
          return new Promise(() => {});
        });
        await vi.waitFor(() => expect(copy).not.toBe(''));
        // It hears of the other's edit, and its own doesn't get out.
        at.transport = { ...net, push: () => Promise.reject(lost) };
        await expect(tab.sync()).rejects.toThrow('no answer');
        const lines = ['mine', 'one', 'two', 'theirs', '- [ ] listed'];
        for (const which of edited) {
          const id = which === 'the copy' ? copy : x;
          const { body } = await fieldsOf(tab, id);
          await updateItem(tab, id, { body: `${body as string}\n${which}` });
          lines.push(which);
        }
        const a = await start(storage);
        for (const e of [a, other, a, other]) await e.sync();
        for (const e of [a, other]) {
          expect(((await contents(e)) as unknown[][]).filter((r) => r[1] === from)).toEqual([]);
          const { title, body } = await fieldsOf(e, copy);
          expect(title).toBe('renamed');
          expect((body as string).split('\n').filter(Boolean).sort()).toEqual([...lines].sort());
        }
      },
    );

    it('takes it along without a server too', async () => {
      const c = await cutOff(false);
      await updateItem(c.tab, c.x, { title: 'renamed' });
      await createComment(c.tab, c.x, { body: 'later', author: userId });
      const b = await c.start();
      expect(await c.titles(b, c.from)).toEqual([]);
      expect(await c.titles(b, c.to)).toEqual(['kid', 'later', 'on x', 'renamed']);
    });

    it('takes along what another device and a sync in between did', async () => {
      const c = await cutOff();
      await updateItem(c.tab, c.x, { title: 'renamed' });
      // The other tab's sync: the copies and the edit are on the server.
      await c.tab.sync();
      const b = await c.start();
      await b.sync();
      expect(await c.titles(b, c.from)).toEqual([]);
      expect(await c.titles(b, c.to)).toEqual(['kid', 'on x', 'renamed']);
    });

    it('leaves both where one was put into the trash or deleted since', async () => {
      for (const what of ['trash the copy', 'trash the old one', 'delete the copy'] as const) {
        const c = await cutOff();
        if (what === 'delete the copy') await purgeItems(c.tab, [c.copy]);
        else await trashTree(c.tab, what === 'trash the copy' ? c.copy : c.x);
        const b = await c.start();
        await b.sync();
        const kept = what === 'trash the old one' ? c.copy : c.x;
        expect((await fieldsOf(b, kept)).deletedAt ?? null, what).toBeNull();
        expect((await fieldsOf(b, kept)).title, what).toBe('x');
        // Decided once: not at a later start, when that one is restored or the trash emptied.
        const again = await c.start();
        expect((await fieldsOf(again, kept)).title, what).toBe('x');
      }
    });

    it('leaves the old one where this user may only view the list now, or it is gone', async () => {
      for (const what of ['viewer', 'gone'] as const) {
        const c = await cutOff();
        if (what === 'viewer') {
          await c.tab.sync();
          c.server.roles.set(c.to, 'viewer');
          await c.tab.sync();
        } else {
          await c.storage.remove([c.to]);
        }
        const b = await c.start();
        await b.sync();
        expect(await c.titles(b, c.from), what).toEqual(['kid', 'on x', 'x']);
      }
    });

    it('takes along what another device changed in a task that was never synced before', async () => {
      const c = await cutOff(false);
      // The other tab's sync: the task and its copies get to the server, so the phone sees both.
      await c.tab.sync();
      const phone = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: c.server.transport(),
        userId,
        masterKey: c.masterKey,
        historyHoldMs: 0,
      });
      await phone.sync();
      await updateItem(phone, c.x, { title: 'renamed', body: 'one\ntwo\nthree' });
      await phone.sync();
      await c.tab.sync();
      const b = await c.start();
      for (const e of [b, phone, b]) await e.sync();
      for (const e of [b, phone]) {
        expect(await c.titles(e, c.from)).toEqual([]);
        expect(await c.titles(e, c.to)).toEqual(['kid', 'on x', 'renamed']);
        expect((await fieldsOf(e, c.copy)).body).toBe('one\ntwo\nthree');
      }
    });

    it.each([
      ['with its own version to start from', true],
      ['without one', false],
    ] as const)(
      'has the lines written in the old one before it is finished: a copy %s (AfgZ1ESQ)',
      async (_, own) => {
        const c = await cutOff();
        if (!own) await c.storage.modify([c.copy], (cur) => ({ ...cur!, synced: null }));
        const phone = await SyncEngine.create({
          storage: new MemoryStorage(),
          transport: c.server.transport(),
          userId,
          masterKey: c.masterKey,
          historyHoldMs: 0,
        });
        await phone.sync();
        await updateItem(phone, c.x, { body: 'one\ntwo\nthree' });
        await phone.sync();
        // The other tab pulls it, and then its push doesn't get through.
        const tab = c.tab as unknown as { transport: Transport };
        tab.transport = {
          ...tab.transport,
          push: () => Promise.reject(new Error('offline')),
        };
        await expect(c.tab.sync()).rejects.toThrow('offline');
        expect((await fieldsOf(c.tab, c.x)).body).toBe('one\ntwo\nthree');
        expect(await c.storage.get(c.copy)).toMatchObject({ seq: 0, dirty: true });
        const b = await c.start();
        for (const e of [b, phone, b]) await e.sync();
        for (const e of [b, phone]) {
          expect(await c.titles(e, c.from)).toEqual([]);
          expect((await fieldsOf(e, c.copy)).body).toBe('one\ntwo\nthree');
        }
      },
    );

    it('leaves the old one where the list it went to is in the trash', async () => {
      for (const what of ['the list', 'one it sits in'] as const) {
        const c = await cutOff();
        if (what === 'the list') await deleteList(c.tab, c.to);
        else {
          const area = await createList(c.tab, { name: 'Area', order: 'a2' });
          await updateList(c.tab, c.to, { parent: area });
          await deleteList(c.tab, area);
        }
        const b = await c.start();
        await b.sync();
        expect(await c.titles(b, c.from), what).toEqual(['kid', 'on x', 'x']);
      }
    });

    it('is finished where the list it came from is in the trash: once there after a restore too (AfgZ1ESQ)', async () => {
      for (const what of ['the list', 'one it sits in'] as const) {
        for (const synced of [true, false]) {
          const c = await cutOff(synced);
          let trashed = c.from;
          if (what === 'one it sits in') {
            trashed = await createList(c.tab, { name: 'Area', order: 'a2' });
            await updateList(c.tab, c.from, { parent: trashed });
          }
          await updateItem(c.tab, c.x, { title: 'renamed' });
          await deleteList(c.tab, trashed);
          const b = await c.start();
          if (synced) await b.sync();
          await updateList(b, trashed, { deletedAt: null });
          if (synced) await b.sync();
          const where = `${what}, ${synced ? 'synced' : 'no server'}`;
          expect(await c.titles(b, c.from), where).toEqual([]);
          expect(await c.titles(b, c.to), where).toEqual(['kid', 'on x', 'renamed']);
        }
      }
    });

    /** Another device of the same user, up to date */
    const phoneOf = async (c: Awaited<ReturnType<typeof cutOff>>) => {
      const phone = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: c.server.transport(),
        userId,
        masterKey: c.masterKey,
        historyHoldMs: 0,
      });
      await phone.sync();
      return phone;
    };

    it.each(['the old one', 'the copy'] as const)(
      'keeps what was written in both once the old list is deleted elsewhere, %s written first, wherever the app is closed (AfgZ1ESQ)',
      async (first) => {
        let cut = true;
        for (let writes = 0; cut; writes++) {
          const c = await cutOff('only the lists');
          const phone = await phoneOf(c);
          await purgeList(phone, c.from);
          await phone.sync();
          const texts = [
            [c.x, 'one\ntwo\nin the old one'],
            [c.copy, 'one\ntwo\nin the copy'],
          ] as const;
          for (const [id, body] of first === 'the copy' ? [...texts].reverse() : texts)
            await updateItem(c.tab, id, { body });
          cut = await closedAfter(c.storage, writes, () => c.tab.sync());
          const b = cut ? await c.start() : c.tab;
          for (const e of [b, phone, b, phone, b]) await e.sync();
          const added = ['in the old one', 'in the copy'];
          if (first === 'the copy') added.reverse();
          for (const e of [b, phone]) {
            const body = (await fieldsOf(e, c.copy)).body as string;
            expect(body, `${writes} writes`).toBe(['one', 'two', ...added].join('\n'));
          }
          expect(await b.rescued()).toEqual([]);
        }
      },
      60_000,
    );

    it('takes along lines synced to the old one after the move, with a change made offline (AfgZ1ESQ)', async () => {
      const c = await cutOff();
      await c.tab.sync();
      await updateItem(c.tab, c.x, { body: 'one\ntwo\nthree' });
      await updateItem(c.tab, c.copy, { body: 'zero\none\ntwo' });
      await c.tab.sync();
      const phone = await phoneOf(c);
      await updateItem(phone, c.x, { title: 'renamed' });
      await purgeList(c.tab, c.from);
      for (const e of [c.tab, phone, c.tab]) await e.sync();
      for (const e of [c.tab, phone])
        expect(await fieldsOf(e, c.copy)).toMatchObject({
          title: 'renamed',
          body: 'zero\none\ntwo\nthree',
        });
    });

    it('leaves the one that is left where another device removed the other as one too many', async () => {
      const ways = {
        'delete the copy': (p: SyncEngine, c: { copy: string }) => purgeItems(p, [c.copy]),
        'delete the list': (p: SyncEngine, c: { to: string }) => purgeList(p, c.to),
        'trash the copy': (p: SyncEngine, c: { copy: string }) => trashTree(p, c.copy),
        'trash the old one': (p: SyncEngine, c: { x: string }) => trashTree(p, c.x),
      };
      for (const [what, remove] of Object.entries(ways)) {
        for (const answered of [true, false]) {
          const c = await cutOff();
          // The other tab syncs the copies, and may be closed before it hears that they arrived.
          const before = new Map((await c.storage.all()).map((r) => [r.id, r]));
          const cursors = await c.storage.getMeta('cursors');
          await c.tab.sync();
          if (!answered) {
            await c.storage.modify([...before.keys()], (_, id) => before.get(id)!);
            await c.storage.setMeta('cursors', cursors!);
          }
          const phone = await phoneOf(c);
          await remove(phone, c);
          await phone.sync();
          const b = await c.start();
          for (const e of [b, phone, b, phone]) await e.sync();
          for (const e of [b, phone]) {
            const live = (await e.storage.all()).flatMap((r) =>
              r.payload?.type === 'item' && !r.payload.fields.deletedAt
                ? [r.payload.fields.title]
                : [],
            );
            expect(live, `${what}, ${answered}`).toContain('x');
          }
        }
      }
    });

    it('leaves both where a comment of one was deleted, or the old task given to someone', async () => {
      for (const what of ['comment', 'assignee'] as const) {
        const c = await cutOff();
        const on = (await c.tab.storage.all()).find(
          (r) => r.payload?.type === 'comment' && r.payload.fields.item === c.copy,
        )!;
        if (what === 'comment') await deleteComment(c.tab, on.id, new Date().toISOString());
        else await updateItem(c.tab, c.x, { assignee: userId });
        const b = await c.start();
        await b.sync();
        expect(await c.titles(b, c.from), what).toEqual(['kid', 'on x', 'x']);
      }
    });

    it('takes along what another device sent under the same ID, where the copy moved on was never sent (AfgZ1ESQ)', async () => {
      const server = new FakeServer();
      const masterKey = await generateKey();
      /** What happens between a device's pull and its push. */
      const between = new Map<string, () => Promise<unknown>>();
      const device = (name: string) => {
        const plain = server.transport();
        const push: typeof plain.push = async (...args) => {
          const then = between.get(name);
          between.delete(name);
          await then?.();
          return plain.push(...args);
        };
        return SyncEngine.create({
          storage: new MemoryStorage(),
          transport: { ...plain, push },
          userId,
          masterKey,
        });
      };
      const [a, b, c] = [await device('a'), await device('b'), await device('c')];
      const one = await createList(a, { name: 'One', order: 'a0' });
      const two = await createList(a, { name: 'Two', order: 'a1' });
      const three = await createList(a, { name: 'Three', order: 'a2' });
      const parent = await createItem(a, one, { title: 'parent', order: 'a0' });
      for (const e of [a, b, c]) await e.sync();
      // A subtask the move of its task doesn't know of yet.
      await createItem(c, one, { title: 'child', order: 'a0', parent });
      await moveTree(a, parent, two);
      between.set('a', () => c.sync());
      await a.sync();
      const children = async (e: SyncEngine) =>
        (await e.storage.all()).filter(
          (r) => r.payload?.type === 'item' && r.payload.fields.title === 'child',
        );
      // Both take it after its task, under the same ID, and neither has sent it yet.
      for (const [name, e] of [
        ['a', a],
        ['b', b],
      ] as const) {
        between.set(name, () => Promise.reject(new TypeError('offline')));
        await e.sync().catch(() => undefined);
      }
      const [[onA], [onB]] = [await children(a), await children(b)];
      expect(onB?.id).toBe(onA?.id);
      for (const r of [onA, onB]) expect(r).toMatchObject({ spaceId: two, seq: 0 });
      await updateItem(a, onA!.id, { body: 'written there' });
      await moveTree(b, onB!.id, three);
      between.set('b', () => a.sync());
      await b.sync();
      for (const e of [a, b, c, a, b, c]) await e.sync();
      for (const e of [a, b, c]) {
        const found = await children(e);
        expect(found).toHaveLength(1);
        expect(found[0]).toMatchObject({
          spaceId: three,
          payload: { fields: { body: 'written there' } },
        });
      }
    });

    it("takes along another device's change made after the server was restored", async () => {
      const [E1, E2] = ['e1', 'e2'].map((e) => `00000000-0000-4000-8000-0000000000${e}`);
      const c = await cutOff(true, 100);
      c.server.epoch = E1!;
      await c.tab.sync();
      const phone = await phoneOf(c);
      // The restore, whose seqs are lower than those before.
      const records = [...c.server.records].filter(([, r]) => r.space_id !== c.to);
      c.server.records = new Map(records.map(([id, r], i) => [id, { ...r, seq: i + 1 }] as const));
      c.server.seq = records.length;
      c.server.epoch = E2!;
      await c.tab.sync();
      await phone.sync();
      await updateItem(phone, c.x, { title: 'renamed' });
      await phone.sync();
      const b = await c.start();
      for (const e of [b, phone, b]) await e.sync();
      expect(await c.titles(b, c.from)).toEqual([]);
      expect(await c.titles(b, c.to)).toEqual(['kid', 'on x', 'renamed']);
    });

    it('takes along a change made here after its list was left and joined again', async () => {
      const c = await cutOff();
      const rev = (await c.storage.get(c.x))!.rev;
      await updateItem(c.tab, c.x, { title: 'renamed' });
      // Pulled anew it starts over at 0, so the change may get it back to what it was.
      await c.storage.modify([c.x], (r) => ({ ...r!, rev }));
      const b = await c.start();
      await b.sync();
      expect(await c.titles(b, c.from)).toEqual([]);
      expect(await c.titles(b, c.to)).toEqual(['kid', 'on x', 'renamed']);
    });

    it("doesn't take a copy another device made for the one it was closed before writing", async () => {
      // Closed at every write of a move whose copy (a derived ID) came in before.
      let closed = true;
      for (let writes = 0; closed; writes++) {
        const c = await cutOff();
        const y = await createItem(c.tab, c.from, { title: 'y', body: 'one', order: 'a1' });
        await c.tab.sync();
        const phone = await SyncEngine.create({
          storage: new MemoryStorage(),
          transport: c.server.transport(),
          userId,
          masterKey: c.masterKey,
          historyHoldMs: 0,
        });
        await phone.sync();
        await updateItem(c.tab, y, { body: 'one\nmine' });
        const copy = await moveTree(phone, y, c.to, null, undefined, undefined, movedIds(phone));
        // Its copy is here, the end of its old task not yet.
        const there = (await phone.storage.get(copy))!;
        await c.storage.modify([copy], () => there);
        closed = await closedAfter(c.storage, writes, () =>
          moveTree(c.tab, y, c.to, null, undefined, undefined, movedIds(c.tab)),
        );
        const b = await c.start();
        const bodies = (await b.storage.all()).flatMap((r) =>
          r.payload?.type === 'item' ? [r.payload.fields.body] : [],
        );
        expect(bodies, `after ${writes} writes`).toContain('one\nmine');
      }
    });

    it("never purges both sides when a start meets another tab's undo of the move", async () => {
      // The tab's callback fails (it takes the move back) at every point of the start.
      // The start finishes it itself without a server, else its first sync does.
      const points = [1, 25].flatMap((step) => Array.from({ length: 40 }, (_, i) => [step, i]));
      for (const [step, i] of points as [number, number][]) {
        const [synced, after] = [step > 1, step * i];
        const server = new FakeServer();
        const masterKey = await generateKey();
        const storage = new MemoryStorage();
        const start = () =>
          SyncEngine.create({ storage, transport: server.transport(), userId, masterKey });
        const a = await start();
        const from = await createList(a, { name: 'From', order: 'a0' });
        const to = await createList(a, { name: 'To', order: 'a1' });
        const x = await createItem(a, from, { title: 'x', order: 'a0' });
        if (synced) await a.sync();
        let other: Promise<SyncEngine> | undefined;
        const move = moveTree(a, x, to, null, async () => {
          other = start().then(async (e) => {
            if (synced) await e.sync();
            return e;
          });
          for (let i = 0; i < after; i++) await Promise.resolve();
          throw new Error('no');
        });
        await expect(move).rejects.toThrow('no');
        const b = await other!;
        await b.sync();
        const left = ((await contents(b)) as unknown[][]).map((r) => r[2]);
        expect(left, `after ${after}, ${synced}`).toEqual(['x']);
      }
    });
  });

  describe('two devices moving one task to the same list before hearing of each other (BN754RI5)', () => {
    const tick = () => new Promise((r) => setTimeout(r, 5));
    const itemsIn = async (e: SyncEngine, list: string) =>
      (await e.storage.bySpace(list)).flatMap((r) =>
        r.payload?.type === 'item' ? [{ id: r.id, ...r.payload.fields }] : [],
      );
    const commentsIn = async (e: SyncEngine, list: string) =>
      (await e.storage.bySpace(list)).flatMap((r) =>
        r.payload?.type === 'comment' && !r.payload.fields.deletedAt
          ? [{ id: r.id, ...r.payload.fields }]
          : [],
      );
    const settle = async (engines: SyncEngine[]) => {
      for (let i = 0; i < 4; i++) for (const e of engines) await e.sync();
      const views = await Promise.all(
        engines.map(async (e) =>
          (await e.storage.all())
            .filter((r) => r.payload && r.payload.type !== 'log')
            .map((r) => `${r.id} ${canonicalJson(r.payload)}`)
            .sort(),
        ),
      );
      for (const v of views) expect(v).toEqual(views[0]);
      for (const e of engines) expect(await e.storage.dirty()).toEqual([]);
    };

    it('makes one task of the two, with what either has', async () => {
      // Either device may be the first to sync, and either copy the one with the smaller ID.
      for (let run = 0; run < 6; run++) {
        const { engines, from, to } = await devices(3);
        const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
        const x = await createItem(a, from, { title: 'x', body: 'one\ntwo', order: 'a0' });
        const kid = await createItem(a, from, { title: 'kid', order: 'a0', parent: x });
        await createComment(a, x, { body: 'on both', author: userId });
        await settle(engines);

        await tick();
        await updateItem(a, x, { title: 'x, renamed', body: 'zero\none\ntwo' });
        await updateItem(b, x, { priority: 2, body: 'one\ntwo\nthree' });
        await createItem(b, from, { title: "b's kid", order: 'a1', parent: x });
        await createComment(b, x, { body: 'only on b', author: userId });
        await updateItem(b, kid, { title: 'kid, renamed' });
        const copies = [await moveTree(a, x, to), await moveTree(b, x, to)];
        await createComment(a, copies[0]!, { body: "on a's copy", author: userId });
        await tick();
        await updateItem(b, copies[1]!, { start: { date: '2027-01-01', time: null } });
        await settle(run % 2 ? [a, b, c] : [b, a, c]);
        // The one that got to the server first stays.
        const [stays, goes] = run % 2 ? copies : copies.toReversed();

        for (const e of engines) {
          expect(await itemsIn(e, from)).toEqual([]);
          const items = await itemsIn(e, to);
          expect(items.map((i) => i.title).sort()).toEqual([
            "b's kid",
            'kid, renamed',
            'x, renamed',
          ]);
          const one = items.find((i) => i.title === 'x, renamed')!;
          expect(one.id).toBe(stays);
          expect(one).toMatchObject({ priority: 2, start: { date: '2027-01-01', time: null } });
          expect(one.body).toBe('zero\none\ntwo\nthree');
          // Links to the other copy go on working, and a third copy is still told by the last one.
          expect(one.formerIds).toEqual([goes, x]);
          for (const i of items) if (i !== one) expect(i.parent).toBe(one.id);
          const comments = await commentsIn(e, to);
          expect(comments.map((i) => i.body).sort()).toEqual(
            ['on both', "on a's copy", 'only on b'].sort(),
          );
          for (const i of comments) expect(i.item).toBe(one.id);
        }
      }
    });

    describe('what the user does on a task just as a sync hears that it was moved (5bWC3Ssr)', () => {
      const file = { name: 'a.txt', type: 'text/plain', size: 1, key: 'k', addedAt: 'x' };
      /** After each moment of that sync: what's in the list the task was moved to, on every device */
      async function* moments(withFiles: boolean) {
        for (const how of ['comment', 'move'] as const)
          for (let after = 0; after < 80; after++) {
            const { server, engines, from, to, mk } = await devices(2);
            const [b, c] = engines as [SyncEngine, SyncEngine];
            const { hooks, engine: a } = await hooked(server, mk);
            engines.push(a);
            if (withFiles) {
              const files = { copy: async () => {} } as unknown as NonNullable<Transport['files']>;
              for (const e of engines) {
                const net = e as unknown as { transport: Transport };
                net.transport = { ...net.transport, files };
              }
            }
            const line = (text: string, done: string | null) => ({
              t: b.now(),
              fields: { text, done, order: 'a0' },
            });
            const x = await createItem(b, from, { title: 'x', body: 'notes of x', order: 'a0' });
            const kid = await createItem(b, from, {
              title: 'kid',
              body: 'notes of kid',
              order: 'a0',
              parent: x,
            });
            for (const [id, name] of [
              [x, 'x'],
              [kid, 'kid'],
            ] as const) {
              await updateItem(b, id, {
                checklist: { l1: line(`ticked in ${name}`, '2027-01-01T00:00:00.000Z') },
                ...(withFiles
                  ? { attachments: { [`file of ${name}`]: { t: b.now(), fields: file } } }
                  : {}),
              } as never);
              await createComment(b, id, { body: `on ${name}`, author: userId });
            }
            await settle(engines);
            await moveTree(a, x, to);
            // Renamed elsewhere before the move gets there: the server keeps the old one for now.
            hooks.push = async () => {
              await updateItem(c, kid, { title: 'kid, renamed' });
              await c.sync();
              // Its connection goes once the server has answered the purges.
              hooks.push = () => {
                const offline = () => Promise.reject(new TypeError('offline'));
                hooks.push = offline;
                hooks.pull = offline;
                return Promise.resolve();
              };
            };
            await a.sync().catch(() => undefined);
            delete hooks.push;
            delete hooks.pull;
            const sync = b.sync();
            for (let i = 0; i < after; i++) await Promise.resolve();
            const did =
              how === 'comment'
                ? createComment(b, x, { body: 'just now', author: userId })
                : moveTree(b, x, to);
            const failed = await did.then(
              () => false,
              () => true,
            );
            await sync;
            await settle(engines);
            yield { at: `${how} ${after}`, how, failed, engines, from, to };
          }
      }

      it('nothing of it or its subtask is lost', async () => {
        for (const withFiles of [false, true]) {
          const lost: string[] = [];
          const failures: string[] = [];
          for await (const { at, how, failed, engines, from, to } of moments(withFiles)) {
            if (failed) failures.push(at);
            for (const e of engines) {
              const items = (await itemsIn(e, to)).filter((i) => !i.deletedAt);
              const comments = await commentsIn(e, to);
              const has = [
                ...items.flatMap((i) => [
                  i.title,
                  i.body,
                  ...Object.values(i.checklist ?? {}).map((l) => l.fields.done && l.fields.text),
                  ...Object.keys(i.attachments ?? {}),
                ]),
                // One that shows: on a task that's there.
                ...comments.filter((m) => items.some((i) => i.id === m.item)).map((m) => m.body),
              ];
              const wanted = [
                ...[
                  'x',
                  'kid, renamed',
                  'notes of x',
                  'notes of kid',
                  'ticked in x',
                  'ticked in kid',
                ],
                ...['on x', 'on kid', ...(how === 'comment' && !failed ? ['just now'] : [])],
                ...(withFiles ? ['file of x', 'file of kid'] : []),
              ];
              for (const w of wanted) if (!has.includes(w)) lost.push(`${at}: ${w}`);
              for (const i of items)
                if (i.parent && !items.some((o) => o.id === i.parent)) lost.push(`${at}: a parent`);
              if ((await itemsIn(e, from)).length) lost.push(`${at}: still in the old list`);
            }
          }
          expect(failures, `files: ${withFiles}`).toEqual([]);
          expect(lost, `files: ${withFiles}`).toEqual([]);
        }
      });

      it('leaves one of each', async () => {
        const twice: string[] = [];
        for await (const { at, engines, to } of moments(false)) {
          const titles = (await itemsIn(engines[0]!, to)).map((i) => i.title).sort();
          if (titles.length !== 2) twice.push(`${at}: ${titles.join()}`);
        }
        expect(twice).toEqual([]);
      });

      it('a move made before the sync goes out with it, without another round', async () => {
        const { engines, from, to } = await devices(2);
        const [a, b] = engines as [SyncEngine, SyncEngine];
        const x = await createItem(a, from, { title: 'x', order: 'a0' });
        await settle(engines);
        const net = a as unknown as { transport: Transport };
        let pulls = 0;
        const { pull } = net.transport;
        net.transport = {
          ...net.transport,
          pull: (...args) => {
            pulls++;
            return pull(...args);
          },
        };
        await updateItem(a, x, { title: 'y' });
        await a.sync();
        const forAnEdit = pulls;
        await moveTree(a, x, to);
        await a.sync();
        expect(pulls - forAnEdit).toBe(forAnEdit);
        await b.sync();
        expect((await itemsIn(b, to)).map((i) => i.title)).toEqual(['y']);
        expect(await itemsIn(b, from)).toEqual([]);
      });

      it.each([false, true])(
        'leaves one of it too when the move was cut off after the copy was sent (B closed: %s)',
        async (killed) => {
          const { server, engines, from, to, mk } = await devices(1);
          const [b] = engines as [SyncEngine];
          const { hooks, engine: a } = await hooked(server, mk);
          const x = await createItem(b, from, { title: 'x', order: 'a0' });
          await settle([b, a, b]);
          await moveTree(a, x, to);
          // A's copy gets there, and its connection goes before the purge of x.
          hooks.push = () => {
            const offline = () => Promise.reject(new TypeError('offline'));
            hooks.push = () => {
              hooks.push = offline;
              return offline();
            };
            hooks.pull = offline;
            return Promise.resolve();
          };
          await a.sync().catch(() => undefined);
          let mover = b;
          if (killed) {
            // B moves it too while it sends something else, and is closed before its next round.
            await createItem(b, from, { title: 'other', order: 'a1' });
            const net = b as unknown as { transport: Transport };
            const { push } = net.transport;
            net.transport = {
              ...net.transport,
              push: async (req) => {
                net.transport = {
                  ...net.transport,
                  push: () => Promise.reject(new TypeError('closed')),
                  pull: () => Promise.reject(new TypeError('closed')),
                };
                await moveTree(b, x, to);
                return push(req);
              },
            };
            await b.sync().catch(() => undefined);
            mover = await SyncEngine.create({
              storage: b.storage,
              transport: server.transport(),
              userId,
              masterKey: mk,
              historyHoldMs: 0,
            });
          } else {
            await b.sync();
            await moveTree(b, x, to);
          }
          await mover.sync();
          delete hooks.push;
          delete hooks.pull;
          await settle([mover, a]);
          for (const e of [mover, a])
            expect((await itemsIn(e, to)).map((i) => i.title)).toEqual(['x']);
        },
      );

      it('a subtask of a subtask waits with a copy, whatever order they are in', async () => {
        const { server, engines, to } = await devices(1);
        const [a] = engines as [SyncEngine];
        await a.sync();
        const deep = await createItem(a, to, { title: 'deep', order: 'a0' });
        const kid = await createItem(a, to, { title: 'kid', order: 'a0' });
        const x = await createItem(a, to, { title: 'x', order: 'a0' });
        await updateItem(a, deep, { parent: kid });
        await updateItem(a, kid, { parent: x });
        const stuck = [{ copied: [], copies: [x], stay: [], finishing: false }];
        await a.storage.setMeta('cutMoves', JSON.stringify(stuck));
        const first = server.pushes.length;
        await a.sync();
        const sent = server.pushes.slice(first).map((p) => p.records.map((r) => r.id));
        const when = [x, kid, deep].map((id) => sent.findIndex((ids) => ids.includes(id)));
        expect(when[0]).toBeGreaterThanOrEqual(0);
        expect(when).toEqual([when[0], when[0], when[0]]);
      });

      it("a copy goes out all the same when its move isn't through after a few rounds", async () => {
        const { engines, to } = await devices(2);
        const [a, b] = engines as [SyncEngine, SyncEngine];
        await settle(engines);
        const x = await createItem(a, to, { title: 'x', order: 'a0' });
        await createComment(a, x, { body: 'on x', author: userId });
        const stuck = [{ copied: [], copies: [x], stay: [], finishing: false }];
        await a.storage.setMeta('cutMoves', JSON.stringify(stuck));
        await a.sync();
        await b.sync();
        expect((await itemsIn(b, to)).map((i) => i.title)).toEqual(['x']);
        expect((await commentsIn(b, to)).map((m) => m.body)).toEqual(['on x']);
      });
    });
    it('leaves its copy alone when the other one was trashed or deleted for good', async () => {
      for (const forGood of [false, true]) {
        const { engines, from, to } = await devices(3);
        const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
        const x = await createItem(a, from, { title: 'x', order: 'a0' });
        await settle(engines);
        const copy = await moveTree(a, x, to);
        await a.sync();
        await c.sync();
        // By a device that has only this copy.
        const mine = await moveTree(b, x, to);
        await tick();
        await trashTree(c, copy);
        if (forGood) await purgeItems(c, [copy]);
        await c.sync();
        await settle([b, a, c]);
        for (const e of engines) {
          const live = (await itemsIn(e, to)).filter((i) => !i.deletedAt);
          expect(live.map((i) => i.id)).toEqual([mine]);
        }
      }
    });

    it('two copies that both got to the server stay: deleting one leaves the other', async () => {
      const { engines, from, to } = await devices(3);
      const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await settle(engines);
      const copies = [await moveTree(a, x, to), await moveTree(b, x, to)];
      // Neither has heard of the other's when it sends its own.
      let waiting = 2;
      let both = () => {};
      const ready = new Promise<void>((done) => (both = done));
      const own = [a, b].map((e) => (e as unknown as { transport: Transport }).transport);
      for (const [i, e] of [a, b].entries())
        (e as unknown as { transport: Transport }).transport = {
          ...own[i]!,
          push: async (req) => {
            if (!--waiting) both();
            await ready;
            return own[i]!.push(req);
          },
        };
      await Promise.all([a.sync(), b.sync()]);
      await c.sync();
      // The user sees it twice there and deletes one, while the others sync on.
      expect((await itemsIn(c, to)).map((i) => i.id).sort()).toEqual([...copies].sort());
      await purgeItems(c, [copies[0]!]);
      await Promise.all(engines.map((e) => e.sync()));
      await settle(engines);
      for (const e of engines) expect((await itemsIn(e, to)).map((i) => i.id)).toEqual([copies[1]]);
    });

    it('leaves two copies alone that both were on a server restored from a dump', async () => {
      const { server, engines, from, to } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      server.epoch = 'epoch-1';
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await settle(engines);
      const goes = await moveTree(b, x, to);
      // B's copy gets there, but its deletion of the old task doesn't.
      const own = (b as unknown as { transport: Transport }).transport;
      (b as unknown as { transport: Transport }).transport = {
        ...own,
        push: (req) => (req.purges?.length ? Promise.reject(new Error('offline')) : own.push(req)),
      };
      await b.sync().catch(() => {});
      expect((await b.storage.get(goes))!.seq).toBeGreaterThan(0);
      (b as unknown as { transport: Transport }).transport = own;
      // The dump is from before that; A, which never heard of it, moves the task too.
      for (const [key, r] of server.records) if (r.id === goes) server.records.delete(key);
      server.epoch = 'epoch-2';
      const stays = await moveTree(a, x, to);
      await a.sync();
      await settle([b, a]);
      for (const e of engines)
        expect((await itemsIn(e, to)).map((i) => i.id).sort()).toEqual([goes, stays].sort());
    });

    it('has a subtask once that follows its task to a list another device is just moving it to', async () => {
      const { engines, from, to } = await devices(3);
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await settle(engines);
      const moved = await moveTree(a, x, to);
      // B, which hasn't heard of that, adds a subtask and moves it there by itself.
      const kid = await createItem(b, from, { title: 'kid', order: 'a0', parent: x });
      await b.sync();
      await moveTree(b, kid, to);
      // Its copy gets there, but its deletion of the old one doesn't yet.
      const own = (b as unknown as { transport: Transport }).transport;
      (b as unknown as { transport: Transport }).transport = {
        ...own,
        push: (req) => (req.purges?.length ? Promise.reject(new Error('offline')) : own.push(req)),
      };
      await b.sync().catch(() => {});
      await a.sync();
      (b as unknown as { transport: Transport }).transport = own;
      await settle(engines);
      for (const e of engines) {
        expect(await itemsIn(e, from)).toEqual([]);
        const items = await itemsIn(e, to);
        expect(items.map((i) => i.title).sort()).toEqual(['kid', 'x']);
        expect(items.find((i) => i.title === 'x')!.id).toBe(moved);
      }
    });

    it('loses nothing of the copy that went when the other one is changed or moved on meanwhile', async () => {
      const { server, engines, from, to } = await devices(3);
      const [joins, moves, edits] = engines as [SyncEngine, SyncEngine, SyncEngine];
      const last = await createList(joins, { name: 'Last', order: 'a2' });
      const x = await createItem(joins, from, { title: 'x', body: 'one', order: 'a0' });
      await settle(engines);
      const goes = await moveTree(joins, x, to);
      await tick();
      await updateItem(joins, goes, { priority: 2 });
      const stays = await moveTree(moves, x, to);
      await moves.sync();
      await edits.sync();
      let joined: boolean | undefined;
      (joins as unknown as { transport: Transport }).transport = server.transport({
        beforePush: async () => {
          if (joined !== undefined) return;
          // Between the join and its push.
          joined = !(await joins.storage.get(goes));
          // A comment started on the copy that went, whose files took a while to upload.
          const t = joins.now();
          const keyId = (await joins.currentKeyId(to))!;
          await joins.write({ spaceId: to, id: crypto.randomUUID(), keyId }, () => ({
            type: 'comment',
            schema: PAYLOAD_SCHEMA,
            t,
            fields: {
              item: goes,
              body: 'late',
              author: userId,
              createdAt: new Date().toISOString(),
            },
          }));
          await tick();
          await updateItem(edits, stays, { body: 'one\ntwo' });
          await edits.sync();
          await moves.sync();
          await moveTree(moves, stays, last);
          await moves.sync();
        },
      });
      await joins.sync();
      expect(joined).toBe(true);
      await settle(engines);
      for (const e of engines) {
        expect(await itemsIn(e, to)).toEqual([]);
        const items = await itemsIn(e, last);
        expect(items).toMatchObject([{ body: 'one\ntwo', priority: 2 }]);
        expect(await commentsIn(e, last)).toMatchObject([{ body: 'late', item: items[0]!.id }]);
      }
    });

    it('keeps what the copy that went had when the other one is deleted for good meanwhile', async () => {
      const { server, engines, from, to } = await devices();
      const [joins, deletes] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(joins, from, { title: 'x', order: 'a0' });
      await settle(engines);
      const goes = await moveTree(joins, x, to);
      await tick();
      await updateItem(joins, goes, { body: 'only here' });
      const stays = await moveTree(deletes, x, to);
      await deletes.sync();
      let joined: boolean | undefined;
      (joins as unknown as { transport: Transport }).transport = server.transport({
        beforePush: async () => {
          if (joined !== undefined) return;
          joined = !(await joins.storage.get(goes));
          await purgeItems(deletes, [stays]);
          await deletes.sync();
        },
      });
      await joins.sync();
      expect(joined).toBe(true);
      await settle(engines);
      const drafts = (await joins.rescued()).map((r) => canonicalJson(r.payload));
      expect(drafts.some((d) => d.includes('only here'))).toBe(true);
    });

    it('keeps what is changed in the copy that goes while it is joined, files too', async () => {
      const { server, engines, from, to } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const copied: unknown[] = [];
      const files = {
        copy: async (f: unknown, t: unknown) => void copied.push([f, t]),
      } as unknown as NonNullable<Transport['files']>;
      for (const e of engines)
        (e as unknown as { transport: Transport }).transport = { ...server.transport(), files };
      const x = await createItem(a, from, { title: 'x', body: 'one', order: 'a0' });
      await settle(engines);
      const stays = await moveTree(a, x, to);
      await a.sync();
      const goes = await moveTree(b, x, to);
      const all = b.storage.all.bind(b.storage);
      let changed = false;
      b.storage.all = async () => {
        const records = await all();
        // Read for the join: it has the other device's copy.
        if (!changed && [stays, goes].every((id) => records.some((r) => r.id === id))) {
          changed = true;
          const fields = { name: 'a.txt', type: 'text/plain', size: 1, key: 'k', addedAt: 'x' };
          await tick();
          await updateItem(b, goes, {
            body: 'one\ntwo',
            attachments: { f1: { t: b.now(), fields } } as never,
          });
        }
        return records;
      };
      await b.sync();
      expect(changed).toBe(true);
      await settle(engines);
      for (const e of engines) {
        const items = await itemsIn(e, to);
        expect(items.map((i) => [i.id, i.body])).toEqual([[stays, 'one\ntwo']]);
        // A file of its own: the server deletes that of a task it doesn't have.
        const [file, ...more] = Object.keys(items[0]!.attachments ?? {});
        expect(more).toEqual([]);
        expect(file).not.toBe('f1');
        expect(copied).toEqual([
          [
            { space: to, id: 'f1' },
            { space: to, item: stays, id: file },
          ],
        ]);
      }
    });

    it('deletes the old task only once what its copy was joined into is on the server', async () => {
      const { server, engines, from, to } = await devices(3);
      const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'x', body: 'one', order: 'a0' });
      await settle(engines);
      await tick();
      await updateItem(c, x, { body: 'one\ntwo' });
      await c.sync();
      await a.sync();
      const goes = await moveTree(a, x, to);
      // B moves it without c's edit, and its deletion of the old task doesn't get there.
      const stays = await moveTree(b, x, to);
      const inner = server.transport();
      (b as unknown as { transport: Transport }).transport = {
        ...inner,
        push: (req) =>
          req.purges?.length ? Promise.reject(new Error('offline')) : inner.push(req),
      };
      await b.sync().catch(() => {});
      // A joins its copy, but can't send what that took over.
      (a as unknown as { transport: Transport }).transport = {
        ...inner,
        push: (req) =>
          req.records.some((r) => r.id === stays)
            ? Promise.reject(new Error('offline'))
            : inner.push(req),
      };
      await a.sync().catch(() => {});
      expect(await a.storage.get(goes)).toBeFalsy();
      expect([...server.records.values()].find((r) => r.id === x)?.ciphertext).toBeTruthy();
      for (const e of [a, b]) (e as unknown as { transport: Transport }).transport = inner;
      await settle(engines);
      for (const e of engines)
        expect((await itemsIn(e, to)).map((i) => i.body)).toEqual(['one\ntwo']);
    });

    // The storage as another tab sees it, whose first look at what moves left behind fails: it
    // sends the copies as they are (5bWC3Ssr), before they could be joined.
    const withoutALook = (storage: MemoryStorage) => {
      let failed = false;
      return {
        storage: new Proxy(storage, {
          get(target, name) {
            if (name === 'all' && !failed)
              return () => {
                failed = true;
                return Promise.reject(new Error('disk full'));
              };
            const value = Reflect.get(target, name) as unknown;
            return typeof value === 'function' ? (value.bind(target) as unknown) : value;
          },
        }),
        failed: () => failed,
      };
    };

    it('has the copy that went back when another tab had just sent it', async () => {
      const server = new FakeServer();
      const masterKey = await generateKey();
      const device = (storage: MemoryStorage) =>
        SyncEngine.create({
          storage,
          transport: server.transport(),
          userId,
          masterKey,
          historyHoldMs: 0,
        });
      const storage = new MemoryStorage();
      const a = await device(storage);
      const from = await createList(a, { name: 'From', order: 'a0' });
      const to = await createList(a, { name: 'To', order: 'a1' });
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      const b = await device(new MemoryStorage());
      await settle([a, b]);
      const other = withoutALook(storage);
      const tab = await device(other.storage);
      const goes = await moveTree(a, x, to);
      const stays = await moveTree(b, x, to);
      await b.sync();
      const remove = storage.removeUnchanged.bind(storage);
      let sent = false;
      storage.removeUnchanged = async (revs) => {
        if (!sent && revs.has(goes)) {
          sent = true;
          // The second one pulls past what the first one sent.
          await tab.sync();
          await tab.sync();
          expect((await tab.cursors())[to]).toBeGreaterThanOrEqual((await storage.get(goes))!.seq);
        }
        return remove(revs);
      };
      await a.sync();
      expect(sent && other.failed()).toBe(true);
      expect([...server.records.values()].some((r) => r.id === goes)).toBe(true);
      await settle([a, b]);
      for (const e of [a, b])
        expect((await itemsIn(e, to)).map((i) => i.id).sort()).toEqual([goes, stays].sort());
    });

    it('has it too in a list that was never synced before', async () => {
      const server = new FakeServer();
      const masterKey = await generateKey();
      const device = (storage: MemoryStorage) =>
        SyncEngine.create({
          storage,
          transport: server.transport(),
          userId,
          masterKey,
          historyHoldMs: 0,
        });
      const storage = new MemoryStorage();
      const a = await device(storage);
      const from = await createList(a, { name: 'From', order: 'a0' });
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      const b = await device(new MemoryStorage());
      await settle([a, b]);
      const other = withoutALook(storage);
      const tab = await device(other.storage);
      const to = await createList(a, { name: 'To', order: 'a1' });
      const copies = await Promise.all([moveTree(a, x, to), moveTree(a, x, to)]);
      expect(new Set(copies).size).toBe(2);
      const remove = storage.removeUnchanged.bind(storage);
      let sent = false;
      storage.removeUnchanged = async (revs) => {
        if (!sent && copies.some((id) => revs.has(id))) {
          sent = true;
          await tab.sync();
          await tab.sync();
        }
        return remove(revs);
      };
      await a.sync();
      expect(sent && other.failed()).toBe(true);
      await settle([a, b]);
      for (const e of [a, b])
        expect((await itemsIn(e, to)).map((i) => i.id).sort()).toEqual([...copies].sort());
    });

    it.each(['another device moved it too', 'moved twice here, to a new list'] as const)(
      'is there once when two tabs join its copies at the same time: %s (5bWC3Ssr)',
      async (how) => {
        const server = new FakeServer();
        const masterKey = await generateKey();
        const device = (storage: MemoryStorage) =>
          SyncEngine.create({
            storage,
            transport: server.transport(),
            userId,
            masterKey,
            historyHoldMs: 0,
          });
        const storage = new MemoryStorage();
        const a = await device(storage);
        const from = await createList(a, { name: 'From', order: 'a0' });
        const x = await createItem(a, from, { title: 'x', body: 'notes of x', order: 'a0' });
        await createComment(a, x, { body: 'on x', author: userId });
        const b = await device(new MemoryStorage());
        const elsewhere = how === 'another device moved it too';
        const before = elsewhere ? await createList(a, { name: 'To', order: 'a1' }) : undefined;
        await settle([a, b]);
        const tab = await device(storage);
        const to = before ?? (await createList(a, { name: 'To', order: 'a1' }));
        const copies = elsewhere
          ? [await moveTree(a, x, to), await moveTree(b, x, to)]
          : await Promise.all([moveTree(a, x, to), moveTree(a, x, to)]);
        expect(new Set(copies).size).toBe(2);
        if (elsewhere) await b.sync();
        const remove = storage.removeUnchanged.bind(storage);
        let dropping = 0;
        storage.removeUnchanged = async (revs) => {
          if (copies.some((id) => revs.has(id)) && !dropping++) {
            // The other tab looks at them too, and drops one itself.
            await tab.sync();
            await tab.sync();
          }
          return remove(revs);
        };
        await a.sync();
        expect(dropping).toBeGreaterThan(1);
        await settle([a, b, tab]);
        const shown = await Promise.all(
          [a, b].map(async (e) => ({
            tasks: (await itemsIn(e, to)).map((i) => [i.id, i.title, i.body]),
            comments: (await commentsIn(e, to)).map((m) => [m.item, m.body]),
            left: (await itemsIn(e, from)).length,
          })),
        );
        const id = shown[0]!.tasks[0]![0];
        expect(copies).toContain(id);
        const once = { tasks: [[id, 'x', 'notes of x']], comments: [[id, 'on x']], left: 0 };
        expect(shown).toEqual([once, once]);
      },
    );

    it('never sends the copy that went, nor a deletion of it', async () => {
      const { server, engines, from, to } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      const said = await createComment(a, x, { body: 'said', author: userId });
      await settle(engines);
      await moveTree(a, x, to);
      await a.sync();
      await moveTree(b, x, to);
      // Another device may have made a record under the same ID (`MovedIds`): not ours to delete.
      const went = (await b.storage.bySpace(to)).filter((r) => r.payload?.type !== 'log');
      const ids = went.filter((r) => !r.seq).map((r) => r.id);
      expect(ids.length).toBeGreaterThan(1);
      const pushes = server.pushes.length;
      await settle(engines);
      const sent = server.pushes.slice(pushes);
      for (const id of ids) {
        expect(sent.some((p) => p.records.some((r) => r.id === id))).toBe(false);
        expect(sent.some((p) => p.purges?.some((r) => r.id === id))).toBe(false);
        expect(await b.storage.get(id)).toBeFalsy();
      }
      expect((await commentsIn(b, to)).map((c) => c.body)).toEqual(['said']);
      expect(await b.storage.get(said)).toBeFalsy();
    });

    it('makes one of two copies this device made at once itself', async () => {
      const { engines, from, to } = await devices();
      const a = engines[0]!;
      const x = await createItem(a, from, { title: 'x', body: 'one', order: 'a0' });
      await createComment(a, x, { body: 'said', author: userId });
      await settle(engines);
      // As when the user moves a task while a sync has it follow its parent.
      const copies = await Promise.all([moveTree(a, x, to), moveTree(a, x, to)]);
      expect(new Set(copies).size).toBe(2);
      expect(await itemsIn(a, to)).toHaveLength(2);
      await settle(engines);
      for (const e of engines) {
        expect((await itemsIn(e, to)).map((i) => [i.id, i.body])).toEqual([
          [[...copies].sort()[0], 'one'],
        ]);
        expect((await commentsIn(e, to)).map((c) => c.body)).toEqual(['said']);
      }
    });

    it('takes along what a third device changes in the copy that went', async () => {
      for (let run = 0; run < 6; run++) {
        const { engines, from, to } = await devices(3);
        const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
        const x = await createItem(a, from, { title: 'x', body: 'one', order: 'a0' });
        const said = await createComment(a, x, { body: 'said', author: userId });
        await settle(engines);
        const copies = [await moveTree(a, x, to), await moveTree(b, x, to)];
        // The third device has the first one's copy when the second joins the two.
        await a.sync();
        await c.sync();
        const [seen] = await itemsIn(c, to);
        expect(copies).toContain(seen!.id);
        await tick();
        await updateItem(c, seen!.id, { title: 'by c', body: 'one\nby c' });
        const [comment] = await commentsIn(c, to);
        expect(comment!.id).not.toBe(said);
        await editComment(c, comment!.id, 'said, edited');
        await createComment(c, seen!.id, { body: 'c says', author: userId });
        await b.sync();
        await settle([c, a, b]);
        for (const e of engines) {
          const items = await itemsIn(e, to);
          expect(items.map((i) => [i.title, i.body])).toEqual([['by c', 'one\nby c']]);
          const comments = await commentsIn(e, to);
          expect(comments.map((i) => i.body).sort()).toEqual(['c says', 'said, edited']);
          for (const i of comments) expect(i.item).toBe(items[0]!.id);
        }
      }
    });

    it('three devices: one task, and every ID it had finds it', async () => {
      for (let run = 0; run < 10; run++) {
        const { server, engines, from, to } = await devices(3);
        const x = await createItem(engines[0]!, from, { title: 'x', order: 'a0' });
        // They can also only look at some other list.
        const theirs = await createList(engines[0]!, { name: 'Theirs', order: 'a2' });
        await engines[0]!.sync();
        server.roles.set(theirs, 'viewer');
        await settle(engines);
        const copies: string[] = [];
        for (const e of engines) copies.push(await moveTree(e, x, to));
        // One after the other, or two joining theirs into the first one at once.
        await engines[0]!.sync();
        if (run % 2) await Promise.all(engines.slice(1).map((e) => e.sync()));
        await settle(engines);
        const items = await itemsIn(engines[0]!, to);
        expect(items).toHaveLength(1);
        expect([items[0]!.id, ...items[0]!.formerIds!].sort()).toEqual([...copies, x].sort());
        expect(items[0]!.formerIds!.at(-1)).toBe(x);
      }
    });

    it('leaves copies in different lists, one in the trash and one moved on', async () => {
      const { engines, from, to } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const other = await createList(a, { name: 'Other', order: 'a2' });
      const [apart, trashed, on] = [
        await createItem(a, from, { title: 'apart', order: 'a0' }),
        await createItem(a, from, { title: 'trashed', order: 'a1' }),
        await createItem(a, from, { title: 'on', order: 'a2' }),
      ];
      await settle(engines);
      await moveTree(a, apart!, to);
      await moveTree(b, apart!, other);
      await deleteItem(a, await moveTree(a, trashed!, to));
      await moveTree(b, trashed!, to);
      await moveTree(a, await moveTree(a, on!, other), to);
      await moveTree(b, on!, to);
      await settle(engines);
      for (const e of engines) {
        const inTo = await itemsIn(e, to);
        expect(inTo.map((i) => [i.title, !!i.deletedAt]).sort()).toEqual([
          ['apart', false],
          ['on', false],
          ['on', false],
          ['trashed', false],
          ['trashed', true],
        ]);
        expect((await itemsIn(e, other)).map((i) => i.title)).toEqual(['apart']);
      }
    });

    it('nesting one copy under the other makes no loop', async () => {
      for (let run = 0; run < 6; run++) {
        const { engines, from, to } = await devices();
        const [a, b] = engines as [SyncEngine, SyncEngine];
        const x = await createItem(a, from, { title: 'x', order: 'a0' });
        const kid = await createItem(a, from, { title: 'kid', order: 'a0', parent: x });
        await settle(engines);
        await moveTree(a, x, to);
        await moveTree(b, x, to);
        const [top] = (await itemsIn(b, to)).filter((i) => i.title === 'x');
        const [under] = (await itemsIn(b, to)).filter((i) => i.title === 'kid');
        expect(kid).not.toBe(under!.id);
        // On b, the subtask becomes the parent.
        await updateItem(b, under!.id, { parent: null });
        await updateItem(b, top!.id, { parent: under!.id });
        await settle(engines);
        for (const e of engines) {
          const items = await itemsIn(e, to);
          expect(items.map((i) => i.title).sort()).toEqual(['kid', 'x']);
          const byId = new Map(items.map((i) => [i.id, i.parent ?? null]));
          for (const i of items) {
            let up: string | null | undefined = i.parent;
            for (let n = 0; up; n++) {
              expect(n, 'a loop').toBeLessThan(3);
              up = byId.get(up);
            }
          }
        }
      }
    });

    it('two copies with files both stay', async () => {
      const { server, engines, from, to } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const files = { copy: async () => {} } as unknown as NonNullable<Transport['files']>;
      for (const e of engines)
        (e as unknown as { transport: Transport }).transport = { ...server.transport(), files };
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      const fields = { name: 'a.txt', type: 'text/plain', size: 1, key: 'k', addedAt: 'x' };
      await updateItem(a, x, { attachments: { f1: { t: a.now(), fields } } as never });
      await settle(engines);
      await moveTree(a, x, to);
      await moveTree(b, x, to);
      await settle(engines);
      const items = await itemsIn(a, to);
      expect(items).toHaveLength(2);
      for (const i of items) expect(Object.keys(i.attachments ?? {})).toEqual(['f1']);
    });
  });

  it('a move whose write fails halfway leaves the task where it was', async () => {
    class Failing extends MemoryStorage {
      /** The write from now on that fails: 1 for the next */
      fail = 0;
      override async modify(...args: Parameters<MemoryStorage['modify']>) {
        if (this.fail && !--this.fail) throw new Error('disk full');
        return super.modify(...args);
      }
    }
    for (const fail of [1, 2]) {
      const storage = new Failing();
      const a = await SyncEngine.create({
        storage,
        transport: new FakeServer().transport(),
        userId,
        masterKey: await generateKey(),
      });
      const from = await createList(a, { name: 'From', order: 'a0' });
      const to = await createList(a, { name: 'To', order: 'a1' });
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await createComment(a, x, { body: 'on x', author: userId });
      await createItem(a, from, { title: 'kid', order: 'a0', parent: x });
      await a.sync();
      const before = await contents(a);
      storage.fail = fail;
      await expect(moveTree(a, x, to, null, noted(a))).rejects.toThrow('disk full');
      expect(storage.fail).toBe(0);
      expect(await contents(a), `write ${fail}`).toEqual(before);
    }
  });

  it('brings comments and subtasks added meanwhile over, and edits of moved comments', async () => {
    const { engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    const old = await createComment(a, x, { body: 'first', author: userId });
    await a.sync();
    await b.sync();
    // B, offline: a comment, a subtask with a subtask and a comment of its own, an edit.
    await createComment(b, x, { body: 'from B', author: userId });
    const kid = await createItem(b, from, { title: 'kid', order: 'a0', parent: x });
    await createItem(b, from, { title: 'grandkid', order: 'a0', parent: kid });
    await createComment(b, kid, { body: 'on the kid', author: userId });
    await editComment(b, old, 'first, edited');
    const copy = await moveTree(a, x, to);
    await a.sync();
    await b.sync();
    await a.sync();
    const there = await contents(a);
    expect(await contents(b)).toEqual(there);
    const kidCopy = (await a.storage.bySpace(to)).find(
      (r) => r.payload?.type === 'item' && r.payload.fields.title === 'kid',
    )!.id;
    expect(there).toEqual(
      [
        ['comment', to, 'first, edited', copy],
        ['comment', to, 'from B', copy],
        ['comment', to, 'on the kid', kidCopy],
        ['item', to, 'grandkid', kidCopy],
        ['item', to, 'kid', copy],
        ['item', to, 'x', null],
      ].sort((p, q) => canonicalJson(p).localeCompare(canonicalJson(q))),
    );
    for (const e of [a, b]) expect(await e.rescued()).toEqual([]);
  });

  it('what is added to a task moved to two lists at once stays in its own list where one of them is (AfgZ1ESQ)', async () => {
    const { engines, from, to } = await devices(3);
    const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
    const other = await createList(a, { name: 'Other', order: 'a2' });
    const made: string[] = [];
    for (let i = 0; i < 24; i++)
      made.push(await createItem(a, from, { title: 'x', body: '', order: `a${i}` }));
    for (const e of engines) await e.sync();
    // At the same time: A moves it to another list, B away and back. Of the first pair where
    // the copy elsewhere has the smaller ID, which is the one everything else goes to.
    let pair: { x: string; away: string; back: string } | undefined;
    for (const x of made) {
      const away = await moveTree(a, x, to);
      const back = await moveTree(b, await moveTree(b, x, other), from);
      if (away < back) {
        pair = { x, away, back };
        break;
      }
    }
    const { x, away, back } = pair!;
    // C, offline, writes to it where it was.
    await createComment(c, x, { body: 'from C', author: userId });
    await createItem(c, from, { title: 'kid', order: 'a0', parent: x });
    await updateItem(c, x, { body: 'written by C' });
    for (let i = 0; i < 3; i++) for (const e of engines) await e.sync();
    for (const e of engines) {
      const all = await e.storage.all();
      const under = (id: string) =>
        all.flatMap((r) => {
          const p = r.payload;
          if (p?.type === 'comment' && p.fields.item === id) return [[p.fields.body, r.spaceId]];
          if (p?.type === 'item' && p.fields.parent === id) return [[p.fields.title, r.spaceId]];
          return [];
        });
      const body = (id: string) => {
        const p = all.find((r) => r.id === id)?.payload;
        return p?.type === 'item' && p.fields.body;
      };
      expect(under(back).sort()).toEqual([
        ['from C', from],
        ['kid', from],
      ]);
      expect(under(away)).toEqual([]);
      expect([body(back), body(away)]).toEqual(['written by C', undefined]);
      expect(await e.rescued()).toEqual([]);
    }
  });

  it('an edit of a comment on a task moved to two lists at once stays in its own list (AfgZ1ESQ)', async () => {
    const { engines, from, to } = await devices(3);
    const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
    const other = await createList(a, { name: 'Other', order: 'a2' });
    const made: { x: string; comment: string }[] = [];
    for (let i = 0; i < 24; i++) {
      const x = await createItem(a, from, { title: 'x', order: `a${i}` });
      made.push({ x, comment: await createComment(a, x, { body: 'before', author: userId }) });
    }
    for (const e of engines) await e.sync();
    // As above: the first pair where the copy elsewhere has the smaller ID.
    let pair: { comment: string; away: string; back: string } | undefined;
    for (const { x, comment } of made) {
      const away = await moveTree(a, x, to);
      const back = await moveTree(b, await moveTree(b, x, other), from);
      if (away < back) {
        pair = { comment, away, back };
        break;
      }
    }
    const { comment, away, back } = pair!;
    // C, offline, edits the comment where it was.
    await editComment(c, comment, 'edited by C');
    for (let i = 0; i < 3; i++) for (const e of engines) await e.sync();
    for (const e of engines) {
      const on = (await contents(e)).filter((r) => r[0] === 'comment');
      expect(on.filter((r) => r[3] === back)).toEqual([['comment', from, 'edited by C', back]]);
      expect(on.filter((r) => r[3] === away)).toEqual([['comment', to, 'before', away]]);
      expect(await e.rescued()).toEqual([]);
    }
  });

  it.each([
    'before the move',
    "while the move's purge is on its way",
    'before two moves',
    'before a move and a cut-off one',
  ])(
    "what others changed %s goes to where the task was moved, not to a cut-off move's copy (AfgZ1ESQ)",
    async (when) => {
      const { server, engines, from, to } = await devices(2);
      const [first, b] = engines as [SyncEngine, SyncEngine];
      let beforePurge: (() => Promise<void>) | undefined;
      const net = server.transport();
      const a = await SyncEngine.create({
        storage: first.storage,
        transport: {
          ...net,
          push: async (req) => {
            const run = req.purges?.length ? beforePurge : undefined;
            if (run) beforePurge = undefined;
            await run?.();
            return net.push(req);
          },
        },
        userId,
        masterKey: (first as unknown as { masterKey: Uint8Array }).masterKey,
        historyHoldMs: 0,
      });
      const other = await createList(a, { name: 'Other', order: 'a2' });
      const made: { x: string; comment: string }[] = [];
      for (let i = 0; i < 24; i++) {
        const x = await createItem(a, from, { title: 'x', order: `a${i}` });
        made.push({ x, comment: await createComment(a, x, { body: 'before', author: userId }) });
      }
      for (const e of [a, b]) await e.sync();
      // B ticks them and edits the comments; A doesn't know.
      const done = '2026-12-01T10:00:00.000Z';
      const changes = async () => {
        for (const { x, comment } of made) {
          await updateItem(b, x, { completedAt: done });
          await editComment(b, comment, 'edited by B');
        }
        await b.sync();
      };
      const onItsWay = when === "while the move's purge is on its way";
      if (!onItsWay) await changes();
      // A's move is cut off once the copy is there, and it moves the task again, which gets
      // through. The first pair where the copy left behind has the smaller ID.
      let pair: { left: string; moved: string } | undefined;
      const cutOff = (item: string) =>
        new Promise<string>((resolve) => {
          void moveTree(a, item, to, null, (was, id) => {
            if (was === item) resolve(id);
            return new Promise(() => {});
          });
        });
      for (const { x } of made) {
        // Or the move that got through comes first, and moving its copy on is what's cut off.
        const last = when === 'before a move and a cut-off one';
        let left = last ? '' : await cutOff(x);
        let moved = await moveTree(a, x, other);
        if (last) left = await cutOff(moved);
        if (when === 'before two moves')
          moved = await moveTree(a, moved, await createList(a, { name: 'Third', order: 'a3' }));
        if (left < moved) {
          pair = { left, moved };
          break;
        }
      }
      const { moved } = pair!;
      if (onItsWay) beforePurge = changes;
      // The list with the copy left behind goes for good, and that copy with it.
      await a.sync();
      expect(beforePurge).toBeUndefined();
      await a.deleteSpace(to);
      for (let i = 0; i < 3; i++) for (const e of [a, b]) await e.sync();
      for (const e of [a, b]) {
        expect((await fieldsOf(e, moved)).completedAt).toBe(done);
        const on = (await contents(e)).filter((r) => r[0] === 'comment' && r[3] === moved);
        expect(on.map((r) => r[2])).toEqual(['edited by B']);
        expect(await e.rescued()).toEqual([]);
      }
    },
  );

  it('keeps apart two comments written in the same millisecond', async () => {
    const { engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    // As an import or an agent writes them: one author, one time.
    const createdAt = '2026-12-01T09:00:00.000Z';
    const ids = new Map<string, string>();
    for (const body of ['one', 'two', 'three'])
      ids.set(body, await createComment(a, x, { body, author: userId, createdAt }));
    await a.sync();
    await b.sync();
    // B, offline, edits each of them and adds another of that time; A moves the task meanwhile.
    for (const [body, id] of ids) await editComment(b, id, `${body}, edited`);
    await createComment(b, x, { body: 'four', author: userId, createdAt });
    const copy = await moveTree(a, x, to);
    await a.sync();
    await b.sync();
    await a.sync();
    for (const e of [a, b]) {
      const comments = (await contents(e)).filter((r) => (r as unknown[])[0] === 'comment');
      expect(comments).toEqual(
        ['four', 'one, edited', 'three, edited', 'two, edited'].map((x) => [
          'comment',
          to,
          x,
          copy,
        ]),
      );
      expect(await e.rescued()).toEqual([]);
    }
  });

  it("brings an edit of a comment along that reached the server before another device's move", async () => {
    const { engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await createComment(a, x, { body: 'other', author: userId });
    const edited = await createComment(a, x, { body: 'first', author: userId });
    const deleted = await createComment(a, x, { body: 'deleted', author: userId });
    await a.sync();
    await b.sync();
    await editComment(b, edited, 'first, edited');
    await deleteComment(b, deleted, new Date().toISOString());
    await b.sync();
    // A hasn't heard of it yet.
    const copy = await moveTree(a, x, to);
    for (const e of [a, b, a, b]) await e.sync();
    for (const e of [a, b]) {
      const comments = (await e.storage.bySpace(to)).flatMap((r) =>
        r.payload?.type === 'comment' ? [r.payload.fields] : [],
      );
      expect(comments.map((c) => [c.item === copy, c.body, !!c.deletedAt]).sort()).toEqual([
        [true, 'deleted', true],
        [true, 'first, edited', false],
        [true, 'other', false],
      ]);
      expect(await e.rescued()).toEqual([]);
    }
  });

  it('keeps a line added to a description two devices brought over to a moved task (PRGjCC2M)', async () => {
    const ahead = [60_000, 0];
    const { server, engines, from, to } = await devices(2, ahead);
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await a.sync();
    await b.sync();
    const copy = await moveTree(b, x, to);
    await updateItem(a, x, { body: 'one' });
    let atPush = () => {};
    const aAtPush = new Promise<void>((done) => (atPush = done));
    let release = () => {};
    const bDone = new Promise<void>((done) => (release = done));
    let first = true;
    let syncing: Promise<unknown> | undefined;
    (b as unknown as { transport: Transport }).transport = server.transport({
      beforePush: async () => {
        // A's description reaches the server just before B's move, its new title doesn't.
        if (first) {
          first = false;
          await a.sync();
          await updateItem(a, x, { title: 'y' });
        }
        if (syncing || (await fieldsOf(b, copy)).body !== 'one') return;
        // B is about to push what it brought over to the copy: A brings it over too, a minute
        // later by its clock, and pushes that after B's.
        ahead[0] = 120_000;
        (a as unknown as { transport: Transport }).transport = server.transport({
          beforePush: () => (atPush(), bDone),
        });
        syncing = a.sync();
        await aAtPush;
      },
    });
    await b.sync();
    release();
    await syncing;
    expect(syncing).toBeDefined();
    expect((await fieldsOf(a, copy)).body).toBe('one');
    expect((await fieldsOf(b, copy)).body).toBe('one');
    // A's clock is ahead: B's next line has an older time than when A brought the first one over.
    await updateItem(b, copy, { body: 'one\ntwo' });
    await updateItem(a, copy, { priority: 1 });
    for (const e of [a, b, a, b]) await e.sync();
    for (const e of [a, b])
      expect(await fieldsOf(e, copy)).toMatchObject({
        title: 'y',
        body: 'one\ntwo',
        priority: 1,
      });
  });

  it('a copy that is there already merges as before when a move makes it too (AfgZ1ESQ)', async () => {
    const { server, engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await a.sync();
    await b.sync();
    // B adds a subtask before it hears of A's move: both devices bring it over, under one ID.
    const kid = await createItem(b, from, {
      title: 'kid',
      body: 'one\ntwo',
      order: 'a0',
      parent: x,
    });
    const net = server.transport();
    let moved = '';
    (b as unknown as { transport: Transport }).transport = server.transport({
      beforePush: async () => {
        if (moved) return;
        moved = 'on its way';
        moved = await moveTree(a, x, to);
        await a.sync();
      },
    });
    await b.sync();
    (b as unknown as { transport: Transport }).transport = net;
    const copy = await movedRecordId(kid, moved);
    // On A the copy is there just before, with notes of its own.
    const modify = a.storage.modify.bind(a.storage);
    let stored = false;
    a.storage.modify = async (...args: Parameters<MemoryStorage['modify']>) => {
      if (!stored && args[0].includes(copy)) {
        const made = await args[1](undefined, copy);
        if (made?.payload) {
          stored = true;
          const at = a.hlc.now();
          const { fields, ts, ...rest } = made.payload as ItemPayload;
          const payload = {
            ...rest,
            fields: { ...fields, body: 'one' },
            ts: { ...ts, body: at },
          } as ItemPayload;
          await modify([copy], () => ({ ...made, payload, synced: null }));
        }
      }
      return modify(...args);
    };
    (a as unknown as { transport: Transport }).transport = {
      ...net,
      push: () => Promise.reject(new Error('offline')),
    };
    await expect(a.sync()).rejects.toThrow('offline');
    expect(stored).toBe(true);
    expect((await fieldsOf(a, copy)).body).toBe('one');
    (a as unknown as { transport: Transport }).transport = net;
    await b.sync();
    await new Promise((r) => setTimeout(r, 5));
    await updateItem(b, copy, { body: 'one\ntwo\nthree' });
    await b.sync();
    for (const e of [a, b]) await e.sync();
    for (const e of [a, b]) expect((await fieldsOf(e, copy)).body).toBe('one\ntwo\nthree');
  });

  it('brings a line written before a move there and back once, though it also comes by the copy between (2YpxOSV5)', async () => {
    const { server, engines, from, to } = await devices(3);
    const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    for (const e of engines) await e.sync();
    await updateItem(b, x, { body: 'one' });
    const there = await moveTree(a, x, to);
    const inner = server.transport();
    let back = '';
    let between = false;
    (a as unknown as { transport: Transport }).transport = {
      ...inner,
      push: async (req) => {
        if (!back && req.purges?.length) {
          // B's line reaches the server before the task's move, which A undoes meanwhile.
          await b.sync();
          back = await moveTree(a, there, from);
        } else if (back && !between && req.records.some((r) => r.id === back)) {
          // The others know the first copy only: C writes in it, B brings its line there.
          between = true;
          // The first one's purge got through, its place back in the list not yet.
          const { space_id, id, seq } = [...server.records.values()].find((r) => r.id === x)!;
          await inner.push({ records: [], purges: [{ space_id, id, base_seq: seq }] });
          await c.sync();
          await changeChecklist(c, there, { op: 'add', text: 'two', line: 'l1' });
          await updateItem(b, x, { priority: 1 });
          await b.sync();
          await c.sync();
          await b.sync();
          await updateItem(a, back, { body: 'one\nthree' });
        }
        return inner.push(req);
      },
    };
    for (const e of [a, b, c, a, b, c]) await e.sync();
    expect(between).toBe(true);
    for (const e of engines) {
      const lines = ((await fieldsOf(e, back)).body ?? '').split('\n');
      expect(lines.sort()).toEqual(['- [ ] two', 'one', 'three']);
    }
  });

  it('brings a line written before a move over once, though two devices do and both write on below it (2YpxOSV5)', async () => {
    const { server, engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await a.sync();
    await b.sync();
    await updateItem(b, x, { body: 'one' });
    await b.sync();
    const copy = await moveTree(a, x, to);
    const inner = server.transport();
    let wrote = false;
    (a as unknown as { transport: Transport }).transport = {
      ...inner,
      push: async (req) => {
        // A brought B's line over and writes on; B, which brings it over too, is first.
        if (!wrote && (await fieldsOf(a, copy)).body === 'one') {
          wrote = true;
          // Kept on this device until the task is synced.
          expect(await a.storage.getMeta('carriedTexts')).toContain('"one"');
          await updateItem(a, copy, { body: 'one\nthree' });
          if (!server.pushes.some((p) => p.records.some((r) => r.id === copy)))
            await inner.push({ ...req, purges: [] });
          const there = [...server.records.values()].find((r) => r.id === x)!;
          await inner.push({
            records: [],
            purges: [{ space_id: there.space_id, id: x, base_seq: there.seq }],
          });
          await updateItem(b, x, { priority: 1 });
          await b.sync();
          await updateItem(b, copy, { body: 'one\n\ntwo' });
          await b.sync();
        }
        return inner.push(req);
      },
    };
    for (const e of [a, b, a, b]) await e.sync();
    expect(wrote).toBe(true);
    for (const e of engines) {
      const lines = ((await fieldsOf(e, copy)).body ?? '').split('\n').filter(Boolean);
      expect(lines.sort()).toEqual(['one', 'three', 'two']);
      expect((await e.storage.getMeta('carriedTexts')) ?? '[]').toBe('[]');
    }
  });

  it('brings a line over once where a third device merges what two brought (2YpxOSV5)', async () => {
    const { server, engines, from, to } = await devices(3);
    const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    for (const e of engines) await e.sync();
    await updateItem(b, x, { body: 'one' });
    await b.sync();
    const copy = await moveTree(a, x, to);
    const inner = server.transport();
    let wrote = false;
    (a as unknown as { transport: Transport }).transport = {
      ...inner,
      push: async (req) => {
        if (!wrote && (await fieldsOf(a, copy)).body === 'one') {
          wrote = true;
          await updateItem(a, copy, { body: 'one\nthree' });
          if (!server.pushes.some((p) => p.records.some((r) => r.id === copy)))
            await inner.push({ ...req, purges: [] });
          const there = [...server.records.values()].find((r) => r.id === x)!;
          await inner.push({
            records: [],
            purges: [{ space_id: there.space_id, id: x, base_seq: there.seq }],
          });
          await updateItem(b, x, { priority: 1 });
          await b.sync();
          await updateItem(b, copy, { body: 'one\n\ntwo' });
          await b.sync();
          // C has B's and writes on too, before A's arrives.
          await c.sync();
          await updateItem(c, copy, { body: 'one\n\ntwo\n\nfour' });
        }
        return inner.push(req);
      },
    };
    for (const e of [a, c, b, a, c, b]) await e.sync();
    expect(wrote).toBe(true);
    for (const e of engines) {
      const lines = ((await fieldsOf(e, copy)).body ?? '').split('\n').filter(Boolean);
      expect(lines.sort()).toEqual(['four', 'one', 'three', 'two']);
    }
  });

  // `during` has what happens in the middle of a device's sync: before and after each of its
  // requests, counted from the first one. C is offline until it says otherwise.
  it('has a line once that a repeating task got on one device while two others moved it and wrote on (2YpxOSV5)', async () => {
    const { server, engines, from, to } = await devices(3);
    const during: Record<string, string[]> = {
      '1:4': ['1 add L1'],
      '2:9': ['1 sync'],
      '2:11': ['2 add L2'],
      '0:18': ['2 sync'],
      '2:19': ['0 add L3'],
      '0:25': ['2 undo', '2 sync'],
      '1:8': ['0 sync'],
    };
    const steps = ['0 add L0', '0 sync', '0 item box', '2 tick', '0 sync', '2 undo', '2 tick'];
    steps.push('0 move', '1 online', '2 sync', '0 note', '1 sync');
    const requests = [0, 0, 0];
    const online = [true, true, true];
    const syncing = new Set<number>();
    let deep = 0;
    const ticked: (() => Promise<unknown>)[] = [];

    const play = async (step: string) => {
      const [device, what, text = ''] = step.split(' ');
      const d = Number(device);
      const e = engines[d]!;
      if (what === 'sync') {
        if (syncing.has(d) || !online[d]) return;
        syncing.add(d);
        try {
          await e.sync();
        } finally {
          syncing.delete(d);
        }
        return;
      }
      const open = (await e.storage.all()).filter((r) => {
        const f = r.payload?.type === 'item' ? r.payload.fields : null;
        return f?.title === 'x' && !f.deletedAt && !f.completedAt;
      });
      const r = open.find((o) => o.spaceId === to) ?? open[0]!;
      const f = await fieldsOf(e, r.id);
      await new Promise((done) => setTimeout(done, 2));
      if (what === 'online') online[d] = true;
      else if (what === 'add') await updateItem(e, r.id, { body: `${f.body}\n\n${text}` });
      else if (what === 'item') {
        await setChecklistMode(e, r.id, { on: true });
        await changeChecklist(e, r.id, { op: 'add', text, line: text });
      } else if (what === 'move') await moveTree(e, r.id, to);
      else if (what === 'note') {
        await setChecklistMode(e, r.id, { on: false });
        await updateItem(e, r.id, { kind: 'note' });
      } else if (what === 'tick') {
        const done = await completeItem(e, r.id, new Date());
        ticked[d] = () => undoComplete(e, r.id, f, done!);
      } else await ticked[d]!();
      await new Promise((done) => setTimeout(done, 2));
    };
    engines.forEach((e, d) => {
      const inner = server.transport();
      const between = async () => {
        if (!online[d]) throw new TypeError('offline');
        if (deep === 3) return;
        deep++;
        for (const step of during[`${d}:${requests[d]!++}`] ?? []) await play(step);
        deep--;
      };
      const around =
        <A extends unknown[], R>(send: (...args: A) => Promise<R>) =>
        async (...args: A) => {
          await between();
          const answer = await send(...args);
          await between();
          return answer;
        };
      (e as unknown as { transport: Transport }).transport = {
        ...inner,
        push: around(inner.push),
        pull: around(inner.pull),
      };
    });

    const start = { date: new Date().toISOString().slice(0, 10) };
    const repeat = { freq: 'daily', interval: 1 } as const;
    await createItem(engines[0]!, from, { title: 'x', order: 'a0', body: 'top', start, repeat });
    for (let i = 0; i < 2; i++) for (const d of [0, 1, 2]) await play(`${d} sync`);
    online[1] = false;
    for (const step of steps) await play(step);
    for (const key of Object.keys(during)) delete during[key];
    for (let i = 0; i < 5; i++) for (const d of [0, 1, 2]) await play(`${d} sync`);

    for (const e of engines) {
      const all = (await e.storage.all()).map((r) => r.payload);
      const open = all.flatMap((p) => (p?.type === 'item' && p.fields.title === 'x' ? [p] : []));
      const f = open.map((p) => p.fields).find((q) => !q.deletedAt && !q.completedAt)!;
      const lines = (f.body ?? '').split('\n').filter(Boolean);
      expect(lines.sort()).toEqual(['- [ ] box', 'L0', 'L1', 'L2', 'L3', 'top']);
    }
  });

  it('brings a line and the last switch of a checklist over once, though two devices do (2YpxOSV5, TnEimPdQ)', async () => {
    const { server, engines, from, to } = await devices(3);
    const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
    const later = () => new Promise((r) => setTimeout(r, 5));
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await setChecklistMode(a, x, { on: true });
    await changeChecklist(a, x, { op: 'add', text: 'box', line: 'l1' });
    await setChecklistMode(a, x, { on: false });
    for (let i = 0; i < 2; i++) for (const e of engines) await e.sync();
    const copy = await moveTree(a, x, to);
    await later();
    // C's switch is older than B's last one, which leaves it as the copy has it.
    await setChecklistMode(c, x, { on: true });
    await later();
    await setChecklistMode(b, x, { on: true });
    await setChecklistMode(b, x, { on: false });
    await updateItem(b, x, { body: `${(await fieldsOf(b, x)).body}\none` });
    await b.sync();
    const inner = server.transport();
    let wrote = false;
    (a as unknown as { transport: Transport }).transport = {
      ...inner,
      push: async (req) => {
        const { body } = await fieldsOf(a, copy);
        // As above: A brought it over and writes on; B, which brings it over too, is first.
        if (!wrote && body?.includes('one')) {
          wrote = true;
          await updateItem(a, copy, { body: `${body}\nthree` });
          if (!server.pushes.some((p) => p.records.some((r) => r.id === copy)))
            await inner.push({ ...req, purges: [] });
          const there = [...server.records.values()].find((r) => r.id === x)!;
          await inner.push({
            records: [],
            purges: [{ space_id: there.space_id, id: x, base_seq: there.seq }],
          });
          await updateItem(b, x, { priority: 1 });
          await b.sync();
          await updateItem(b, copy, { body: `${(await fieldsOf(b, copy)).body}\n\ntwo` });
          await b.sync();
        }
        return inner.push(req);
      },
    };
    for (let i = 0; i < 3; i++) for (const e of [a, b, c]) await e.sync();
    expect(wrote).toBe(true);
    for (const e of engines) {
      const { body, checklistMode } = await fieldsOf(e, copy);
      expect(checklistMode ?? false).toBe(false);
      const lines = (body ?? '').split('\n').filter(Boolean);
      expect(lines.sort()).toEqual(['- [ ] box', 'one', 'three', 'two']);
    }
  });

  it('brings a line and the last switch of a checklist over, though the task was turned on there before (2YpxOSV5, TnEimPdQ)', async () => {
    const { engines, from, to } = await devices(3);
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const later = () => new Promise((r) => setTimeout(r, 5));
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await setChecklistMode(a, x, { on: true });
    await changeChecklist(a, x, { op: 'add', text: 'box', line: 'l1' });
    for (let i = 0; i < 2; i++) for (const e of engines) await e.sync();
    await setChecklistMode(a, x, { on: false });
    const copy = await moveTree(a, x, to);
    await a.sync();
    await setChecklistMode(a, copy, { on: true });
    await updateItem(a, copy, { body: `${(await fieldsOf(a, copy)).body ?? ''}\nthree` });
    await later();
    await setChecklistMode(b, x, { on: false });
    await updateItem(b, x, { body: `${(await fieldsOf(b, x)).body}\none` });
    for (let i = 0; i < 3; i++) for (const e of [b, ...engines]) await e.sync();
    for (const e of engines) {
      const { body, checklistMode } = await fieldsOf(e, copy);
      expect(checklistMode ?? false).toBe(false);
      const lines = (body ?? '').split('\n').filter(Boolean);
      expect(lines.sort()).toEqual(['- [ ] box', 'one', 'three']);
    }
  });

  it('keeps no text it brought over to a task whose list goes (2YpxOSV5)', async () => {
    const { server, engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await a.sync();
    await b.sync();
    await updateItem(b, x, { body: 'one' });
    await b.sync();
    const copy = await moveTree(a, x, to);
    const inner = server.transport();
    let kept = false;
    (a as unknown as { transport: Transport }).transport = {
      ...inner,
      push: async (req) => {
        if ((await fieldsOf(a, copy)).body === 'one') {
          kept = true;
          throw new TypeError('offline');
        }
        return inner.push(req);
      },
    };
    await a.sync().catch(() => undefined);
    expect(kept).toBe(true);
    expect(await a.storage.getMeta('carriedTexts')).toContain('"one"');
    await a.deleteSpace(to);
    expect(await a.storage.getMeta('carriedTexts')).toBe('[]');
  });

  it('keeps no text it brought over once it is signed out (2YpxOSV5)', async () => {
    const { engines } = await devices();
    const [a] = engines as [SyncEngine];
    await a.storage.setMeta('carriedTexts', '[{"hash":"h","spaceId":"s","text":"one"}]');
    await a.storage.clear();
    expect(await a.storage.getMeta('carriedTexts')).toBeFalsy();
  });

  it('an undo stays when the answer to the push of what it undid was lost', async () => {
    const { server, engines, from } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', body: 'a long text', order: 'a0' });
    await a.sync();
    await b.sync();
    await updateItem(a, x, { body: '' });
    // Stored on the server, but A never hears so.
    const real = server.transport();
    const net = (a as unknown as { transport: Transport }).transport;
    (a as unknown as { transport: Transport }).transport = {
      ...real,
      push: async (...args: Parameters<Transport['push']>) => {
        await real.push(...args);
        throw new Error('offline');
      },
    };
    await a.sync().catch(() => undefined);
    (a as unknown as { transport: Transport }).transport = net;
    await updateItem(a, x, { body: 'a long text' });
    for (const e of [a, b, a, b]) await e.sync();
    for (const e of [a, b]) expect((await fieldsOf(e, x)).body).toBe('a long text');
  });

  it('brings what a move left behind over also when the app was closed before it looked (7CcmDopG)', async () => {
    const { server, engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await a.sync();
    await b.sync();
    // B pushes a comment and a subtask right after A's move went out, before hearing of it, and is
    // closed once its next pull stored that.
    await createComment(b, x, { body: 'late', author: userId });
    await createItem(b, from, { title: 'late kid', order: 'a0', parent: x });
    let moved = false;
    const net = server.transport({
      beforePush: async () => {
        if (moved) return;
        moved = true;
        await moveTree(a, x, to);
        await a.sync();
      },
    });
    let last = false;
    (b as unknown as { transport: Transport }).transport = {
      ...net,
      pull: async (...args: Parameters<Transport['pull']>) => {
        if (last) throw new Error('closed');
        last = moved;
        return { ...(await net.pull(...args)), more: moved };
      },
    };
    await b.sync().catch(() => undefined);
    // The original is gone there, and what it left behind still in the old list.
    if (await b.storage.get(x)) await b.sync().catch(() => undefined);
    expect(await b.storage.get(x)).toBeUndefined();
    expect((await contents(b)).filter((r) => r[1] === from)).toHaveLength(2);

    const again = await SyncEngine.create({
      storage: b.storage,
      transport: server.transport(),
      userId,
      masterKey: (b as unknown as { masterKey: Uint8Array }).masterKey,
      historyHoldMs: 0,
    });
    await again.sync();
    expect((await contents(again)).map((r) => [r[1], r[2]])).toEqual([
      [to, 'late'],
      [to, 'late kid'],
      [to, 'x'],
    ]);
    // Looked at: not again with every start.
    expect(JSON.parse((await b.storage.getMeta('movesToCheck'))!)).toEqual([]);
  });

  it('one comment after its task moved in another tab while this one stored it from a pull (wfgdxuBA)', async () => {
    const { server, engines, from, to } = await devices(2);
    const [a, other] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    // Pushed, then pulled: the pull below brings the comment alone.
    await a.sync();
    await a.sync();
    await other.sync();
    // Commented on another device; this one's two tabs share its storage.
    const late = await createComment(other, x, { body: 'late', author: userId });
    await other.sync();
    const { storage } = a;
    let back = '';
    const tab = await SyncEngine.create({
      storage: new Proxy(storage, {
        get(t, k) {
          const v = Reflect.get(t, k) as unknown;
          if (typeof v !== 'function') return v;
          if (k !== 'modify') return v.bind(t) as unknown;
          return async (...args: Parameters<typeof t.modify>) => {
            if (!once || ![args[0]].flat().includes(late)) return t.modify(...args);
            once = false;
            // Its pull looked at the queue of purges already, and stores the comment only now: the
            // other tab has it too, and moved its task away meanwhile, and back right after.
            await a.sync();
            const y = await moveTree(a, x, to);
            await t.modify(...args);
            back = await moveTree(a, y, from);
          };
        },
      }),
      transport: server.transport({
        // And on once more, before the purge is out: with whatever hangs on it by then.
        beforePush: async () => {
          if (!back) return;
          const y = back;
          back = '';
          await moveTree(a, y, to);
        },
      }),
      userId,
      masterKey: (a as unknown as { masterKey: Uint8Array }).masterKey,
      historyHoldMs: 0,
    });
    let once = true;
    await tab.sync();
    expect(once).toBe(false);
    await a.sync();
    expect((await contents(a)).map((r) => [r[1], r[2]])).toEqual([
      [to, 'late'],
      [to, 'x'],
    ]);
  });

  // One tab stores what `make` made with what `add` added to it since, and the other has only the
  // first and moves it, just after the first looked at the purges. In a list, and in Only me.
  const movedMeanwhile = async (
    make: (e: SyncEngine, from: string) => Promise<string>,
    add: (e: SyncEngine, id: string, from: string) => Promise<unknown>,
    move: (e: SyncEngine, id: string, to: string) => Promise<string>,
  ) => {
    const { server, engines, from, to } = await devices(2);
    const [a, other] = engines as [SyncEngine, SyncEngine];
    await a.sync();
    await a.sync();
    await other.sync();
    const x = await make(other, from);
    await other.sync();
    const { storage } = a;
    const transport = server.transport();
    let pulled = false;
    let copy = '';
    const tab = await SyncEngine.create({
      storage: new Proxy(storage, {
        get(t, k) {
          const v = Reflect.get(t, k) as unknown;
          if (typeof v !== 'function') return v;
          if (k !== 'modify') return v.bind(t) as unknown;
          return async (...args: Parameters<typeof t.modify>) => {
            if (!copy && [args[0]].flat().includes(x)) copy = await move(a, x, to);
            return t.modify(...args);
          };
        },
      }),
      transport: {
        ...transport,
        pull: async (...args: Parameters<Transport['pull']>) => {
          if (!pulled) {
            pulled = true;
            await a.sync();
            await add(other, x, from);
            await other.sync();
          }
          return transport.pull(...args);
        },
      },
      userId,
      masterKey: (a as unknown as { masterKey: Uint8Array }).masterKey,
      historyHoldMs: 0,
    });
    await tab.sync();
    expect(copy).not.toBe('');
    await a.sync();
    return { a, to, copy };
  };

  it('takes along what came with a task another tab moved while this one stored it (wfgdxuBA)', async () => {
    const { a, to, copy } = await movedMeanwhile(
      (e, from) => createItem(e, from, { title: 'x', order: 'a0' }),
      async (e, x, from) => {
        await createComment(e, x, { body: 'late', author: userId });
        await createItem(e, from, { title: 'late', order: 'a1', parent: x });
      },
      moveTree,
    );
    expect(await contents(a)).toEqual([
      ['comment', to, 'late', copy],
      ['item', to, 'late', copy],
      ['item', to, 'x', null],
    ]);
  });

  it.each([
    ['in a list', false],
    ['in Only me', true],
  ])(
    'takes along a check-in that came with a routine %s another tab moved while this one stored it (wfgdxuBA)',
    async (_, onlyMe) => {
      const { a, to, copy } = await movedMeanwhile(
        (e, from) =>
          createHabit(
            e,
            { name: 'Read', order: 'a0', startDate: '2026-10-01' },
            onlyMe ? undefined : from,
          ),
        (e, id) => setCheckin(e, id, '2026-12-01', { count: 1 }),
        moveHabit,
      );
      const routines = (await a.storage.all()).flatMap((r) =>
        r.payload?.type === 'habit'
          ? [['habit', r.spaceId, r.id]]
          : r.payload?.type === 'habitLog'
            ? [['log', r.spaceId, r.payload.fields.habit]]
            : [],
      );
      expect(routines.sort()).toEqual([
        ['habit', to, copy],
        ['log', to, copy],
      ]);
    },
  );

  it('keeps an edit another tab received while this one brought an earlier one to the moved task (wfgdxuBA)', async () => {
    const { server, engines, from, to } = await devices(2);
    const [a, other] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await a.sync();
    await a.sync();
    await other.sync();
    const copy = await moveTree(a, x, to);
    await updateItem(other, x, { title: 'renamed' });
    await other.sync();
    const { storage } = a;
    // Another tab on the same storage; `rescued` runs around its writes of the kept changes.
    const tab = (rescued: (write: () => Promise<void>) => Promise<void>) =>
      SyncEngine.create({
        storage: new Proxy(storage, {
          get(t, k) {
            const v = Reflect.get(t, k) as unknown;
            if (typeof v !== 'function') return v;
            if (k !== 'updateMeta') return v.bind(t) as unknown;
            return (...args: Parameters<typeof t.updateMeta>) =>
              args[0] === 'rescued' ? rescued(() => t.updateMeta(...args)) : t.updateMeta(...args);
          },
        }),
        transport: server.transport(),
        userId,
        masterKey: (a as unknown as { masterKey: Uint8Array }).masterKey,
        historyHoldMs: 0,
      });
    let forgot = () => {};
    const forgotten = new Promise<void>((done) => (forgot = done));
    let kept = () => {};
    const keptMore = new Promise<void>((done) => (kept = done));
    let second = 0;
    const two = await tab(async (write) => {
      await write();
      if (++second > 1) return;
      kept();
      await forgotten;
    });
    let first = 0;
    let syncing: Promise<unknown> | undefined;
    const one = await tab(async (write) => {
      // Keeps the title, brings it to the copy, and lets it go: just before that, the other tab
      // keeps the priority.
      if (++first === 2) {
        await updateItem(other, x, { priority: 1 });
        await other.sync();
        syncing = two.sync();
        await keptMore;
      }
      await write();
      if (first === 2) forgot();
    });
    await one.sync();
    await syncing;
    await a.sync();
    expect(await fieldsOf(a, copy)).toMatchObject({ title: 'renamed', priority: 1 });
    expect(await a.rescued()).toEqual([]);
  });

  it('one copy when several devices bring the same comment and subtask over at once', async () => {
    const { server, engines, from, to } = await devices(3);
    const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await a.sync();
    await b.sync();
    await c.sync();
    // B pushes a comment and a subtask right after A's move went out, before hearing of it.
    await createComment(b, x, { body: 'late', author: userId });
    await createItem(b, from, { title: 'late kid', order: 'a0', parent: x });
    let once = true;
    const bNet = server.transport({
      beforePush: async () => {
        if (!once) return;
        once = false;
        await moveTree(a, x, to);
        await a.sync();
        await c.sync();
      },
    });
    (b as unknown as { transport: Transport }).transport = bNet;
    await b.sync();
    // Now A, B and C each find them left behind, and bring them over at the same time.
    await Promise.all([a.sync(), b.sync(), c.sync()]);
    for (let i = 0; i < 2; i++) for (const e of [a, b, c]) await e.sync();
    const there = await contents(a);
    for (const e of [b, c]) expect(await contents(e)).toEqual(there);
    expect(there.filter((r) => r[2] === 'late' || r[2] === 'late kid').map((r) => r[1])).toEqual([
      to,
      to,
    ]);
    expect(there.filter((r) => r[1] === from)).toEqual([]);
    // They did race: more than one device pushed the copies, under the same IDs.
    const copies = (await a.storage.bySpace(to)).filter((r) =>
      r.payload?.type === 'comment'
        ? r.payload.fields.body === 'late'
        : r.payload?.type === 'item' && r.payload.fields.parent,
    );
    expect(copies).toHaveLength(2);
    for (const r of copies)
      expect(
        server.pushes.filter((p) => p.records.some((x) => x.id === r.id)).length,
      ).toBeGreaterThan(1);
  });

  it("keeps the changes of a task deleted for good meanwhile, and of one moved to a list it can't write", async () => {
    const { server, engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const gone = await createItem(a, from, { title: 'gone', order: 'a0' });
    const x = await createItem(a, from, { title: 'x', order: 'a1' });
    await a.sync();
    await b.sync();
    await updateItem(b, gone, { body: 'written offline' });
    await updateItem(b, x, { body: 'also written offline' });
    await purgeItems(a, [gone]);
    const copy = await moveTree(a, x, to);
    await a.sync();
    server.roles.set(to, 'viewer');
    await b.sync();
    const kept = await b.rescued();
    expect(
      kept.map((k) => [k.id, k.spaceId, k.payload.type === 'item' && k.payload.fields.body]),
    ).toEqual([
      [gone, from, 'written offline'],
      [x, from, 'also written offline'],
    ]);
    expect((await fieldsOf(b, copy)).body).toBeUndefined();
    // Once the list can be written: the next device start brings it over.
    server.roles.delete(to);
    const again = await SyncEngine.create({
      storage: b.storage,
      transport: server.transport(),
      userId,
      masterKey: (b as unknown as { masterKey: Uint8Array }).masterKey,
    });
    await again.sync();
    expect((await fieldsOf(again, copy)).body).toBe('also written offline');
    expect((await again.rescued()).map((k) => k.id)).toEqual([gone]);
  });

  it('a line another device typed goes along to a list this user may only view by now (1dyej9gQ)', async () => {
    for (const how of ['directly', 'by way of others'] as const) {
      const { server, engines, from, to } = await devices(3);
      const [a, b, other] = engines as [SyncEngine, SyncEngine, SyncEngine];
      const between = await createList(a, { name: 'Between', order: 'a2' });
      const x = await createItem(a, from, { title: 'x', body: 'one', order: 'a0' });
      await a.sync();
      await b.sync();
      // Offline, not knowing yet that it may only view the list the task ends up in.
      let copy = x;
      const way = how === 'directly' ? [to] : [between, from, to];
      for (const list of way) copy = await moveTree(a, copy, list);
      server.roles.set(to, 'viewer');
      await updateItem(b, x, { body: 'one\ntwo' });
      await b.sync();
      await a.sync();
      await a.sync();
      expect((await fieldsOf(a, copy)).body, how).toBe('one');
      // Nothing for the user to do about it: no draft.
      expect(drafts(await a.rescued(), await a.storage.all()), how).toEqual([]);

      server.roles.delete(to);
      await a.sync();
      for (const e of [b, other]) await e.sync();
      for (const e of [a, b, other]) {
        expect((await fieldsOf(e, copy)).body, how).toBe('one\ntwo');
        expect(await e.storage.get(x), how).toBeUndefined();
        expect(await e.rescued(), how).toEqual([]);
      }
    }
  });

  it('it is in the task that comes back where that list goes away before it can be written again (1dyej9gQ)', async () => {
    const { server, engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const between = await createList(a, { name: 'Between', order: 'a2' });
    const x = await createItem(a, from, { title: 'x', body: 'one', order: 'a0' });
    await a.sync();
    await b.sync();
    let copy = x;
    for (const list of [between, from, to]) copy = await moveTree(a, copy, list);
    server.roles.set(to, 'viewer');
    await updateItem(b, x, { body: 'one\ntwo' });
    await b.sync();
    await a.sync();
    server.roles.set(to, 'gone');
    await a.sync();
    await a.sync();
    await b.sync();
    for (const e of [a, b]) {
      expect((await fieldsOf(e, x)).body).toBe('one\ntwo');
      expect((await e.storage.get(x))?.spaceId).toBe(from);
    }
    expect((await a.rescued()).filter((k) => k.partial)).toEqual([]);
  });

  it('it goes along where the task is moved on out of that list (1dyej9gQ)', async () => {
    const { server, engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const last = await createList(a, { name: 'Last', order: 'a2' });
    const x = await createItem(a, from, { title: 'x', body: 'one', order: 'a0' });
    const note = await createComment(a, x, { body: 'a note', author: userId });
    await a.sync();
    await b.sync();
    const stuck = await moveTree(a, x, to);
    server.roles.set(to, 'viewer');
    await updateItem(b, x, { body: 'one\ntwo' });
    await editComment(b, note, 'a note, edited');
    await b.sync();
    await a.sync();
    const copy = await moveTree(a, stuck, last);
    await a.sync();
    await b.sync();
    for (const e of [a, b]) {
      expect((await fieldsOf(e, copy)).body).toBe('one\ntwo');
      expect(await contents(e)).toContainEqual(['comment', last, 'a note, edited', copy]);
      expect(await e.rescued()).toEqual([]);
    }
  });

  it('of two copies, what was typed goes to the one that can be written (1dyej9gQ)', async () => {
    // Either of the two may have the smaller ID.
    for (let i = 0; i < 6; i++) {
      const { server, engines, from, to } = await devices(3);
      const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
      const other = await createList(a, { name: 'Other', order: 'a2' });
      const x = await createItem(a, from, { title: 'x', body: 'one', order: 'a0' });
      const note = await createComment(a, x, { body: 'a note', author: userId });
      for (const e of [a, b, c]) await e.sync();
      await moveTree(a, x, to);
      server.roles.set(to, 'viewer');
      await updateItem(b, x, { body: 'one\ntwo' });
      await editComment(b, note, 'a note, edited');
      await b.sync();
      await a.sync();
      await c.sync();
      const copy = await moveTree(c, x, other);
      await c.sync();
      await a.sync();
      expect(await a.rescued()).toEqual([]);
      // Taken out there: it stays out.
      await updateItem(c, copy, { body: 'one' });
      await c.sync();
      server.roles.set(to, 'gone');
      for (let n = 0; n < 2; n++) for (const e of [a, c]) await e.sync();
      for (const e of [a, c]) expect((await fieldsOf(e, copy)).body).toBe('one');
    }
  });

  it('counts a kept Draft as unsynced, so logout asks before it goes (tb3cyt05)', async () => {
    const { engines, from } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const gone = await createItem(a, from, { title: 'gone', order: 'a0' });
    await a.sync();
    await b.sync();
    await updateItem(b, gone, { body: 'written offline' });
    await purgeItems(a, [gone]);
    await a.sync();
    await b.sync();
    expect((await b.storage.dirty()).filter((r) => r.id === gone)).toEqual([]);
    expect((await b.rescued()).map((k) => k.id)).toEqual([gone]);
    expect(await unsyncedChanges(b.storage)).toBe(1);
    // Let go of (or restored): nothing left to lose.
    await b.forgetRescued([gone]);
    expect(await unsyncedChanges(b.storage)).toBe(0);
  });

  it('counts kept tasks, comments and routines as unsynced, and nothing else kept', async () => {
    const storage = new MemoryStorage();
    const kept = (id: string, type: string, extra: object = {}) => ({
      id,
      spaceId: 's',
      keyId: 's:1',
      payload: { type, fields: {} },
      synced: null,
      at: 1,
      ...extra,
    });
    await storage.setMeta(
      META_RESCUED,
      JSON.stringify([
        kept('task', 'item'),
        kept('comment', 'comment'),
        kept('moved', 'item', { partial: true }),
        kept('context', 'item', { context: true }),
        kept('routine', 'habit'),
        kept('its check-ins', 'habitLog'),
      ]),
    );
    expect(await unsyncedChanges(storage)).toBe(3);
  });

  it('an edit here that lands while a move is copying the task goes to the copy (w8xUO174)', async () => {
    const { engines, from, to } = await devices();
    const a = engines[0]!;
    const x = await createItem(a, from, { title: 'x', body: 'first', order: 'a0' });
    const kid = await createItem(a, from, { title: 'kid', order: 'a0', parent: x });
    for (const e of engines) await e.sync();
    // Edits (another tab, or the user typing) between the copy of a record and the purge that
    // ends the move: after x was copied, and after its subtask was.
    const copy = await moveTree(a, x, to, null, async (old) => {
      if (old === x) {
        await updateItem(a, x, { body: 'first\nwhile moving' });
        await updateChecklist(a, x, {
          [await newId()]: { text: 'line while moving', order: 'a0' },
        });
      } else await updateItem(a, kid, { body: 'kid while moving' });
    });
    for (let i = 0; i < 2; i++) for (const e of engines) await e.sync();
    for (const e of engines) {
      const f = await fieldsOf(e, copy);
      expect(f.body).toBe('first\nwhile moving');
      expect(Object.values(f.checklist ?? {}).map((l) => l.fields.text)).toEqual([
        'line while moving',
      ]);
      const [k, ...more] = (await e.storage.bySpace(to)).filter(
        (r) => r.payload?.type === 'item' && r.payload.fields.parent === copy,
      );
      expect(more).toEqual([]);
      expect(k?.payload?.type === 'item' && k.payload.fields.body).toBe('kid while moving');
      expect(await e.rescued()).toEqual([]);
    }
  });

  it('a subtask from another device that arrives while its task is moved here goes along (e3pu0yTM)', async () => {
    const { engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    for (const e of engines) await e.sync();
    const kid = await createItem(b, from, { title: 'kid', order: 'a0', parent: x });
    await createItem(b, from, { title: 'its own', order: 'a0', parent: kid });
    await b.sync();
    // The move has read the task's subtasks by then, and the task is still there for the sync.
    const copy = await moveTree(a, x, to, null, async () => {
      await a.sync();
    });
    const tree = (await contents(a)).map(([, space, title]) => [space, title]);
    expect(tree).toEqual([
      [to, 'its own'],
      [to, 'kid'],
      [to, 'x'],
    ]);
    for (let i = 0; i < 2; i++) for (const e of engines) await e.sync();
    for (const e of engines) {
      const found = await contents(e);
      expect(found).toHaveLength(3);
      expect(found).toContainEqual(['item', to, 'kid', copy]);
    }
  });

  it.each([
    ['read', 'where another tab has just moved its task on to'],
    ['write', 'where another tab moves its task on to while it is brought there'],
  ])('a late subtask or comment goes along (%s): to %s (XwsanWGT)', async (when) => {
    const server = new FakeServer();
    const masterKey = await generateKey();
    const device = (storage: MemoryStorage) =>
      SyncEngine.create({ storage, transport: server.transport(), userId, masterKey });
    const a = await device(new MemoryStorage());
    const storage = new MemoryStorage();
    const [b, tab] = [await device(storage), await device(storage)];
    const lists: string[] = [];
    for (const [i, name] of ['From', 'To', 'Last'].entries())
      lists.push(await createList(a, { name, order: `a${i}` }));
    const [from, to, last] = lists as [string, string, string];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await a.sync();
    await b.sync();
    const kid = await createItem(b, from, { title: 'kid', order: 'a0', parent: x });
    // Not here for the write: brought after the subtask, it would find its task gone itself.
    const comment = when === 'read';
    if (comment) await createComment(b, x, { body: 'late', author: userId });
    const copy = await moveTree(a, x, to);
    await a.sync();
    // This tab has read where the task is by then.
    let at = '';
    const moveOn = async () => {
      if (at) return;
      at = 'moving';
      at = await moveTree(tab, copy, last);
    };
    if (when === 'read') {
      const all = storage.all.bind(storage);
      storage.all = async () => {
        const read = await all();
        if (read.some((r) => r.id === copy)) await moveOn();
        return read;
      };
    } else {
      const modify = storage.modify.bind(storage);
      const brought = await movedRecordId(kid, copy);
      storage.modify = async (ids, fn) => {
        if (ids.includes(brought)) await moveOn();
        await modify(ids, fn);
      };
    }
    await b.sync();
    const want = [
      ...(comment ? [['comment', last, 'late', at]] : []),
      ['item', last, 'kid', at],
      ['item', last, 'x', null],
    ];
    expect(await contents(b)).toEqual(want);
    for (let i = 0; i < 2; i++) for (const e of [a, b]) await e.sync();
    for (const e of [a, b]) expect(await contents(e)).toEqual(want);
  });

  describe('an edit here that lands while a sync drops the task (w8xUO174)', () => {
    /** A device whose storage lets `edit` run right before the first removal of `id` */
    async function racy(server: FakeServer, like: SyncEngine) {
      const race: {
        id?: string;
        edit?: () => Promise<void>;
        onWrite?: boolean;
        /** Runs once right after that write */
        then?: () => Promise<void>;
      } = {};
      class Racy extends MemoryStorage {
        override async modify(
          ids: string[],
          fn: (current: LocalRecord | undefined, id: string) => LocalRecord | undefined,
        ) {
          const raced = race.onWrite && ids.includes(race.id!);
          if (raced) await this.race(ids);
          await super.modify(ids, fn);
          if (!raced) return;
          const then = race.then;
          race.then = undefined;
          await then?.();
        }
        private async race(ids: string[]) {
          const edit = race.edit;
          if (edit && race.onWrite) race.onWrite = false;
          if (!edit || !ids.includes(race.id!)) return;
          race.edit = undefined;
          await edit();
        }
        async remove(ids: string[]) {
          await this.race(ids);
          return super.remove(ids);
        }
        async removeUnchanged(revs: Map<string, number>) {
          await this.race([...revs.keys()]);
          return super.removeUnchanged(revs);
        }
      }
      const engine = await SyncEngine.create({
        storage: new Racy(),
        transport: server.transport(),
        userId,
        masterKey: (like as unknown as { masterKey: Uint8Array }).masterKey,
        historyHoldMs: 0,
      });
      return { engine, race };
    }

    it("a task deleted for good while a pull is about to write its newer version doesn't show up again", async () => {
      const { server, engines, from } = await devices(1);
      const a = engines[0]!;
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await a.sync();
      const { engine: b, race } = await racy(server, a);
      await b.sync();
      await updateItem(a, x, { title: 'renamed' });
      await a.sync();
      race.id = x;
      race.onWrite = true;
      race.edit = () => purgeItems(b, [x]);
      let shown: unknown = 'not looked';
      race.then = async () => {
        shown = await b.storage.get(x);
      };
      await b.sync();
      expect(shown).toBeUndefined();
      for (const e of [a, b, a]) await e.sync();
      for (const e of [a, b]) expect(await e.storage.get(x)).toBeUndefined();
    });

    it("a move here while a pull merges the task's newer version: that goes to the copy, the original isn't stored again", async () => {
      const { server, engines, from, to } = await devices(1);
      const a = engines[0]!;
      const x = await createItem(a, from, { title: 'x', body: 'first', order: 'a0' });
      await a.sync();
      const { engine: b, race } = await racy(server, a);
      await b.sync();
      await updateItem(a, x, { body: 'first\nfrom a' });
      await a.sync();
      // B moves it right before its pull writes A's version.
      let copy: string | undefined;
      race.id = x;
      race.onWrite = true;
      race.edit = async () => {
        copy = await moveTree(b, x, to);
      };
      // And the user edits what the screen shows of it then.
      race.then = async () => {
        if (await b.storage.get(x)) await updateItem(b, x, { priority: 2 });
      };
      await b.sync();
      expect(copy).toBeDefined();
      expect(await b.storage.get(x)).toBeUndefined();
      for (let i = 0; i < 2; i++) for (const e of [a, b]) await e.sync();
      for (const e of [a, b]) {
        expect(await e.storage.get(x)).toBeUndefined();
        expect((await fieldsOf(e, copy!)).body).toBe('first\nfrom a');
        expect(await e.rescued()).toEqual([]);
      }
    });

    it('deleted for good elsewhere: the draft has that edit', async () => {
      const { server, engines, from } = await devices(1);
      const a = engines[0]!;
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await a.sync();
      const { engine: b, race } = await racy(server, a);
      await b.sync();
      await updateItem(b, x, { body: 'one' });
      race.id = x;
      race.edit = () => updateItem(b, x, { body: 'one\ntwo' }).then(() => undefined);
      await purgeItems(a, [x]);
      await a.sync();
      await b.sync();
      expect(race.edit).toBeUndefined();
      expect(await b.storage.get(x)).toBeUndefined();
      const [d] = drafts(await b.rescued(), await b.storage.all());
      expect(d?.changes).toEqual([{ what: 'body', added: ['one', 'two'], removed: 0 }]);
    });

    it('moved elsewhere: that edit goes to the copy', async () => {
      const { server, engines, from, to } = await devices(1);
      const a = engines[0]!;
      const x = await createItem(a, from, { title: 'x', body: 'first', order: 'a0' });
      await a.sync();
      const { engine: b, race } = await racy(server, a);
      await b.sync();
      await updateItem(b, x, { body: 'first\none' });
      race.id = x;
      race.edit = () => updateItem(b, x, { body: 'first\none\ntwo' }).then(() => undefined);
      const copy = await moveTree(a, x, to);
      await a.sync();
      for (let i = 0; i < 2; i++) for (const e of [b, a]) await e.sync();
      expect(race.edit).toBeUndefined();
      for (const e of [a, b]) {
        expect((await fieldsOf(e, copy)).body).toBe('first\none\ntwo');
        expect(await e.rescued()).toEqual([]);
      }
    });

    it('a move here: that edit goes to the copy', async () => {
      const { server, engines, from, to } = await devices(1);
      const a = engines[0]!;
      const x = await createItem(a, from, { title: 'x', body: 'first', order: 'a0' });
      await a.sync();
      const { engine: b, race } = await racy(server, a);
      await b.sync();
      race.id = x;
      race.edit = () => updateItem(b, x, { body: 'first\nwhile moving' }).then(() => undefined);
      const copy = await moveTree(b, x, to);
      for (let i = 0; i < 2; i++) for (const e of [b, a]) await e.sync();
      expect(race.edit).toBeUndefined();
      for (const e of [a, b]) {
        expect((await fieldsOf(e, copy)).body).toBe('first\nwhile moving');
        expect(await e.rescued()).toEqual([]);
      }
    });
  });

  it("an edit here during a move, and another device's edit the pull then brings: both go to the copy (w8xUO174)", async () => {
    const { engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', body: 'first', order: 'a0' });
    for (const e of engines) await e.sync();
    await updateItem(a, x, { body: 'first\nfrom a' });
    await a.sync();
    // B, before hearing of it: moves x, and a checklist line lands on it while the move runs.
    const copy = await moveTree(b, x, to, null, async () => {
      await updateChecklist(b, x, { [await newId()]: { text: 'line from b', order: 'a0' } });
    });
    for (let i = 0; i < 2; i++) for (const e of [b, a]) await e.sync();
    for (const e of [a, b]) {
      const f = await fieldsOf(e, copy);
      expect(f.body).toBe('first\nfrom a');
      expect(Object.values(f.checklist ?? {}).map((l) => l.fields.text)).toEqual(['line from b']);
      expect(await e.rescued()).toEqual([]);
    }
  });

  it('a move that reaches the server late keeps what other devices synced to the task meanwhile', async () => {
    const { engines, from, to } = await devices(3);
    const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', body: 'first', order: 'a0' });
    for (const e of engines) await e.sync();
    // A edits and moves it while offline; B and C edit it and sync before A comes back.
    await updateItem(a, x, { body: 'first\nfrom a, before', priority: 3 });
    const copy = await moveTree(a, x, to);
    await updateItem(b, x, { body: 'first\nfrom b', title: 'x, renamed' });
    await updateChecklist(b, x, { [await newId()]: { text: 'line from b', order: 'a0' } });
    await b.sync();
    await c.sync();
    await createComment(c, x, { body: 'comment from c', author: userId });
    await updateItem(c, x, { completedAt: '2026-11-04T10:00:00.000Z' });
    await c.sync();
    await updateItem(a, copy, { body: 'first\nfrom a, before\nfrom a' });
    for (let i = 0; i < 2; i++) for (const e of engines) await e.sync();

    for (const e of engines) {
      expect(await e.storage.get(x)).toBeUndefined();
      const f = await fieldsOf(e, copy);
      expect(f.title).toBe('x, renamed');
      expect(f.body?.split('\n').sort()).toEqual(['first', 'from a', 'from a, before', 'from b']);
      expect(f.priority).toBe(3);
      expect(Object.values(f.checklist ?? {}).map((l) => l.fields.text)).toEqual(['line from b']);
      expect(f.completedAt).toBe('2026-11-04T10:00:00.000Z');
      expect(await contents(e)).toContainEqual(['comment', to, 'comment from c', copy]);
    }
    for (const e of engines) expect(await e.rescued()).toEqual([]);
  });

  it('a move while the task’s first push is on its way purges only that version', async () => {
    const { server, engines, from, to } = await devices(2);
    const [first, b] = engines as [SyncEngine, SyncEngine];
    await first.sync();
    let before: (() => Promise<void>) | undefined;
    let beforePurge: (() => Promise<void>) | undefined;
    const net = server.transport({
      beforePush: async () => {
        const run = before;
        before = undefined;
        await run?.();
      },
    });
    const a = await SyncEngine.create({
      storage: first.storage,
      transport: {
        ...net,
        push: async (req) => {
          const run = req.purges?.length ? beforePurge : undefined;
          if (run) beforePurge = undefined;
          await run?.();
          return net.push(req);
        },
      },
      userId,
      masterKey: (first as unknown as { masterKey: Uint8Array }).masterKey,
      historyHoldMs: 0,
    });
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    let copy = '';
    // A moves it while its first push is out (the copy can't know the seq it gets).
    before = async () => void (copy = await moveTree(a, x, to));
    // B renames it before A's purge goes out (after the copy: q5Nd8RtS).
    beforePurge = async () => {
      await b.sync();
      await updateItem(b, x, { title: 'renamed' });
      await b.sync();
    };
    await a.sync();
    for (let i = 0; i < 2; i++) for (const e of [a, b]) await e.sync();
    // Before, the purge went without a base: B's title was purged with the task.
    for (const e of [a, b]) {
      expect(await e.storage.get(x)).toBeUndefined();
      expect((await fieldsOf(e, copy)).title).toBe('renamed');
    }
  });

  it.each([
    ['and its purge right after', false],
    ['and its purge after the next pull, which brings the task no more', true],
  ])(
    'a move whose copy came before the task’s first push landed, %s, purges only that version (XI7eXG6V)',
    async (_, pulled) => {
      const { server, engines, from, to } = await devices(2);
      const [first, b] = engines as [SyncEngine, SyncEngine];
      await first.sync();
      let before: (() => Promise<void>) | undefined;
      const a = await SyncEngine.create({
        storage: first.storage,
        transport: server.transport({
          beforePush: async () => {
            const run = before;
            before = undefined;
            await run?.();
          },
        }),
        userId,
        masterKey: (first as unknown as { masterKey: Uint8Array }).masterKey,
        historyHoldMs: 0,
      });
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      // A copies it while its first push is out (seq 0 then); the push's answer is stored before
      // the move purges the original.
      let copy: Promise<string> | undefined;
      let landed!: () => void;
      const pushed = new Promise<void>((r) => (landed = r));
      before = async () => {
        let copied!: () => void;
        const made = new Promise<void>((r) => (copied = r));
        copy = moveTree(a, x, to, null, async () => {
          copied();
          await pushed;
        });
        await made;
      };
      await a.sync();
      expect((await a.storage.get(x))?.seq).toBeGreaterThan(0);
      if (pulled) await a.sync();
      landed();
      const id = await copy!;
      // B adds a checklist line after A's next pull, before A's push (or, as in the simulation,
      // A pulls it but can't read it yet: a key version it doesn't have).
      await b.sync();
      before = async () => {
        await updateChecklist(b, x, { [await newId()]: { text: 'line from b', order: 'a0' } });
        await b.sync();
      };
      await a.sync();
      for (let i = 0; i < 2; i++) for (const e of [a, b]) await e.sync();
      // Before, the purge went without a base: B's line was purged with the task.
      for (const e of [a, b]) {
        expect(await e.storage.get(x)).toBeUndefined();
        const f = await fieldsOf(e, id);
        expect(Object.values(f.checklist ?? {}).map((l) => l.fields.text)).toEqual(['line from b']);
        expect(await e.rescued()).toEqual([]);
      }
    },
  );

  it('a move moved on elsewhere before its copy reached the server keeps what came to the first copy (q5Nd8RtS)', async () => {
    const { server, engines, from, to } = await devices(3);
    const [a0, b0, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
    for (const e of [a0, b0, c]) await e.sync();
    const hooks = {
      aPush: undefined as (() => Promise<void>) | undefined,
      aPull: undefined as (() => Promise<void>) | undefined,
    };
    const once = <K extends keyof typeof hooks>(k: K) => {
      const run = hooks[k];
      hooks[k] = undefined;
      return run;
    };
    const rewire = async (e: SyncEngine, transport: Transport) =>
      SyncEngine.create({
        storage: e.storage,
        transport,
        userId,
        masterKey: (e as unknown as { masterKey: Uint8Array }).masterKey,
        historyHoldMs: 0,
      });
    const aNet = server.transport({ beforePush: async () => await once('aPush')?.() });
    const a = await rewire(a0, {
      ...aNet,
      pull: async (...args) => {
        await once('aPull')?.();
        return aNet.pull(...args);
      },
    });
    let bCut: (() => boolean) | undefined;
    const bNet = server.transport();
    const b = await rewire(b0, {
      ...bNet,
      push: (req) => (bCut?.() ? Promise.reject(new Error('offline')) : bNet.push(req)),
    });
    const x = await createItem(a, from, { title: 'x', body: 'one', order: 'a0' });
    for (const e of [a, b, c]) await e.sync();
    // A moves x; C, not having heard of it, adds a line to x and syncs just before A's purge
    // goes out: A keeps C's line for its copy y.
    const y = await moveTree(a, x, to);
    hooks.aPush = async () => {
      await updateItem(c, x, { body: 'one\nline from c' });
      await c.sync();
      // Before A's next pull, B moves y on to z, and its connection breaks off partway: only
      // what went out first reaches the server.
      hooks.aPull = async () => {
        await b.sync();
        const other = await createList(b, { name: 'Other', order: 'a2' });
        await moveTree(b, y, other);
        let pushes = 0;
        bCut = () => ++pushes > 1;
        await expect(b.sync()).rejects.toThrow('offline');
        bCut = undefined;
      };
    };
    await a.sync();
    for (let i = 0; i < 3; i++) for (const e of [a, b, c]) await e.sync();
    // Before, B's purge of y went before its copy z: A found y gone with no copy anywhere and let
    // C's line go.
    for (const e of [a, b, c]) {
      const tasks = (await e.storage.all()).filter((r) => r.payload?.type === 'item');
      expect(tasks.map((r) => (r.payload as ItemPayload).fields.body)).toEqual([
        'one\nline from c',
      ]);
      expect(await e.rescued()).toEqual([]);
    }
  });

  it('what others synced to a moved task whose copy was deleted for good meanwhile is no draft', async () => {
    const { engines, from, to } = await devices(2);
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    for (const e of engines) await e.sync();
    const copy = await moveTree(a, x, to);
    await purgeItems(a, [copy]);
    await updateItem(b, x, { title: 'renamed' });
    await b.sync();
    for (let i = 0; i < 2; i++) for (const e of engines) await e.sync();
    for (const e of engines) {
      expect(await e.storage.get(x)).toBeUndefined();
      expect(await e.rescued()).toEqual([]);
      expect(drafts(await e.rescued(), await e.storage.all())).toEqual([]);
    }
  });

  it('deleting for good still wins over what other devices synced meanwhile', async () => {
    const { engines, from } = await devices(2);
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    for (const e of engines) await e.sync();
    await purgeItems(a, [x]);
    await updateItem(b, x, { title: 'renamed' });
    await b.sync();
    for (let i = 0; i < 2; i++) for (const e of engines) await e.sync();
    for (const e of engines) {
      expect(await e.storage.get(x)).toBeUndefined();
      expect(await e.rescued()).toEqual([]);
    }
  });

  it('two tasks moved into each other’s list and nested under each other there settle in one list (bWtyqqbM)', async () => {
    const { server, engines, from, to } = await devices(3);
    const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    const y = await createItem(a, to, { title: 'y', order: 'a0' });
    for (const e of engines) await e.sync();
    // A moves x over to y and makes it y's subtask; B, not knowing, moves y over to x and makes
    // it x's. Each copy's parent is the other's original, which then follows its parent's copy.
    const x2 = await moveTree(a, x, to);
    await updateItem(a, x2, { parent: y });
    const y2 = await moveTree(b, y, from);
    await updateItem(b, y2, { parent: x });
    // In the trash, so a move of x doesn't take it along.
    await trashTree(b, y2);
    // One it adds to x hangs on the loop without being part of it.
    await createItem(b, from, { title: 'z', order: 'a0', parent: x });
    let settled = false;
    for (let round = 0; round < 6 && !settled; round++) {
      const seq = server.seq;
      for (const e of [c, a, b]) await e.sync();
      settled = server.seq === seq;
    }
    expect(settled).toBe(true);
    const there = await contents(a);
    for (const e of [b, c]) expect(await contents(e)).toEqual(there);
    // All in one list, one of the two under the other: the loop is cut where it would move them.
    const items = there.filter((r) => r[0] === 'item');
    expect(items.map((r) => r[2]).sort()).toEqual(['x', 'y', 'z']);
    expect(new Set(items.map((r) => r[1])).size).toBe(1);
    expect(items.filter((r) => r[3] === null)).toHaveLength(1);
    for (const e of engines) expect(await e.rescued()).toEqual([]);
  });

  it('a subtask added to a task that moved to a list one may only view waits for someone who may write there', async () => {
    const { server, engines, from, to } = await devices(2);
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    for (const e of engines) await e.sync();
    const copy = await moveTree(a, x, to);
    await a.sync();
    const sub = await createItem(b, from, { title: 'added', order: 'a0', parent: x });
    server.roles.set(to, 'viewer');
    for (let i = 0; i < 2; i++) await b.sync();
    // Moved there from here, it would never get to the server.
    expect((await b.storage.get(sub))?.spaceId).toBe(from);
    expect(server.records.get(`${from}/${sub}`)?.ciphertext).toBeTruthy();
    server.roles.delete(to);
    for (let i = 0; i < 2; i++) for (const e of [a, b]) await e.sync();
    for (const e of engines) {
      const items = (await contents(e)).filter((r) => r[0] === 'item');
      expect(items.map((r) => r.slice(1, 4)).sort()).toEqual([
        [to, 'added', copy],
        [to, 'x', null],
      ]);
    }
  });

  it('a comment two devices bring to where its task was moved keeps the edit made there since', async () => {
    const { server, engines, from, to } = await devices(3);
    const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
    const setNet = (e: SyncEngine, t: Transport) => {
      (e as unknown as { transport: Transport }).transport = t;
    };
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    for (const e of engines) await e.sync();
    // B's comment goes out just after A moved the task: it's left where the task was.
    await createComment(b, x, { body: 'Bread', author: userId });
    const copy = await moveTree(a, x, to);
    let first = true;
    setNet(
      b,
      server.transport({
        beforePush: async () => {
          if (first) await a.sync();
          first = false;
        },
      }),
    );
    await b.sync();
    // A brings it to the task and edits it there; its connection breaks before the old one goes.
    const net = server.transport();
    let online = false;
    setNet(a, {
      ...net,
      push: (req) =>
        online && !req.purges?.length ? net.push(req) : Promise.reject(new Error('offline')),
    });
    await expect(a.sync()).rejects.toThrow('offline');
    const brought = (await a.storage.bySpace(to)).filter((r) => r.payload?.type === 'comment');
    expect(brought).toHaveLength(1);
    await editComment(a, brought[0]!.id, 'Bread and milk');
    online = true;
    await expect(a.sync()).rejects.toThrow('offline');
    // C finds both. What it makes of them is all others see until A is back, if it ever is.
    for (const e of [c, b]) {
      await e.sync();
      expect((await contents(e)).filter((r) => r[0] === 'comment')).toEqual([
        ['comment', to, 'Bread and milk', copy],
      ]);
    }
  });

  it('brings a file added before a pull along to where the task was moved', async () => {
    const { server, engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    for (const e of [a, b]) await e.sync();
    // B adds a file, A renames the task after that; B's pull works, its push doesn't.
    await updateItem(b, x, {
      attachments: {
        f1: {
          t: b.now(),
          fields: { name: 'a.txt', type: 'text/plain', size: 1, key: 'k', addedAt: 'x' },
        },
      },
    });
    await new Promise((r) => setTimeout(r, 5));
    await updateItem(a, x, { title: 'renamed' });
    await a.sync();
    const copied: string[] = [];
    const net = {
      ...server.transport(),
      files: {
        copy: async (file: { space: string; id: string }, to: { space: string }) => {
          copied.push(`${file.space}/${file.id} to ${to.space}`);
        },
      } as unknown as NonNullable<Transport['files']>,
    };
    const setNet = (t: Transport) => {
      (b as unknown as { transport: Transport }).transport = t;
    };
    setNet({ ...net, push: () => Promise.reject(new Error('offline')) });
    await expect(b.sync()).rejects.toThrow('offline');
    expect((await fieldsOf(b, x)).title).toBe('renamed');

    const copy = await moveTree(a, x, to);
    await a.sync();
    setNet(net);
    await b.sync();
    expect(Object.keys((await fieldsOf(b, copy)).attachments ?? {})).toEqual(['f1']);
    expect(copied).toEqual([`${from}/f1 to ${to}`]);
  });

  describe("a file the server doesn't copy any more (8cg0xMcF)", () => {
    const file = { name: 'a.txt', type: 'text/plain', size: 1, key: 'k', addedAt: 'x' };
    const entry = (e: SyncEngine) => ({ f1: { t: e.now(), fields: file } });
    /** The file store: the lists in `left` answer 404, as after leaving one */
    const store = (e: SyncEngine, server: FakeServer, left: string[]) => {
      const there = new Map<string, string>();
      const files = {
        copy: async (
          f: { space: string; id: string },
          { space: to, item }: { space: string; item: string },
        ) => {
          if (left.includes(f.space) || !there.has(`${f.space}/${f.id}`)) throw new HttpError(404);
          there.set(`${to}/${f.id}`, item);
        },
        put: async (space: string, id: string, item: string) => {
          if (there.has(`${space}/${id}`)) throw new HttpError(409);
          there.set(`${space}/${id}`, item);
        },
        missing: async (asked: { space: string; id: string }[]) =>
          asked.filter((f) => !there.has(`${f.space}/${f.id}`)),
      } as unknown as NonNullable<Transport['files']>;
      (e as unknown as { transport: Transport }).transport = { ...server.transport(), files };
      return there;
    };
    const copy = async () => new Uint8Array([1]);
    const live = (attachments: object | undefined) =>
      Object.entries((attachments ?? {}) as Record<string, { fields: { deletedAt?: string } }>)
        .filter(([, a]) => !a.fields.deletedAt)
        .map(([id]) => id);

    it('added while another device moved the task: goes along, uploaded from here', async () => {
      const { server, engines, from, to } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      for (const e of [a, b]) await e.sync();
      const there = store(b, server, [from]);
      there.set(`${from}/f1`, x);
      await updateItem(b, x, { attachments: entry(b) });
      const moved = await moveTree(a, x, to);
      await a.sync();
      await b.sync();
      expect(live((await fieldsOf(b, moved)).attachments)).toEqual(['f1']);
      expect(await restoreFiles(b, copy)).toEqual({ uploaded: 1, failed: 0 });
      expect(there.get(`${to}/f1`)).toBe(moved);
      expect(await restoreFiles(b, copy)).toBeNull();
      await a.sync();
      expect(live((await fieldsOf(a, moved)).attachments)).toEqual(['f1']);
    });

    it('without a copy here the task still says which file is missing', async () => {
      const { server, engines, from, to } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      for (const e of [a, b]) await e.sync();
      store(b, server, [from]);
      await updateItem(b, x, { attachments: entry(b) });
      const moved = await moveTree(a, x, to);
      await a.sync();
      await b.sync();
      expect(await restoreFiles(b, async () => undefined)).toEqual({ uploaded: 0, failed: 0 });
      expect((await fieldsOf(b, moved)).attachments?.f1?.fields.name).toBe('a.txt');
    });

    it('brought over without its file by another device: the one with a copy uploads it', async () => {
      const { server, engines, from, to } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      for (const e of [a, b]) await e.sync();
      const there = store(b, server, [from]);
      const mine = entry(b);
      await updateItem(b, x, { attachments: mine });
      const moved = await moveTree(a, x, to);
      await updateItem(a, moved, { attachments: mine });
      await a.sync();
      await b.sync();
      expect(await restoreFiles(b, copy)).toEqual({ uploaded: 1, failed: 0 });
      expect(there.get(`${to}/f1`)).toBe(moved);
    });

    it("a move isn't held up by it: the task and its comment go with their files", async () => {
      const { server, engines, from, to } = await devices(1);
      const [a] = engines as [SyncEngine];
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await updateItem(a, x, { attachments: entry(a) });
      const c = await createComment(a, x, { body: 'c', author: userId });
      const r = (await a.storage.get(c))!;
      if (r.payload?.type !== 'comment') throw new Error('no comment');
      await a.write({ spaceId: from, id: c, keyId: r.keyId }, (cur) => ({
        ...(cur as typeof r.payload & object),
        fields: {
          ...r.payload!.fields,
          attachments: { f2: { t: a.now(), fields: file } },
        } as never,
      }));
      await a.sync();
      const there = store(a, server, []);
      const moved = await moveTree(a, x, to);
      expect(await restoreFiles(a, copy)).toEqual({ uploaded: 2, failed: 0 });
      expect(there.get(`${to}/f1`)).toBe(moved);
      const comment = (await a.storage.all()).find((r) => r.payload?.type === 'comment')!;
      expect(there.get(`${to}/f2`)).toBe(comment.id);
    });

    it('a round between the refused copy and the write of its record loses nothing', async () => {
      const { server, engines, from, to } = await devices(1);
      const [a] = engines as [SyncEngine];
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await updateItem(a, x, { attachments: entry(a) });
      const sub = await createItem(a, from, { title: 'sub', order: 'a0', parent: x });
      await updateItem(a, sub, { attachments: { f2: { t: a.now(), fields: file } } as never });
      await a.sync();
      const there = store(a, server, []);
      const { files } = (a as unknown as { transport: Transport }).transport;
      const refuse = files!.copy.bind(files);
      const between: unknown[] = [];
      files!.copy = async (f, ...rest) => {
        if (f.id === 'f2') between.push(await restoreFiles(a, copy));
        return refuse(f, ...rest);
      };
      const moved = await moveTree(a, x, to);
      // The old list's, which it still names; the new one's wait for their records.
      expect(between).toEqual([{ uploaded: 2, failed: 0 }]);
      // (f2, back in the old list, was copied from there.)
      expect(await restoreFiles(a, copy)).toEqual({ uploaded: 1, failed: 0 });
      expect(there.get(`${to}/f1`)).toBe(moved);
      expect(there.has(`${to}/f2`)).toBe(true);
      expect(await restoreFiles(a, copy)).toBeNull();
    });

    it('a file whose record never came is looked for a day, then no more', async () => {
      const { server, engines, from, to } = await devices(1);
      const [a] = engines as [SyncEngine];
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await updateItem(a, x, { attachments: entry(a) });
      const sub = await createItem(a, from, { title: 'sub', order: 'a0', parent: x });
      await updateItem(a, sub, { attachments: { f2: { t: a.now(), fields: file } } as never });
      await a.sync();
      store(a, server, []);
      const { files } = (a as unknown as { transport: Transport }).transport;
      const refuse = files!.copy.bind(files);
      files!.copy = async (f, ...rest) => {
        if (f.id === 'f2') throw new HttpError(500);
        return refuse(f, ...rest);
      };
      await expect(moveTree(a, x, to)).rejects.toThrow();
      await restoreFiles(a, copy);
      const [left] = await a.filesToCheck();
      expect(left).toMatchObject({ space: to, id: 'f1' });
      await a.storage.setMeta(
        'filesToCheck',
        JSON.stringify([{ ...left!, since: left!.since! - 25 * 3600_000 }]),
      );
      await restoreFiles(a, copy);
      expect(await a.filesToCheck()).toEqual([]);
    });

    it('a server with attachments off stops the move, and a kept change waits', async () => {
      const { server, engines, from, to } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      const y = await createItem(a, from, { title: 'y', order: 'a1' });
      for (const e of [a, b]) await e.sync();
      const there = store(b, server, []);
      const { files } = (b as unknown as { transport: Transport }).transport;
      const works = files!.copy.bind(files);
      files!.copy = async () => {
        throw new HttpError(404, 'files_off');
      };
      there.set(`${from}/f1`, x);
      await updateItem(b, x, { attachments: entry(b) });
      await expect(moveTree(b, x, to)).rejects.toThrow();
      expect((await b.storage.get(x))?.payload).toBeDefined();
      await updateItem(b, y, { title: 'y2' });
      const [mx, my] = [await moveTree(a, x, to), await moveTree(a, y, to)];
      await a.sync();
      await b.sync();
      // What has no files is brought over; what has them waits.
      expect((await fieldsOf(b, my)).title).toBe('y2');
      expect(live((await fieldsOf(b, mx)).attachments)).toEqual([]);
      expect((await b.rescued()).map((r) => r.id)).toEqual([x]);
      files!.copy = works;
      await b.sync();
      expect(live((await fieldsOf(b, mx)).attachments)).toEqual(['f1']);
      expect(there.get(`${to}/f1`)).toBe(mx);
    });

    it('a draft of a list that was left: restored with its file', async () => {
      const { server, engines, from, to } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      for (const e of [a, b]) await e.sync();
      const there = store(b, server, [from]);
      await updateItem(b, x, { title: 'changed', attachments: entry(b) });
      await purgeItems(a, [x]);
      await a.sync();
      await b.sync();
      const [draft] = drafts(await b.rescued(), await b.storage.all());
      const again = await restoreDraft(b, draft!.id, to, new Date().toISOString());
      expect(live((await fieldsOf(b, again)).attachments)).toEqual(['f1']);
      expect(await restoreFiles(b, copy)).toEqual({ uploaded: 1, failed: 0 });
      expect([...there.values()]).toContain(again);
    });
  });

  it('a file removed before the move stays removed when another device edited the task', async () => {
    const { server, engines, from, to } = await devices();
    const [a, b] = engines as [SyncEngine, SyncEngine];
    const file = { name: 'a.txt', type: 'text/plain', size: 1, key: 'k', addedAt: 'x' };
    const entry = (e: SyncEngine, fields: object) => ({ f1: { t: e.now(), fields } }) as never;
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await updateItem(a, x, { attachments: entry(a, file) });
    for (const e of [a, b]) await e.sync();
    // (Later than the first device's own words, not in the same millisecond.)
    await new Promise((r) => setTimeout(r, 5));
    await updateItem(b, x, { title: 'renamed offline' });
    const deletedAt = new Date().toISOString();
    await updateItem(a, x, { attachments: entry(a, { ...file, deletedAt }) });
    const copy = await moveTree(a, x, to);
    // Its name and key don't go along either.
    expect(JSON.stringify((await fieldsOf(a, copy)).attachments ?? {})).not.toContain('a.txt');
    await a.sync();
    const copied: string[] = [];
    (b as unknown as { transport: Transport }).transport = {
      ...server.transport(),
      files: {
        copy: async (f: { id: string }) => void copied.push(f.id),
      } as unknown as NonNullable<Transport['files']>,
    };
    // The second device's edit goes into the copy, and back to the first device.
    for (const e of [b, a, b, a]) await e.sync();
    for (const e of [a, b]) {
      const f = await fieldsOf(e, copy);
      expect(f.title).toBe('renamed offline');
      const live = Object.values(f.attachments ?? {}).filter((e) => !e!.fields.deletedAt);
      expect(live).toEqual([]);
      expect(JSON.stringify(f.attachments ?? {})).not.toContain('a.txt');
    }
    expect(copied).toEqual([]);
  });

  it('a move that fails halfway leaves the task and its subtasks where they were', async () => {
    const { server, engines, from, to } = await devices();
    const [a] = engines as [SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    const kid = await createItem(a, from, { title: 'kid', order: 'a0', parent: x });
    await updateItem(a, kid, {
      attachments: {
        f1: {
          t: a.now(),
          fields: { name: 'a.txt', type: 'text/plain', size: 1, key: 'k', addedAt: 'x' },
        },
      },
    });
    const failing = {
      ...server.transport(),
      files: {
        copy: () => Promise.reject(new Error('offline')),
      } as unknown as NonNullable<Transport['files']>,
    };
    (a as unknown as { transport: Transport }).transport = failing;
    await expect(moveTree(a, x, to)).rejects.toThrow('offline');
    expect((await contents(a)).filter((r) => r[0] === 'item')).toEqual([
      ['item', from, 'kid', x],
      ['item', from, 'x', null],
    ]);
  });

  describe('drafts: kept changes with nowhere to go (Activity › Drafts)', () => {
    const itemsIn = async (e: SyncEngine, space: string) =>
      (await e.storage.bySpace(space)).flatMap((r) =>
        r.payload?.type === 'item' ? [{ id: r.id, ...r.payload.fields }] : [],
      );
    const commentsOn = async (e: SyncEngine, item: string) =>
      (await e.storage.all())
        .flatMap((r) =>
          r.payload?.type === 'comment' && r.payload.fields.item === item
            ? [r.payload.fields.body]
            : [],
        )
        .sort();

    it('a task deleted for good meanwhile is a draft with what was changed here; Restore makes it a task again', async () => {
      const { engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const inbox = await createList(a, { name: 'Inbox', order: 'a', inbox: true });
      const x = await createItem(a, from, { title: 'Plan trip', body: 'flights', order: 'a0' });
      const first = await createComment(a, x, { body: 'first', author: userId });
      await a.sync();
      await b.sync();
      // B, offline: a line in the description, a checklist line, a date, a comment edited and
      // one written.
      await updateItem(b, x, {
        body: 'flights\nnotes from the train',
        start: { date: '2026-12-01', time: null },
      });
      await updateChecklist(b, x, { l1: { text: 'book seats', order: 'a0' } });
      await editComment(b, first, 'first, edited');
      await createComment(b, x, { body: 'written later', author: userId });
      // A: to the trash, then deleted for good.
      await deleteItem(a, x);
      await purgeItems(a, [x]);
      await a.sync();
      await b.sync();
      expect(await b.storage.get(x)).toBeUndefined();

      const all = drafts(await b.rescued(), await b.storage.all());
      expect(all).toHaveLength(1);
      const d = all[0]!;
      expect(d).toMatchObject({ id: x, type: 'item', spaceId: from, title: 'Plan trip' });
      expect(d.with).toEqual([first]);
      expect(d.left).toHaveLength(1);
      expect(d.changes).toEqual([
        { what: 'body', added: ['notes from the train'], removed: 0 },
        { what: 'checklist', count: 1 },
        { what: 'dates' },
        { what: 'comments', count: 2 },
      ]);
      expect(d.changedAt).toBeGreaterThan(0);
      expect(draftFate(await b.storage.all(), d)).toEqual({ how: 'deleted', by: userId });

      const task = await restoreDraft(b, x, inbox);
      expect(await b.rescued()).toEqual([]);
      expect(drafts(await b.rescued(), await b.storage.all())).toEqual([]);
      await b.sync();
      await a.sync();
      for (const e of [a, b]) {
        const [t, ...more] = (await itemsIn(e, from)).filter((i) => i.title === 'Plan trip');
        expect(more).toEqual([]);
        expect(t).toMatchObject({
          id: task,
          body: 'flights\nnotes from the train',
          start: { date: '2026-12-01', time: null },
          formerIds: [x],
        });
        expect(t!.deletedAt ?? null).toBeNull();
        expect(t!.checklist?.l1?.fields.text).toBe('book seats');
        expect(await commentsOn(e, task)).toEqual(['first, edited', 'written later']);
      }
    });

    it('Let go forgets it here, and deletes the comments left on it for good', async () => {
      const { engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await a.sync();
      await b.sync();
      await updateItem(b, x, { title: 'x, renamed' });
      const late = await createComment(b, x, { body: 'late', author: userId });
      await purgeItems(a, [x]);
      await a.sync();
      await b.sync();
      await a.sync();
      expect(await a.storage.get(late)).toBeDefined();
      const [d] = drafts(await b.rescued(), await b.storage.all());
      expect(d?.changes).toEqual([
        { what: 'title', title: 'x, renamed' },
        { what: 'comments', count: 1 },
      ]);
      await letGoDraft(b, x);
      expect(await b.rescued()).toEqual([]);
      await b.sync();
      await a.sync();
      for (const e of [a, b]) expect(await e.storage.get(late)).toBeUndefined();
    });

    it("a task moved to a list this user can't edit: the draft says so, Restore puts it back where it was", async () => {
      const { server, engines, from, to } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const inbox = await createList(a, { name: 'Inbox', order: 'a', inbox: true });
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await a.sync();
      await b.sync();
      await updateItem(b, x, { completedAt: '2026-11-03T10:00:00.000Z', tags: ['home'] });
      await moveTree(a, x, to);
      await a.sync();
      server.roles.set(to, 'viewer');
      await b.sync();
      const [d] = drafts(await b.rescued(), await b.storage.all());
      expect(d?.changes).toEqual([{ what: 'completed' }, { what: 'tags' }]);
      expect(draftFate(await b.storage.all(), d!)).toEqual({ how: 'moved', by: userId, to });
      const task = await restoreDraft(b, x, inbox);
      expect(await itemsIn(b, from)).toEqual([
        expect.objectContaining({ id: task, title: 'x', tags: ['home'], formerIds: [x] }),
      ]);
    });

    it('Restore brings the files back too, and a comment as it was: edited, written by an agent', async () => {
      const { server, engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const inbox = await createList(a, { name: 'Inbox', order: 'a', inbox: true });
      const x = await createItem(a, from, { title: 'Plan trip', order: 'a0' });
      const file = (name: string) => ({
        t: a.now(),
        fields: { name, type: 'text/plain', size: 1, key: 'k', addedAt: 'x' },
      });
      const c = await createComment(a, x, {
        body: 'booked',
        author: userId,
        via: 'mcp',
        attachments: { f2: file('seat.png') },
      });
      const mine = await createComment(a, x, { body: 'thanks', author: userId });
      await a.sync();
      await b.sync();
      await updateItem(b, x, { attachments: { f1: file('ticket.pdf') } });
      await editComment(b, c, 'booked, seat 12', '2026-11-03T10:00:00.000Z');
      await editComment(b, mine, 'thanks!', '2026-11-03T11:00:00.000Z');
      await purgeItems(a, [x]);
      await a.sync();
      await b.sync();
      const [d] = drafts(await b.rescued(), await b.storage.all());
      expect(d!.changes).toEqual([
        { what: 'files', count: 1 },
        { what: 'comments', count: 2 },
      ]);
      const copied: string[] = [];
      (b as unknown as { transport: Transport }).transport = {
        ...server.transport(),
        files: {
          copy: async (f: { id: string }) => void copied.push(f.id),
        } as unknown as NonNullable<Transport['files']>,
      };
      const task = await restoreDraft(b, x, inbox);
      expect(copied.sort()).toEqual(['f1', 'f2']);
      const names = (f: { attachments?: object }) =>
        Object.values((f.attachments ?? {}) as Record<string, { fields: { name: string } }>).map(
          (e) => e.fields.name,
        );
      const [t] = await itemsIn(b, from);
      expect(names(t!)).toEqual(['ticket.pdf']);
      const comments = (await b.storage.all()).flatMap((r) =>
        r.payload?.type === 'comment' && r.payload.fields.item === task ? [r.payload.fields] : [],
      );
      const agents = comments.find((f) => f.body === 'booked, seat 12')!;
      expect(names(agents)).toEqual(['seat.png']);
      expect(agents.via).toBe('mcp');
      expect(agents.editedAt).toBe('2026-11-03T10:00:00.000Z');
      const own = comments.find((f) => f.body === 'thanks!')!;
      expect(names(own)).toEqual([]);
      expect(own.via ?? null).toBeNull();
      expect(own.editedAt).toBe('2026-11-03T11:00:00.000Z');
    });

    it('Let go of a task lets go of its subtasks and comments with it: none come back as drafts', async () => {
      const { engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'Trip', order: 'a0' });
      const sub = await createItem(a, from, { title: 'Socks', order: 'a0', parent: x });
      const c = await createComment(a, x, { body: 'first', author: userId });
      await a.sync();
      await b.sync();
      await updateItem(b, x, { body: 'the big bag' });
      await updateItem(b, sub, { body: 'wool' });
      await editComment(b, c, 'first, edited');
      await purgeItems(a, [sub, x]);
      await a.sync();
      await b.sync();
      expect(drafts(await b.rescued(), await b.storage.all()).map((d) => d.id)).toEqual([x]);
      await letGoDraft(b, x);
      expect(drafts(await b.rescued(), await b.storage.all())).toEqual([]);
      expect(await b.rescued()).toEqual([]);
    });

    it('drafts kept in the same sync come newest change first', async () => {
      const { engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const ids = [];
      for (const title of ['one', 'two', 'three'])
        ids.push(await createItem(a, from, { title, order: 'a0' }));
      await a.sync();
      await b.sync();
      for (const id of [ids[1]!, ids[0]!, ids[2]!]) await updateItem(b, id, { body: 'b' });
      await purgeItems(a, ids);
      await a.sync();
      await b.sync();
      expect(drafts(await b.rescued()).map((d) => d.title)).toEqual(['three', 'one', 'two']);
    });

    it('a list gone meanwhile: Restore puts the task in the Inbox', async () => {
      const { engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const inbox = await createList(a, { name: 'Inbox', order: 'a', inbox: true });
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await a.sync();
      await b.sync();
      await updateItem(b, x, { priority: 2 });
      await purgeItems(a, [x]);
      await updateList(a, from, { deletedAt: new Date().toISOString() });
      await a.sync();
      await b.sync();
      const task = await restoreDraft(b, x, inbox);
      expect(await itemsIn(b, inbox)).toEqual([
        expect.objectContaining({ id: task, title: 'x', priority: 2 }),
      ]);
      expect(await itemsIn(b, from)).toEqual([]);
    });

    it('a list deleted for good elsewhere: what was changed in it here are drafts, Restore puts them in the Inbox (70gVtpZq)', async () => {
      const { engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const inbox = await createList(a, { name: 'Inbox', order: 'a', inbox: true });
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      const untouched = await createItem(a, from, { title: 'untouched', order: 'a1' });
      await a.sync();
      await b.sync();
      // B, offline: edits one task and writes a new one in the list.
      await updateItem(b, x, { body: 'written offline' });
      const y = await createItem(b, from, { title: 'new offline', order: 'a2' });
      await a.deleteSpace(from);
      await a.sync();
      await b.sync();
      for (const id of [x, y, untouched]) expect(await b.storage.get(id)).toBeUndefined();
      const all = drafts(await b.rescued(), await b.storage.all());
      expect(all.map((d) => [d.id, d.spaceId, d.title]).sort()).toEqual(
        [
          [x, from, 'x'],
          [y, from, 'new offline'],
        ].sort(),
      );
      for (const id of [x, y]) await restoreDraft(b, id, inbox);
      await b.sync();
      await a.sync();
      expect((await itemsIn(a, inbox)).map((i) => [i.title, i.body ?? null]).sort()).toEqual([
        ['new offline', null],
        ['x', 'written offline'],
      ]);
      expect(await b.rescued()).toEqual([]);
    });

    it("a list deleted for good between this device's pull and push: its changes are drafts too (70gVtpZq)", async () => {
      const { server, engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await a.sync();
      await b.sync();
      await updateItem(b, x, { body: 'written offline' });
      let once = true;
      (b as unknown as { transport: Transport }).transport = server.transport({
        beforePush: async () => {
          if (!once) return;
          once = false;
          await a.deleteSpace(from);
          await a.sync();
        },
      });
      await b.sync();
      expect(await b.storage.get(x)).toBeUndefined();
      const [d, ...more] = drafts(await b.rescued(), await b.storage.all());
      expect(more).toEqual([]);
      expect(d).toMatchObject({ id: x, spaceId: from, title: 'x' });
      expect(d!.changes).toEqual([{ what: 'body', added: ['written offline'], removed: 0 }]);
    });

    it('a list this device deleted keeps nothing as drafts (70gVtpZq)', async () => {
      const { engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      await a.sync();
      await b.sync();
      await updateItem(b, x, { body: 'written offline' });
      await b.deleteSpace(from);
      await b.sync();
      await a.sync();
      for (const e of [a, b]) {
        expect(await e.storage.get(x)).toBeUndefined();
        expect(await e.rescued()).toEqual([]);
      }
    });

    it("a comment edited here whose task went for good: the task comes along, so it's restored with it", async () => {
      const { engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const inbox = await createList(a, { name: 'Inbox', order: 'a', inbox: true });
      const x = await createItem(a, from, { title: 'Call the vet', order: 'a0' });
      const c = await createComment(a, x, { body: 'ask about', author: userId });
      await a.sync();
      await b.sync();
      await editComment(b, c, 'ask about the shots');
      await purgeItems(a, [x]);
      await a.sync();
      await b.sync();
      const [d, ...more] = drafts(await b.rescued(), await b.storage.all());
      expect(more).toEqual([]);
      expect(d).toMatchObject({ id: x, type: 'item', title: 'Call the vet', with: [c] });
      expect(d!.changes).toEqual([{ what: 'comments', count: 1 }]);
      const task = await restoreDraft(b, x, inbox);
      expect(await commentsOn(b, task)).toEqual(['ask about the shots']);
    });

    it('a comment written offline on a task deleted for good meanwhile: a draft here, and Restore brings both back (Kw8dzUlF)', async () => {
      const { engines, from } = await devices(3);
      const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
      const inbox = await createList(a, { name: 'Inbox', order: 'a', inbox: true });
      const x = await createItem(a, from, { title: 'Call the vet', order: 'a0' });
      await createComment(a, x, { body: 'seen by all', author: userId });
      const sync = async () => {
        for (let i = 0; i < 2; i++) for (const e of [a, b, c]) await e.sync();
      };
      await sync();
      const written = await createComment(b, x, { body: 'ask about the shots', author: userId });
      await purgeItems(a, [x]);
      await sync();
      const [d, ...more] = drafts(await b.rescued(), await b.storage.all());
      expect(more).toEqual([]);
      expect(d).toMatchObject({ id: x, title: 'Call the vet', with: [], left: [written] });
      expect(d!.changes).toEqual([{ what: 'comments', count: 1 }]);
      // Only where it was written: restored on two devices, the task would be there twice.
      for (const e of [a, c]) expect(drafts(await e.rescued(), await e.storage.all())).toEqual([]);
      const task = await restoreDraft(b, x, inbox);
      await sync();
      for (const e of [a, b, c]) {
        expect((await itemsIn(e, from)).map((i) => [i.id, i.title])).toEqual([
          [task, 'Call the vet'],
        ]);
        expect(await commentsOn(e, task)).toEqual(['ask about the shots']);
        expect(drafts(await e.rescued(), await e.storage.all())).toEqual([]);
      }
    });

    it('a task kept for a comment stays deleted for the others in a shared list and on every device (Kw8dzUlF)', async () => {
      const { server, engines, from } = await devices(3);
      const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
      server.members.set(from, 2);
      const x = await createItem(a, from, { title: 'Call the vet', order: 'a0' });
      for (const e of [a, b, c]) await e.sync();
      const written = await createComment(b, x, { body: 'ask about the shots', author: userId });
      await purgeItems(a, [x]);
      await a.sync();
      const before = server.pushes.length;
      for (let i = 0; i < 3; i++) for (const e of [b, a, c]) await e.sync();
      expect(drafts(await b.rescued(), await b.storage.all()).map((d) => d.id)).toEqual([x]);
      // What isn't on the server reaches nobody: the comment went up, never the task.
      const sent = server.pushes.slice(before).flatMap((p) => p.records.map((r) => r.id));
      expect(sent).toContain(written);
      expect(sent).not.toContain(x);
      expect(server.records.get(`${from}/${x}`)).toMatchObject({ ciphertext: null });
      for (const e of [a, b, c]) {
        expect(await itemsIn(e, from)).toEqual([]);
        expect(await e.storage.get(x)).toBeUndefined();
      }
    });

    it('a comment written offline on a task moved meanwhile goes to its copy, and is no draft (Kw8dzUlF)', async () => {
      const { engines, from, to } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'Call the vet', order: 'a0' });
      await a.sync();
      await b.sync();
      await createComment(b, x, { body: 'ask about the shots', author: userId });
      const copy = await moveTree(a, x, to);
      await a.sync();
      await b.sync();
      expect(await commentsOn(b, copy)).toEqual(['ask about the shots']);
      expect(await b.rescued()).toEqual([]);
    });

    it('Let go of a task kept for a comment deletes the comment everywhere (Kw8dzUlF)', async () => {
      const { engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'Call the vet', order: 'a0' });
      await a.sync();
      await b.sync();
      await createComment(b, x, { body: 'ask about the shots', author: userId });
      await purgeItems(a, [x]);
      for (const e of [a, b, a]) await e.sync();
      expect(await commentsOn(a, x)).toEqual(['ask about the shots']);
      await letGoDraft(b, x);
      expect(await b.rescued()).toEqual([]);
      for (const e of [b, a]) {
        await e.sync();
        expect(await commentsOn(e, x)).toEqual([]);
      }
    });

    it("Let go leaves another member's comment, which they have a draft of themselves (Kw8dzUlF)", async () => {
      const { engines, from } = await devices(3);
      const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'Call the vet', order: 'a0' });
      for (const e of [a, b, c]) await e.sync();
      await createComment(b, x, { body: 'mine', author: userId });
      await createComment(c, x, { body: 'theirs', author: await newId() });
      await purgeItems(a, [x]);
      for (let i = 0; i < 2; i++) for (const e of [a, b, c]) await e.sync();
      await letGoDraft(b, x);
      for (let i = 0; i < 2; i++) for (const e of [b, a, c]) await e.sync();
      for (const e of [a, b, c]) expect(await commentsOn(e, x)).toEqual(['theirs']);
      expect(await b.rescued()).toEqual([]);
      expect(drafts(await c.rescued(), await c.storage.all()).map((d) => d.id)).toEqual([x]);
    });

    it('a comment only deleted here, or sent again as it was, makes no draft of its deleted task (Kw8dzUlF)', async () => {
      const { engines, from } = await devices(3);
      const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'Call the vet', order: 'a0' });
      for (const e of [a, b, c]) await e.sync();
      // Deleted by a device that hadn't seen the comments: they stay.
      const gone = await createComment(b, x, { body: 'take back', author: userId });
      const same = await createComment(c, x, { body: 'as it was', author: userId });
      await purgeItems(a, [x]);
      for (const e of [c, b]) await e.sync();
      expect((await b.storage.get(same))?.dirty).toBe(false);
      await deleteComment(b, gone, new Date().toISOString());
      await b.storage.modify([same], (r) => (r ? { ...r, dirty: true, rev: r.rev + 1 } : r));
      for (const e of [a, b]) await e.sync();
      expect(await b.storage.get(x)).toBeUndefined();
      expect(await b.rescued()).toEqual([]);
    });

    it('a comment already sent when its task is deleted for good by somebody who had not seen it: a draft where it was written (Kw8dzUlF)', async () => {
      const { engines, from } = await devices(3);
      const [a, b, c] = engines as [SyncEngine, SyncEngine, SyncEngine];
      const inbox = await createList(a, { name: 'Inbox', order: 'a', inbox: true });
      const x = await createItem(a, from, { title: 'Call the vet', order: 'a0' });
      for (const e of [a, b, c]) await e.sync();
      const written = await createComment(b, x, { body: 'ask about the shots', author: userId });
      for (const e of [b, c]) await e.sync();
      expect((await b.storage.get(written))?.dirty).toBe(false);
      await purgeItems(a, [x]);
      for (let i = 0; i < 2; i++) for (const e of [a, b, c]) await e.sync();
      const [d, ...more] = drafts(await b.rescued(), await b.storage.all());
      expect(more).toEqual([]);
      expect(d).toMatchObject({ id: x, title: 'Call the vet', with: [], left: [written] });
      for (const e of [a, c]) expect(drafts(await e.rescued(), await e.storage.all())).toEqual([]);
      const task = await restoreDraft(b, x, inbox);
      for (let i = 0; i < 2; i++) for (const e of [b, a, c]) await e.sync();
      for (const e of [a, b, c]) {
        expect((await itemsIn(e, from)).map((i) => i.id)).toEqual([task]);
        expect(await commentsOn(e, task)).toEqual(['ask about the shots']);
        expect(await e.rescued()).toEqual([]);
      }
    });

    it('a comment deleted along with its task makes no draft, also when the task goes first (Kw8dzUlF)', async () => {
      const { server, engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'Call the vet', order: 'a0' });
      const y = await createItem(a, from, { title: 'Buy food', order: 'a1' });
      for (const e of [a, b]) await e.sync();
      await createComment(b, x, { body: 'seen', author: userId });
      const late = await createComment(b, y, { body: 'seen too', author: userId });
      for (const e of [b, a]) await e.sync();
      await purgeItems(a, [x]);
      for (const e of [a, b]) await e.sync();
      expect(await b.rescued()).toEqual([]);
      // Two deletions, and this device hears of the task's alone.
      await a.purge([y]);
      for (const e of [a, b]) await e.sync();
      expect(drafts(await b.rescued(), await b.storage.all()).map((d) => d.id)).toEqual([y]);
      await a.purge([late]);
      for (const e of [a, b]) await e.sync();
      expect(await b.storage.get(late)).toBeUndefined();
      expect(await b.rescued()).toEqual([]);
      expect([...server.records.values()].filter((r) => r.id === late && r.ciphertext)).toEqual([]);
    });

    it("a task's comments are deleted for good before it, for a device that gets only part of that (Kw8dzUlF)", async () => {
      const { server, engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'Call the vet', order: 'a0' });
      const seen = await createComment(a, x, { body: 'seen', author: userId });
      for (const e of [a, b]) await e.sync();
      await purgeItems(a, [x]);
      await a.sync();
      const at = (id: string) => server.records.get(`${from}/${id}`)!;
      expect([at(seen).ciphertext, at(x).ciphertext]).toEqual([null, null]);
      expect(at(seen).seq).toBeLessThan(at(x).seq);
    });

    it('a task kept for a comment goes with it, also when it was moved to a list only viewed here (Kw8dzUlF)', async () => {
      const { server, engines, from, to } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'Call the vet', order: 'a0' });
      for (const e of [a, b]) await e.sync();
      const written = await createComment(b, x, { body: 'ask about the shots', author: userId });
      await moveTree(a, x, to);
      await a.sync();
      server.roles.set(to, 'viewer');
      await b.sync();
      expect((await b.rescued()).map((r) => r.id)).toContain(x);
      // No draft: the task is there, in the other list.
      expect(drafts(await b.rescued(), await b.storage.all())).toEqual([]);
      await a.sync();
      await a.purge([written]);
      for (const e of [a, b, b]) await e.sync();
      expect(await b.storage.get(written)).toBeUndefined();
      expect(await b.rescued()).toEqual([]);
    });

    it("an edited comment whose deletion comes before its task's keeps the task in its draft (Kw8dzUlF)", async () => {
      const { engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'Call the vet', order: 'a0' });
      const c = await createComment(a, x, { body: 'ask', author: userId });
      for (const e of [a, b]) await e.sync();
      await editComment(b, c, 'ask about the shots');
      await a.purge([c]);
      for (const e of [a, b]) await e.sync();
      await a.purge([x]);
      for (const e of [a, b]) await e.sync();
      const [d, ...more] = drafts(await b.rescued(), await b.storage.all());
      expect(more).toEqual([]);
      expect(d).toMatchObject({ id: x, title: 'Call the vet', with: [c] });
    });

    it('a comment already sent on a task that was in the trash here makes no draft when the trash is emptied (Kw8dzUlF)', async () => {
      const { engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'Call the vet', order: 'a0' });
      for (const e of [a, b]) await e.sync();
      await createComment(b, x, { body: 'long ago', author: userId });
      await b.sync();
      await updateItem(b, x, { deletedAt: new Date().toISOString() });
      await b.sync();
      await a.purge([x]);
      for (const e of [a, b]) await e.sync();
      expect(await b.storage.get(x)).toBeUndefined();
      expect(await b.rescued()).toEqual([]);
    });

    it('a device away while its commented task was in the trash gets no draft when the server empties that (Kw8dzUlF)', async () => {
      const { server, engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const x = await createItem(a, from, { title: 'Call the vet', order: 'a0' });
      for (const e of [a, b]) await e.sync();
      const seen = await createComment(b, x, { body: 'seen', author: userId });
      for (const e of [b, a]) await e.sync();
      await trashTree(a, x);
      await a.sync();
      // As the server's hourly job does with what has been in the trash for 30 days: the comment
      // went there with its task.
      const due = [...server.records].filter(([, r]) => r.trashed);
      expect(due.map(([, r]) => r.id).sort()).toEqual([x, seen].sort());
      for (const [key, { trashed: _, ...r }] of due)
        server.records.set(key, { ...r, ciphertext: null, seq: ++server.seq });
      await b.sync();
      for (const id of [x, seen]) expect(await b.storage.get(id)).toBeUndefined();
      expect(await b.rescued()).toEqual([]);
    });

    it('a comment deleted for good elsewhere, its task still there: Restore puts it back on the task', async () => {
      const { engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const inbox = await createList(a, { name: 'Inbox', order: 'a', inbox: true });
      const x = await createItem(a, from, { title: 'x', order: 'a0' });
      const c = await createComment(a, x, { body: 'one', author: userId });
      await a.sync();
      await b.sync();
      await editComment(b, c, 'one, edited');
      await a.purge([c]);
      await a.sync();
      await b.sync();
      const [d] = drafts(await b.rescued(), await b.storage.all());
      expect(d).toMatchObject({ id: c, type: 'comment', item: x, title: 'x' });
      expect(d!.changes).toEqual([{ what: 'comment', body: 'one, edited' }]);
      expect(await restoreDraft(b, c, inbox)).toBe(x);
      await b.sync();
      await a.sync();
      expect(await commentsOn(a, x)).toEqual(['one, edited']);
    });

    it('Restore puts a task back in its section and under its task, with its subtasks', async () => {
      const { engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const inbox = await createList(a, { name: 'Inbox', order: 'a', inbox: true });
      const section = await createSection(a, from, { name: 'Week 1', order: 'a0' });
      const top = await createItem(a, from, { title: 'Trip', order: 'a0', section });
      const x = await createItem(a, from, { title: 'Pack', order: 'a0', section, parent: top });
      const sub = await createItem(a, from, { title: 'Socks', order: 'a0', section, parent: x });
      await a.sync();
      await b.sync();
      await updateItem(b, x, { body: 'the big bag' });
      await updateItem(b, sub, { body: 'wool' });
      await purgeItems(a, [sub, x]);
      await a.sync();
      await b.sync();
      const [d, ...more] = drafts(await b.rescued(), await b.storage.all());
      expect(more).toEqual([]);
      expect(d!.changes).toEqual([
        { what: 'body', added: ['the big bag'], removed: 0 },
        { what: 'subtasks', count: 1 },
      ]);
      const task = await restoreDraft(b, x, inbox);
      const items = await itemsIn(b, from);
      expect(items.find((i) => i.id === task)).toMatchObject({
        title: 'Pack',
        body: 'the big bag',
        section,
        parent: top,
      });
      expect(items.find((i) => i.title === 'Socks')).toMatchObject({ body: 'wool', parent: task });
    });

    it('Restore into the Inbox leaves behind what only the old list has: section, parent, assignee', async () => {
      const { engines, from } = await devices();
      const [a, b] = engines as [SyncEngine, SyncEngine];
      const inbox = await createList(a, { name: 'Inbox', order: 'a', inbox: true });
      const section = await createSection(a, from, { name: 'Week 1', order: 'a0' });
      const top = await createItem(a, from, { title: 'Trip', order: 'a0' });
      const former = crypto.randomUUID();
      const x = await createItem(a, from, {
        title: 'Pack',
        order: 'a0',
        section,
        parent: top,
        assignee: userId,
        assignedBy: userId,
        formerIds: [former],
      });
      await a.sync();
      await b.sync();
      // In the trash as this device last saw it: restored it's no longer there.
      await updateItem(b, x, { body: 'the big bag', deletedAt: new Date().toISOString() });
      await a.deleteSpace(from);
      await a.sync();
      await b.sync();
      const task = await restoreDraft(b, x, inbox);
      const [t, ...more] = await itemsIn(b, inbox);
      expect(more).toEqual([]);
      expect(t).toMatchObject({ id: task, title: 'Pack', body: 'the big bag' });
      // Links from before an earlier move still lead to it.
      expect(t!.formerIds).toEqual([former, x]);
      for (const left of ['section', 'parent', 'assignee', 'assignedBy', 'deletedAt'] as const)
        expect(t![left] ?? null, left).toBeNull();
    });
  });

  describe('mergeIntoMoved', () => {
    const hlc = new Hlc('dev0000001', () => Date.parse('2026-11-03T12:00:00Z'));
    const item = (fields: Record<string, unknown>, t: string, ts?: Record<string, string>) =>
      ({ type: 'item', schema: 1, t, ...(ts ? { ts } : {}), fields }) as unknown as ItemPayload;

    it('takes what changed here since the last sync, unless the copy changed it later', () => {
      const [t0, t1, move, t2, t3] = Array.from({ length: 5 }, () => hlc.now()) as [
        string,
        string,
        string,
        string,
        string,
      ];
      const synced = item({ title: 'a', body: 'x' }, t0);
      const base = { ...synced, t: t0 } as Payload;
      // Here: title at t1 (before the move), priority at t3 (after the copy's change at t2).
      const kept = item({ title: 'b', body: 'x', priority: 2, order: 'z' }, t0, {
        title: t1,
        priority: t3,
        order: t1,
      });
      const copy = item(
        { title: 'a', body: 'x', priority: 1, formerIds: ['old'], order: 'a' },
        move,
        {
          priority: t2,
        },
      );
      const merged = mergeIntoMoved(copy, kept, base, (prev) => hlc.after(prev));
      expect(merged.fields).toMatchObject({ title: 'b', priority: 2, order: 'a' });
      // Its own later change wins over an older one from here.
      const later = item({ title: 'c', body: 'x', formerIds: ['old'] }, move, { title: t3 });
      expect(mergeIntoMoved(later, kept, base, (p) => hlc.after(p)).fields.title).toBe('c');
      // Nothing changed here since the sync: the copy as it is.
      expect(mergeIntoMoved(copy, synced, base, (p) => hlc.after(p))).toBe(copy);
    });
  });
});
