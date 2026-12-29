/**
 * Text that devices add to a task's notes at once, while one of them deletes the task for good and
 * restores a backup before that deletion goes out, once or more, from older and newer ones: no line
 * that reached the server is dropped, and all devices agree. (The backups are of synced devices. One
 * with a change its device hadn't sent yet is newer than what others wrote before it, and the newest
 * version of a text wins. So is what's written into a restored task before it syncs: here it syncs
 * first.)
 */
import * as fc from 'fast-check';
import {
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  purgeItems,
  SyncEngine,
  updateItem,
} from '@ensydo/kernel';
import { expect, it } from 'vitest';
import { FAKE_USER_ID as userId, FakeServer } from '../../../test-support/src/fake-server';
import { fuzz } from '../../../test-support/src/fuzz';
import { random, seededHost } from '../../../test-support/src/random-account';

const DEVICES = 3;
const manifest = { userId, spaces: [] };

type Step = readonly [
  'write' | 'sync' | 'trash' | 'untrash' | 'rename' | 'backup' | 'purge' | 'restore',
  number,
  number,
];
const step = (what: Step[0], weight: number) => ({
  weight,
  arbitrary: fc.tuple(fc.constant(what), fc.nat(DEVICES - 1), fc.nat(3)) as fc.Arbitrary<Step>,
});
const steps = fc.array(
  fc.oneof(
    step('write', 5),
    step('sync', 5),
    step('trash', 1),
    step('untrash', 1),
    step('rename', 1),
    step('backup', 2),
    step('purge', 3),
    step('restore', 1),
  ),
  { minLength: 5, maxLength: 25 },
);

/** The same each time: `seed` makes the IDs, and how much time goes by between two steps, if any. */
async function play(all: readonly Step[], body: string, seed: number) {
  const rand = random(seed);
  const host = seededHost(rand);
  try {
    await playWith(all, body, () => (host.clock.now += rand.int(3)));
  } finally {
    host.end();
  }
}

async function playWith(all: readonly Step[], body: string, tick: () => void) {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const devices = await Promise.all(
    Array.from({ length: DEVICES }, () =>
      SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId,
        masterKey,
        historyHoldMs: 0,
      }),
    ),
  );
  const [first] = devices as [SyncEngine];
  const list = await createList(first, { name: 'Trip', order: 'a0' });
  const task = await createItem(first, list, { title: 'one', body, order: 'a0' });
  for (const e of devices) await e.sync();
  const backups = [(await first.backupRecords()).records];
  const bodyOf = async (e: SyncEngine) =>
    ((await e.storage.get(task))!.payload as { fields: { body?: string } }).fields.body ?? '';
  /** What each device wrote and hasn't sent */
  const unsent = devices.map(() => new Set<string>());
  const sent = new Set<string>();
  /** Has restored it and not synced since */
  const restored = devices.map(() => false);
  const sync = async (d: number) => {
    await devices[d]!.sync();
    for (const word of unsent[d]!) sent.add(word);
    unsent[d]!.clear();
    restored[d] = false;
  };
  let n = 0;
  for (const [what, d, which] of all) {
    const e = devices[d]!;
    tick();
    if (what === 'write') {
      if (restored[d]) await sync(d);
      const word = `word${n++}.`;
      const was = await bodyOf(e);
      await updateItem(e, task, { body: was ? `${was}\n${word}` : word });
      unsent[d]!.add(word);
    } else if (what === 'sync') await sync(d);
    else if (what === 'trash') await updateItem(e, task, { deletedAt: '2026-11-01T10:00:00.000Z' });
    else if (what === 'untrash') await updateItem(e, task, { deletedAt: null });
    else if (what === 'rename') await updateItem(e, task, { title: `title ${n++}` });
    else if (what === 'backup') {
      await sync(d);
      backups.push((await e.backupRecords()).records);
    } else {
      if (what === 'purge') {
        await purgeItems(e, [task]);
        // (Deleted by the user before anyone else had it.)
        unsent[d]!.clear();
      }
      await e.restoreBackup(backups[which % backups.length]!, manifest);
      restored[d] = true;
    }
  }
  for (let i = 0; i < 3; i++) for (let d = 0; d < DEVICES; d++) await sync(d);
  const bodies = await Promise.all(devices.map(bodyOf));
  for (const b of bodies) expect(b).toBe(bodies[0]);
  expect([...sent].filter((word) => !bodies[0]!.includes(word))).toEqual([]);
}

it('keeps every line another device added', async () => {
  await fc.assert(fc.asyncProperty(steps, fc.constantFrom('', 'one'), fc.nat(), play), fuzz(40));
}, 1_800_000);
