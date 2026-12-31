/**
 * A backup restored into the account after what's in it was deleted for good (zrVb0iBW,
 * `sync/engine/revived.rs`): the server never takes those IDs again, so it comes back under new
 * ones, the same on every device.
 */
import { describe, expect, it } from 'vitest';
import {
  addAttachment,
  createCalendar,
  createComment,
  createFilter,
  createHabit,
  createHabitCategory,
  createItem,
  createList,
  createSection,
  createTemplate,
  deleteComment,
  drafts,
  duplicateItem,
  editComment,
  ensureProfile,
  generateKey,
  habitPrefsRecordId,
  HttpError,
  markRead,
  listContent,
  MemoryStorage,
  moveHabit,
  moveItem,
  moveTree,
  newId,
  purgeItems,
  purgeList,
  readAttachment,
  restoreFiles,
  setCheckin,
  setFollow,
  SyncEngine,
  takeBackCopy,
  updateCalendar,
  updateChecklist,
  updateFilter,
  updateHabit,
  updateHabitCategory,
  updateItem,
  updateList,
  updateProfile,
  updateSection,
  updateSettings,
  updateTemplate,
} from '@ensydo/kernel';
import type { BackupRecord, FileTransport, LocalRecord, Transport } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';

const userId = FAKE_USER_ID;
/** What the backup says of its lists: all the user's own */
const manifest = { userId, spaces: [] };

const setTransport = (e: SyncEngine, transport: Transport) =>
  void ((e as unknown as { transport: Transport }).transport = transport);

async function setup(n: number, page?: number) {
  const server = new FakeServer(page);
  const masterKey = await generateKey();
  const newDevice = () =>
    SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey,
      historyHoldMs: 0,
    });
  const devices = await Promise.all(Array.from({ length: n }, newDevice));
  const list = await createList(devices[0]!, { name: 'Trip', order: 'a0' });
  return { server, devices, list, newDevice, masterKey };
}

async function settle(server: FakeServer, devices: SyncEngine[]) {
  for (let round = 0; round < 8; round++) {
    const { seq } = server;
    for (const e of devices) await e.sync();
    const dirty = (await Promise.all(devices.map((e) => e.storage.dirty()))).flat();
    if (server.seq === seq && !dirty.length) return;
  }
  throw new Error('devices still syncing changes after 8 rounds');
}

const TYPES = ['item', 'section', 'comment', 'habit', 'habitLog', 'habitPrefs'];
const ofTypes = async (e: SyncEngine, ...types: string[]) =>
  (await e.storage.all()).filter((r) => types.includes(r.payload?.type ?? ''));

/** How many of each type there are here */
async function count(e: SyncEngine) {
  const out: Record<string, number> = {};
  for (const r of await ofTypes(e, ...TYPES))
    out[r.payload!.type] = (out[r.payload!.type] ?? 0) + 1;
  return out;
}

const fields = (r: LocalRecord | undefined) =>
  (r?.payload as { fields: Record<string, unknown> } | null | undefined)?.fields ?? {};

/** The tasks here with this title */
const titled = async (e: SyncEngine, title: string) =>
  (await ofTypes(e, 'item')).filter((r) => fields(r).title === title);

/** Deletes everything in `TYPES` for good on `e`, and syncs it */
async function purgeAll(e: SyncEngine) {
  await purgeItems(
    e,
    (await ofTypes(e, ...TYPES)).map((r) => r.id),
  );
  await e.sync();
}

const backupOf = async (e: SyncEngine) => (await e.backupRecords()).records;

