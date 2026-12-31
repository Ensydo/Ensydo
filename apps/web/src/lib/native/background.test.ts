import 'fake-indexeddb/auto';
import { createItem, createList, generateKey, SyncEngine } from '@ensydo/kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryServer } from '../motion-lab/memory-server';
import { dbName, DexieStorage, EnsydoDb } from '../storage';
import { asBackground, stopBackground } from './background-lock';

// A background run that went on during a sign-out opened the deleted database again and wrote
// records sealed with the key that went with it: the next login couldn't read them (bOl5nuCD).

const userId = '00000000-0000-4000-8000-000000000001';
const on = vi.hoisted(() => ({
  snapshots: [] as object[],
  /** What a request of the run waits for */
  answer: Promise.resolve() as Promise<unknown>,
  asked: 0,
  mk: undefined as Uint8Array | undefined,
}));
vi.mock('./bridge', () => ({
  native: {
    available: true,
    queue: async () => [],
    ack: async () => {},
    setSnapshot: async (s: object) => void on.snapshots.push(s),
    finish: () => {},
  },
}));
vi.mock('./platform', async (original) => ({
  ...(await original<typeof import('./platform')>()),
  token: () => 'token',
  apiFetch: async () => {
    on.asked++;
    await on.answer; // (whatever its signal says: an answer already on its way)
    return new Response('', { status: 500 });
  },
}));
vi.mock('../report', () => ({ reportDev: () => {}, reportError: () => {} }));
vi.mock('../reminders', () => ({ uploadReminders: async () => {} }));
vi.mock('../device', () => ({ unlockFromSession: async () => on.mk }));
const { runBackground } = await import('./background');

const store = new Map<string, string>();
const names = async () => (await indexedDB.databases()).map((d) => d.name);
const soon = (ms = 50) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  store.clear();
  on.snapshots.length = 0;
  on.answer = Promise.resolve();
  on.asked = 0;
  on.mk = await generateKey();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  store.set('ensydo:me', JSON.stringify({ id: userId }));
  await EnsydoDb.delete(dbName(userId));
  const storage = new DexieStorage(new EnsydoDb(dbName(userId)));
  const engine = await SyncEngine.create({
    storage,
    transport: new MemoryServer(userId).transport(),
    userId,
    masterKey: on.mk,
  });
  const list = await createList(engine, { name: 'Work', order: 'a' });
  await createItem(engine, list, { title: 'Call', order: 'a' });
  await engine.historyWritten();
  storage.db.close();
});

describe('the background page', () => {
  it('writes the snapshot when nobody signs out', async () => {
    expect(await runBackground()).toContain('0 applied');
    expect(on.snapshots).toHaveLength(1);
  });

  it('stops for a sign-out and leaves the deleted database deleted', async () => {
    let arrives!: () => void;
    on.answer = new Promise<void>((r) => (arrives = r));
    const run = runBackground();
    await vi.waitFor(() => expect(on.asked).toBeGreaterThan(0));

    const goOn = await stopBackground();
    expect(await run).toBe('stopped');
    await EnsydoDb.delete(dbName(userId));
    // One started meanwhile waits, and then finds nobody logged in.
    const next = runBackground();
    arrives();
    await soon();
    expect(await names()).not.toContain(dbName(userId));
    store.delete('ensydo:me');
    goOn();
    expect(await next).toBe('logged out');
    expect(await names()).not.toContain(dbName(userId));
    expect(on.snapshots).toHaveLength(0);
  });

  it("doesn't open a database again that was deleted without asking it", async () => {
    let arrives!: () => void;
    on.answer = new Promise<void>((r) => (arrives = r));
    const run = runBackground();
    await vi.waitFor(() => expect(on.asked).toBeGreaterThan(0));
    await EnsydoDb.delete(dbName(userId));
    arrives();
    expect(await run).toBe('stopped');
    expect(await names()).not.toContain(dbName(userId));
    expect(on.snapshots).toHaveLength(0);
  });
});

describe('the lock between a run and a sign-out', () => {
  it('is taken from a run that never stops, which is told', async () => {
    let taken: AbortSignal | undefined;
    const run = asBackground((stops) => {
      taken = stops.taken;
      return new Promise<never>(() => {});
    });
    run.catch(() => {});
    await vi.waitFor(() => expect(taken).toBeDefined());
    const goOn = await stopBackground(150);
    await expect(run).rejects.toThrow();
    expect(taken!.aborted).toBe(true);
    goOn();
  });

  it('asks a run too that got its turn after the sign-out began', async () => {
    const untilAsked = ({ asked }: { asked: AbortSignal }) =>
      new Promise<string>((r) => asked.addEventListener('abort', () => r('asked')));
    const runs = [asBackground(untilAsked), asBackground(untilAsked)];
    await soon();
    const goOn = await stopBackground();
    expect(await Promise.all(runs)).toEqual(['asked', 'asked']);
    goOn();
  });
});
