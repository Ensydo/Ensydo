import { randomUUID } from 'node:crypto';
import {
  addAttachment,
  createComment,
  createItem,
  createList,
  deleteItem,
  descendantIds,
  duplicateItem,
  fetchTransport,
  generateKey,
  MemoryStorage,
  moveItem,
  orderBetween,
  purgeItems,
  purgeList,
  readAttachment,
  restoreFiles,
  SyncEngine,
  takeBackCopy,
  updateItem,
  type CommentPayload,
  type ItemPayload,
  type Transport,
} from '@ensydo/kernel';
import { HttpError } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { Client, numericSql } from './client';
import { serverCli, setupServer } from './server';

const { app, runJobs } = setupServer();
const sql = numericSql();

interface Device {
  engine: SyncEngine;
  storage: MemoryStorage;
  setOnline(online: boolean): void;
}

async function device(
  client: Client,
  userId: string,
  masterKey: Uint8Array,
  clock?: () => number,
): Promise<Device> {
  let online = true;
  const http = fetchTransport('/api', async (url, init) => {
    if (!online) throw new Error('offline');
    return client.request(url, init);
  });
  const transport: Transport = {
    pull: (s, e) => http.pull(s, e),
    push: (r) => http.push(r),
    files: http.files,
  };
  const storage = new MemoryStorage();
  // Activity history goes out at once, so both devices hold the same records after a sync.
  const engine = await SyncEngine.create({
    storage,
    transport,
    userId,
    masterKey,
    clock,
    historyHoldMs: 0,
  });
  return { engine, storage, setOnline: (o) => (online = o) };
}

/** Two devices of the same new user, sharing the unlocked master key. */
async function twoDevices(clockA?: () => number, clockB?: () => number) {
  const name = `user-${randomUUID()}`;
  const ca = new Client(app);
  const cb = new Client(app);
  await ca.login(name);
  await cb.login(name);
  const { id: userId } = (await (await ca.request('/api/me')).json()) as { id: string };
  const mk = await generateKey();
  return {
    a: await device(ca, userId, mk, clockA),
    b: await device(cb, userId, mk, clockB),
    userId,
    /** One more device of the same user, starting empty */
    another: async () => {
      const c = new Client(app);
      await c.login(name);
      return device(c, userId, mk);
    },
  };
}

/**
 * Dumps these users' spaces (records, members, the record seq), like pg_dump; the function it
 * returns puts them back like pg_restore, dropping what was written since. `epoch: false`: the
 * dump leaves the sync epoch out (the documented dump command does), so the restore starts a new one.
 */
async function dump(userIds: string[]) {
  const spacesOf = async () =>
    (
      await sql<{ space_id: string }[]>`
        select space_id from space_members where user_id in ${sql(userIds)}`
    ).map((r) => r.space_id);
  const spaces = await spacesOf();
  const records = await sql`select * from records where space_id in ${sql(spaces)}`;
  const members = await sql`select * from space_members where space_id in ${sql(spaces)}`;
  // The files' rows; the files themselves stay (FILES_DIR or the bucket isn't restored).
  const files = await sql`select * from files where space_id in ${sql(spaces)}`;
  // The spaces' rows as they were: deleted or not, and their seq counters (migration 035).
  const rows = await sql<{ id: string; deleted_at: Date | null; seq: number }[]>`
    select id, deleted_at, seq from spaces where id in ${sql(spaces)}`;
  return async ({ epoch }: { epoch: boolean }) => {
    const now = await spacesOf();
    // In one go, as pg_restore loads the rows before it makes the triggers: a list has no owner
    // in between (migration 034 checks that at commit).
    await sql.begin(async (tx) => {
      await tx`delete from records where space_id in ${tx(now)}`;
      await tx`delete from files where space_id in ${tx(now)}`;
      await tx`delete from space_members where space_id in ${tx(now)}`;
      const added = now.filter((id) => !spaces.includes(id));
      if (added.length) await tx`delete from spaces where id in ${tx(added)}`;
      // Lists deleted since are back too, and the seqs go back.
      for (const s of rows)
        await tx`update spaces set deleted_at = ${s.deleted_at}, seq = ${s.seq} where id = ${s.id}`;
      await tx`insert into space_members ${tx(members)}`;
      await tx`insert into records ${tx(records)}`;
      if (files.length) await tx`insert into files ${tx(files)}`;
    });
    if (!epoch) await sql`delete from sync_epoch`;
  };
}

