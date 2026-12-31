import 'fake-indexeddb/auto';
import {
  completeItem,
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  rememberReminderKey,
  reminderToken,
  SyncEngine,
  type Transport,
} from '@ensydo/kernel';
import { FakeServer, FAKE_USER_ID as USER } from '@ensydo/test-support/fake-server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const shared = { transport: {} as Transport, mk: new Uint8Array() as Uint8Array };

vi.mock('@ensydo/kernel', async (orig) => ({
  ...(await orig<typeof import('@ensydo/kernel')>()),
  fetchTransport: () => shared.transport,
}));
vi.mock('#lib/device.js', () => ({ unlockFromSession: async () => shared.mk }));
vi.mock('#lib/reminders.js', () => ({ uploadReminders: async () => {} }));

const { showReminder } = await import('./push');
const { dbName, DexieStorage, EnsydoDb } = await import('#lib/storage.js');

const first = new Date('2026-11-04T08:00');
const shown = vi.fn();
const unhandled = vi.fn();
const warned = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: first });
  // The ten seconds a reminder waits for its sync, without waiting for them.
  const { setTimeout: real } = globalThis;
  vi.stubGlobal('setTimeout', (fn: () => void, ms?: number) => real(fn, ms === 10_000 ? 50 : ms));
  vi.stubGlobal('self', {
    registration: { getNotifications: async () => [], showNotification: shown },
  });
  vi.spyOn(console, 'warn').mockImplementation(warned);
  process.on('unhandledRejection', unhandled);
});
afterEach(() => {
  process.off('unhandledRejection', unhandled);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('asks once when its sync takes too long, and the next one syncs as ever (BgjFBfdv)', async () => {
  const server = new FakeServer();
  shared.mk = await generateKey();
  const key = await generateKey();
  const other = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: server.transport(),
    userId: USER,
    masterKey: shared.mk,
  });
  const list = await createList(other, { name: 'Home', order: 'a0' });
  server.members.set(list, 2);
  const start = { date: '2026-11-04', time: '08:00' };
  const fields = { title: 'Tablets', order: 'a0', start, reminders: [0], askEvery: 10 };
  const task = await createItem(other, list, fields);
  await other.sync();

  // This browser synced while the task was open; then it was finished elsewhere.
  const db = new EnsydoDb(dbName(USER));
  const storage = new DexieStorage(db);
  const here = { storage, transport: server.transport(), userId: USER, masterKey: shared.mk };
  await (await SyncEngine.create(here)).sync();
  await rememberReminderKey(storage, key);
  db.close();
  await completeItem(other, task);
  await other.sync();

  const push = async (minutes: number) => {
    vi.setSystemTime(+first + minutes * 60_000);
    const fireAt = new Date().toISOString();
    const token = await reminderToken(key, task, fireAt);
    await showReminder({ type: 'reminder', userId: USER, fireAt, token });
  };

  // The server answers only after the reminder was shown and the database closed.
  const slow = server.transport();
  let answer = () => {};
  const waits = new Promise<void>((done) => (answer = done));
  const pull = vi.fn<Transport['pull']>(async (...args) => {
    const answered = await slow.pull(...args);
    await waits;
    return answered;
  });
  shared.transport = { ...slow, pull };
  await push(10);
  expect(pull).toHaveBeenCalledOnce();
  expect(shown.mock.calls.map(([title]) => title)).toEqual(['Tablets']);
  answer();
  await vi.waitFor(() => expect(warned).toHaveBeenCalledOnce());
  await new Promise((done) => setTimeout(done, 100));
  expect(unhandled).not.toHaveBeenCalled();
  expect(shown).toHaveBeenCalledOnce();

  // Asked again: this sync gets through, and the task is finished.
  shared.transport = server.transport();
  await push(20);
  expect(shown).toHaveBeenCalledOnce();
  const after = new EnsydoDb(dbName(USER));
  expect((await new DexieStorage(after).get(task))?.payload).toMatchObject({
    fields: { completedAt: expect.any(String) },
  });
  after.close();
});
