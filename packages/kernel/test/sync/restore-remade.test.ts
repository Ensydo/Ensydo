/**
 * Another account's backup restored again after a list it had brought was deleted for good
 * (T02Sjzcp): the list comes back as a new one, without what had gone on in another list.
 */
import { describe, expect, it } from 'vitest';
import {
  createComment,
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  moveTree,
  newId,
  purgeItems,
  purgeList,
  SyncEngine,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';

const manifest = { userId: FAKE_USER_ID, spaces: [] };
const other = '22222222-2222-4222-8222-222222222222';

async function settle(server: FakeServer, e: SyncEngine) {
  for (let round = 0; round < 8; round++) {
    const { seq } = server;
    await e.sync();
    if (server.seq === seq && !(await e.storage.dirty()).length) return;
  }
  throw new Error('still syncing changes after 8 rounds');
}

/** The names of the lists here, each with the titles of its tasks and its comments' texts */
async function shown(e: SyncEngine) {
  const all = await e.storage.all();
  const inside = (list: string, type: string, field: string) =>
    all
      .filter((r) => r.spaceId === list && r.payload?.type === type)
      .map((r) => (r.payload as unknown as { fields: Record<string, string> }).fields[field]!)
      .sort();
  return Object.fromEntries(
    all.flatMap((r) =>
      r.payload?.type === 'list'
        ? [
            [
              r.payload.fields.name,
              [...inside(r.id, 'item', 'title'), ...inside(r.id, 'comment', 'body')],
            ],
          ]
        : [],
    ),
  );
}

describe.each([
  ['without a server', false],
  ['with one', true],
])('another account’s backup restored after its list was deleted for good: %s', (_, online) => {
  /** The backup (a list "Trip" with two tasks, one with a comment) restored once */
  async function restored() {
    const masterKey = await generateKey();
    const from = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: new FakeServer().transport(),
      userId: FAKE_USER_ID,
      masterKey,
      historyHoldMs: 0,
    });
    const trip = await createList(from, { name: 'Trip', order: 'a0' });
    const one = await createItem(from, trip, { title: 'one', order: 'a0' });
    await createItem(from, trip, { title: 'two', order: 'a1' });
    await createComment(from, one, { body: 'said', author: FAKE_USER_ID });
    const { records } = await from.backupRecords();

    const server = new FakeServer(undefined, other);
    const e = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId: other,
      masterKey: await generateKey(),
      historyHoldMs: 0,
    });
    const sync = async () => void (online && (await settle(server, e)));
    /** Restores it; where the list is now */
    const restore = async () => {
      const { spaces } = await e.restoreBackup(records, manifest, { masterKey });
      await sync();
      return spaces[trip]!;
    };
    const task = async (title: string) =>
      (await e.storage.all()).find(
        (r) => r.payload?.type === 'item' && r.payload.fields.title === title,
      )!.id;
    const list = await restore();
    expect(await shown(e)).toEqual({ Trip: ['one', 'two', 'said'] });
    const work = await createList(e, { name: 'Work', order: 'a1' });
    return { e, trip, list, work, restore, sync, task };
  }

  it('leaves out the task that went to another list, each time', async () => {
    const { e, list, work, restore, sync, task } = await restored();
    await moveTree(e, await task('one'), work);
    await sync();
    let last = list;
    for (let i = 0; i < 2; i++) {
      await purgeList(e, last);
      await sync();
      const now = await restore();
      expect(now).not.toBe(last);
      last = now;
      expect(await shown(e)).toEqual({ Trip: ['two'], Work: ['one', 'said'] });
      // Into the new list, which is still there.
      expect(await restore()).toBe(last);
      expect(await shown(e)).toEqual({ Trip: ['two'], Work: ['one', 'said'] });
    }
  });

  it('brings the task back once the moved one is gone, too', async () => {
    const { e, list, work, restore, sync, task } = await restored();
    const moved = await moveTree(e, await task('one'), work);
    await sync();
    await purgeList(e, list);
    await sync();
    await restore();
    expect(await shown(e)).toEqual({ Trip: ['two'], Work: ['one', 'said'] });
    const comments = (await e.storage.all()).filter((r) => r.payload?.type === 'comment');
    await purgeItems(e, [moved, ...comments.map((r) => r.id)]);
    await sync();
    await restore();
    expect(await shown(e)).toEqual({ Trip: ['one', 'two', 'said'], Work: [] });
  });

  // A restore that was cut off had only named its new list, and the task here that says it was the
  // backup's came another way: nothing shows that it was in that list, so there are rather two.
  it.runIf(online)('brings the task in when the list was only named before', async () => {
    const { e, trip, list, work, restore, sync, task } = await restored();
    await moveTree(e, await task('one'), work);
    await purgeList(e, list);
    await sync();
    const named = { [FAKE_USER_ID]: { [trip]: await newId() } };
    await e.storage.setMeta('backupMoves', JSON.stringify(named));
    await restore();
    expect(await shown(e)).toEqual({ Trip: ['one', 'two', 'said'], Work: ['one', 'said'] });
  });

  it('brings all of the list back when nothing was moved', async () => {
    const { e, list, restore, sync } = await restored();
    await purgeList(e, list);
    await sync();
    await restore();
    expect(await shown(e)).toEqual({ Trip: ['one', 'two', 'said'], Work: [] });
  });
});