async function items(d: Device): Promise<Record<string, ItemPayload['fields']>> {
  const out: Record<string, ItemPayload['fields']> = {};
  for (const r of await d.storage.all())
    if (r.payload?.type === 'item') out[r.id] = r.payload.fields;
  return out;
}

async function snapshot(d: Device) {
  return Object.fromEntries((await d.storage.all()).map((r) => [r.id, r.payload]));
}

describe('sync engine with two clients', () => {
  it('converges after edits on both clients', async () => {
    const { a, b } = await twoDevices();
    const list = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    const first = await createItem(a.engine, list, {
      title: 'one',
      order: orderBetween(null, null),
    });
    await a.engine.sync();
    await b.engine.sync();
    expect((await items(b))[first]?.title).toBe('one');

    await createItem(b.engine, list, { title: 'two', order: orderBetween('a0', null) });
    await updateItem(a.engine, first, { title: 'one!' });
    await b.engine.sync();
    await a.engine.sync();
    await b.engine.sync();

    expect(await snapshot(a)).toEqual(await snapshot(b));
    expect(
      Object.values(await items(a))
        .map((f) => f.title)
        .sort(),
    ).toEqual(['one!', 'two']);
    expect(await a.storage.dirty()).toEqual([]);
    expect(await b.storage.dirty()).toEqual([]);
  });

  it('keeps offline edits to different fields of the same task', async () => {
    const { a, b } = await twoDevices();
    const list = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    const id = await createItem(a.engine, list, { title: 'task', order: 'a0' });
    await a.engine.sync();
    await b.engine.sync();

    a.setOnline(false);
    b.setOnline(false);
    await updateItem(a.engine, id, { title: 'title from a' });
    await updateItem(b.engine, id, {
      body: 'body from b',
      completedAt: '2026-10-11T08:00:00.000Z',
    });
    await expect(a.engine.sync()).rejects.toThrow('offline');
    a.setOnline(true);
    b.setOnline(true);

    await a.engine.sync();
    await b.engine.sync(); // conflicts with a's push, merges, pushes again
    await a.engine.sync();

    for (const d of [a, b]) {
      const f = (await items(d))[id]!;
      expect(f.title).toBe('title from a');
      expect(f.body).toBe('body from b');
      expect(f.completedAt).toBe('2026-10-11T08:00:00.000Z');
    }
    expect(await snapshot(a)).toEqual(await snapshot(b));
  });

  it('resolves concurrent edits to the same field the same way on both clients', async () => {
    // b's clock is ahead, so b's edit is the later one even though a syncs last.
    let ta = 1_800_000_000_000;
    let tb = 1_800_000_005_000;
    const { a, b } = await twoDevices(
      () => ta++,
      () => tb++,
    );
    const list = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    const id = await createItem(a.engine, list, { title: 'task', order: 'a0' });
    await a.engine.sync();
    await b.engine.sync();

    await updateItem(b.engine, id, { title: 'b wins' });
    await updateItem(a.engine, id, { title: 'a loses' });
    await b.engine.sync();
    await a.engine.sync();
    await b.engine.sync();

    expect((await items(a))[id]!.title).toBe('b wins');
    expect((await items(b))[id]!.title).toBe('b wins');
    expect(await snapshot(a)).toEqual(await snapshot(b));
  });

  it('syncs deletes', async () => {
    const { a, b } = await twoDevices();
    const list = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    const id = await createItem(a.engine, list, { title: 'gone soon', order: 'a0' });
    await a.engine.sync();
    await b.engine.sync();
    await deleteItem(b.engine, id);
    await b.engine.sync();
    await a.engine.sync();
    expect((await items(a))[id]!.deletedAt).toEqual(expect.any(String));
  });

  it('a duplicate taken back before it was ever sent is gone after the sync (fhuqhhzN)', async () => {
    const { a, b } = await twoDevices();
    const list = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    const task = await createItem(a.engine, list, { title: 'trip', order: 'a0' });
    await createItem(a.engine, list, { title: 'pack', order: 'a0', parent: task });
    const other = await createItem(a.engine, list, { title: 'old', order: 'a1' });
    await a.engine.sync();
    await b.engine.sync();
    a.setOnline(false);
    const { id: copy } = await duplicateItem(a.engine, task);
    const made = [copy, ...(await descendantIds(a.engine, copy))];
    expect(made).toHaveLength(2);
    await takeBackCopy(a.engine, made);
    // Goes out with them: the server refusing one would keep it too.
    await purgeItems(a.engine, [other]);
    a.setOnline(true);
    for (const d of [a, b, a]) await d.engine.sync();
    for (const d of [a, b])
      expect(Object.values(await items(d)).map((f) => f.title)).toEqual(
        expect.arrayContaining(['trip', 'pack']),
      );
    for (const d of [a, b]) expect(Object.keys(await items(d))).toHaveLength(2);
  });

  it('a new device gets everything, and the server only sees ciphertext', async () => {
    const { a, b } = await twoDevices();
    const list = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    await createItem(a.engine, list, { title: 'very secret title', order: 'a0' });
    await a.engine.sync();
    await b.engine.sync();
    expect(await snapshot(a)).toEqual(await snapshot(b));
    const ids = (await a.storage.all()).map((r) => r.id);
    const rows = await sql<
      { ciphertext: Buffer }[]
    >`select ciphertext from records where id in ${sql(ids)}`;
    // The list's key and owner records, the list, the task and its history (which has the title
    // too), and the settings, which name the Inbox.
    expect(rows).toHaveLength(6);
    for (const r of rows) expect(r.ciphertext.toString('latin1')).not.toContain('secret');
  });

  it('moves a task, then deletes its list for good, on both clients', async () => {
    const { a, b } = await twoDevices();
    const inbox = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    const work = await createList(a.engine, { name: 'Work', order: 'a1' });
    const id = await createItem(a.engine, inbox, { title: 'task', order: 'a0' });
    await a.engine.sync();
    await b.engine.sync();

    const moved = await moveItem(b.engine, id, work);
    await b.engine.sync();
    await a.engine.sync();
    expect(Object.keys(await items(a))).toEqual([moved]);
    expect((await a.storage.get(moved))?.spaceId).toBe(work);

    await purgeList(a.engine, work);
    await a.engine.sync();
    await b.engine.sync();
    expect(await items(b)).toEqual({});
    expect(await snapshot(a)).toEqual(await snapshot(b));
    // The Inbox, its key and owner records, the settings, which name it, and the Inbox's history
    // (the task made there, then moved out). Work's key and owner records went with it.
    expect(Object.values(await snapshot(b)).filter((p) => p?.type !== 'log')).toHaveLength(4);
    expect(Object.values(await snapshot(b)).filter((p) => p?.type === 'log')).toHaveLength(2);
  });

  it('sends files with a comment, and moves them with the task', async () => {
    const { a, b } = await twoDevices();
    const inbox = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    const work = await createList(a.engine, { name: 'Work', order: 'a1' });
    const task = await createItem(a.engine, inbox, { title: 'task', order: 'a0' });
    const data = new TextEncoder().encode('the attached notes');
    await createComment(a.engine, task, {
      body: 'see the file',
      author: 'someone',
      files: [{ name: 'notes.txt', type: 'text/plain', data }],
    });
    await a.engine.sync();
    await b.engine.sync();

    const comment = async (d: Device) => {
      const r = (await d.storage.all()).find((r) => r.payload?.type === 'comment')!;
      const [[fileId, entry]] = Object.entries(
        (r.payload as CommentPayload).fields.attachments!,
      ) as [[string, NonNullable<CommentPayload['fields']['attachments']>[string]]];
      return { r, fileId, entry };
    };
    const before = await comment(b);
    expect(before.entry.fields.name).toBe('notes.txt');
    expect(await readAttachment(b.engine, inbox, before.fileId, before.entry.fields.key)).toEqual(
      data,
    );

    await moveItem(b.engine, task, work);
    await b.engine.sync();
    await a.engine.sync();
    const after = await comment(a);
    expect(after.r.spaceId).toBe(work);
    expect(after.r.id).not.toBe(before.r.id);
    expect(await readAttachment(a.engine, work, after.fileId, after.entry.fields.key)).toEqual(
      data,
    );
    // The copy belongs to the moved comment, so the cleanup keeps it.
    const [row] = await sql<{ item_id: string }[]>`
      select item_id from files where space_id = ${work} and id = ${after.fileId}`;
    expect(row?.item_id).toBe(after.r.id);
  });

  // The duplicate's file was the original's row, gone with the original.
  it("keeps a duplicate's files when the original is purged", async () => {
    const { a, b } = await twoDevices();
    const inbox = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    const task = await createItem(a.engine, inbox, { title: 'trip', order: 'a0' });
    const data = new TextEncoder().encode('the ticket');
    const fileId = await addAttachment(a.engine, task, { name: 't.txt', type: 'text/plain', data });
    await a.engine.sync();
    const { id: copy, filesLeft } = await duplicateItem(a.engine, task);
    expect(filesLeft).toBe(false);
    await purgeItems(a.engine, [task]);
    await a.engine.sync();
    // The cleanup (files.rs, at the server's start and hourly) keeps a day's grace: the files are
    // older here. The original's goes; the duplicate's stays.
    await sql`update files set created_at = now() - interval '25 hours' where space_id = ${inbox}`;
    await runJobs(
      async () =>
        (await sql`select 1 from files where space_id = ${inbox} and id = ${fileId}`).length === 0,
    );
    await b.engine.sync();
    const r = await b.storage.get(copy);
    const [id, entry] = Object.entries((r!.payload as ItemPayload).fields.attachments!)[0]!;
    expect(await readAttachment(b.engine, inbox, id, entry.fields.key)).toEqual(data);
    expect(id).not.toBe(fileId);
  });

  it('brings a task deleted for good back from a backup, with its comment and file (zrVb0iBW)', async () => {
    const { a, b, userId } = await twoDevices();
    const inbox = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    const task = await createItem(a.engine, inbox, { title: 'task', order: 'a0' });
    await createComment(a.engine, task, { body: 'hello', author: userId });
    const data = new TextEncoder().encode('my passport');
    const fileId = await addAttachment(a.engine, task, {
      name: 'scan.txt',
      type: 'text/plain',
      data,
    });
    await a.engine.sync();
    await b.engine.sync();
    const { records } = await a.engine.backupRecords();
    await purgeItems(a.engine, [task]);
    await a.engine.sync();

    await a.engine.restoreBackup(records, { userId, spaces: [] });
    await a.engine.sync();
    await b.engine.sync();
    const back = Object.entries(await items(b));
    expect(back).toMatchObject([[expect.any(String), { title: 'task', formerIds: [task] }]]);
    const [[id, fields]] = back as [(typeof back)[0]];
    expect(id).not.toBe(task);
    expect(await sql`select item_id from files where space_id = ${inbox}`).toEqual([
      { item_id: id },
    ]);
    expect(
      (await b.storage.all()).flatMap((r) =>
        r.payload?.type === 'comment' ? [r.payload.fields.item] : [],
      ),
    ).toEqual([id]);
    // The cleanup leaves the file: another one, whose task is gone, says it ran.
    const other = await createItem(a.engine, inbox, { title: 'other', order: 'a1' });
    const gone = await addAttachment(a.engine, other, { name: 'x', type: 'text/plain', data });
    await a.engine.sync();
    await purgeItems(a.engine, [other]);
    await a.engine.sync();
    await sql`update files set created_at = now() - interval '25 hours' where space_id = ${inbox}`;
    await runJobs(
      async () =>
        (await sql`select 1 from files where space_id = ${inbox} and id = ${gone}`).length === 0,
    );
    const key = fields.attachments![fileId]!.fields.key;
    expect(await readAttachment(b.engine, inbox, fileId, key)).toEqual(data);
  });

  it('brings what another device did meanwhile over to a moved task, files too (W1W0v2AG)', async () => {
    const { a, b } = await twoDevices();
    const inbox = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    const work = await createList(a.engine, { name: 'Work', order: 'a1' });
    const task = await createItem(a.engine, inbox, { title: 'task', order: 'a0' });
    await a.engine.sync();
    await b.engine.sync();

    // B, offline: notes in the description.
    b.setOnline(false);
    await updateItem(b.engine, task, { body: 'written offline' });
    // A moves it; B, back online but before it pulls, comments on the old task with a file.
    const moved = await moveItem(a.engine, task, work);
    await a.engine.sync();
    b.setOnline(true);
    const data = new TextEncoder().encode('sent to the old task');
    await createComment(b.engine, task, {
      body: 'late comment',
      author: 'someone',
      files: [{ name: 'late.txt', type: 'text/plain', data }],
    });
    await b.engine.sync();
    await a.engine.sync();

    for (const d of [a, b]) {
      expect(Object.keys(await items(d))).toEqual([moved]);
      expect((await items(d))[moved]?.body).toBe('written offline');
      const comments = (await d.storage.all()).filter((r) => r.payload?.type === 'comment');
      expect(comments.map((r) => [r.spaceId, (r.payload as CommentPayload).fields.item])).toEqual([
        [work, moved],
      ]);
      const [[fileId, entry]] = Object.entries(
        (comments[0]!.payload as CommentPayload).fields.attachments!,
      ) as [[string, NonNullable<CommentPayload['fields']['attachments']>[string]]];
      expect(await readAttachment(d.engine, work, fileId, entry.fields.key)).toEqual(data);
    }
    expect(await b.engine.rescued()).toEqual([]);
  });
});