describe('a backup restored after its tasks were deleted for good', () => {
  it.each([3, 600])(
    'brings back %i tasks with their section and comment, and a habit with its check-ins',
    async (n) => {
      const { server, devices, list, newDevice } = await setup(1);
      const [a] = devices as [SyncEngine];
      const section = await createSection(a, list, { name: 'Pack', order: 'a0' });
      const tasks: string[] = [];
      for (let i = 0; i < n; i++)
        tasks.push(await createItem(a, list, { title: `t${i}`, order: 'a0', section }));
      const sub = await createItem(a, list, { title: 'sub', order: 'a0', parent: tasks[1]! });
      await createComment(a, tasks[0]!, { body: 'hello', author: userId });
      const habit = await createHabit(a, {
        name: 'Run',
        order: 'a0',
        startDate: '2026-11-01',
        goal: { per: 'day', count: 1 },
        reminders: ['08:00'],
      } as never);
      await setCheckin(a, habit, '2026-12-01', { value: 1 } as never);
      await settle(server, [a]);
      const before = await count(a);
      expect(before).toEqual({
        item: n + 1,
        section: 1,
        comment: 1,
        habit: 1,
        habitLog: 1,
        habitPrefs: 1,
      });
      const backup = await backupOf(a);
      await purgeAll(a);
      expect(await count(a)).toEqual({});

      await a.restoreBackup(backup, manifest);
      await settle(server, [a]);
      expect(await count(a)).toEqual(before);
      expect(await a.rescued()).toEqual([]);
      // Another device gets the same, all of it hanging together.
      const b = await newDevice();
      await settle(server, [b]);
      expect(await count(b)).toEqual(before);
      for (const e of [a, b]) {
        const [pack] = await ofTypes(e, 'section');
        const [t0] = await titled(e, 't0');
        const [t1] = await titled(e, 't1');
        expect(t0!.id).not.toBe(tasks[0]);
        expect(fields(t0)).toMatchObject({ section: pack!.id, formerIds: [tasks[0]] });
        expect(fields((await titled(e, 'sub'))[0]).parent).toBe(t1!.id);
        expect(fields((await ofTypes(e, 'comment'))[0])).toMatchObject({
          item: t0!.id,
          body: 'hello',
        });
        const [run] = await ofTypes(e, 'habit');
        expect(run!.id).not.toBe(habit);
        const [log] = await ofTypes(e, 'habitLog');
        expect(fields(log).habit).toBe(run!.id);
        const [mine] = await ofTypes(e, 'habitPrefs');
        expect(mine!.id).toBe(await habitPrefsRecordId(await e.idKey(), run!.id));
        expect(fields(mine)).toMatchObject({ habit: run!.id, reminders: ['08:00'] });
      }
      expect(await a.restoredAs(tasks[0]!, list)).toBe((await titled(a, 't0'))[0]!.id);
      expect(sub).toBeTruthy();
    },
    30_000,
  );

  it('makes one of each when two devices restore it', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const task = await createItem(a, list, { title: 'one', order: 'a0' });
    await createComment(a, task, { body: 'hello', author: userId });
    await settle(server, devices);
    const backup = await backupOf(a);
    await purgeAll(a);
    await settle(server, devices);
    await a.restoreBackup(backup, manifest);
    await b.restoreBackup(backup, manifest);
    await settle(server, devices);
    for (const e of devices) {
      expect(await count(e)).toEqual({ item: 1, comment: 1 });
      expect(await e.rescued()).toEqual([]);
    }
  });

  it('comes back each time, from one backup, and once when nothing was deleted between', async () => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    const task = await createItem(a, list, { title: 'one', order: 'a0' });
    await createComment(a, task, { body: 'hello', author: userId });
    await settle(server, devices);
    const backup = await backupOf(a);
    const ids = new Set([task]);
    for (let round = 0; round < 3; round++) {
      await purgeAll(a);
      await a.restoreBackup(backup, manifest);
      await settle(server, devices);
      await a.restoreBackup(backup, manifest);
      await settle(server, devices);
      expect(await count(a)).toEqual({ item: 1, comment: 1 });
      ids.add((await titled(a, 'one'))[0]!.id);
    }
    expect(ids.size).toBe(4);
  });

  it('is there once when a new phone restores the same backup again', async () => {
    const { server, devices, list, newDevice } = await setup(1);
    const [a] = devices as [SyncEngine];
    const task = await createItem(a, list, { title: 'one', order: 'a0' });
    await createComment(a, task, { body: 'hello', author: userId });
    await settle(server, devices);
    const backup = await backupOf(a);
    for (let round = 0; round < 3; round++) {
      await purgeAll(a);
      await a.restoreBackup(backup, manifest);
      await settle(server, devices);
      // (It knows only from the records what came back as what.)
      const phone = await newDevice();
      await phone.sync();
      await phone.restoreBackup(backup, manifest);
      await settle(server, [phone, a]);
      expect(await count(a)).toEqual({ item: 1, comment: 1 });
    }
  });

  it.each([
    ['at once', true],
    ['one after the other', false],
  ])(
    'is one task when it and what it came back as are both restored, found %s',
    async (_, heard) => {
      const { server, devices, list } = await setup(1);
      const [a] = devices as [SyncEngine];
      const task = await createItem(a, list, { title: 'one', order: 'a0' });
      await settle(server, devices);
      const first = await backupOf(a);
      await updateItem(a, task, { body: 'more' });
      await settle(server, devices);
      const second = await backupOf(a);
      await purgeAll(a);
      await a.restoreBackup(first, manifest);
      await settle(server, devices);
      const again = (await titled(a, 'one'))[0]!.id;
      await updateItem(a, again, { title: 'two' });
      await settle(server, devices);
      const third = await backupOf(a);
      await purgeAll(a);
      // (Then only the push says that they're gone, of both; else a pull says it of one before.)
      if (heard) await settle(server, devices);
      await a.restoreBackup(second, manifest);
      await a.restoreBackup(third, manifest);
      await settle(server, devices);
      const tasks = await ofTypes(a, 'item');
      expect(tasks.map((t) => [fields(t).title, fields(t).body])).toEqual([['two', 'more']]);
      expect([...(fields(tasks[0]).formerIds as string[])].sort()).toEqual([task, again].sort());
    },
  );

  it('stays gone when it is deleted for good on another device after the restore', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await createItem(a, list, { title: 'one', order: 'a0' });
    await settle(server, devices);
    const backup = await backupOf(a);
    await purgeAll(a);
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    await purgeAll(b);
    await settle(server, devices);
    for (const e of devices) expect(await count(e)).toEqual({});
  });

  it('leaves alone what the server only deletes after it had it', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const task = await createItem(a, list, { title: 'one', order: 'a0' });
    await settle(server, devices);
    const backup = await backupOf(a);
    // (Nothing to bring back: it's still there.)
    await a.restoreBackup(backup, manifest);
    await purgeItems(b, [task]);
    await settle(server, devices);
    for (const e of devices) expect(await count(e)).toEqual({});
  });

  // The deletion of what was moved waits too (without a server for good): it's only "moved" as
  // long as it's there.
  it.each([
    ['without a server', false, 0],
    ['before the move went out', true, 0],
    ['before the deletion went out', true, 1],
  ])('comes back when it had been moved to another list before: %s', async (_, online, syncs) => {
    const { server, devices, list } = await setup(2);
    const [a] = devices as [SyncEngine];
    const [other, third] = [
      await createList(a, { name: 'Other', order: 'a1' }),
      await createList(a, { name: 'Third', order: 'a2' }),
    ];
    const task = await createItem(a, list, { title: 'one', order: 'a0' });
    await createItem(a, list, { title: 'two', order: 'a0', parent: task });
    await createComment(a, task, { body: 'hi', author: userId, createdAt: '2026-10-01' });
    const habit = await createHabit(a, { name: 'run', startDate: '2026-10-01', order: 'a0' }, null);
    await setCheckin(a, habit, '2026-10-02', { count: 1 });
    if (online) await settle(server, devices);
    const before = await count(a);
    const backup = await backupOf(a);
    const moved = await moveTree(a, await moveTree(a, task, other), third);
    const habitNow = await moveHabit(a, habit, other);

    // Still there: not a second time.
    await a.restoreBackup(backup, manifest);
    expect(await count(a)).toEqual(before);
    for (let i = 0; i < syncs; i++) await a.sync();

    const subtask = (await titled(a, 'two'))[0]!.id;
    const said = (await ofTypes(a, 'comment'))[0]!.id;
    await purgeItems(a, [moved, subtask]);
    if (await a.storage.get(said)) await a.purge([said]);
    await a.purge([habitNow, ...(await ofTypes(a, 'habitLog', 'habitPrefs')).map((r) => r.id)]);
    expect(await count(a)).toEqual({});
    await a.restoreBackup(backup, manifest);
    if (online) await settle(server, devices);
    for (const e of online ? devices : [a]) {
      expect(await count(e)).toEqual(before);
      const [back] = await titled(e, 'one');
      expect(fields((await titled(e, 'two'))[0]).parent).toBe(back!.id);
      expect(fields((await ofTypes(e, 'comment'))[0]).item).toBe(back!.id);
    }
    // …and stays, whatever is done with it then.
    const [back] = await titled(a, 'one');
    await updateItem(a, back!.id, { title: 'new' });
    if (online) await settle(server, devices);
    for (const e of online ? devices : [a]) expect(await titled(e, 'new')).toHaveLength(1);
  });

  it('only what was deleted comes back of tasks moved together, and a habit moved twice stays one', async () => {
    const { server, devices, list } = await setup(2);
    const [a] = devices as [SyncEngine];
    const [other, third] = [
      await createList(a, { name: 'Other', order: 'a1' }),
      await createList(a, { name: 'Third', order: 'a2' }),
    ];
    const task = await createItem(a, list, { title: 'one', order: 'a0' });
    const sub = await createItem(a, list, { title: 'two', order: 'a0', parent: task });
    for (const [item, body] of [
      [task, 'on one'],
      [sub, 'on two'],
    ] as const)
      await createComment(a, item, { body, author: userId, createdAt: '2026-10-01' });
    const habit = await createHabit(a, { name: 'run', startDate: '2026-10-01', order: 'a0' }, null);
    await settle(server, devices);
    const before = await count(a);
    const backup = await backupOf(a);

    await moveTree(a, task, other);
    await moveHabit(a, await moveHabit(a, habit, other), third);
    const said = (await ofTypes(a, 'comment')).find((r) => fields(r).body === 'on two')!.id;
    await purgeItems(a, [(await titled(a, 'two'))[0]!.id]);
    if (await a.storage.get(said)) await a.purge([said]);
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    for (const e of devices) {
      expect(await count(e)).toEqual(before);
      const [two] = await titled(e, 'two');
      const comments = await ofTypes(e, 'comment');
      expect(fields(comments.find((r) => fields(r).body === 'on two')).item).toBe(two!.id);
    }
  });

  it('stays gone what another device deleted for good, while the restored task comes back', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const one = await createItem(a, list, { title: 'one', order: 'a0' });
    const two = await createItem(a, list, { title: 'two', order: 'a1' });
    await settle(server, devices);
    const backup = await backupOf(a);
    await purgeItems(a, [one]);
    await a.sync();
    await a.restoreBackup(backup, manifest);
    await purgeItems(b, [two]);
    await b.sync();
    await settle(server, devices);
    for (const e of devices)
      expect((await ofTypes(e, 'item')).map((t) => fields(t).title)).toEqual(['one']);
  });

  it('a comment deleted for good comes back on its task that was never gone', async () => {
    const { server, devices, list } = await setup(2);
    const [a] = devices as [SyncEngine];
    const task = await createItem(a, list, { title: 'one', order: 'a0' });
    const said = await createComment(a, task, { body: 'hello', author: userId });
    await settle(server, devices);
    const backup = await backupOf(a);
    await a.purge([said]);
    await a.sync();
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    for (const e of devices)
      expect((await ofTypes(e, 'comment')).map((c) => [fields(c).item, fields(c).body])).toEqual([
        [task, 'hello'],
      ]);
  });

  it('a habit comes back beside other habits, whether elsewhere or of the same name here', async () => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    const habit = (name: string, listId: string | null) =>
      createHabit(a, { name, startDate: '2026-10-01', order: 'a0' }, listId);
    const gone = await habit('Run', null);
    // Morning and evening, say.
    await habit('Run', null);
    await habit('Swim', list);
    await settle(server, devices);
    const backup = await backupOf(a);
    await a.purge([gone]);
    await settle(server, devices);
    expect(await count(a)).toMatchObject({ habit: 2 });
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    const names = (await ofTypes(a, 'habit')).map((r) => fields(r).name).sort();
    expect(names).toEqual(['Run', 'Run', 'Swim']);
  });

  it('a habit comes back also when one like it is in the trash of another list', async () => {
    const { server, devices } = await setup(2);
    const [a] = devices as [SyncEngine];
    const other = await createList(a, { name: 'Other', order: 'a1' });
    const run = { name: 'run', startDate: '2026-10-01', order: 'a0' };
    await createHabit(a, run, null);
    await settle(server, devices);
    const backup = await backupOf(a);
    await purgeAll(a);
    const old = await moveHabit(a, await createHabit(a, run, null), other);
    await updateHabit(a, old, { deletedAt: '2026-12-01T00:00:00.000Z' });
    await a.sync();
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    for (const e of devices)
      expect((await ofTypes(e, 'habit')).filter((h) => !fields(h).deletedAt)).toHaveLength(1);
  });

  it('what the calendar and the habits page hide stays hidden', async () => {
    const { server, devices } = await setup(2);
    const [a] = devices as [SyncEngine];
    const habit = await createHabit(a, { name: 'run', startDate: '2026-10-01', order: 'a0' }, null);
    const filter = await createFilter(a, { name: 'F', order: 'a0', rules: { priorities: [3] } });
    const calendar = await createCalendar(a, {
      name: 'Holidays',
      color: 'red',
      source: { kind: 'ics', url: 'https://example.test/cal.ics' },
      order: 'a0',
    });
    const category = await createHabitCategory(a, { name: 'Sport', order: 'a0' });
    await updateSettings(a, {
      calendarHidden: [`habit:${habit}`, `filter:${filter}`, `calendar:${calendar}`],
      habitsHidden: [`cat:${category}`],
    });
    await settle(server, devices);
    const backup = await backupOf(a);
    await a.purge([habit, filter, calendar, category]);
    await a.sync();
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    for (const e of devices) {
      const id = async (type: string) => (await ofTypes(e, type)).map((r) => r.id).join();
      expect(await id('filter')).not.toBe(filter);
      const [settings] = await ofTypes(e, 'settings');
      expect(fields(settings)).toMatchObject({
        calendarHidden: [
          `habit:${await id('habit')}`,
          `filter:${await id('filter')}`,
          `calendar:${await id('calendar')}`,
        ],
        habitsHidden: [`cat:${await id('habitCategory')}`],
      });
    }
  });

  it('is still followed, and what was read of it stays read', async () => {
    const { server, devices, list } = await setup(2);
    const [a] = devices as [SyncEngine];
    const task = await createItem(a, list, { title: 'one', order: 'a0' });
    await setFollow(a, task, true);
    await markRead(a, task);
    await settle(server, devices);
    const backup = await backupOf(a);
    await purgeItems(a, [task]);
    await a.sync();
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    for (const e of devices) {
      const [back] = await titled(e, 'one');
      expect(back!.id).not.toBe(task);
      for (const kind of ['follow', 'read'])
        expect((await ofTypes(e, kind)).map((r) => fields(r).item)).toContain(back!.id);
    }
  });

  it('stays when the server is set back to before it was deleted and restored', async () => {
    const { server, devices, list, newDevice } = await setup(1);
    const [a] = devices as [SyncEngine];
    server.epoch = '11111111-1111-4111-8111-111111111111';
    const task = await createItem(a, list, { title: 'one', order: 'a0' });
    await settle(server, devices);
    const dump = { records: new Map(server.records), seq: server.seq };
    const backup = await backupOf(a);
    // (Restored before the deletion went out: it's the same task still.)
    await purgeItems(a, [task]);
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    Object.assign(server, dump, { epoch: '22222222-2222-4222-8222-222222222222' });
    await settle(server, devices);
    for (const e of [a, await newDevice()]) {
      await e.sync();
      expect(await titled(e, 'one')).toHaveLength(1);
    }
  });

  it('stays gone when it is deleted for good elsewhere, also when the server starts a new epoch between', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    server.epoch = '11111111-1111-4111-8111-111111111111';
    await createItem(a, list, { title: 'one', order: 'a0' });
    await settle(server, devices);
    const backup = await backupOf(a);
    await purgeAll(a);
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    expect(await titled(b, 'one')).toHaveLength(1);
    server.epoch = '22222222-2222-4222-8222-222222222222';
    await b.sync();
    await purgeAll(b);
    await settle(server, devices);
    for (const e of devices) expect(await count(e)).toEqual({});
  });

  it('is one task again, with what others changed, when its move had not gone out yet', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const other = await createList(a, { name: 'Other', order: 'a1' });
    const task = await createItem(a, list, { title: 'one', order: 'a0' });
    await settle(server, devices);
    const backup = await backupOf(a);
    await purgeItems(a, [await moveItem(a, task, other)]);
    await a.restoreBackup(backup, manifest);
    await updateItem(b, task, { body: 'from b' });
    await b.sync();
    await settle(server, devices);
    for (const e of devices) {
      expect((await titled(e, 'one')).map((t) => [t.spaceId, fields(t).body])).toEqual([
        [list, 'from b'],
      ]);
      expect(await e.rescued()).toEqual([]);
    }
  });

  it('comes back when its deletion had not gone out yet', async () => {
    const { server, devices, list } = await setup(2);
    const [a] = devices as [SyncEngine];
    const task = await createItem(a, list, { title: 'one', order: 'a0' });
    await settle(server, devices);
    const backup = await backupOf(a);
    await purgeItems(a, [task]);
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    for (const e of devices) expect(await titled(e, 'one')).toHaveLength(1);
  });

  // It was changed and trashed after the backup, and the server knows: it stays out of the trash, and
  // is as it was last (backup-roundtrip.property.test.ts, ACCOUNT=5).
  it('comes back as it was last when the server has it in the trash, changed since', async () => {
    const { server, devices, list } = await setup(2);
    const [a] = devices as [SyncEngine];
    const task = await createItem(a, list, { title: 'one', order: 'a0' });
    const comment = await createComment(a, task, { body: 'hello', author: userId });
    const other = await createItem(a, list, { title: 'two', order: 'a1' });
    const said = await createComment(a, other, { body: 'mine', author: userId });
    await settle(server, devices);
    const backup = await backupOf(a);
    const deletedAt = '2026-11-01T10:00:00.000Z';
    await updateItem(a, task, { title: 'changed', deletedAt });
    await editComment(a, said, 'mine, changed');
    await deleteComment(a, said, deletedAt);
    await settle(server, devices);
    await purgeItems(a, [task, comment, said]);
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    for (const e of devices) {
      expect(await titled(e, 'one')).toEqual([]);
      const [one] = await titled(e, 'changed');
      const [two] = await titled(e, 'two');
      expect(fields(one).deletedAt ?? null).toBeNull();
      const comments = (await ofTypes(e, 'comment')).map(fields);
      expect(comments).toHaveLength(2);
      expect(comments).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ item: one!.id, body: 'hello' }),
          expect.objectContaining({ item: two!.id, body: 'mine, changed' }),
        ]),
      );
      for (const c of comments) expect(c.deletedAt ?? null).toBeNull();
      expect(await e.rescued()).toEqual([]);
    }
  });

  it('comes back out of the trash whatever it is', async () => {
    const { server, devices, list } = await setup(2);
    const [a] = devices as [SyncEngine];
    const order = 'a0';
    const item = await createItem(a, list, { title: 'one', order });
    const source = { kind: 'ics' as const, url: 'https://example.test/cal.ics' };
    const content = await listContent(a, list, '2026-10-20');
    const habit = {
      name: 'Run',
      order,
      startDate: '2026-11-01',
      goal: { per: 'day', count: 1 },
    } as never;
    type Update = (e: SyncEngine, id: string, fields: { deletedAt: string }) => Promise<unknown>;
    const made: [string, Update][] = [
      [item, updateItem],
      [
        await createComment(a, item, { body: 'hello', author: userId }),
        (e, id, f) => deleteComment(e, id, f.deletedAt),
      ],
      [await createSection(a, list, { name: 'Later', order }), updateSection],
      [await createCalendar(a, { name: 'Holidays', color: 'red', source, order }), updateCalendar],
      [await createFilter(a, { name: 'Urgent', order, rules: { priorities: [3] } }), updateFilter],
      [await createHabitCategory(a, { name: 'Evening', order }), updateHabitCategory],
      [await createTemplate(a, { name: 'Trip', order, content }), updateTemplate],
      [await createHabit(a, habit), updateHabit],
    ];
    const ids = made.map(([id]) => id);
    await settle(server, devices);
    const backup = await backupOf(a);
    const deletedAt = '2026-11-01T10:00:00.000Z';
    for (const [id, update] of made) await update(a, id, { deletedAt });
    await settle(server, devices);
    for (const id of ids) expect(fields(await a.storage.get(id)).deletedAt).toBe(deletedAt);
    await purgeItems(a, ids);
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    for (const e of devices)
      for (const id of ids) {
        const back = await e.storage.get(id);
        expect(back?.payload).toBeTruthy();
        expect(fields(back).deletedAt ?? null, back!.payload!.type).toBeNull();
      }
  });

  describe('and is changed before the next sync', () => {
    /** In the trash on the server, deleted for good here only, then restored */
    async function restored() {
      const s = await setup(2);
      const [a] = s.devices as [SyncEngine];
      const task = await createItem(a, s.list, { title: 'one', order: 'a0' });
      await settle(s.server, s.devices);
      const backup = await backupOf(a);
      await updateItem(a, task, { deletedAt: '2026-11-01T10:00:00.000Z' });
      await settle(s.server, s.devices);
      await purgeItems(a, [task]);
      await a.restoreBackup(backup, manifest);
      return { ...s, a, task };
    }

    it.each([false, true])(
      'stays in the trash where it is put there again (app closed: %s)',
      async (closed) => {
        const { server, devices, a, task, masterKey } = await restored();
        const deletedAt = '2026-12-02T10:00:00.000Z';
        await updateItem(a, task, { deletedAt });
        if (closed)
          devices[0] = await SyncEngine.create({
            storage: a.storage,
            transport: server.transport(),
            userId,
            masterKey,
            historyHoldMs: 0,
          });
        await settle(server, devices);
        for (const e of devices) {
          const all = await titled(e, 'one');
          expect(all).toHaveLength(1);
          expect(fields(all[0]).deletedAt).toBe(deletedAt);
        }
      },
    );

    it('stays as it is changed', async () => {
      const { server, devices, a, task } = await restored();
      await updateItem(a, task, { title: 'new' });
      await settle(server, devices);
      for (const e of devices) {
        const all = await titled(e, 'new');
        expect(all).toHaveLength(1);
        expect(fields(all[0]).deletedAt ?? null).toBeNull();
      }
    });

    // Never sent, so there is nothing of it anywhere else.
    it.each([
      ['the list is gone', 'gone'],
      ['another device deleted it, in a list that is only to read by now', 'viewer'],
    ] as const)('is kept in Drafts when %s', async (_, role) => {
      const { server, devices, a, task, list } = await restored();
      if (role === 'viewer') await purgeItems(devices[1]!, [task]);
      await devices[1]!.sync();
      server.roles.set(list, role);
      await a.sync();
      await a.sync();
      expect((await a.rescued()).map((k) => k.id)).toEqual([task]);
    });

    it('keeps the task of a restored comment in Drafts when that is deleted elsewhere', async () => {
      const { server, devices, list } = await setup(2);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      const task = await createItem(a, list, { title: 'one', order: 'a0' });
      const comment = await createComment(a, task, { body: 'said', author: userId });
      await settle(server, devices);
      const backup = await backupOf(a);
      await a.purge([comment]);
      await a.restoreBackup(backup, manifest);
      await b.purge([task]);
      await b.sync();
      server.roles.set(list, 'viewer');
      await a.sync();
      await a.sync();
      expect((await a.rescued()).map((k) => k.id)).toContain(task);
    });

    it('is still there when the list it is moved to goes away before the move is sent', async () => {
      const { server, devices, a, list } = await restored();
      const to = await createList(devices[1]!, { name: 'Other', order: 'a1' });
      await devices[1]!.sync();
      const { task } = { task: (await titled(a, 'one'))[0]!.id };
      const online = (a as unknown as { transport: Transport }).transport;
      setTransport(a, {
        ...online,
        push: async () => {
          throw new HttpError(503);
        },
      });
      await a.sync().catch(() => {});
      await moveItem(a, task, to);
      server.roles.set(to, 'gone');
      setTransport(a, online);
      await settle(server, [a]);
      const here = (await titled(a, 'one')).filter((r) => r.spaceId === list);
      expect(here.length + (await a.rescued()).length).toBeGreaterThan(0);
    });

    // Written at once, the two lines went together with the later one's time: the backup's text has
    // the same time, without the other's line.
    it('keeps a line another device had added before the backup but not sent', async () => {
      const { server, devices, list } = await setup(2);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      const task = await createItem(a, list, { title: 'one', body: '', order: 'a0' });
      await settle(server, devices);
      await updateItem(b, task, { body: 'a line of b' });
      await new Promise((r) => setTimeout(r, 2));
      await updateItem(a, task, { body: 'my line' });
      await a.sync();
      const backup = await backupOf(a);
      await purgeItems(a, [task]);
      await a.restoreBackup(backup, manifest);
      await b.sync();
      await settle(server, devices);
      for (const e of devices) {
        const { body } = fields(await e.storage.get(task));
        expect(body).toContain('my line');
        expect(body).toContain('a line of b');
      }
    });

    it('keeps the unsent line of the backup when the task was moved elsewhere', async () => {
      const { server, devices, list } = await setup(2);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      const to = await createList(a, { name: 'Other', order: 'a1' });
      const task = await createItem(a, list, { title: 'one', body: 'x', order: 'a0' });
      await settle(server, devices);
      await updateItem(a, task, { body: 'x\nmine' });
      const backup = await backupOf(a);
      await moveItem(b, task, to);
      await b.sync();
      await purgeItems(a, [task]);
      await a.restoreBackup(backup, manifest);
      await settle(server, devices);
      for (const e of devices) {
        const all = await titled(e, 'one');
        expect(all.map((r) => [r.spaceId, fields(r).body])).toEqual([[to, 'x\nmine']]);
      }
    });

    // The backup's text is only an older version of what the task says now: not one written apart.
    describe('when a line was taken out after the backup and the task was moved (YhUkYKgJ)', () => {
      const later = () => new Promise((r) => setTimeout(r, 2));

      async function moved(more?: (b: SyncEngine, task: string, to: string) => Promise<string>) {
        const { server, devices, list, masterKey } = await setup(3);
        const [a, b] = devices as [SyncEngine, SyncEngine];
        const to = await createList(a, { name: 'Other', order: 'a1' });
        const task = await createItem(a, list, { title: 'one', body: 'out\nstays', order: 'a0' });
        await settle(server, devices);
        const backup = await backupOf(a);
        await later();
        await updateItem(b, task, { body: 'stays' });
        await moveItem(b, task, to);
        const at = more ? await more(b, (await titled(b, 'one'))[0]!.id, to) : to;
        await settle(server, devices);
        const bodies = async (title = 'one') => {
          await settle(server, devices);
          const all = await Promise.all(devices.map((e) => titled(e, title)));
          return all.map((rs) => rs.map((r) => [r.spaceId === at, fields(r).body]));
        };
        return { server, devices, a, b, task, backup, bodies, masterKey };
      }
      const everywhere = (body: string) => Array.from({ length: 3 }, () => [[true, body]]);

      it('leaves the line out', async () => {
        const { a, backup, bodies } = await moved();
        await a.restoreBackup(backup, manifest);
        expect(await bodies()).toEqual(everywhere('stays'));
        expect(await a.rescued()).toEqual([]);
      });

      it('leaves it out of a done one that moved twice', async () => {
        const { a, backup, bodies } = await moved(async (b, task) => {
          const third = await createList(b, { name: 'Third', order: 'a2' });
          await updateItem(b, task, { completedAt: '2026-11-01T10:00:00.000Z' });
          await moveItem(b, task, third);
          return third;
        });
        await a.restoreBackup(backup, manifest);
        expect(await bodies()).toEqual(everywhere('stays'));
      });

      it('leaves it out when it is restored a second time, and on another device', async () => {
        const { devices, a, backup, bodies } = await moved();
        await a.restoreBackup(backup, manifest);
        await bodies();
        await devices[2]!.restoreBackup(backup, manifest);
        await a.restoreBackup(backup, manifest);
        expect(await bodies()).toEqual(everywhere('stays'));
      });

      it('leaves it out when the app was closed after the restore', async () => {
        const { server, devices, a, backup, bodies, masterKey } = await moved();
        await a.restoreBackup(backup, manifest);
        devices[0] = await SyncEngine.create({
          storage: a.storage,
          transport: server.transport(),
          userId,
          masterKey,
          historyHoldMs: 0,
        });
        expect(await bodies()).toEqual(everywhere('stays'));
      });

      it('brings over what is written in the restored one before the sync', async () => {
        const { a, task, backup, bodies } = await moved();
        await a.restoreBackup(backup, manifest);
        await later();
        await updateItem(a, task, { body: 'out\nstays\nmine' });
        const [[[, body]]] = (await bodies()) as [[[boolean, string]]];
        expect(body.split('\n')).toEqual(expect.arrayContaining(['stays', 'mine']));
        expect(await bodies()).toEqual(everywhere(body));
      });

      // A line only the backup has: it must not be lost with the version it was written into.
      for (const [name, was] of [
        ['never sent', (r: BackupRecord) => r],
        ['from a backup that does not say', ({ sent: _, ...r }: BackupRecord) => r],
      ] as const)
        it(`keeps a line that was ${name}`, async () => {
          const { server, devices, list } = await setup(3);
          const [a, b, c] = devices as [SyncEngine, SyncEngine, SyncEngine];
          const to = await createList(a, { name: 'Other', order: 'a1' });
          const task = await createItem(a, list, { title: 'one', body: 'x', order: 'a0' });
          await settle(server, devices);
          await later();
          await updateItem(a, task, { body: 'x\nmine' });
          const backup = (await backupOf(a)).map(was);
          expect(backup.find((r) => r.id === task)?.sent).toBeFalsy();
          await later();
          await updateItem(b, task, { body: 'x\ntheirs' });
          await moveItem(b, task, to);
          // (`a` is gone for good.)
          const left = [b, c];
          await settle(server, left);
          await c.restoreBackup(backup, manifest);
          await settle(server, left);
          for (const e of left) {
            const [now, ...more] = await titled(e, 'one');
            expect(more).toEqual([]);
            expect(now!.spaceId).toBe(to);
            expect(String(fields(now!).body).split('\n').sort()).toEqual(['mine', 'theirs', 'x']);
          }
        });

      // That it was sent says nothing of another account's server.
      it('keeps a line that was sent only in the account the backup is from', async () => {
        const { server, devices, list, masterKey } = await setup(1);
        const [a] = devices as [SyncEngine];
        const task = await createItem(a, list, { title: 'one', body: 'x', order: 'a0' });
        await settle(server, devices);
        const first = await backupOf(a);
        await later();
        await updateItem(a, task, { body: 'x\nonly there' });
        await settle(server, devices);
        const second = await backupOf(a);
        expect(second.find((r) => r.id === task)?.sent).toBe(true);
        await later();

        const other = '22222222-2222-4222-8222-222222222222';
        const its = new FakeServer(undefined, other);
        const b = await SyncEngine.create({
          storage: new MemoryStorage(),
          transport: its.transport(),
          userId: other,
          masterKey,
          historyHoldMs: 0,
        });
        await b.restoreBackup(first, manifest);
        await settle(its, [b]);
        const to = await createList(b, { name: 'Other', order: 'a1' });
        const here = (await titled(b, 'one'))[0]!.id;
        await updateItem(b, here, { body: 'x\nnew account' });
        await moveItem(b, here, to);
        await settle(its, [b]);
        await b.restoreBackup(second, manifest);
        await settle(its, [b]);
        const lines = (await titled(b, 'one')).flatMap((r) => String(fields(r).body).split('\n'));
        expect(lines).toEqual(expect.arrayContaining(['x', 'new account', 'only there']));
      });

      it('leaves it out of the one it came back as, moved since', async () => {
        const { server, devices, list } = await setup(2);
        const [a, b] = devices as [SyncEngine, SyncEngine];
        const to = await createList(a, { name: 'Other', order: 'a1' });
        const task = await createItem(a, list, { title: 'one', body: 'out\nstays', order: 'a0' });
        await settle(server, devices);
        const backup = await backupOf(a);
        await purgeItems(a, [task]);
        await settle(server, devices);
        await a.restoreBackup(backup, manifest);
        await settle(server, devices);
        const back = (await titled(b, 'one'))[0]!.id;
        expect(back).not.toBe(task);
        await updateItem(b, back, { body: 'stays' });
        await moveItem(b, back, to);
        await settle(server, devices);
        await a.restoreBackup(backup, manifest);
        await settle(server, devices);
        for (const e of devices)
          expect((await titled(e, 'one')).map((r) => [r.spaceId, fields(r).body])).toEqual([
            [to, 'stays'],
          ]);
      });
    });

    it('goes to Drafts with its comment when both were deleted elsewhere', async () => {
      const { server, devices, list } = await setup(2);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      const task = await createItem(a, list, { title: 'one', order: 'a0' });
      const comment = await createComment(a, task, { body: 'said', author: userId });
      await settle(server, devices);
      const backup = await backupOf(a);
      await a.purge([comment]);
      await a.restoreBackup(backup, manifest);
      await b.purge([task, comment]);
      await b.sync();
      await settle(server, devices);
      expect((await a.rescued()).map((k) => k.id).sort()).toEqual([task, comment].sort());
    });

    it('goes to the list it is moved to', async () => {
      const { server, devices, a, task } = await restored();
      const to = await createList(a, { name: 'Other', order: 'a1' });
      await moveItem(a, task, to);
      await settle(server, devices);
      for (const e of devices) {
        const all = await titled(e, 'one');
        expect(all.map((r) => r.spaceId)).toEqual([to]);
        expect(fields(all[0]).deletedAt ?? null).toBeNull();
      }
    });

    it('keeps what another device changed that was not known here', async () => {
      const { server, devices, list } = await setup(2);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      const task = await createItem(a, list, { title: 'one', order: 'a0' });
      await settle(server, devices);
      const backup = await backupOf(a);
      await updateItem(b, task, { title: 'theirs' });
      await b.sync();
      await updateItem(a, task, { priority: 1, deletedAt: '2026-11-01T10:00:00.000Z' });
      await purgeItems(a, [task]);
      await a.restoreBackup(backup, manifest);
      await settle(server, devices);
      for (const e of devices) {
        const all = await titled(e, 'theirs');
        expect(all).toHaveLength(1);
        expect(fields(all[0]).deletedAt ?? null).toBeNull();
        expect(await e.rescued()).toEqual([]);
      }
    });

    it('keeps what another device changes after the restore', async () => {
      const { server, devices, a, task } = await restored();
      const b = devices[1]!;
      await updateItem(b, task, { title: 'theirs', body: 'new' });
      await b.sync();
      await settle(server, devices);
      for (const e of devices) {
        const all = await titled(e, 'theirs');
        expect(all).toHaveLength(1);
        expect(fields(all[0]).body).toBe('new');
        expect(await titled(e, 'one')).toEqual([]);
      }
      expect(await a.rescued()).toEqual([]);
    });

    it.each([false, true])(
      'goes to the trash when the duplicate it is gets taken back after an edit (in the trash before: %s)',
      async (trashed) => {
        const { server, devices, list } = await setup(2);
        const [a] = devices as [SyncEngine];
        const task = await createItem(a, list, { title: 'one', order: 'a0' });
        const { id: copy } = await duplicateItem(a, task);
        await new Promise((r) => setTimeout(r, 2));
        await updateItem(a, copy, { title: 'edited' });
        await settle(server, devices);
        const backup = await backupOf(a);
        if (trashed) {
          await updateItem(a, copy, { deletedAt: '2026-11-01T10:00:00.000Z' });
          await settle(server, devices);
        }
        await purgeItems(a, [copy]);
        await a.restoreBackup(backup, manifest);
        await settle(server, devices);
        const [back] = await titled(a, 'edited');
        expect(fields(back).deletedAt ?? null).toBeNull();
        await takeBackCopy(a, [back!.id]);
        await settle(server, devices);
        for (const e of devices) {
          const all = await titled(e, 'edited');
          expect(all).toHaveLength(1);
          expect(fields(all[0]).deletedAt).toBeTruthy();
        }
      },
    );

    it('comes back with what was set since the backup', async () => {
      const { server, devices, list } = await setup(2);
      const [a] = devices as [SyncEngine];
      const task = await createItem(a, list, { title: 'one', order: 'a0' });
      const section = await createSection(a, list, { name: 'Later', order: 'a0' });
      await settle(server, devices);
      const backup = await backupOf(a);
      await updateItem(a, task, { priority: 2, tags: ['x'], body: 'more', section });
      await updateItem(a, task, { completedAt: '2026-10-01T10:00:00.000Z' });
      await updateItem(a, task, { deletedAt: '2026-11-01T10:00:00.000Z' });
      await settle(server, devices);
      await purgeItems(a, [task]);
      await a.restoreBackup(backup, manifest);
      await settle(server, devices);
      for (const e of devices) {
        const all = await titled(e, 'one');
        expect(all).toHaveLength(1);
        expect(fields(all[0])).toMatchObject({
          deletedAt: null,
          completedAt: '2026-10-01T10:00:00.000Z',
          section,
          priority: 2,
          tags: ['x'],
          body: 'more',
        });
        expect(await e.rescued()).toEqual([]);
      }
    });

    it('comes back when it is deleted and restored once more', async () => {
      const { server, devices, list } = await setup(2);
      const [a] = devices as [SyncEngine];
      const task = await createItem(a, list, { title: 'one', order: 'a0' });
      const comment = await createComment(a, task, {
        body: 'hello',
        author: userId,
        createdAt: '2026-10-19T00:00:00Z',
      });
      await settle(server, devices);
      const backup = await backupOf(a);
      await updateItem(a, task, { title: 'later' });
      await deleteComment(a, comment, '2026-11-01T10:00:00.000Z');
      await updateItem(a, task, { deletedAt: '2026-11-01T10:00:00.000Z' });
      await settle(server, devices);
      for (let i = 0; i < 2; i++) {
        await purgeItems(a, [task]);
        await a.restoreBackup(backup, manifest);
      }
      await settle(server, devices);
      for (const e of devices) {
        expect(await titled(e, 'one')).toEqual([]);
        const all = await titled(e, 'later');
        expect(all).toHaveLength(1);
        expect(fields(all[0]).deletedAt ?? null).toBeNull();
        const [said, ...rest] = (await ofTypes(e, 'comment')).map(fields);
        expect(rest).toEqual([]);
        expect(said).toMatchObject({ item: task, body: 'hello' });
        expect(said!.deletedAt ?? null).toBeNull();
      }
    });

    describe('from the wrong backup, and then from the right one', () => {
      /** 'a' in one backup, 'b' in the next, then 'c', and deleted for good here only */
      async function twoBackups() {
        const s = await setup(2);
        const [a] = s.devices as [SyncEngine];
        const task = await createItem(a, s.list, { title: 'a', body: 'x', order: 'a0' });
        const other = await createItem(a, s.list, { title: 'other', order: 'a1' });
        const comment = await createComment(a, other, { body: 'said a', author: userId });
        await updateChecklist(a, task, { l: { text: 'line a', order: 'a0' } });
        await settle(s.server, s.devices);
        const wrong = await backupOf(a);
        await updateItem(a, task, { title: 'b', priority: 2 });
        await updateChecklist(a, task, { l: { text: 'line b' } });
        await editComment(a, comment, 'said b');
        await settle(s.server, s.devices);
        const right = await backupOf(a);
        await updateItem(a, task, { title: 'c', priority: 3 });
        await updateChecklist(a, task, { l: { text: 'line c' } });
        await editComment(a, comment, 'said c');
        await updateItem(a, task, { deletedAt: '2026-11-01T10:00:00.000Z' });
        await settle(s.server, s.devices);
        await purgeItems(a, [task, comment]);
        return { ...s, a, task, wrong, right };
      }

      /** (`name`: 'b' until the last version, which the server has, comes in) */
      async function expectIs(name: 'b' | 'c', devices: SyncEngine[]) {
        for (const e of devices) {
          const all = (await ofTypes(e, 'item')).filter((r) => fields(r).title !== 'other');
          expect(all).toHaveLength(1);
          expect(fields(all[0])).toMatchObject({
            title: name,
            body: 'x',
            priority: name === 'b' ? 2 : 3,
          });
          expect(fields(all[0]).deletedAt ?? null).toBeNull();
          const lines = fields(all[0]).checklist as Record<string, { fields: { text: string } }>;
          expect(Object.values(lines).map((l) => l.fields.text)).toEqual([`line ${name}`]);
          expect((await ofTypes(e, 'comment')).map((r) => fields(r).body)).toEqual([
            `said ${name}`,
          ]);
          expect(await e.rescued()).toEqual([]);
        }
      }

      it.each([
        ['before the sync', false],
        ['after it', true],
      ])('is there as it was last (%s)', async (_, synced) => {
        const { server, devices, a, wrong, right } = await twoBackups();
        await a.restoreBackup(wrong, manifest);
        expect(await titled(a, 'a')).toHaveLength(1);
        if (synced) await settle(server, devices);
        await a.restoreBackup(right, manifest);
        await expectIs(synced ? 'c' : 'b', [a]);
        await settle(server, devices);
        await expectIs('c', devices);
        for (const backup of [wrong, right]) await a.restoreBackup(backup, manifest);
        await settle(server, devices);
        await expectIs('c', devices);
      });

      it.each([false, true])(
        'is the same everywhere when two devices restore one each (the right one syncs first: %s)',
        async (first) => {
          const { server, devices, a, task, wrong, right } = await twoBackups();
          const b = devices[1]!;
          const comments = (await ofTypes(b, 'comment')).map((r) => r.id);
          await purgeItems(b, [task, ...comments]);
          await a.restoreBackup(wrong, manifest);
          await b.restoreBackup(right, manifest);
          await settle(server, first ? [b, a] : [a, b]);
          await expectIs('c', devices);
        },
      );

      it('is as the right one has it when the server had deleted it for good meanwhile', async () => {
        const { server, devices, a, task, wrong, right } = await twoBackups();
        const b = devices[1]!;
        const comments = (await ofTypes(b, 'comment')).map((r) => r.id);
        await purgeItems(b, [task, ...comments]);
        await b.sync();
        await a.restoreBackup(wrong, manifest);
        await settle(server, devices);
        for (const e of devices) expect(await titled(e, 'a')).toHaveLength(1);
        await a.restoreBackup(right, manifest);
        await settle(server, devices);
        await expectIs('b', devices);
      });

      it.each([
        ['x\ny', 'x', 'x\ny'],
        ['x', 'x\ny', 'x'],
        ['Call Bob', 'Call Bob on Monday', 'Call Bob on Tuesday'],
      ])('has the newest notes (%j, then %j, then %j)', async (one, two, three) => {
        const { server, devices, list } = await setup(2);
        const [a, b] = devices as [SyncEngine, SyncEngine];
        const task = await createItem(a, list, { title: 'a', body: one, order: 'a0' });
        await settle(server, devices);
        const wrong = await backupOf(a);
        await updateItem(a, task, { body: two });
        await settle(server, devices);
        const right = await backupOf(a);
        await updateItem(b, task, { body: three });
        await settle(server, devices);
        await updateItem(a, task, { deletedAt: '2026-11-01T10:00:00.000Z' });
        await settle(server, devices);
        await purgeItems(a, [task]);
        for (const backup of [wrong, right]) await a.restoreBackup(backup, manifest);
        await settle(server, devices);
        for (const e of devices) expect(fields(await e.storage.get(task)).body).toBe(three);
      });

      // Neither restore is to drop what another device wrote meanwhile, without a sync.
      it.each([
        ['one', 'one\ntwo'],
        ['', ''],
      ])('keeps the text another device adds in between (%j, then %j)', async (first, then) => {
        const { server, devices, list } = await setup(2);
        const [a, b] = devices as [SyncEngine, SyncEngine];
        const task = await createItem(a, list, { title: 'a', body: first, order: 'a0' });
        await settle(server, devices);
        const wrong = await backupOf(a);
        await updateItem(a, task, { title: 'b', body: then });
        await settle(server, devices);
        const right = await backupOf(a);
        await updateItem(b, task, { body: `${then}\nwords of b` });
        await updateItem(a, task, { priority: 1, deletedAt: '2026-11-01T10:00:00.000Z' });
        await a.sync();
        await purgeItems(a, [task]);
        await a.restoreBackup(wrong, manifest);
        await settle(server, devices);
        for (const backup of [undefined, right, wrong]) {
          if (backup) await a.restoreBackup(backup, manifest);
          await settle(server, devices);
          for (const e of devices) {
            const [one, ...more] = (await ofTypes(e, 'item')).map(fields);
            expect(more).toEqual([]);
            expect(one!.body).toContain('words of b');
            expect(one!.deletedAt ?? null).toBeNull();
          }
        }
      });

      it('keeps what was changed between the two, here and elsewhere', async () => {
        const { server, devices, a, task, wrong, right } = await twoBackups();
        await a.restoreBackup(wrong, manifest);
        await updateItem(a, task, { title: 'mine' });
        await settle(server, devices);
        await updateItem(devices[1]!, task, { priority: 1 });
        await settle(server, devices);
        await a.restoreBackup(right, manifest);
        await settle(server, devices);
        for (const e of devices) {
          const all = await titled(e, 'mine');
          expect(all).toHaveLength(1);
          expect(fields(all[0])).toMatchObject({ priority: 1 });
        }
      });
    });

    it.each(['pull', 'push'] as const)(
      'stays when it is restored while a sync is on (at its %s)',
      async (at) => {
        const { server, devices, list } = await setup(2);
        const [a, b] = devices as [SyncEngine, SyncEngine];
        // (More than go out in one request.)
        const tasks: string[] = [];
        for (let i = 0; i < 600; i++)
          tasks.push(await createItem(a, list, { title: `task ${i}`, order: 'a0' }));
        await settle(server, devices);
        const backup = await backupOf(a);
        const deletedAt = '2026-11-01T10:00:00.000Z';
        for (const id of tasks) await updateItem(a, id, { deletedAt });
        await settle(server, devices);
        await purgeItems(a, tasks);
        await createItem(a, list, { title: 'new', order: 'a0' });
        // Comes in with the pull, and this device hadn't heard of it.
        await updateItem(b, tasks[599]!, { priority: 1 });
        await b.sync();
        const transport = server.transport();
        let once = false;
        const during =
          <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
          async (...args: A) => {
            const answer = await call(...args);
            if (!once) {
              once = true;
              await a.restoreBackup(backup, manifest);
            }
            return answer;
          };
        setTransport(a, { ...transport, [at]: during(transport[at].bind(transport) as never) });
        await settle(server, devices);
        expect(once).toBe(true);
        for (const e of devices) {
          const all = (await ofTypes(e, 'item')).map(fields);
          expect(all.filter((f) => f.deletedAt)).toEqual([]);
          expect(all.map((f) => f.title).sort()).toEqual(
            ['new', ...tasks.map((_, i) => `task ${i}`)].sort(),
          );
        }
      },
      60_000,
    );

    it('stays gone when it is deleted for good again', async () => {
      const { server, devices, a, task } = await restored();
      await purgeItems(a, [task]);
      await settle(server, devices);
      for (const e of devices) expect(await titled(e, 'one')).toEqual([]);
    });
  });

  it('leaves a habit the backup has in the trash its check-ins', async () => {
    const { server, devices } = await setup(2);
    const [a] = devices as [SyncEngine];
    const habit = await createHabit(a, {
      name: 'Run',
      order: 'a0',
      startDate: '2026-11-01',
      goal: { per: 'day', count: 1 },
      reminders: ['08:00'],
    } as never);
    await setCheckin(a, habit, '2026-11-02', { value: 1 } as never);
    await updateHabit(a, habit, { deletedAt: '2026-11-03T10:00:00.000Z' });
    await settle(server, devices);
    const before = await count(a);
    const backup = await backupOf(a);
    const parts = await ofTypes(a, 'habit', 'habitLog', 'habitPrefs');
    await purgeItems(
      a,
      parts.map((r) => r.id),
    );
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    for (const e of devices) expect(await count(e)).toEqual(before);
  });

  it('stays when the server never had it and is set back to an earlier state later', async () => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    server.epoch = '00000000-0000-4000-8000-000000000001';
    await settle(server, devices);
    const task = await createItem(a, list, { title: 'one', order: 'a0' });
    const backup = await backupOf(a);
    await purgeItems(a, [task]);
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    server.epoch = '00000000-0000-4000-8000-000000000002';
    await settle(server, devices);
    expect(await titled(a, 'one')).toHaveLength(1);
  });

  it.each([undefined, 2])(
    'is not made a second time in the list it was moved to (pages of %s)',
    async (page) => {
      const { server, devices, list } = await setup(2, page);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      const other = await createList(a, { name: 'Other', order: 'a1' });
      const task = await createItem(a, list, { title: 'one', order: 'a0' });
      await settle(server, devices);
      const backup = await backupOf(a);
      await moveItem(a, task, other);
      for (let i = 0; i < 5; i++) await createItem(a, other, { title: `x${i}`, order: 'a0' });
      await a.sync();
      // b restores before it hears of the move.
      await b.storage.remove([task]);
      await b.restoreBackup(backup, manifest);
      await settle(server, devices);
      for (const e of devices) {
        const now = await titled(e, 'one');
        expect(now).toHaveLength(1);
        expect(now[0]!.spaceId).toBe(other);
      }
    },
  );

  it('stays gone where the backup has it in the trash', async () => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    const task = await createItem(a, list, { title: 'one', order: 'a0' });
    await updateItem(a, task, { deletedAt: '2026-11-01T10:00:00.000Z' });
    await settle(server, devices);
    const backup = await backupOf(a);
    await purgeAll(a);
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    expect(await count(a)).toEqual({});
  });

  it('comes back after the app was closed between the restore and its sync', async () => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    await createItem(a, list, { title: 'one', order: 'a0' });
    await settle(server, devices);
    const backup = await backupOf(a);
    await purgeAll(a);
    await a.restoreBackup(backup, manifest);
    // Closed, opened again: only what's stored is left.
    const again = await SyncEngine.create({
      storage: a.storage,
      transport: server.transport(),
      userId,
      masterKey: (a as unknown as { masterKey: Uint8Array }).masterKey,
      historyHoldMs: 0,
    });
    await settle(server, [again]);
    expect(await titled(again, 'one')).toHaveLength(1);
    expect(await again.rescued()).toEqual([]);
  });

  it('never makes a new record of a key', async () => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    await createItem(a, list, { title: 'one', order: 'a0' });
    await settle(server, devices);
    const backup = await backupOf(a);
    const keys = async () => (await ofTypes(a, 'key', 'spaceKey')).map((r) => r.id).sort();
    const before = await keys();
    expect(before).not.toEqual([]);
    await purgeAll(a);
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    expect(await keys()).toEqual(before);
  });

  describe('with a habit', () => {
    async function withHabit() {
      const { server, devices } = await setup(1);
      const [a] = devices as [SyncEngine];
      const habit = await createHabit(a, {
        name: 'Run',
        order: 'a0',
        startDate: '2025-11-01',
        goal: { per: 'day', count: 1 },
        reminders: ['08:00'],
      } as never);
      await setCheckin(a, habit, '2025-12-01', { value: 1 } as never);
      await settle(server, devices);
      /** The habit here, and the days of its logs that name it */
      const now = async () => {
        const habits = await ofTypes(a, 'habit');
        const logs = (await ofTypes(a, 'habitLog')).filter(
          (r) => fields(r).habit === habits[0]?.id,
        );
        return { habits: habits.length, years: logs.map((r) => fields(r).year).sort() };
      };
      return { server, a, habit, now };
    }

    it('keeps a check-in of a new year, which the server takes for the old habit', async () => {
      const { server, a, habit, now } = await withHabit();
      const backup = await backupOf(a);
      await purgeAll(a);
      // (Heard of already: only the push says so again.)
      await settle(server, [a]);
      await a.restoreBackup(backup, manifest);
      await setCheckin(a, habit, '2026-01-02', { value: 1 } as never);
      await settle(server, [a]);
      expect(await now()).toEqual({ habits: 1, years: [2025, 2026] });
    });

    it.each([1, 2])(
      'takes its check-ins and reminders out of the trash with it (restored on %i devices)',
      async (n) => {
        const { server, devices } = await setup(n);
        const [a] = devices as [SyncEngine];
        const habit = await createHabit(a, {
          name: 'Run',
          order: 'a0',
          startDate: '2025-11-01',
          goal: { per: 'day', count: 1 },
          reminders: ['08:00'],
        } as never);
        await setCheckin(a, habit, '2025-12-01', { value: 1 } as never);
        await settle(server, devices);
        const { records } = await a.backupRecords();
        await updateHabit(a, habit, { deletedAt: '2026-11-03T10:00:00.000Z' });
        await settle(server, devices);
        const inTrash = () =>
          [...server.records.values()].filter((r) => (r as { trashed?: boolean }).trashed).length;
        expect(inTrash()).toBe(3);

        for (const e of devices) {
          await purgeItems(e, [habit]);
          await e.restoreBackup(records, manifest);
        }
        await settle(server, devices);
        for (const e of devices)
          expect((await ofTypes(e, 'habit')).map((r) => fields(r).deletedAt ?? null)).toEqual([
            null,
          ]);
        // The server empties what it has in the trash 30 days later: nothing of a habit in use.
        expect(inTrash()).toBe(0);
      },
    );

    it('keeps the check-ins when the push breaks off before the habit', async () => {
      const { server, a, now } = await withHabit();
      const backup = await backupOf(a);
      await purgeAll(a);
      // (Heard of already: only the push says so again.)
      await settle(server, [a]);
      await a.restoreBackup(backup, manifest);
      const whole = server.transport();
      let pushed = 0;
      setTransport(a, {
        ...whole,
        push: async (req) => {
          if (pushed++) throw new TypeError('Failed to fetch');
          const habits = new Set((await ofTypes(a, 'habit')).map((r) => r.id));
          return whole.push({ ...req, records: req.records.filter((r) => !habits.has(r.id)) });
        },
      });
      await a.sync().catch(() => {});
      await a.sync().catch(() => {});
      expect(pushed).toBeGreaterThan(1);
      setTransport(a, whole);
      await settle(server, [a]);
      expect(await now()).toEqual({ habits: 1, years: [2025] });
      expect(fields((await ofTypes(a, 'habitPrefs'))[0]).reminders).toEqual(['08:00']);
    });

    it('keeps its parts without syncing in circles while the habit does not get there', async () => {
      const { server, a, now } = await withHabit();
      const backup = await backupOf(a);
      await purgeAll(a);
      await settle(server, [a]);
      await a.restoreBackup(backup, manifest);
      const whole = server.transport();
      let pulls = 0;
      setTransport(a, {
        ...whole,
        pull: (...args) => {
          pulls++;
          return whole.pull(...args);
        },
        push: async (req) => {
          const habits = new Set((await ofTypes(a, 'habit')).map((r) => r.id));
          return whole.push({ ...req, records: req.records.filter((r) => !habits.has(r.id)) });
        },
      });
      await a.sync();
      pulls = 0;
      await a.sync();
      expect(pulls).toBe(1);
      setTransport(a, whole);
      await settle(server, [a]);
      expect(await now()).toEqual({ habits: 1, years: [2025] });
    });
  });

  describe('with an attachment', () => {
    /** Stored files as the server has them: each belongs to an item, `copy` gives it another's */
    async function withFile() {
      const { server, devices, list } = await setup(1);
      const [a] = devices as [SyncEngine];
      const stored = new Map<string, { item: string; data: Uint8Array }>();
      const hooks: { copy?: () => Promise<void>; missing?: () => Promise<void> } = {};
      const files: FileTransport = {
        put: async (space, id, item, data) => {
          if (!stored.has(`${space}/${id}`)) stored.set(`${space}/${id}`, { item, data });
        },
        get: async (space, id) => stored.get(`${space}/${id}`)!.data,
        delete: async (space, id) => void stored.delete(`${space}/${id}`),
        copy: async (from, to) => {
          await hooks.copy?.();
          const f = stored.get(`${from.space}/${from.id}`);
          if (!f) throw new HttpError(404, 'not found');
          stored.set(`${to.space}/${to.id ?? from.id}`, { ...f, item: to.item });
        },
        missing: async (asked) => {
          await hooks.missing?.();
          return asked.filter((f) => !stored.has(`${f.space}/${f.id}`));
        },
      };
      setTransport(a, { ...server.transport(), files });
      const task = await createItem(a, list, { title: 'one', order: 'a0' });
      const data = new TextEncoder().encode('my passport');
      const file = await addAttachment(a, task, {
        name: 'scan.pdf',
        type: 'application/pdf',
        data,
        addedAt: '2026-11-01T10:00:00.000Z',
      });
      await settle(server, devices);
      /** The server's hourly look for files whose item has no record */
      const cleanUp = () => {
        for (const [k, f] of stored)
          if (!server.records.get(`${list}/${f.item}`)?.ciphertext) stored.delete(k);
      };
      const read = async () => {
        const [t] = await titled(a, 'one');
        const key = (fields(t).attachments as Record<string, { fields: { key: string } }>)[file]!;
        return readAttachment(a, list, file, key.fields.key);
      };
      return { server, a, list, task, file, data, stored, hooks, cleanUp, read };
    }

    it('keeps the file the server still had', async () => {
      const { server, a, task, file, data, stored, cleanUp, read, list } = await withFile();
      const backup = await backupOf(a);
      await purgeAll(a);
      await a.restoreBackup(backup, manifest);
      await settle(server, [a]);
      const now = (await titled(a, 'one'))[0]!.id;
      expect(now).not.toBe(task);
      expect(stored.get(`${list}/${file}`)?.item).toBe(now);
      cleanUp();
      expect(await read()).toEqual(data);
    });

    it('keeps the file when the server had trouble giving it to the task', async () => {
      const { server, a, data, hooks, cleanUp, read } = await withFile();
      const backup = await backupOf(a);
      await purgeAll(a);
      await a.restoreBackup(backup, manifest);
      hooks.copy = async () => {
        delete hooks.copy;
        throw new HttpError(503, 'busy');
      };
      await expect(a.sync()).rejects.toThrow();
      await settle(server, [a]);
      cleanUp();
      expect(await read()).toEqual(data);
    });

    it('comes back without waiting for a file the server never gives', async () => {
      const { server, a, hooks } = await withFile();
      const backup = await backupOf(a);
      await purgeAll(a);
      await a.restoreBackup(backup, manifest);
      hooks.copy = async () => {
        throw new HttpError(500, 'broken');
      };
      for (let i = 0; i < 4; i++) await a.sync().catch(() => {});
      await settle(server, [a]);
      expect(await titled(a, 'one')).toHaveLength(1);
      expect(await a.storage.dirty()).toEqual([]);
    });

    it('keeps the file when the server had trouble for longer than the task waits', async () => {
      const { server, a, data, hooks, cleanUp, read } = await withFile();
      const backup = await backupOf(a);
      await purgeAll(a);
      await a.restoreBackup(backup, manifest);
      hooks.copy = async () => {
        throw new HttpError(503, 'busy');
      };
      for (let i = 0; i < 4; i++) await a.sync().catch(() => {});
      expect(await titled(a, 'one')).toHaveLength(1);
      // Not looked for yet: the server would say it has it.
      expect(await a.filesToCheck()).toEqual([]);
      delete hooks.copy;
      await settle(server, [a]);
      cleanUp();
      expect(await read()).toEqual(data);
      expect(await a.filesToCheck()).toHaveLength(1);
    });

    it('asks for the file as long as the server has trouble, and uploads it if it is gone by then', async () => {
      for (const lost of [false, true]) {
        const { server, a, data, stored, hooks, cleanUp, read } = await withFile();
        const own = [...stored.values()][0]!.data;
        const backup = await backupOf(a);
        await purgeAll(a);
        await a.restoreBackup(backup, manifest);
        hooks.copy = async () => {
          throw new HttpError(503, 'busy');
        };
        for (let i = 0; i < 6; i++) await a.sync().catch(() => {});
        if (lost) stored.clear();
        delete hooks.copy;
        await settle(server, [a]);
        cleanUp();
        await restoreFiles(a, async () => (lost ? own : undefined));
        expect([lost, stored.size]).toEqual([lost, 1]);
        expect(await read()).toEqual(data);
      }
    });

    it('keeps the file when it was being looked for as the trouble began', async () => {
      const { server, a, data, hooks, cleanUp, read } = await withFile();
      const backup = await backupOf(a);
      // (Added long before it was synced: on the list of files to look for since then.)
      expect(await a.filesToCheck()).toHaveLength(1);
      await purgeAll(a);
      await a.restoreBackup(backup, manifest);
      hooks.missing = async () => {
        delete hooks.missing;
        hooks.copy = async () => {
          throw new HttpError(503, 'busy');
        };
        for (let i = 0; i < 4; i++) await a.sync().catch(() => {});
      };
      await restoreFiles(a, async () => undefined);
      expect(hooks.missing).toBeUndefined();
      delete hooks.copy;
      await settle(server, [a]);
      cleanUp();
      expect(await read()).toEqual(data);
    });

    it('has what the user adds to it while the server gives it the file', async () => {
      const { server, a, list, task, hooks } = await withFile();
      const backup = await backupOf(a);
      await purgeAll(a);
      await a.restoreBackup(backup, manifest);
      hooks.copy = async () => {
        delete hooks.copy;
        await createItem(a, list, { title: 'sub', order: 'a0', parent: task });
        await createComment(a, task, { body: 'hello', author: userId });
      };
      await settle(server, [a]);
      const now = (await titled(a, 'one'))[0]!.id;
      expect(now).not.toBe(task);
      expect(fields((await titled(a, 'sub'))[0]).parent).toBe(now);
      expect(fields((await ofTypes(a, 'comment'))[0]).item).toBe(now);
    });

    it('stays gone when it is deleted for good while the server gives it the file', async () => {
      const { server, a, task, hooks } = await withFile();
      const backup = await backupOf(a);
      await purgeAll(a);
      await a.restoreBackup(backup, manifest);
      let asked = 0;
      hooks.copy = async () => {
        if (!asked++) await purgeItems(a, [task]);
      };
      await settle(server, [a]);
      expect(asked).toBe(1);
      expect(await titled(a, 'one')).toEqual([]);
    });

    it('keeps the file the restore uploaded before the task had its new ID', async () => {
      const { server, a, task, file, data, stored, cleanUp, read, list } = await withFile();
      const backup = await backupOf(a);
      const copy = stored.get(`${list}/${file}`)!.data;
      await purgeAll(a);
      cleanUp();
      expect(stored.size).toBe(0);
      await a.restoreBackup(backup, manifest);
      stored.set(`${list}/${file}`, { item: task, data: copy });
      await settle(server, [a]);
      cleanUp();
      expect(await read()).toEqual(data);
    });
  });
});

