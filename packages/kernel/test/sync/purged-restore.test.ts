import { describe, expect, it } from 'vitest';
import {
  createComment,
  createItem,
  createList,
  drafts,
  generateKey,
  MemoryStorage,
  purgeItems,
  restoreDraft,
  SyncEngine,
  updateItem,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';

/**
 * A task taken out of the trash on a device that was offline while the server emptied the trash
 * (KtONo5vH); lists: restored-list.test.ts.
 */
describe('a task restored offline that the server deleted meanwhile', () => {
  async function restoredLate() {
    const server = new FakeServer();
    const masterKey = await generateKey();
    const device = () =>
      SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId: FAKE_USER_ID,
        masterKey,
      });
    const [a, b] = [await device(), await device()];
    const list = await createList(a, { name: 'Trip', order: 'a0' });
    const task = await createItem(a, list, { title: 'Tickets', body: 'both ways', order: 'a0' });
    await createComment(a, task, { body: 'a comment', author: FAKE_USER_ID });
    await updateItem(a, task, { deletedAt: '2026-11-23T10:00:00.000Z' });
    await a.sync();
    await b.sync();
    // Offline from here on.
    await updateItem(b, task, { deletedAt: null });
    // To the devices the server's tombstones are those of any purge.
    await purgeItems(a, [task]);
    await a.sync();
    await b.sync();
    return { a, b, list, task };
  }

  it('is in Drafts, and Restore brings it back everywhere', async () => {
    const { a, b, list, task } = await restoredLate();
    const [draft, ...more] = drafts(await b.rescued(), await b.storage.all());
    expect(more).toEqual([]);
    expect(draft).toMatchObject({ id: task, title: 'Tickets' });
    await restoreDraft(b, task, list);
    await b.sync();
    await a.sync();
    const all = (await a.storage.all()).map((r) => r.payload);
    const back = all.filter((p) => p?.type === 'item');
    expect(back).toHaveLength(1);
    expect(back[0]?.fields).toMatchObject({ title: 'Tickets', body: 'both ways' });
    expect(back[0]?.fields.deletedAt ?? null).toBeNull();
    expect(all.filter((p) => p?.type === 'comment')).toHaveLength(1);
  });
});
