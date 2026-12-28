import {
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  SyncEngine,
  updateItem,
  type LocalRecord,
} from '@ensydo/kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryServer } from '../motion-lab/memory-server';

// Every edit wrote the extension's snapshot twice (d9VL1pbI): once shortly after it (snapshotSoon),
// once after the sync it started (afterSync), each from all records.

const written: object[] = [];
vi.mock('./bridge', () => ({
  native: {
    available: true,
    setSnapshot: async (s: object) => void written.push(s),
  },
}));
const { writeSnapshot } = await import('./write-snapshot');

const userId = '00000000-0000-4000-8000-000000000001';
const store = new Map<string, string>();

beforeEach(() => {
  written.length = 0;
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});

describe("the extension's snapshot", () => {
  it('is written once for an edit and the sync that sends it', async () => {
    const server = new MemoryServer(userId);
    const e = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey: await generateKey(),
    });
    const list = await createList(e, { name: 'Work', order: 'a' });
    const id = await createItem(e, list, {
      title: 'Call',
      order: 'a',
      start: { date: '2099-01-10', time: '09:00' },
      reminders: [0],
    });
    const records = async () => (await e.storage.all()) as LocalRecord[];
    await e.sync();
    await writeSnapshot(await records(), await e.spaces());
    written.length = 0;

    // The edit: shortly after it, then after its sync (which stores the records it sent anew).
    await updateItem(e, id, { title: 'Call Anna' });
    await writeSnapshot(await records(), await e.spaces());
    await e.sync();
    const synced = await records();
    expect(synced.find((r) => r.id === id)?.dirty).toBe(false);
    await writeSnapshot(synced, await e.spaces());
    expect(written).toHaveLength(1);

    // The next edit is written again.
    await updateItem(e, id, { title: 'Call back' });
    await writeSnapshot(await records(), await e.spaces());
    expect(written).toHaveLength(2);
  });
});
