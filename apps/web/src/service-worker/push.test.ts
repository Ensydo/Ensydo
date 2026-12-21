import {
  createHabit,
  generateKey,
  habitOf,
  MemoryStorage,
  NUDGE_ITEM,
  SyncEngine,
} from '@ensydo/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const USER = '00000000-0000-4000-8000-000000000001';
const TODAY = '2026-11-04';
const shared = { storage: new MemoryStorage(), mk: new Uint8Array() as Uint8Array };

vi.mock('#lib/storage.js', () => ({
  dbName: (id: string) => id,
  EnsydoDb: class {},
  // The service worker's own copy of the app's database: here, the test's.
  DexieStorage: class {
    constructor() {
      return Object.assign(shared.storage, { db: { close: () => {} } });
    }
  },
}));
vi.mock('#lib/device.js', () => ({ unlockFromSession: async () => shared.mk }));
vi.mock('#lib/reminders.js', () => ({ uploadReminders: async () => {} }));
vi.mock('#lib/dates.js', () => ({ localDate: () => TODAY }));

const { markNotificationSeen, onNotificationClick } = await import('./push');

describe('notification actions in the service worker', () => {
  beforeEach(() => {
    vi.stubGlobal('self', { clients: { matchAll: async () => [] } });
    // No server here: the sync after the action fails like offline.
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('checks in a habit from its reminder in an app updated but not opened since', async () => {
    shared.storage = new MemoryStorage();
    shared.mk = await generateKey();
    const opts = { storage: shared.storage, transport: { pull: fetch, push: fetch } as never };
    const app = await SyncEngine.create({ ...opts, userId: USER, masterKey: shared.mk });
    const habit = await createHabit(app, { name: 'Run', startDate: '2026-01-01', order: 'a0' });
    // As a build from before keyed IDs left it: no ID key kept (keys.ts deriveIdKey).
    await shared.storage.setMeta('idKey', '');
    await onNotificationClick('done', {
      type: 'reminder',
      userId: USER,
      spaceId: USER,
      itemId: habit,
      fireAt: `${TODAY}T08:00:00.000Z`,
    });
    const after = await SyncEngine.create({ ...opts, userId: USER, masterKey: shared.mk });
    expect((await habitOf(after, habit))?.data.checkins[TODAY]?.count).toBe(1);
  });
});

describe('the overdue nudge in the service worker (DmxScquF)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const nudge = {
    type: 'reminder' as const,
    userId: USER,
    spaceId: '',
    itemId: NUDGE_ITEM,
    fireAt: '2026-11-04T08:00:00.000Z',
  };

  it('a tap opens Today: in the open window, or a new one', async () => {
    const posted: unknown[] = [];
    const opened: string[] = [];
    const win = { focus: async () => {}, postMessage: (m: unknown) => void posted.push(m) };
    vi.stubGlobal('self', {
      clients: { matchAll: async () => [win], openWindow: async (u: string) => opened.push(u) },
    });
    await onNotificationClick('', nudge);
    expect(posted).toEqual([{ type: 'focus', view: 'today' }]);
    vi.stubGlobal('self', {
      clients: { matchAll: async () => [], openWindow: async (u: string) => opened.push(u) },
    });
    await onNotificationClick('', nudge);
    expect(opened).toEqual(['/today']);
  });

  it('marks nothing seen: there is no task', async () => {
    shared.storage = new MemoryStorage();
    await markNotificationSeen(nudge);
    expect(await shared.storage.all()).toEqual([]);
  });
});
