import 'fake-indexeddb/auto';
import { generateKey, SyncEngine } from '@ensydo/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';

const told: string[] = [];
vi.stubGlobal('ensydoDesktop', {
  quickAdded: async () => void told.push('quick-added'),
  // The OS keyring, as apps/desktop/src/vault.ts wraps the local database's key
  vaultSeal: async (plain: string) => `ks1:${btoa(plain)}`,
  vaultOpen: async (sealed: string) => ({ plain: atob(sealed.slice(4)) }),
});
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

vi.mock('../report', () => ({ reportError: () => {} }));

const { saveQuickAdd } = await import('./desktop-quick-add');
const { dbName, DexieStorage, EnsydoDb } = await import('../storage');

afterEach(() => {
  store.clear();
  told.length = 0;
});

/** The main window started this user's app: unlocked, it keeps the ID key (core keys.ts). */
async function mainWindow(id: string) {
  const db = new EnsydoDb(dbName(id));
  const engine = await SyncEngine.create({
    storage: new DexieStorage(db),
    transport: { pull: async () => ({}) as never, push: async () => ({}) as never },
    userId: id,
    masterKey: await generateKey(),
  });
  await engine.idKey();
  db.close();
}

describe("the desktop app's quick-add window", () => {
  it('saves nothing before the app was started (no account, no local mode)', async () => {
    expect(await saveQuickAdd('Milk')).toBe('no user');
    expect(told).toEqual([]);
  });

  it('writes the task into the Inbox of the local database, read as quick add, and tells the app', async () => {
    const id = `desktop-${Math.random()}`;
    await mainWindow(id);
    store.set('ensydo:me', JSON.stringify({ id, email: '', local: true }));
    const at = new Date(2026, 10, 2, 9).getTime();
    expect(await saveQuickAdd('Call Anna tomorrow #phone !high', at)).toBe('saved');
    expect(told).toEqual(['quick-added']);

    const db = new EnsydoDb(dbName(id));
    const records = await new DexieStorage(db).all();
    db.close();
    const inbox = records.find((r) => r.payload?.type === 'list' && r.payload.fields.inbox);
    const task = records.find((r) => r.payload?.type === 'item');
    expect(inbox).toBeDefined();
    expect(task?.spaceId).toBe(inbox!.id);
    expect(task?.payload).toMatchObject({
      type: 'item',
      fields: { title: 'Call Anna', tags: ['phone'], priority: 3, start: { date: '2026-11-03' } },
    });
    // Its history too (the task's "created"), written before the window closed the database:
    // the Activity and the task's own history show where it came from.
    const logged = records.flatMap((r) => (r.payload?.type === 'log' ? r.payload.entries : []));
    expect(logged).toContainEqual(expect.objectContaining({ item: task!.id, k: 'created' }));
  });

  it("opens neither the whole database nor the Inbox's whole space per save (boJce3yp)", async () => {
    const id = `desktop-${Math.random()}`;
    await mainWindow(id);
    store.set('ensydo:me', JSON.stringify({ id, email: '', local: true }));
    expect(await saveQuickAdd('First')).toBe('saved');
    const all = vi.spyOn(DexieStorage.prototype, 'all');
    const bySpace = vi.spyOn(DexieStorage.prototype, 'bySpace');
    expect(await saveQuickAdd('Second')).toBe('saved');
    expect(await saveQuickAdd('Third')).toBe('saved');
    expect(all).not.toHaveBeenCalled();
    // (Its own space's, for the key check of each new engine, aside: no list's.)
    const read = bySpace.mock.calls.map(([space]) => space);
    all.mockRestore();
    bySpace.mockRestore();

    const db = new EnsydoDb(dbName(id));
    const records = await new DexieStorage(db).all();
    db.close();
    const lists = records.filter((r) => r.payload?.type === 'list').map((r) => r.id);
    expect(read.filter((space) => lists.includes(space))).toEqual([]);
    const order = (title: string) =>
      records.flatMap((r) =>
        r.payload?.type === 'item' && r.payload.fields.title === title
          ? [r.payload.fields.order]
          : [],
      )[0]!;
    // Still one after the other, in the one Inbox
    expect(order('Second') > order('First') && order('Third') > order('Second')).toBe(true);
    expect(lists).toHaveLength(1);
  });

  it('refuses, saving nothing, while the first sync has not brought the Inbox', async () => {
    const id = `desktop-${Math.random()}`;
    await mainWindow(id);
    store.set('ensydo:me', JSON.stringify({ id, email: '' }));
    await expect(saveQuickAdd('Milk')).rejects.toThrow('first sync');
    expect(told).toEqual([]);
    const db = new EnsydoDb(dbName(id));
    const records = await new DexieStorage(db).all();
    db.close();
    expect(records.filter((r) => r.payload?.type !== 'key')).toEqual([]);
  });

  it("refuses, saving nothing, before an updated app's main window unlocked once", async () => {
    // No ID key kept yet (an app from before keyed IDs): the window keeps the text for another go.
    const id = `desktop-${Math.random()}`;
    store.set('ensydo:me', JSON.stringify({ id, email: '', local: true }));
    await expect(saveQuickAdd('Milk')).rejects.toThrow('Locked');
    expect(told).toEqual([]);
  });
});
