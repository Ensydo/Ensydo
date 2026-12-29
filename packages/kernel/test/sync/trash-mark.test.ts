import { describe, expect, it } from 'vitest';
import { generateKey } from '@ensydo/kernel';
import {
  createComment,
  createHabit,
  createItem,
  createList,
  deleteComment,
  deleteItem,
  deleteList,
  editComment,
  setCheckin,
  updateHabit,
  updateItem,
  updateList,
} from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';

async function setup() {
  const server = new FakeServer();
  const mk = await generateKey();
  const make = (storage = new MemoryStorage()) =>
    SyncEngine.create({
      storage,
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey: mk,
    });
  const a = await make();
  const list = await createList(a, { name: 'Work', order: 'a0' });
  return { server, a, make, list };
}

/** What the pushes since `from` sent of each record: its last trash mark (true / false). */
function marks(server: FakeServer, from = 0) {
  const out = new Map<string, boolean>();
  for (const p of server.pushes.slice(from))
    for (const r of p.records) out.set(r.id, r.trashed === true);
  return out;
}

describe('the trash mark (5iguuKMi)', () => {
  it('goes out with a trashed task and its comments, and comes off on restore', async () => {
    const { server, a, list } = await setup();
    const task = await createItem(a, list, { title: 'x', order: 'a0' });
    const other = await createItem(a, list, { title: 'y', order: 'a1' });
    const comment = await createComment(a, task, { body: 'hi', author: FAKE_USER_ID });
    const otherComment = await createComment(a, other, { body: 'yo', author: FAKE_USER_ID });
    await a.sync();
    const first = marks(server);
    for (const id of [list, task, other, comment, otherComment]) expect(first.get(id)).toBe(false);

    let from = server.pushes.length;
    await deleteItem(a, task);
    await a.sync();
    // The comment went again only for the mark; the other task's didn't.
    expect(marks(server, from)).toEqual(
      new Map([
        [task, true],
        [comment, true],
      ]),
    );

    from = server.pushes.length;
    await updateItem(a, task, { deletedAt: null });
    await a.sync();
    expect(marks(server, from)).toEqual(
      new Map([
        [task, false],
        [comment, false],
      ]),
    );
  });

  it('a restore made offline clears the comments too, after a restart, once it syncs', async () => {
    const { server, a, list, make } = await setup();
    const task = await createItem(a, list, { title: 'x', order: 'a0' });
    const comment = await createComment(a, task, { body: 'hi', author: FAKE_USER_ID });
    await deleteItem(a, task);
    await a.sync();
    expect(marks(server).get(comment)).toBe(true);
    const from = server.pushes.length;
    // Restored without a connection; the app closed before it had one again.
    await updateItem(a, task, { deletedAt: null });
    const later = await make(a.storage as MemoryStorage);
    await later.sync();
    expect(marks(server, from)).toEqual(
      new Map([
        [task, false],
        [comment, false],
      ]),
    );
  });

  it('restored and trashed again between two syncs, its time in the trash starts anew', async () => {
    const { server, a, list } = await setup();
    const task = await createItem(a, list, { title: 'x', order: 'a0' });
    const comment = await createComment(a, task, { body: 'hi', author: FAKE_USER_ID });
    await a.sync();
    const day = (n: number) => `2026-11-${String(n).padStart(2, '0')}T10:00:00.000Z`;
    await deleteItem(a, task);
    await updateList(a, list, { deletedAt: day(1) });
    await a.sync();
    const anew = (from: number) =>
      new Map(
        server.pushes.slice(from).flatMap((p) => p.records.map((r) => [r.id, r.trashed_anew])),
      );

    // Edited in the trash: it's been there since.
    let from = server.pushes.length;
    await updateItem(a, task, { title: 'y' });
    await updateList(a, list, { color: 'red' });
    await a.sync();
    expect(anew(from)).toEqual(
      new Map([
        [task, undefined],
        [list, undefined],
      ]),
    );

    from = server.pushes.length;
    await updateItem(a, task, { deletedAt: null });
    await updateItem(a, task, { deletedAt: day(29) });
    await updateList(a, list, { deletedAt: null });
    await updateList(a, list, { deletedAt: day(29) });
    await a.sync();
    expect(anew(from)).toEqual(
      new Map([
        [task, true],
        [comment, true],
        [list, true],
      ]),
    );
  });

  it('starts anew for all its comments, also when the push breaks off among them', async () => {
    const { server, a, list } = await setup();
    const task = await createItem(a, list, { title: 'x', order: 'a0' });
    for (let i = 0; i < 520; i++)
      await createComment(a, task, { body: `c${i}`, author: FAKE_USER_ID });
    await updateItem(a, task, { deletedAt: '2026-11-01T10:00:00.000Z' });
    await a.sync();
    await updateItem(a, task, { deletedAt: null });
    await updateItem(a, task, { deletedAt: '2026-11-29T10:00:00.000Z' });
    const from = server.pushes.length;
    const inner = a as unknown as { transport: ReturnType<FakeServer['transport']> };
    const real = inner.transport;
    let sent = 0;
    inner.transport = {
      ...real,
      push: (req) =>
        req.records.length && ++sent > 1 ? Promise.reject(new Error('offline')) : real.push(req),
    };
    await expect(a.sync()).rejects.toThrow('offline');
    inner.transport = real;
    await a.sync();
    const records = server.pushes.slice(from).flatMap((p) => p.records);
    expect(new Set(records.map((r) => r.id)).size).toBe(521);
    expect(records.filter((r) => !r.trashed_anew)).toEqual([]);
  });

  it('starts anew also when an edit made elsewhere came in after it', async () => {
    const { server, a, list, make } = await setup();
    const task = await createItem(a, list, { title: 'x', order: 'a0' });
    await updateItem(a, task, { deletedAt: '2026-11-01T10:00:00.000Z' });
    await a.sync();
    const b = await make();
    await b.sync();
    await updateItem(b, task, { deletedAt: null });
    await updateItem(b, task, { deletedAt: '2026-11-25T10:00:00.000Z' });
    await new Promise((r) => setTimeout(r, 5));
    await updateItem(a, task, { title: 'renamed' });
    await a.sync();
    const from = server.pushes.length;
    await b.sync();
    const sent = server.pushes.slice(from).flatMap((p) => p.records);
    expect(sent.map((r) => [r.id, r.trashed, r.trashed_anew])).toEqual([[task, true, true]]);
  });

  it.each([false, true])(
    'starts anew also for a comment edited elsewhere (heard of while pushing: %s)',
    async (whilePushing) => {
      const { server, a, list, make } = await setup();
      const task = await createItem(a, list, { title: 'x', order: 'a0' });
      const comment = await createComment(a, task, { body: 'hi', author: FAKE_USER_ID });
      await updateItem(a, task, { deletedAt: '2026-11-01T10:00:00.000Z' });
      await a.sync();
      const b = await make();
      await b.sync();
      await updateItem(b, task, { deletedAt: null });
      await updateItem(b, task, { deletedAt: '2026-11-29T10:00:00.000Z' });
      await editComment(a, comment, 'edited', '2026-11-28T10:00:00.000Z');
      let heard = !whilePushing;
      if (heard) await a.sync();
      const real = server.transport({
        beforePush: async () => {
          if (heard) return;
          heard = true;
          await a.sync();
        },
      });
      // What the server took from b as trashed anew.
      const anew = new Set<string>();
      (b as unknown as { transport: typeof real }).transport = {
        ...real,
        push: async (req) => {
          const res = await real.push(req);
          const sent = req.records.filter((r) => r.trashed_anew).map((r) => r.id);
          for (const { id } of res.accepted) if (sent.includes(id)) anew.add(id);
          return res;
        },
      };
      await b.sync();
      await b.sync();
      expect(anew).toEqual(new Set([task, comment]));
      expect((await b.storage.get(comment))?.payload?.fields).toMatchObject({ body: 'edited' });
      // (The activity history waits a while on the device.)
      const left = (await b.storage.dirty()).filter((r) => r.payload?.type !== 'log');
      expect(left).toEqual([]);
    },
  );

  it("a deleted comment carries its own mark; a comment edited in a trashed task keeps the task's", async () => {
    const { server, a, list } = await setup();
    const task = await createItem(a, list, { title: 'x', order: 'a0' });
    const kept = await createComment(a, task, { body: 'kept', author: FAKE_USER_ID });
    const gone = await createComment(a, task, { body: 'gone', author: FAKE_USER_ID });
    await a.sync();
    let from = server.pushes.length;
    await deleteComment(a, gone, new Date().toISOString());
    await a.sync();
    expect(marks(server, from)).toEqual(new Map([[gone, true]]));
    await deleteItem(a, task);
    await a.sync();
    from = server.pushes.length;
    await updateItem(a, task, { title: 'renamed in the trash' });
    await a.sync();
    expect(marks(server, from)).toEqual(new Map([[task, true]]));
    expect(marks(server).get(kept)).toBe(true);
  });

  it("a list's own record carries it; its tasks don't (the list goes as a whole)", async () => {
    const { server, a, list } = await setup();
    const task = await createItem(a, list, { title: 'x', order: 'a0' });
    await a.sync();
    const from = server.pushes.length;
    await deleteList(a, list);
    await a.sync();
    expect(marks(server, from).get(list)).toBe(true);
    expect(marks(server, from).get(task)).not.toBe(true);
  });

  it("a personal habit's log and prefs follow it into the trash and out", async () => {
    const { server, a } = await setup();
    const habit = await createHabit(a, { name: 'Run', startDate: '2026-12-01', order: 'a0' });
    await setCheckin(a, habit, '2026-12-01', { count: 1 });
    await a.sync();
    const followers = (await a.storage.all())
      .filter((r) => r.payload?.type === 'habitLog' || r.payload?.type === 'habitPrefs')
      .map((r) => r.id);
    expect(followers).toHaveLength(2); // its prefs and its log

    let from = server.pushes.length;
    await updateHabit(a, habit, { deletedAt: new Date().toISOString() });
    await a.sync();
    const trashed = marks(server, from);
    expect(trashed.get(habit)).toBe(true);
    for (const id of followers) expect(trashed.get(id)).toBe(true);

    from = server.pushes.length;
    await updateHabit(a, habit, { deletedAt: null });
    await a.sync();
    const back = marks(server, from);
    for (const id of [habit, ...followers]) expect(back.get(id)).toBe(false);
  });

  it("a list habit's log follows it; the prefs in the personal space don't", async () => {
    const { server, a, list } = await setup();
    const habit = await createHabit(a, { name: 'Run', startDate: '2026-12-01', order: 'a0' }, list);
    await setCheckin(a, habit, '2026-12-01', { count: 1 });
    await a.sync();
    const from = server.pushes.length;
    await updateHabit(a, habit, { deletedAt: new Date().toISOString() });
    await a.sync();
    const sent = server.pushes.slice(from).flatMap((p) => p.records);
    const marked = sent.filter((r) => r.trashed).map((r) => r.space_id);
    expect(marked.length).toBeGreaterThanOrEqual(2); // the habit and its log
    expect(new Set(marked)).toEqual(new Set([list]));
    expect(sent.some((r) => r.space_id === FAKE_USER_ID && r.trashed)).toBe(false);
  });

  it('once per device, what was trashed before goes out with the mark, and only once', async () => {
    const { server, a, list, make } = await setup();
    const task = await createItem(a, list, { title: 'x', order: 'a0' });
    const comment = await createComment(a, task, { body: 'hi', author: FAKE_USER_ID });
    const live = await createItem(a, list, { title: 'y', order: 'a1' });
    await deleteItem(a, task);
    await a.sync();
    // As an app from before the mark left it: synced, unmarked, and no backfill done yet.
    for (const p of server.pushes) for (const r of p.records) delete r.trashed;
    await a.storage.setMeta('trashMarks', '');
    const storage = a.storage as MemoryStorage;
    const again = await make(storage);

    let from = server.pushes.length;
    await again.sync();
    expect(marks(server, from)).toEqual(
      new Map([
        [task, true],
        [comment, true],
      ]),
    );
    expect(marks(server, from).has(live)).toBe(false);
    from = server.pushes.length;
    await again.sync();
    expect(server.pushes.slice(from).flatMap((p) => p.records)).toEqual([]);
  });

  it('the backfill leaves a list the user only views alone', async () => {
    const { server, a, list } = await setup();
    const task = await createItem(a, list, { title: 'x', order: 'a0' });
    await deleteItem(a, task);
    await a.sync();
    await a.storage.setMeta('trashMarks', '');
    server.roles.set(list, 'viewer');
    await a.sync(); // learns the role
    await a.storage.setMeta('trashMarks', '');
    const from = server.pushes.length;
    await a.sync();
    expect(marks(server, from).has(task)).toBe(false);
    expect((await a.storage.get(task))?.dirty).toBe(false);
  });

  it('a restore an older app pushed takes the comments out of the trash on the next device', async () => {
    const { server, a, list, make } = await setup();
    const task = await createItem(a, list, { title: 'x', order: 'a0' });
    const comment = await createComment(a, task, { body: 'hi', author: FAKE_USER_ID });
    await deleteItem(a, task);
    await a.sync();
    const b = await make();
    await b.sync();
    await a.sync(); // up to date: nothing of the comment comes with the restore below
    // b restores like an app from before the mark: the task goes, its comment doesn't.
    await updateItem(b, task, { deletedAt: null });
    await b.storage.modify([comment], (cur) => cur && { ...cur, dirty: false });
    await b.sync();
    expect(server.records.get(`${list}/${comment}`)?.trashed).toBe(true);
    await a.sync();
    expect(server.records.get(`${list}/${task}`)?.trashed).toBeUndefined();
    expect(server.records.get(`${list}/${comment}`)?.trashed).toBeUndefined();
  });

  it("a comment edited in the trash elsewhere loses its mark when the task's restore wins", async () => {
    const { server, a, list, make } = await setup();
    const task = await createItem(a, list, { title: 'x', order: 'a0' });
    const comment = await createComment(a, task, { body: 'hi', author: FAKE_USER_ID });
    await deleteItem(a, task);
    await a.sync();
    const b = await make();
    await b.sync();
    // a edits the comment while the task is in the trash; b restores the task meanwhile.
    await editComment(a, comment, 'edited');
    await a.sync();
    await updateItem(b, task, { deletedAt: null });
    await b.sync();
    await a.sync();
    await b.sync();
    expect(server.records.get(`${list}/${task}`)?.trashed).toBeUndefined();
    expect(server.records.get(`${list}/${comment}`)?.trashed).toBeUndefined();
  });

  it("an editor's device puts right the mark another member's app got wrong", async () => {
    const { server, a, list, make } = await setup();
    const task = await createItem(a, list, { title: 'x', order: 'a0' });
    const comment = await createComment(a, task, { body: 'hi', author: FAKE_USER_ID });
    await a.sync();
    const b = await make();
    await b.sync();
    server.roles.set(list, 'editor');
    await a.sync();
    const at = `${list}/${comment}`;
    // Marked though its task isn't in the trash: the server would delete the comment.
    await editComment(b, comment, 'one');
    await b.sync();
    server.records.get(at)!.trashed = true;
    await a.sync();
    expect(server.records.get(at)?.trashed).toBeUndefined();
    // Not marked though its task is: the server would keep it for good.
    await deleteItem(b, task);
    await b.sync();
    await a.sync();
    await editComment(b, comment, 'two');
    await b.sync();
    delete server.records.get(at)!.trashed;
    await a.sync();
    expect(server.records.get(at)?.trashed).toBe(true);
  });

  it("the owner's device takes a mark off a list that isn't in the trash", async () => {
    const { server, a, list, make } = await setup();
    await a.sync();
    const b = await make();
    await b.sync();
    await updateList(b, list, { name: 'Works' });
    await b.sync();
    // The server would delete the whole list.
    server.records.get(`${list}/${list}`)!.trashed = true;
    await a.sync();
    expect(server.records.get(`${list}/${list}`)?.trashed).toBeUndefined();
  });

  it('against a server without marks, devices push nothing back and forth', async () => {
    const { server, a, list, make } = await setup();
    server.trashMarks = false;
    const task = await createItem(a, list, { title: 'x', order: 'a0' });
    await createComment(a, task, { body: 'hi', author: FAKE_USER_ID });
    await deleteItem(a, task);
    await a.sync();
    const b = await make();
    await b.sync();
    await a.sync();
    const from = server.pushes.length;
    for (let i = 0; i < 3; i++) {
      await a.sync();
      await b.sync();
    }
    expect(server.pushes.slice(from).flatMap((p) => p.records)).toEqual([]);
  });

  it("an editor's device doesn't fight over a list's mark it may not set", async () => {
    const { server, a, list } = await setup();
    await deleteList(a, list);
    server.roles.set(list, 'editor');
    await a.sync();
    expect(server.records.get(`${list}/${list}`)?.trashed).toBeUndefined();
    const from = server.pushes.length;
    await a.sync();
    await a.sync();
    expect(server.pushes.slice(from).flatMap((p) => p.records)).toEqual([]);
  });
});