describe('a database restored from a dump', () => {
  /** Titles of the items, sorted */
  const titles = async (d: Device) =>
    Object.values(await items(d))
      .map((f) => f.title)
      .sort();

  for (const epoch of [true, false])
    it(`devices converge and nothing written since the dump is lost (${epoch ? 'another dump, then new-epoch by hand' : "the server's own dump: a new epoch"})`, async () => {
      const { a, b, userId, another } = await twoDevices();
      const inbox = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
      const kept = await createItem(a.engine, inbox, { title: 'before the dump', order: 'a0' });
      const edited = await createItem(a.engine, inbox, { title: 'to edit', order: 'a1' });
      await a.engine.sync();
      await b.engine.sync();
      const restore = await dump([userId]);

      // Written after the dump, and synced to both devices: an edit, a new task, a new list.
      await updateItem(a.engine, edited, { title: 'edited after the dump' });
      const added = await createItem(a.engine, inbox, { title: 'new', order: 'a2' });
      const later = await createList(a.engine, { name: 'Later', order: 'a1' });
      await createItem(a.engine, later, { title: 'in a list from after the dump', order: 'a0' });
      await a.engine.sync();
      await b.engine.sync();

      await restore({ epoch });
      if (epoch) serverCli(['new-epoch']);
      // An edit on b of a task the server lost, made before b hears of the restore.
      await updateItem(b.engine, added, { title: 'new, edited after the restore' });
      await b.engine.sync();
      await a.engine.sync();
      await b.engine.sync();

      const want = [
        'before the dump',
        'edited after the dump',
        'in a list from after the dump',
        'new, edited after the restore',
      ];
      expect(await titles(a)).toEqual(want);
      expect(await snapshot(a)).toEqual(await snapshot(b));
      expect(await a.storage.dirty()).toEqual([]);
      expect(await b.storage.dirty()).toEqual([]);
      // The server has it all again: a new device gets the same.
      const c = await another();
      await c.engine.sync();
      expect(await snapshot(c)).toEqual(await snapshot(a));
      expect((await items(c))[kept]?.title).toBe('before the dump');

      // And syncing goes on as before: an edit on c reaches a and b.
      await updateItem(c.engine, kept, { title: 'after it all' });
      await c.engine.sync();
      await a.engine.sync();
      await b.engine.sync();
      expect((await items(a))[kept]?.title).toBe('after it all');
      expect((await items(b))[kept]?.title).toBe('after it all');
    });

  it('what was deleted for good since the dump stays deleted: a purge, a move, a list', async () => {
    const { a, b, userId, another } = await twoDevices();
    const inbox = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    const other = await createList(a.engine, { name: 'Other', order: 'a1' });
    const doomed = await createList(a.engine, { name: 'Doomed', order: 'a2' });
    const purged = await createItem(a.engine, inbox, { title: 'purged', order: 'a0' });
    const moved = await createItem(a.engine, inbox, { title: 'moved', order: 'a1' });
    await createItem(a.engine, doomed, { title: 'in a deleted list', order: 'a0' });
    const byB = await createItem(a.engine, inbox, { title: 'purged on b', order: 'a2' });
    await createItem(a.engine, inbox, { title: 'kept', order: 'a3' });
    await a.engine.sync();
    await b.engine.sync();
    const restore = await dump([userId]);

    // After the dump: a deletes a task for good, moves one and deletes a list; b purges one.
    await deleteItem(a.engine, purged);
    await purgeItems(a.engine, [purged]);
    await moveItem(a.engine, moved, other);
    await purgeList(a.engine, doomed);
    await a.engine.sync();
    await b.engine.sync();
    await purgeItems(b.engine, [byB]);
    await b.engine.sync();
    await a.engine.sync();

    await restore({ epoch: false });
    // The dump has them all again.
    const back =
      await sql`select 1 from records where id in ${sql([purged, moved, byB])} and ciphertext is not null`;
    expect(back).toHaveLength(3);
    // b alone puts it right, a purge made on a included; a follows.
    await b.engine.sync();
    await a.engine.sync();
    const want = ['kept', 'moved'];
    expect(await titles(b)).toEqual(want);
    expect(await titles(a)).toEqual(want);
    expect(await snapshot(a)).toEqual(await snapshot(b));
    const [space] = await sql<{ deleted: boolean }[]>`
      select deleted_at is not null as deleted from spaces where id = ${doomed}`;
    expect(space?.deleted).toBe(true);
    const c = await another();
    await c.engine.sync();
    expect(await titles(c)).toEqual(want);
    expect(Object.values(await items(c)).find((f) => f.title === 'moved')).toBeDefined();
    expect((await c.storage.all()).some((r) => r.spaceId === doomed)).toBe(false);
  });

  it('attachments uploaded after the dump are uploaded again by a device that has them', async () => {
    const { a, b, userId, another } = await twoDevices();
    const inbox = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    const task = await createItem(a.engine, inbox, { title: 'task', order: 'a0' });
    const old = new TextEncoder().encode('from before the dump');
    const oldId = await addAttachment(a.engine, task, {
      name: 'old.txt',
      type: 'text/plain',
      data: old,
    });
    await a.engine.sync();
    await b.engine.sync();
    const restore = await dump([userId]);
    const data = new TextEncoder().encode('attached after the dump');
    const fileId = await addAttachment(a.engine, task, {
      name: 'new.txt',
      type: 'text/plain',
      data,
    });
    await a.engine.sync();
    // What the app keeps of its uploads (attachments.ts, cachingUploads): the encrypted file.
    const cached = new Map([[fileId, await a.engine.files.get(inbox, fileId)]]);
    const key = async (d: Device, id: string) =>
      (await items(d))[task]!.attachments![id]!.fields.key;

    await restore({ epoch: false });
    // No row: nobody can download it, though the file is still stored.
    const err = await a.engine.files.get(inbox, fileId).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(404);

    // b starts over and has nothing cached: nothing to upload, done with it.
    await b.engine.sync();
    expect(await restoreFiles(b.engine, async () => undefined)).toEqual({ uploaded: 0, failed: 0 });
    expect(await restoreFiles(b.engine, async () => undefined)).toBeNull();
    // a has it: only the file the server lacks goes up.
    await a.engine.sync();
    const read: string[] = [];
    const res = await restoreFiles(a.engine, async (id) => (read.push(id), cached.get(id)));
    expect(res).toEqual({ uploaded: 1, failed: 0 });
    expect(read).toEqual([fileId]);
    expect(await restoreFiles(a.engine, async (id) => cached.get(id))).toBeNull();

    const c = await another();
    await c.engine.sync();
    expect(await readAttachment(c.engine, inbox, fileId, await key(c, fileId))).toEqual(data);
    expect(await readAttachment(c.engine, inbox, oldId, await key(c, oldId))).toEqual(old);
  });

  it('without new-epoch, a device ahead of the database starts over by itself, and only it', async () => {
    const { a, b, userId, another } = await twoDevices();
    const inbox = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    await createItem(a.engine, inbox, { title: 'before the dump', order: 'a0' });
    await a.engine.sync();
    await b.engine.sync();
    const restore = await dump([userId]);
    const added = await createItem(a.engine, inbox, { title: 'new', order: 'a1' });
    await createItem(a.engine, inbox, { title: 'lost, never edited again', order: 'a2' });
    await a.engine.sync();
    await b.engine.sync();
    // A pull brings its own writes' seqs, so a's cursor is past what the dump has.
    await a.engine.sync();
    const epoch = (await sql<{ epoch: string }[]>`select epoch from sync_epoch`)[0]!.epoch;

    await restore({ epoch: true });
    await updateItem(a.engine, added, { title: 'new, edited after the restore' });
    await a.engine.sync();
    await a.engine.sync();
    expect(await a.storage.dirty()).toEqual([]);
    // The server has what a had again; the epoch is the same, so b wasn't made to start over.
    expect((await sql<{ epoch: string }[]>`select epoch from sync_epoch`)[0]!.epoch).toBe(epoch);
    const c = await another();
    await c.engine.sync();
    expect(await titles(c)).toEqual([
      'before the dump',
      'lost, never edited again',
      'new, edited after the restore',
    ]);
  });
});