describe('a backup restored after a list was deleted for good', () => {
  const lists = async (e: SyncEngine) =>
    (await ofTypes(e, 'list')).filter((r) => fields(r).name === 'Trip');
  /** Syncs (not without a server); then the list is here once with its task, and on a new device. */
  async function expectList(e: SyncEngine, online: Awaited<ReturnType<typeof setup>> | null) {
    if (online) await settle(online.server, [e]);
    const devices = [e];
    if (online) devices.push(await online.newDevice());
    if (online) await devices[1]!.sync();
    let id = '';
    for (const d of devices) {
      const [list, ...more] = await lists(d);
      expect(more).toEqual([]);
      expect(await titled(d, 'one')).toMatchObject([{ spaceId: list?.id }]);
      id = list!.id;
    }
    return id;
  }

  // Each time, however far its deletion got: not sent (without a server it never is), sent (the
  // last pull still lists it), and heard of.
  it.each([
    ['without a server', false, 0],
    ['before the deletion went out', true, 0],
    ['right after it went out', true, 1],
    ['later', true, 2],
  ])('brings it back with its tasks, again and again: %s', async (_, online, syncs) => {
    const world = await setup(1);
    const [a] = world.devices as [SyncEngine];
    await createItem(a, world.list, { title: 'one', order: 'a0' });
    if (online) await settle(world.server, [a]);
    const backup = await backupOf(a);
    let list = world.list;
    for (let i = 0; i < 3; i++) {
      await purgeList(a, list);
      for (let n = 0; n < syncs; n++) await a.sync();
      expect(await lists(a)).toEqual([]);
      expect(await a.restoreBackup(backup, manifest)).toMatchObject({ skipped: 0 });
      const back = await expectList(a, online ? world : null);
      expect(back).not.toBe(list);
      // Restored again (for its files, say) it's the same one.
      await a.restoreBackup(backup, manifest);
      expect(await expectList(a, online ? world : null)).toBe(back);
      list = back;
    }
  });

  it.each([
    ['without a server', false],
    ['with one', true],
  ])('brings it back into another account it was restored into: %s', async (_, online) => {
    const world = await setup(1);
    const [a] = world.devices as [SyncEngine];
    await createItem(a, world.list, { title: 'one', order: 'a0' });
    const backup = await backupOf(a);
    const other = '22222222-2222-4222-8222-222222222222';
    const server = new FakeServer(undefined, other);
    const b = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId: other,
      masterKey: world.masterKey,
      historyHoldMs: 0,
    });
    for (let i = 0; i < 3; i++) {
      await b.restoreBackup(backup, manifest);
      if (online) await settle(server, [b]);
      const list = await expectList(b, null);
      await purgeList(b, list);
      if (online) await settle(server, [b]);
      expect(await lists(b)).toEqual([]);
    }
  });

  // Its tasks keep their IDs in the list's new copy, which another device hears of while the old
  // list is still there: with the same pull, or before (nothing but the copy is on the server
  // yet). One without a list of tasks to show for it would look as if they were lost.
  it.each([0, 1, 2])(
    'brings its tasks back on a device that had the old list too (%i syncs in between)',
    async (syncs) => {
      const { server, devices, list, newDevice } = await setup(2);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      for (const title of ['one', 'two']) await createItem(a, list, { title, order: 'a0' });
      await settle(server, devices);
      const backup = await backupOf(a);
      await purgeList(a, list);
      for (let n = 0; n < syncs; n++) await a.sync();
      await a.restoreBackup(backup, manifest);
      await settle(server, devices);
      const [now] = await lists(a);
      for (const d of [a, b, await newDevice()]) {
        await d.sync();
        expect((await lists(d)).map((l) => l.id)).toEqual([now!.id]);
        for (const title of ['one', 'two'])
          expect(await titled(d, title)).toMatchObject([{ spaceId: now!.id }]);
      }
      // It stays so, and nothing is pulled again and again for it.
      const { seq } = server;
      await b.sync();
      expect(server.seq).toBe(seq);
      expect(await b.storage.getMeta('crowdedOut')).toBe('[]');
    },
  );

  it("brings them back on a device whose app was closed before the old list went, and keeps what wasn't sent there", async () => {
    const { server, devices, list, masterKey } = await setup(1);
    const [a] = devices as [SyncEngine];
    const storage = new MemoryStorage();
    const open = () =>
      SyncEngine.create({
        storage,
        transport: server.transport(),
        userId,
        masterKey,
        historyHoldMs: 0,
      });
    let b = await open();
    const one = await createItem(a, list, { title: 'one', order: 'a0' });
    await createItem(a, list, { title: 'two', order: 'a1' });
    await settle(server, [a, b]);
    const backup = await backupOf(a);
    // The other device hears of the copy while the server still has the old list: its deletion
    // is held up.
    const online = server.transport();
    setTransport(a, {
      ...online,
      push: async (req) => online.push({ ...req, delete_spaces: [] }),
    });
    await purgeList(a, list);
    await a.restoreBackup(backup, manifest);
    await a.sync();
    await updateItem(b, one, { body: 'written offline' });
    setTransport(b, {
      ...online,
      push: async () => {
        throw new HttpError(503);
      },
    });
    await b.sync().catch(() => {});
    expect(await b.storage.getMeta('crowdedOut')).toContain(list);
    b = await open();
    setTransport(a, online);
    // (Another change, so there is a push the deletion goes with.)
    await a.deleteSpace(list);
    await a.sync();
    await settle(server, [b, a]);
    const now = (await lists(a)).find((l) => l.id !== list);
    expect((await lists(b)).map((l) => l.id)).toEqual([now!.id]);
    expect(await titled(b, 'one')).toMatchObject([{ spaceId: now!.id }]);
    expect(await titled(b, 'two')).toMatchObject([{ spaceId: now!.id }]);
    expect(drafts(await b.rescued(), await b.storage.all())).toMatchObject([
      { id: one, changes: [{ what: 'body', added: ['written offline'] }] },
    ]);
  });

  it.each([0, 1, 2])('keeps what was changed offline in the old list (%i syncs)', async (syncs) => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const one = await createItem(a, list, { title: 'one', order: 'a0' });
    await settle(server, devices);
    const backup = await backupOf(a);
    await updateItem(b, one, { body: 'written offline' });
    await purgeList(a, list);
    for (let n = 0; n < syncs; n++) await a.sync();
    await a.restoreBackup(backup, manifest);
    await a.sync();
    await a.sync();
    await settle(server, [b, a]);
    expect(await titled(b, 'one')).toMatchObject([{ spaceId: (await lists(a))[0]!.id }]);
    const [draft, ...more] = drafts(await b.rescued(), await b.storage.all());
    expect(more).toEqual([]);
    expect(draft).toMatchObject({ id: one, title: 'one' });
    expect(draft!.changes).toMatchObject([{ what: 'body', added: ['written offline'] }]);
  });

  // What was moved to another list is still there: the copy of the old one goes without it.
  it.each([
    ['without a server', false, 0, 0],
    ['before the move went out', true, 0, 0],
    ['after the move went out', true, 1, 0],
    ['after both went out', true, 1, 1],
  ])(
    'leaves what was moved out of it where it is: %s',
    async (_, online, afterMove, afterPurge) => {
      const { server, devices, list } = await setup(2);
      const [a] = devices as [SyncEngine];
      const other = await createList(a, { name: 'Other', order: 'a1' });
      const task = await createItem(a, list, { title: 'one', order: 'a0' });
      await createItem(a, list, { title: 'sub', order: 'a0', parent: task });
      await createComment(a, task, { body: 'hi', author: userId, createdAt: '2026-10-01' });
      await createItem(a, list, { title: 'stays', order: 'a1' });
      if (online) await settle(server, devices);
      const backup = await backupOf(a);
      await moveTree(a, task, other);
      if (afterMove) await settle(server, devices);
      await purgeList(a, list);
      if (afterPurge) await settle(server, devices);
      await a.restoreBackup(backup, manifest);
      if (online) await settle(server, devices);
      for (const d of online ? devices : [a]) {
        const [trip, ...more] = await lists(d);
        expect(more).toEqual([]);
        for (const title of ['one', 'sub'])
          expect(await titled(d, title)).toMatchObject([{ spaceId: other }]);
        expect(await ofTypes(d, 'comment')).toMatchObject([{ spaceId: other }]);
        expect(await titled(d, 'stays')).toMatchObject([{ spaceId: trip!.id }]);
      }
      // Once it's deleted for good there too, it comes back in the old list's copy.
      await purgeItems(
        a,
        (await a.storage.all())
          .filter((r) => r.spaceId === other && r.id !== other)
          .map((r) => r.id),
      );
      if (online) await settle(server, devices);
      await a.restoreBackup(backup, manifest);
      if (online) await settle(server, devices);
      const [trip] = await lists(a);
      for (const title of ['one', 'sub', 'stays'])
        expect(await titled(a, title)).toMatchObject([{ spaceId: trip!.id }]);
      expect(await ofTypes(a, 'comment')).toHaveLength(1);
    },
  );

  // In the trash it stays there with its tasks, as when the same device restores again.
  it.each(['', ' (in the trash by then)'])(
    'makes one list when a second device restores it too%s',
    async (trash) => {
      const { server, devices, list } = await setup(2);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      await createItem(a, list, { title: 'one', order: 'a0' });
      await settle(server, devices);
      const backup = await backupOf(a);
      await purgeList(a, list);
      await settle(server, devices);
      await a.restoreBackup(backup, manifest);
      if (trash)
        await updateList(a, (await lists(a))[0]!.id, { deletedAt: '2026-12-01T10:00:00.000Z' });
      await settle(server, devices);
      expect(await b.restoreBackup(backup, manifest)).toMatchObject({ skipped: 0 });
      await settle(server, devices);
      for (const d of devices) {
        const now = await lists(d);
        expect(now).toHaveLength(1);
        expect(await titled(d, 'one')).toMatchObject([{ spaceId: now[0]!.id }]);
      }
    },
  );

  it('keeps two lists apart when a second device restores them too', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const work = await createList(a, { name: 'Work', order: 'a1' });
    await createItem(a, list, { title: 'one', order: 'a0' });
    for (const title of ['two', 'three', 'four']) await createItem(a, work, { title, order: 'a0' });
    await settle(server, devices);
    const backup = await backupOf(a);
    for (const id of [list, work]) await purgeList(a, id);
    await settle(server, devices);
    const { spaces } = await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    const before = await lists(b);
    // (Each list's files go into the one named here.)
    expect((await b.restoreBackup(backup, manifest)).spaces).toEqual(spaces);
    await settle(server, devices);
    for (const d of devices) {
      expect((await lists(d)).map((l) => l.id)).toEqual(before.map((l) => l.id));
      expect(await titled(d, 'one')).toMatchObject([{ spaceId: before[0]!.id }]);
      const all = await ofTypes(d, 'list');
      expect(all.filter((l) => fields(l).name === 'Work')).toHaveLength(1);
    }
  });

  // Only the list's own copy takes its tasks, whatever is in another one.
  it.each([
    ['shared, there before the backup', 2, true],
    ['shared, made since', 2, false],
    ['the user’s alone, there before the backup', 1, true],
  ])('comes back as a list of its own beside another: %s', async (_, members, inBackup) => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    const one = await createItem(a, list, { title: 'one', order: 'a0' });
    await createItem(a, list, { title: 'two', order: 'a1' });
    const make = () => createList(a, { name: 'Other', order: 'a1' });
    let other = inBackup ? await make() : '';
    await settle(server, devices);
    const backup = await backupOf(a);
    await purgeList(a, list);
    await settle(server, devices);
    other ||= await make();
    await createItem(a, other, { title: 'theirs', order: 'a0' }, one);
    server.members.set(other, members);
    await settle(server, devices);
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    const [trip, ...more] = await lists(a);
    expect(more).toEqual([]);
    expect(await titled(a, 'two')).toMatchObject([{ spaceId: trip!.id }]);
    expect((await ofTypes(a, 'item')).filter((r) => r.spaceId === other)).toHaveLength(1);
  });

  it('goes into the list itself when the user is in it again', async () => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    const one = await createItem(a, list, { title: 'one', order: 'a0' });
    await settle(server, devices);
    const backup = await backupOf(a);
    // Handed over, then deleted here: the server only takes them out of it, which the log of
    // deletions doesn't tell from a deletion. Then invited again.
    await a.storage.setMeta('spaceDeleteLog', JSON.stringify([{ id: list, at: Date.now() }]));
    server.roles.set(list, 'editor');
    await a.sync();
    expect(await a.restoreBackup(backup, manifest)).toMatchObject({ skipped: 0 });
    await settle(server, devices);
    expect((await lists(a)).map((l) => l.id)).toEqual([list]);
    expect(await titled(a, 'one')).toMatchObject([{ id: one, spaceId: list }]);
  });

  it.each([
    ['only theirs to read', 'viewer', false],
    ['somebody else’s', 'gone', false],
    ['long somebody else’s', 'gone', true],
  ] as const)('makes another copy when the last one is %s by now', async (_, role, long) => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    await createItem(a, list, { title: 'one', order: 'a0' });
    await settle(server, devices);
    const backup = await backupOf(a);
    await purgeList(a, list);
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    const [copy] = await lists(a);
    server.roles.set(copy!.id, role);
    await a.sync();
    // What was deleted here is remembered for a while only.
    if (long) await a.storage.setMeta('spaceDeleteLog', '[]');
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    const more = (await lists(a)).filter((l) => l.id !== copy!.id);
    expect(more).toHaveLength(1);
    expect(server.records.get(`${more[0]!.id}/${more[0]!.id}`)?.ciphertext).toBeTruthy();
  });
});

