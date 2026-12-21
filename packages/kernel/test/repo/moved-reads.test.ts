// QzSMKMke: a sync that brought a move made by another device (or the CLI, an agent) read and
// decrypted every record of every space (rejoinMoved: storage.all()), cold tasks and history
// included, to look for what the move left behind. It reads what names the moved and purged
// records by index now, and everything only when something was really left behind.
import { describe, expect, it, vi } from 'vitest';
import { generateKey } from '@ensydo/kernel';
import { createComment, createItem, createList, moveTree, purgeItems } from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';

async function devices(n: number) {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const engines = await Promise.all(
    Array.from({ length: n }, () =>
      SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId: FAKE_USER_ID,
        masterKey,
        historyHoldMs: 0,
      }),
    ),
  );
  const a = engines[0]!;
  const from = await createList(a, { name: 'From', order: 'a0' });
  const to = await createList(a, { name: 'To', order: 'a1' });
  // The rest of the lists, which a move of one task doesn't concern.
  for (let i = 0; i < 20; i++) await createItem(a, from, { title: `filler ${i}`, order: `b${i}` });
  for (let i = 0; i < 5; i++) await createItem(a, to, { title: `there ${i}`, order: `b${i}` });
  const x = await createItem(a, from, { title: 'x', order: 'a0' });
  const kid = await createItem(a, from, { title: 'kid', order: 'a0', parent: x });
  await createComment(a, x, { body: 'on x', author: FAKE_USER_ID });
  await createComment(a, kid, { body: 'on kid', author: FAKE_USER_ID });
  await a.sync();
  for (const e of engines.slice(1)) await e.sync();
  return { engines, from, to, x, kid };
}

/** Counts the reads of every record (`all`) and of whole spaces (`bySpace`) of a device */
function wholeReads(e: SyncEngine) {
  const all = vi.spyOn(e.storage, 'all');
  const bySpace = vi.spyOn(e.storage, 'bySpace');
  return () => {
    const n = all.mock.calls.length + bySpace.mock.calls.length;
    all.mockClear();
    bySpace.mockClear();
    return n;
  };
}

/** A device's tasks and comments: [space, title or body, parent's or task's title] */
async function contents(e: SyncEngine) {
  const records = await e.storage.all();
  const title = (id: string | null | undefined) => {
    const p = records.find((r) => r.id === id)?.payload;
    return p?.type === 'item' ? p.fields.title : (id ?? null);
  };
  return records
    .flatMap((r) =>
      r.payload?.type === 'item'
        ? [[r.spaceId, r.payload.fields.title, title(r.payload.fields.parent)]]
        : r.payload?.type === 'comment'
          ? [[r.spaceId, r.payload.fields.body, title(r.payload.fields.item)]]
          : [],
    )
    .sort((p, q) => JSON.stringify(p).localeCompare(JSON.stringify(q)));
}

describe('a move pulled from another device reads what it concerns, not every record', () => {
  it('a whole tree moved elsewhere: no record is read beyond the move', async () => {
    const { engines, to, x } = await devices(2);
    const [a, b] = engines as [SyncEngine, SyncEngine];
    await moveTree(a, x, to);
    await a.sync();
    const reads = wholeReads(b);
    await b.sync();
    expect(reads()).toBe(0);
    expect(await contents(b)).toEqual(await contents(a));
    expect(
      (await contents(b)).filter(([, t]) => ['x', 'kid', 'on x', 'on kid'].includes(t!)),
    ).toEqual([
      [to, 'kid', 'x'],
      [to, 'on kid', 'kid'],
      [to, 'on x', 'x'],
      [to, 'x', null],
    ]);
  });

  it('a task deleted for good elsewhere: nothing else is read', async () => {
    const { engines, x, kid } = await devices(2);
    const [a, b] = engines as [SyncEngine, SyncEngine];
    await purgeItems(a, [x, kid]);
    await a.sync();
    const reads = wholeReads(b);
    await b.sync();
    expect(reads()).toBe(0);
    expect(await contents(b)).toEqual(await contents(a));
    expect((await contents(b)).some(([, t]) => t === 'x')).toBe(false);
  });
});