describe('sync epoch', () => {
  it('is made once when the first requests come at the same time', async () => {
    // A fresh database's first pulls: the ones whose insert waited for another's saw no row and
    // answered 500 (an e2e run under load, a3ZboNIW).
    const [{ epoch: before } = { epoch: undefined }] = await sql<
      { epoch: string }[]
    >`select epoch from sync_epoch`;
    const c = new Client(app);
    await c.login(`user-${randomUUID()}`);
    const pull = async () =>
      (
        (await (await c.json('/api/sync/pull', 'POST', { cursors: {} })).json()) as {
          epoch?: string;
        }
      ).epoch;
    for (let round = 0; round < 5; round++) {
      await sql`delete from sync_epoch`;
      const epochs = await Promise.all(Array.from({ length: 8 }, pull));
      expect(epochs.every((e) => typeof e === 'string')).toBe(true);
      expect(new Set(epochs).size).toBe(1);
    }
    if (before) await sql`update sync_epoch set epoch = ${before}`;
  });
});

describe('a lapsed trial whose server copy was deleted (tkyAb8oM)', () => {
  const { app: paid, runJobs: sweep } = setupServer({
    env: {
      ENSYDO_BILLING: 'sandbox',
      ENSYDO_BILLING_PRICES: 'year:40:EUR',
      ENSYDO_TRIAL_DAYS: '14',
      ENSYDO_TRIAL_KEEP_DAYS: '7',
      ENSYDO_TRIAL_FILES_MB: '1',
      ENSYDO_TRIAL_DAILY_CAP: '0',
    },
  });

  it('both devices upload again once there is a plan: nothing lost, no duplicates', async () => {
    const name = `trial-${randomUUID()}`;
    const [ca, cb] = [new Client(paid), new Client(paid)];
    await ca.login(name);
    await cb.login(name);
    const { id: userId } = (await (await ca.request('/api/me')).json()) as { id: string };
    expect((await ca.json('/api/billing/trial', 'POST', {})).status).toBe(200);
    const mk = await generateKey();
    const [a, b] = [await device(ca, userId, mk), await device(cb, userId, mk)];
    const inbox = await createList(a.engine, { name: 'Inbox', order: 'a0', inbox: true });
    const first = await createItem(a.engine, inbox, { title: 'first', order: 'a0' });
    await createItem(a.engine, inbox, { title: 'second', order: 'a1' });
    const data = new TextEncoder().encode('attached on the trial');
    const fileId = await addAttachment(a.engine, first, {
      name: 'a.txt',
      type: 'text/plain',
      data,
    });
    await a.engine.sync();
    await b.engine.sync();
    const cached = new Map([[fileId, await a.engine.files.get(inbox, fileId)]]);

    // The trial ends without a plan; 7 days on, the server copy goes.
    await sql`
      update grants set until = now() - interval '8 days' where kind = 'trial'
        and account_id = (select id from billing_accounts where person_id = ${userId})`;
    // The trial sweep (trial.rs, at the server's start and hourly) deletes it.
    const step = () => sql`
      select 1 from trial_steps t join grants g on g.id = t.grant_id
        join billing_accounts b on b.id = g.account_id
      where b.person_id = ${userId} and g.kind = 'trial' and t.step = 'deleted'`;
    await sweep(async () => (await step()).length === 1);

    // Paused: b edits, a adds; both sync (downloads go on), nothing goes up.
    await updateItem(b.engine, first, { title: 'first, edited while paused' });
    await createItem(a.engine, inbox, { title: 'added while paused', order: 'a2' });
    await a.engine.sync();
    await b.engine.sync();
    expect(await sql`select 1 from records where space_id = ${inbox}`).toHaveLength(0);
    expect(await a.storage.dirty()).not.toEqual([]);
    // As the app does after each sync: the file can't go up while paused, and stays to do.
    const paused = await restoreFiles(a.engine, async (id) => cached.get(id));
    expect(paused?.uploaded ?? 0).toBe(0);

    // A plan: everything both devices have goes up again and merges.
    serverCli(['set-plan', `${name}@example.test`, 'free']);
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();
    expect(await restoreFiles(a.engine, async (id) => cached.get(id))).toEqual({
      uploaded: 1,
      failed: 0,
    });
    const titles = async (d: Device) =>
      Object.values(await items(d))
        .map((f) => f.title)
        .sort();
    const want = ['added while paused', 'first, edited while paused', 'second'];
    expect(await titles(a)).toEqual(want);
    expect(await snapshot(a)).toEqual(await snapshot(b));
    expect(await a.storage.dirty()).toEqual([]);
    expect(await b.storage.dirty()).toEqual([]);
    // A new device gets it all from the server, once each, with the attachment.
    const cc = new Client(paid);
    await cc.login(name);
    const c = await device(cc, userId, mk);
    await c.engine.sync();
    expect(await titles(c)).toEqual(want);
    const key = (await items(c))[first]!.attachments![fileId]!.fields.key;
    expect(await readAttachment(c.engine, inbox, fileId, key)).toEqual(data);
  });
});