describe('an older backup restored over a task changed since', () => {
  // zrVb0iBW: with nothing deleted at all
  it.each([true, false])('keeps what was added since (all of it sent: %s)', async (sent) => {
    const { server, devices, list } = await setup(2);
    const [a] = devices as [SyncEngine];
    const task = await createItem(a, list, { title: 't', body: 'one', tags: ['x'], order: 'a0' });
    await settle(server, devices);
    const backup = await backupOf(a);
    await updateItem(a, task, { body: 'one\ntwo', tags: ['x', 'y'] });
    await settle(server, devices);
    await updateItem(a, task, { body: 'one\ntwo\nthree', tags: ['x', 'y', 'z'] });
    if (sent) await settle(server, devices);
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    for (const e of devices)
      expect(fields(await e.storage.get(task))).toMatchObject({
        body: 'one\ntwo\nthree',
        tags: ['x', 'y', 'z'],
      });
  });

  it.each(['', 'one\n'])(
    "keeps the other device's line when that device's backup is restored over an edit (%j)",
    async (was) => {
      const { server, devices, list } = await setup(2);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      const task = await createItem(a, list, { title: 'Pack', body: `${was}last`, order: 'a0' });
      await settle(server, devices);
      const body = async (e: SyncEngine) => fields((await e.storage.get(task))!).body as string;
      const pause = () => new Promise((r) => setTimeout(r, 3));
      await pause();
      await updateItem(a, task, { body: `${was}last\nfrom a` });
      await pause();
      await updateItem(b, task, { body: `${was}last\nfrom b` });
      await b.sync();
      // It hasn't heard of the other's line, and both together have the time of its own.
      const { records } = await b.backupRecords();
      await settle(server, devices);
      expect((await body(a)).split('\n').sort()).toEqual(
        `${was}last\nfrom a\nfrom b`.split('\n').sort(),
      );
      await pause();
      const edited = `${(await body(a)).replace('last\n', '')}\nnew`;
      await updateItem(a, task, { body: edited });
      await a.restoreBackup(records, manifest);
      await settle(server, devices);
      // What was taken out since stays out, too.
      for (const e of devices) expect(await body(e)).toBe(edited);
    },
  );

  it('keeps what was taken out since taken out', async () => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    const body = 'one\ntwo\nthree';
    const task = await createItem(a, list, { title: 't', body, tags: ['x', 'y'], order: 'a0' });
    await settle(server, devices);
    const backup = await backupOf(a);
    await updateItem(a, task, { body: 'one\nthree', tags: ['x'] });
    await settle(server, devices);
    await updateItem(a, task, { body: 'one\nthree\nfour' });
    await a.restoreBackup(backup, manifest);
    await settle(server, devices);
    expect(fields(await a.storage.get(task))).toMatchObject({
      body: 'one\nthree\nfour',
      tags: ['x'],
    });
  });
});

