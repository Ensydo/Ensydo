/**
 * Text that devices add to a task's notes at once, while one of them deletes the task for good and
 * restores a backup before that deletion goes out, once or more, from older and newer ones: no line
 * that reached the server is dropped, and all devices agree.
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

async function play(all: readonly Step[], body: string) {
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
  const sync = async (d: number) => {
    await devices[d]!.sync();
    for (const word of unsent[d]!) sent.add(word);
    unsent[d]!.clear();
  };
  let n = 0;
  for (const [what, d, which] of all) {
    const e = devices[d]!;
    if (what === 'write') {
      const word = `word${n++}.`;
      const was = await bodyOf(e);
      await updateItem(e, task, { body: was ? `${was}\n${word}` : word });
      unsent[d]!.add(word);
    } else if (what === 'sync') await sync(d);
    else if (what === 'trash') await updateItem(e, task, { deletedAt: '2026-11-01T10:00:00.000Z' });
    else if (what === 'untrash') await updateItem(e, task, { deletedAt: null });
    else if (what === 'rename') await updateItem(e, task, { title: `title ${n++}` });
    else if (what === 'backup') backups.push((await e.backupRecords()).records);
    else {
      if (what === 'purge') {
        await purgeItems(e, [task]);
        // (Deleted by the user before anyone else had it.)
        unsent[d]!.clear();
      }
      await e.restoreBackup(backups[which % backups.length]!, manifest);
    }
  }
  for (let i = 0; i < 3; i++) for (let d = 0; d < DEVICES; d++) await sync(d);
  const bodies = await Promise.all(devices.map(bodyOf));
  for (const b of bodies) expect(b).toBe(bodies[0]);
  expect([...sent].filter((word) => !bodies[0]!.includes(word))).toEqual([]);
}

it('keeps every line another device added', async () => {
  await fc.assert(fc.asyncProperty(steps, fc.constantFrom('', 'one'), play), fuzz(200));
}, 60_000);
