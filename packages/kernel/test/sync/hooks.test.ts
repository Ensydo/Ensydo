import { describe, expect, it } from 'vitest';
import { deriveOldReminderKey, deriveReminderKey, generateKey, storedIdKey } from '@ensydo/kernel';
import { setFields } from '@ensydo/kernel';
import { PAYLOAD_SCHEMA } from '@ensydo/kernel';
import type { ItemPayload } from '../../src/types/schema';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { openRecords } from '@ensydo/kernel';
import { MemoryStorage } from '@ensydo/kernel';
import type { LocalRecord } from '../../src/types/sync/storage';
import { SyncEngine } from '@ensydo/kernel';
import type { SyncEngineOptions } from '../../src/types/sync/engine';

/**
 * The hooks the engine awaits (`beforeMerge`, `openRecords`): what they throw fails the sync
 * with that very value, as an `await` does, and nothing of that merge is written. Without the
 * repo layer, so the Rust kernel runs it on the shim too.
 */
const userId = FAKE_USER_ID;

/** One device that writes `tasks` tasks and syncs them, and a second one of the same user. */
const twoDevices = async (second: Partial<SyncEngineOptions>, tasks = 1) => {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const make = (opts: Partial<SyncEngineOptions> = {}) =>
    SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey,
      ...opts,
    });
  const first = await make();
  const ref = { spaceId: userId, id: 'task-1', keyId: 'master' };
  for (let n = 1; n <= tasks; n++)
    await first.write({ ...ref, id: `task-${n}` }, (cur) => {
      const base = (cur ?? { type: 'item', schema: PAYLOAD_SCHEMA, fields: {} }) as ItemPayload;
      return setFields(base, { title: 'From the first device', order: 'a0' }, first.editClock());
    });
  await first.sync();
  const statuses: string[] = [];
  const other = await make({ onStatus: (s) => statuses.push(s), ...second });
  const title = async () =>
    ((await other.storage.get(ref.id))?.payload as ItemPayload | undefined)?.fields.title;
  const tasksHere = async () =>
    (await other.storage.all()).filter((r) => r.payload?.type === 'item').length;
  return { other, title, statuses, tasksHere };
};

/** The service worker has no engine: with a wrong key here a push names no task, and one seen on
 * another device rings again. */
it('the keys a notification finds its task with are the same with the app closed', async () => {
  const masterKey = await generateKey();
  const storage = new MemoryStorage();
  expect(await storedIdKey(storage)).toBeNull();
  const engine = await SyncEngine.create({
    storage,
    transport: new FakeServer().transport(),
    userId,
    masterKey,
  });
  const idKey = await engine.idKey();
  expect(idKey).toHaveLength(32);
  expect(await storedIdKey(storage)).toEqual(idKey);
  // The second time from the one it remembers.
  for (let i = 0; i < 2; i++)
    expect(await engine.reminderKey()).toEqual(await deriveReminderKey(masterKey));
  expect(await engine.oldReminderKey()).toEqual(await deriveOldReminderKey(masterKey));
});

/** A store that merges a big page in steps of 100, pausing between them (the web's). */
class SteppedStorage extends MemoryStorage {
  async modifyInSteps(
    ids: string[],
    fn: (cur: LocalRecord | undefined, id: string) => LocalRecord | undefined,
    pause: () => Promise<void>,
  ) {
    for (let at = 0; at < ids.length; at += 100) {
      if (at) await pause();
      await this.modify(ids.slice(at, at + 100), fn);
    }
  }
}

describe('hooks the engine awaits', () => {
  it('a throwing beforeMerge fails the sync with what it threw, and merges nothing', async () => {
    const thrown = new Error('page closing');
    let fail = true;
    const { other, title, statuses } = await twoDevices({
      beforeMerge: async () => {
        if (fail) throw thrown;
      },
    });
    await expect(other.sync()).rejects.toBe(thrown);
    expect(await title()).toBeUndefined();
    expect(statuses.at(-1)).toBe('error');
    // The next sync brings it again (the cursor didn't move).
    fail = false;
    await other.sync();
    expect(await title()).toBe('From the first device');
  });

  it('a throwing openRecords fails the sync with what it threw', async () => {
    const thrown = new Error('worker gone');
    let fail = true;
    const { other, title, statuses } = await twoDevices({
      openRecords: (jobs) => (fail ? Promise.reject(thrown) : openRecords(jobs)),
    });
    await expect(other.sync()).rejects.toBe(thrown);
    expect(await title()).toBeUndefined();
    expect(statuses.at(-1)).toBe('error');
    fail = false;
    await other.sync();
    expect(await title()).toBe('From the first device');
  });

  it('a beforeMerge throwing between the steps of a big page keeps the steps before', async () => {
    const thrown = new Error('busy');
    let calls = 0;
    let fail = true;
    const { other, tasksHere } = await twoDevices(
      {
        storage: new SteppedStorage(),
        beforeMerge: async () => {
          if (fail && ++calls === 2) throw thrown;
        },
      },
      150,
    );
    await expect(other.sync()).rejects.toBe(thrown);
    expect(await tasksHere()).toBe(100);
    fail = false;
    await other.sync();
    expect(await tasksHere()).toBe(150);
  });

  it('a beforeMerge that resolves lets the merge go on', async () => {
    const held: number[] = [];
    const { other, title } = await twoDevices({
      beforeMerge: async (ms) => void held.push(ms),
    });
    await other.sync();
    expect(await title()).toBe('From the first device');
    expect(held).toEqual([0]);
  });
});