describe('what a restore says it left out', () => {
  it('leaves the profiles out without counting them, and counts a list only viewed', async () => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    await createItem(a, list, { title: 'one', order: 'a0' });
    // The user's own and that of someone who shares theirs
    const [mine, theirs] = [await newId(), await newId()];
    for (const id of [mine, theirs]) {
      await ensureProfile(a, id);
      await updateProfile(a, id, { name: 'Ann' });
    }
    await settle(server, devices);
    const backup = await backupOf(a);
    const profiles = [
      { id: mine, kind: 'profile', role: 'owner' },
      { id: theirs, kind: 'profile', role: 'viewer' },
    ];
    const spaces = [{ id: list, kind: 'list', role: 'owner' }, ...profiles] as never;
    expect(backup.filter((r) => [mine, theirs].includes(r.space_id))).toHaveLength(2);
    expect(await a.restoreBackup(backup, { userId, spaces })).toMatchObject({ skipped: 0 });
    server.roles.set(list, 'viewer');
    await a.sync();
    // All that's in it, and its key
    const skipped = backup.filter((r) => r.space_id === list).length + 1;
    expect(skipped).toBeGreaterThan(2);
    expect(await a.restoreBackup(backup, { userId, spaces })).toMatchObject({ skipped });
  });
});
