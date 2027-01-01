import 'fake-indexeddb/auto';
import { createList, generateKey, SyncEngine } from '@ensydo/kernel';
import { expect, it, vi } from 'vitest';
import { MemoryServer } from '../motion-lab/memory-server';
import { DexieStorage, dropDb, EnsydoDb } from '../storage';

const on = vi.hoisted(() => ({ queue: Promise.resolve([]) as Promise<object[]>, acked: 0 }));
vi.mock('./bridge', () => ({
  native: { available: true, queue: () => on.queue, ack: async () => void on.acked++ },
}));
vi.mock('../report', () => ({ reportDev: () => {}, reportError: () => {} }));
const { applyQueue } = await import('./queue');

const userId = '00000000-0000-4000-8000-000000000001';

// A sign-out waits 5 s for the queue (App.applyLeftQueue) and goes on without it: applied after
// all, it opened no deleted database again (bOl5nuCD).
it('a queue that comes after the sign-out leaves no database', async () => {
  const db = new EnsydoDb('queue-late');
  const engine = await SyncEngine.create({
    storage: new DexieStorage(db),
    transport: new MemoryServer(userId).transport(),
    userId,
    masterKey: await generateKey(),
  });
  await createList(engine, { name: 'Work', order: 'a' });
  await engine.historyWritten();
  let arrives!: (entries: object[]) => void;
  on.queue = new Promise((r) => (arrives = r));
  const applying = applyQueue(engine, false);

  await dropDb(db);
  arrives([{ qid: 'late', at: Date.now(), type: 'add', title: 'Late' }]);

  await expect(applying).rejects.toThrow(/closed/i);
  expect(on.acked).toBe(0);
  expect((await indexedDB.databases()).map((d) => d.name)).not.toContain('queue-late');
});
