import {
  createHabit,
  generateKey,
  habitOf,
  MemoryStorage,
  NUDGE_ITEM,
  rememberReminderKey,
  reminderToken,
  SyncEngine,
  type ItemFields,
  type LocalRecord,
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
vi.mock('#lib/dates.js', async (orig) => ({
  ...(await orig<typeof import('#lib/dates.js')>()),
  localDate: () => TODAY,
}));

const { markNotificationSeen, onNotificationClick, showReminder } = await import('./push');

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

describe('a reminder that keeps asking, in the service worker (BgjFBfdv)', () => {
  const LIST = '00000000-0000-4000-8000-000000000002';
  const TASK = '00000000-0000-4000-8000-000000000003';
  const first = new Date(`${TODAY}T08:00`);
  const shown = vi.fn();

  /** The task on this device, in a list of `members`; what a push about its reminder at 8:00 + `minutes` shows. */
  async function pushed(members: number, minutes: number, elsewhere: () => Promise<void>) {
    shared.storage = new MemoryStorage();
    shared.mk = await generateKey();
    const key = await generateKey();
    await rememberReminderKey(shared.storage, key);
    // As the app left it: its engine ran here before.
    const transport = { pull: fetch, push: fetch } as never;
    await SyncEngine.create({ storage: shared.storage, transport, userId: USER });
    const spaces = [
      { id: USER, kind: 'personal', role: 'owner', members: 1 },
      { id: LIST, kind: 'list', role: 'editor', members },
    ];
    await shared.storage.setMeta('spaces', JSON.stringify(spaces));
    await write({});
    vi.setSystemTime(+first + minutes * 60_000);
    const sync = vi.spyOn(SyncEngine.prototype, 'sync').mockImplementation(elsewhere);
    const fireAt = new Date(+first + minutes * 60_000).toISOString();
    const token = await reminderToken(key, TASK, fireAt);
    sync.mockClear();
    shown.mockClear();
    await showReminder({ type: 'reminder', userId: USER, fireAt, token });
    return { synced: sync.mock.calls.length, titles: shown.mock.calls.map(([title]) => title) };
  }
  const write = (fields: Partial<ItemFields>) =>
    shared.storage.modify([TASK], () => {
      const start = { date: TODAY, time: '08:00' };
      const task = { kind: 'task', title: 'Tablets', order: 'a0', start, reminders: [0] };
      return {
        id: TASK,
        spaceId: LIST,
        keyId: `${LIST}:1`,
        payload: {
          type: 'item',
          schema: 4,
          t: '00000000100aa',
          fields: { ...task, askEvery: 10, completedAt: null, deletedAt: null, ...fields },
        },
        seq: 1,
        dirty: false,
        rev: 1,
        synced: null,
        pending: null,
      } as unknown as LocalRecord;
    });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.stubGlobal('self', {
      clients: { matchAll: async () => [] },
      registration: { getNotifications: async () => [], showNotification: shown },
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('asks no more for a shared task someone else finished meanwhile, or shared no more', async () => {
    const done = () => write({ completedAt: '2026-11-04T07:05:00.000Z' }).then(() => {});
    expect(await pushed(2, 10, done)).toEqual({ synced: 1, titles: [] });
    const gone = () => shared.storage.remove([TASK]);
    expect(await pushed(2, 10, gone)).toEqual({ synced: 1, titles: [] });
  });

  it('asks again when it is still open, or the server can’t be reached', async () => {
    expect(await pushed(2, 10, async () => {})).toEqual({ synced: 1, titles: ['Tablets'] });
    const offline = () => Promise.reject(new TypeError('offline'));
    expect(await pushed(2, 10, offline)).toEqual({ synced: 1, titles: ['Tablets'] });
  });

  it('syncs first for neither the reminder itself nor a task of one’s own', async () => {
    const none = async () => {};
    expect(await pushed(2, 0, none)).toEqual({ synced: 0, titles: ['Tablets'] });
    expect(await pushed(1, 10, none)).toEqual({ synced: 0, titles: ['Tablets'] });
  });
});
