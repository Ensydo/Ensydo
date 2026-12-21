import 'fake-indexeddb/auto';
import {
  createItem,
  createList,
  deleteItem,
  generateKey,
  SyncEngine,
  updateList,
  type Transport,
} from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { countsText, localCounts, madeText, nothingMade } from './local-tasks';
import { dbName, DexieStorage, EnsydoDb } from './storage';

/**
 * What the question on logging in says a local profile holds (VF8OYsDA): read from its database
 * on this device, the Inbox's tasks counted, lists by name (not the Inbox, folders or deleted).
 */

const offline: Transport = {
  pull: () => Promise.reject(new TypeError('offline')),
  push: () => Promise.reject(new TypeError('offline')),
};

async function profile() {
  const id = crypto.randomUUID();
  const db = new EnsydoDb(dbName(id));
  const engine = await SyncEngine.create({
    storage: new DexieStorage(db),
    transport: offline,
    userId: id,
    masterKey: await generateKey(),
  });
  return { id, db, engine };
}

describe('localCounts', () => {
  it('counts tasks (the Inbox too, not trashed ones) and names the lists by order', async () => {
    const { id, db, engine } = await profile();
    const inbox = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
    const garden = await createList(engine, { name: 'Garden', order: 'a2' });
    const groceries = await createList(engine, { name: 'Groceries', order: 'a1' });
    const gone = await createList(engine, { name: 'Old', order: 'a3' });
    await updateList(engine, gone, { deletedAt: new Date().toISOString() });
    const folder = await createList(engine, { name: 'Home', order: 'a4' });
    await updateList(engine, folder, { kind: 'area' });
    await createItem(engine, inbox, { title: 'Water the ferns', order: 'a0' });
    await createItem(engine, garden, { title: 'Plant the tulips', order: 'a0' });
    const trashed = await createItem(engine, groceries, { title: 'Oat milk', order: 'a0' });
    await deleteItem(engine, trashed);
    db.close();

    const counts = (await localCounts(id))!;
    expect(counts).toEqual({ tasks: 2, lists: ['Groceries', 'Garden'], habits: 0, other: 2 });
    expect(nothingMade(counts)).toBe(false);
    expect(countsText(counts)).toBe('2 tasks and 2 lists');
    expect(madeText(counts, 'anna@example.org')).toBe(
      '2 tasks and 2 lists (Groceries, Garden) were made here before you logged in to anna@example.org.',
    );
  });

  it('a profile with only its Inbox made nothing; one without a database is unknown', async () => {
    const { id, db, engine } = await profile();
    await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
    db.close();
    const counts = (await localCounts(id))!;
    expect(nothingMade(counts)).toBe(true);
    expect(await localCounts(crypto.randomUUID())).toBeNull();
    expect(madeText(null, 'anna@example.org')).toBe(
      'Tasks were made here before you logged in to anna@example.org.',
    );
  });

  it('a profile whose tasks are all in the trash still made something (asked, not dropped)', async () => {
    const { id, db, engine } = await profile();
    const inbox = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
    await deleteItem(engine, await createItem(engine, inbox, { title: 'Oat milk', order: 'a0' }));
    db.close();
    const counts = (await localCounts(id))!;
    expect(counts).toMatchObject({ tasks: 0, lists: [], other: 1 });
    expect(nothingMade(counts)).toBe(false);
  });

  it('one task alone reads in the singular', () => {
    expect(madeText({ tasks: 1, lists: [], habits: 0, other: 0 }, 'a@b.c')).toBe(
      '1 task was made here before you logged in to a@b.c.',
    );
    expect(madeText({ tasks: 0, lists: ['Garden'], habits: 0, other: 0 }, 'a@b.c')).toBe(
      '1 list (Garden) was made here before you logged in to a@b.c.',
    );
  });
});
