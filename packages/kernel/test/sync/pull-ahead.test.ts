import {
  generateKey,
  localCrypto,
  MemoryStorage,
  PAYLOAD_SCHEMA,
  setFields,
  SyncEngine,
} from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import type { SealedRow } from '../../src/types/local-crypto';
import type { ItemPayload } from '../../src/types/schema';
import type { LocalRecord, ModifyFn } from '../../src/types/sync/storage';
import type { Transport } from '../../src/types/sync/transport';

/**
 * A pull of several pages asks for the next one while it stores the one in hand. What's stored,
 * in which order, and where it goes on after it broke off are as if it waited for each.
 */
const userId = FAKE_USER_ID;
const PAGE = 10;

/** A server with a user's tasks (three pages), and a new device of theirs whose steps are logged. */
const newDevice = async (storage = new LoggedStorage(), count = 25, page = PAGE) => {
  const server = new FakeServer(page);
  server.epoch = 'epoch-1';
  const masterKey = await generateKey();
  const first = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: server.transport(),
    userId,
    masterKey,
  });
  for (let n = 0; n < count; n++)
    await first.write({ spaceId: userId, id: `task-${n}`, keyId: 'master' }, (cur) => {
      const base = (cur ?? { type: 'item', schema: PAYLOAD_SCHEMA, fields: {} }) as ItemPayload;
      return setFields(base, { title: `Task ${n}`, order: 'a0' }, first.editClock());
    });
  await first.sync();
  const { log } = storage;
  const real = server.transport();
  const asked: Record<string, number>[] = [];
  /** What a request waits for or fails with, by its number (from 1) */
  const before = new Map<number, () => Promise<void> | void>();
  const transport: Transport = {
    ...real,
    pull: async (cursors, epoch) => {
      const n = asked.push(cursors);
      log.push(`ask ${n}`);
      await before.get(n)?.();
      const page = await real.pull(cursors, epoch);
      log.push(`page ${n}`);
      return page;
    },
  };
  const device = await SyncEngine.create({ storage, transport, userId, masterKey });
  const tasks = async () =>
    (await storage.all()).filter((r) => r.payload?.type === 'item').map((r) => r.id);
  const cursor = async () =>
    (JSON.parse((await storage.getMeta('cursors')) ?? '{}') as Record<string, number>)[userId] ?? 0;
  return { server, device, storage, log, asked, before, tasks, cursor };
};

class LoggedStorage extends MemoryStorage {
  log: string[] = [];
  /** Called before each write of tasks, with its number (from 1) */
  beforeWrite: (n: number) => Promise<void> | void = () => {};
  #writes = 0;
  override async modify(
    ids: string[],
    fn: (cur: LocalRecord | undefined, id: string) => LocalRecord | undefined,
  ) {
    if (!ids.some((id) => id.startsWith('task-'))) return super.modify(ids, fn);
    const n = ++this.#writes;
    await this.beforeWrite(n);
    await super.modify(ids, fn);
    this.log.push(`stored ${n}`);
  }
  override async setMeta(key: string, value: string) {
    await super.setMeta(key, value);
    if (key === 'cursors') this.log.push('cursors');
  }
}

