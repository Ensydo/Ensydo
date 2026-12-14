import { beforeAll, describe, expect, it } from 'vitest';
import {
  createList,
  generateKey,
  MemoryStorage,
  openFromUser,
  openRecords,
  SyncEngine,
  unlockOnDevice,
  type OpenResult,
  type Payload,
} from '@ensydo/core';
import { dataCheck, differingFields, formatReport, verdict, type Kernel } from './data-check';
import { payloadFixtures, seedAccount, type Seeded } from './data-check.fixture';

/** TS itself as the kernel: what a kernel that reads everything as TS does reports. */
const asTs: Kernel = { openRecords, openFromUser, unlockOnDevice };

let seeded: Seeded;
beforeAll(async () => {
  seeded = await seedAccount();
});

const check = (kernel: Kernel, extra: { shares?: boolean; device?: boolean } = {}) =>
  dataCheck({
    transport: seeded.server.transport(),
    storage: new MemoryStorage(),
    userId: seeded.userId,
    masterKey: seeded.masterKey,
    kernel,
    ...(extra.shares !== false ? { shares: async () => seeded.shares } : {}),
    ...(extra.device !== false ? { device: seeded.device } : {}),
  });

describe('ensydo data-check', () => {
  it('reads every record, share and the device copy, and pushes nothing', async () => {
    const [pushes, forgets] = [seeded.server.pushes.length, seeded.server.forgets.length];
    const report = await check(asTs);
    expect(report.failures).toEqual([]);
    expect(seeded.server.pushes.length).toBe(pushes);
    expect(seeded.server.forgets.length).toBe(forgets);
    // Every record on the server, each once.
    const onServer = [...seeded.server.records.values()].filter((r) => r.ciphertext).length;
    expect(report.same + report.unreadable.length).toBe(onServer);
    expect(report.unreadable).toEqual([]);
    expect(report.byType.item).toBeGreaterThanOrEqual(seeded.items.length);
    expect(report.byType.list).toBeGreaterThanOrEqual(2);
    expect(report.byType.key).toBeGreaterThanOrEqual(2);
    // Every fixture's type came through.
    for (const { payload } of payloadFixtures()) expect(report.byType[payload.type]).toBeTruthy();
    expect(report.bySpace.ownLists).toBeGreaterThan(0);
    // The shared list and its task.
    expect(report.bySpace.sharedLists).toBe(3);
    expect(report.bySpace.personal).toBeGreaterThan(payloadFixtures().length);
    expect(report.shares).toBe(1);
    expect(report.masterKey).toBe('same');
  });

  it('names a record the kernel reads differently, never what it holds', async () => {
    const [milk] = seeded.items;
    const kernel: Kernel = {
      ...asTs,
      openRecords: async (jobs) =>
        (await openRecords(jobs)).map((r, i): OpenResult => {
          const { id, spaceId } = jobs[i]!.address;
          if (id !== milk || spaceId !== seeded.listId || !('payload' in r)) return r;
          const p = r.payload as Extract<Payload, { type: 'item' }>;
          return { payload: { ...p, fields: { ...p.fields, title: 'Buy oat milk' } } };
        }),
    };
    const report = await check(kernel);
    expect(report.failures).toEqual([
      { kind: 'record', id: milk, type: 'item', why: 'read differently: fields.title' },
    ]);
    const printed = formatReport(report).join('\n');
    expect(printed).toContain(`record ${milk} (item): read differently: fields.title`);
    expect(printed).not.toMatch(/milk/i);
    expect(printed).toContain('Failures: 1');
  });

  it('tells apart records with the same ID in two spaces', async () => {
    const [milk] = seeded.items;
    const kernel: Kernel = {
      ...asTs,
      openRecords: async (jobs) =>
        (await openRecords(jobs)).map((r, i): OpenResult =>
          jobs[i]!.address.id === milk && jobs[i]!.address.spaceId === seeded.listId
            ? { error: 'schema' }
            : r,
        ),
    };
    const report = await check(kernel, { shares: false, device: false });
    // The copy in the shared list reads the same; this one's failure isn't hidden by it.
    expect(report.failures).toEqual([
      { kind: 'record', id: milk, type: 'item', why: 'the kernel refused its payload' },
    ]);
  });

  it("refuses the engine's push and goes on (nothing reaches the server)", async () => {
    // A storage holding a change the server doesn't have: the sync wants to push it.
    const storage = new MemoryStorage();
    const local = await SyncEngine.create({
      storage,
      transport: {
        pull: () => Promise.reject(new Error('offline')),
        push: () => Promise.reject(new Error('offline')),
      },
      userId: seeded.userId,
      masterKey: seeded.masterKey,
    });
    await createList(local, { name: 'Only here', order: 'b0' });
    expect(await local.hasChangesToPush()).toBe(true);
    const [pushes, forgets] = [seeded.server.pushes.length, seeded.server.forgets.length];
    const report = await dataCheck({
      transport: seeded.server.transport(),
      storage,
      userId: seeded.userId,
      masterKey: seeded.masterKey,
      kernel: asTs,
    });
    expect(report.failures).toEqual([]);
    expect(report.same).toBeGreaterThan(10);
    expect(seeded.server.pushes.length).toBe(pushes);
    expect(seeded.server.forgets.length).toBe(forgets);
  });

  it('finds the record the kernel throws on', async () => {
    const [, bread] = seeded.items;
    const kernel: Kernel = {
      ...asTs,
      openRecords: async (jobs) => {
        if (jobs.some((j) => j.address.id === bread)) throw new RangeError('out of bounds');
        return openRecords(jobs);
      },
    };
    const report = await check(kernel, { shares: false, device: false });
    expect(report.failures).toEqual([
      { kind: 'record', id: bread, type: 'item', why: 'the kernel threw RangeError' },
    ]);
    expect(report.masterKey).toBe('not on this device');
  });

  it("fails on a record the kernel can't decrypt", async () => {
    const kernel: Kernel = {
      ...asTs,
      openRecords: async (jobs) =>
        jobs.map((): OpenResult => ({ error: 'decrypt', reason: 'Record could not be decrypted' })),
    };
    const report = await check(kernel, { shares: false, device: false });
    expect(report.same).toBe(0);
    expect(report.failures.length).toBeGreaterThan(10);
    expect(report.failures[0]!.why).toBe(
      "the kernel couldn't decrypt it (Record could not be decrypted)",
    );
  });

  it('fails on a share or a master key the kernel opens differently', async () => {
    const other = await generateKey();
    const kernel: Kernel = {
      ...asTs,
      openFromUser: async () => ({ spaceId: 'elsewhere' }),
      unlockOnDevice: async () => other,
    };
    const report = await check(kernel);
    expect(report.failures).toEqual([
      {
        kind: 'share',
        id: 'share-1',
        type: 'invite',
        why: 'TS opened it, the kernel read it differently',
      },
      { kind: 'master key', id: 'device copy', why: 'the kernel opened it to another key' },
    ]);
  });

  it('counts a share both refuse the same way as the same', async () => {
    const garbled = { ...seeded.shares[0]!, sealed: 'bm90IHNlYWxlZA' };
    const report = await dataCheck({
      transport: seeded.server.transport(),
      storage: new MemoryStorage(),
      userId: seeded.userId,
      masterKey: seeded.masterKey,
      kernel: asTs,
      shares: async () => [garbled],
    });
    expect(report.shares).toBe(1);
    expect(report.failures).toEqual([]);
  });

  it("lists records TS can't read either apart, not as failures", async () => {
    const wrongKey = await generateKey();
    const report = await dataCheck({
      transport: seeded.server.transport(),
      storage: new MemoryStorage(),
      userId: seeded.userId,
      // Another account's key: not even its key records open.
      masterKey: wrongKey,
      kernel: asTs,
    });
    expect(report.same).toBe(0);
    expect(report.failures).toEqual([]);
    expect(report.unreadable.length).toBeGreaterThan(0);
    expect(new Set(report.unreadable.map((u) => u.why))).toEqual(new Set(['decrypt', 'key']));
  });
});

