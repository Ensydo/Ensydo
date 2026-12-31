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
const shared = {
  storage: new MemoryStorage(),
  mk: new Uint8Array() as Uint8Array,
  signedIn: true,
};

vi.mock('#lib/storage.js', () => ({
  anyoneHere: async () => shared.signedIn,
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

const { markNotificationSeen, onNotificationClick, openTask, showInvitation } =
  await import('./push');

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

describe('a push for a new invitation in the service worker (AbsnXt3G)', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** The worker with these windows and notifications on screen; what it shows and tells them. */
  function worker(windows: string[], there: { tag: string; data: unknown }[] = []) {
    const shown: { title: string; options: NotificationOptions }[] = [];
    const posted: unknown[] = [];
    const opened: string[] = [];
    vi.stubGlobal('self', {
      clients: {
        matchAll: async () =>
          windows.map((visibilityState) => ({
            visibilityState,
            postMessage: (msg: unknown) => void posted.push(msg),
          })),
        openWindow: async (u: string) => opened.push(u),
      },
      registration: {
        getNotifications: async () => there,
        showNotification: async (title: string, options: NotificationOptions) =>
          void shown.push({ title, options }),
      },
    });
    return { shown, posted, opened };
  }

  it('says that there is one, and a tap opens the app', async () => {
    const { shown, opened } = worker([]);
    await showInvitation();
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      title: 'New invitation',
      // One tag: the next one takes its place, without another sound.
      options: { tag: 'invitation', data: { type: 'invitation' } },
    });
    await openTask({});
    expect(opened).toEqual(['/']);
  });

  it('leaves it to the app in view, which syncs', async () => {
    const { shown, posted } = worker(['hidden', 'visible']);
    await showInvitation();
    expect(shown).toEqual([]);
    expect(posted).toEqual([{ type: 'sync' }, { type: 'sync' }]);
  });

  it('shows none once nobody is signed in here', async () => {
    const { shown } = worker([]);
    shared.signedIn = false;
    await showInvitation().finally(() => (shared.signedIn = true));
    expect(shown).toEqual([]);
  });

  it('shows none when a hidden tab has just told it by name', async () => {
    const now = Date.now();
    const named = (at: number) => [{ tag: 'invite:s1', data: { type: 'activity', at } }];
    const just = worker(['hidden'], named(now - 5000));
    await showInvitation(now);
    expect(just.shown).toEqual([]);
    const earlier = worker(['hidden'], named(now - 600_000));
    await showInvitation(now);
    expect(earlier.shown).toHaveLength(1);
  });
});