describe('the next page is asked for while this one is stored', () => {
  it('stores the pages in order, each with its cursors before the next', async () => {
    const { device, storage, log, asked, tasks, cursor } = await newDevice();
    // The first page isn't stored before the second one is here.
    storage.beforeWrite = async (n) => {
      if (n > 1) return;
      for (let i = 0; i < 100 && !log.includes('page 2'); i++)
        await new Promise((r) => setTimeout(r));
    };
    await device.sync();
    expect(log.slice(0, 6)).toEqual(['ask 1', 'page 1', 'ask 2', 'page 2', 'stored 1', 'cursors']);
    expect(log.filter((l) => /stored|cursors/.test(l)).slice(0, 6)).toEqual([
      'stored 1',
      'cursors',
      'stored 2',
      'cursors',
      'stored 3',
      'cursors',
    ]);
    // Each page once, from where the one before ended.
    expect(asked.map((c) => c[userId] ?? 0)).toEqual([0, 10, 20]);
    expect(await tasks()).toHaveLength(25);
    expect(await cursor()).toBe(25);
  });

  it('a page that fails to be stored stays to pull: nothing of the next one is kept', async () => {
    const { device, storage, asked, tasks, cursor } = await newDevice();
    const full = new Error('disk full');
    let fail = true;
    storage.beforeWrite = (n) => {
      if (fail && n === 2) throw full;
    };
    await expect(device.sync()).rejects.toBe(full);
    expect(await tasks()).toHaveLength(10);
    expect(await cursor()).toBe(10);
    fail = false;
    const until = asked.length;
    await device.sync();
    expect(asked[until]?.[userId]).toBe(10);
    expect(await tasks()).toHaveLength(25);
  });

  it('a next page that fails to come leaves the one in hand stored, and goes on there', async () => {
    const { device, storage, before, asked, log, tasks, cursor } = await newDevice();
    const offline = new Error('offline');
    before.set(2, () => Promise.reject(offline));
    // (It fails long before the page in hand is stored.)
    storage.beforeWrite = () => new Promise((r) => setTimeout(r, 5));
    await expect(device.sync()).rejects.toBe(offline);
    expect(log).toEqual(['ask 1', 'page 1', 'ask 2', 'stored 1', 'cursors']);
    expect(await tasks()).toHaveLength(10);
    expect(await cursor()).toBe(10);
    await device.sync();
    expect(asked[2]?.[userId]).toBe(10);
    expect(await tasks()).toHaveLength(25);
  });

  it('a server restored in between starts it over, whatever page it had asked for', async () => {
    const { server, device, before, asked, tasks } = await newDevice();
    before.set(2, () => void (server.epoch = 'epoch-2'));
    await device.sync();
    // The second page is the new epoch's: from the start again.
    expect(asked.slice(0, 5).map((c) => c[userId] ?? 0)).toEqual([0, 10, 0, 10, 20]);
    expect(await tasks()).toHaveLength(25);
  });

  it("asks for nothing after the last page, or when the server's page moves nothing on", async () => {
    const { server, device, asked } = await newDevice();
    await device.sync();
    expect(asked).toHaveLength(3);
    const stuck = { ...server.transport() };
    let pulls = 0;
    const storage = new MemoryStorage();
    const other = await SyncEngine.create({
      storage,
      transport: {
        ...stuck,
        pull: async (cursors, epoch) => {
          pulls++;
          return { ...(await stuck.pull(cursors, epoch)), more: true };
        },
      },
      userId,
      masterKey: await generateKey(),
    });
    await expect(other.sync()).rejects.toThrow('sends nothing new');
    // The three pages, and the one after them that brought nothing.
    expect(pulls).toBe(4);
  });
});

describe('a storage that seals what it stores', () => {
  it('gets the merged records sealed, the same as sealed from JS', async () => {
    const crypto = await localCrypto();
    const key = crypto.key(crypto.newKey());
    const rows = new Map<string, SealedRow>();
    /** Asks for `sealable` first, then for the record itself, as other storages get it. */
    class Sealing extends LoggedStorage {
      async modifyInSteps(ids: string[], fn: ModifyFn) {
        await this.modify(ids, (cur, id) => {
          const sealable = fn(cur, id, true);
          expect(sealable && 'seal' in sealable).toBe(true);
          if (sealable && 'seal' in sealable) rows.set(id, sealable.seal(key));
          return fn(cur, id);
        });
      }
    }
    // One page, big enough to be stored in steps.
    const { device, storage, tasks } = await newDevice(new Sealing(), 150, 500);
    await device.sync();
    expect(await tasks()).toHaveLength(150);
    expect(rows.size).toBe(150);
    for (const [id, row] of rows) {
      const stored = await storage.get(id);
      expect(crypto.openRecord(key, row)).toEqual(stored);
      // (Its content and nonce are new with every seal.)
      expect({ ...row, n: null, ct: null }).toEqual({
        ...crypto.sealRecord(key, stored!),
        n: null,
        ct: null,
      });
    }
  });
});