describe('verdict', () => {
  const item = (title: string) =>
    ({ type: 'item', schema: 4, t: 'x', fields: { title } }) as unknown as Payload;

  it('agrees when both read the same, or both refuse the same way', () => {
    expect(verdict({ payload: item('a') }, { payload: item('a') })).toBeNull();
    expect(verdict({ error: 'schema' }, { error: 'schema' })).toBeNull();
    expect(
      verdict({ error: 'decrypt', reason: 'x' }, { error: 'decrypt', reason: 'y' }),
    ).toBeNull();
  });

  it('names every other case', () => {
    expect(verdict({ payload: item('a') }, { error: 'schema' })).toBe(
      'the kernel refused its payload',
    );
    expect(verdict({ error: 'schema' }, { payload: item('a') })).toBe(
      'the kernel took a payload TS refuses',
    );
    expect(verdict({ error: 'decrypt', reason: 'x' }, { payload: item('a') })).toBe(
      "the kernel decrypted what TS couldn't",
    );
    expect(verdict({ error: 'schema' }, { error: 'decrypt', reason: 'x' })).toBe(
      'TS: schema, the kernel: decrypt',
    );
    expect(verdict({ payload: item('a') }, { threw: 'TypeError' })).toBe(
      'the kernel threw TypeError',
    );
  });

  it('tells a reordering from a change', () => {
    const a = item('a');
    const reordered = {
      fields: { title: 'a' },
      t: 'x',
      schema: 4,
      type: 'item',
    } as unknown as Payload;
    expect(differingFields(a, reordered)).toEqual(['key order']);
    expect(differingFields(a, item('b'))).toEqual(['fields.title']);
    expect(differingFields(a, { ...a, t: 'y' } as Payload)).toEqual(['t']);
  });
});
