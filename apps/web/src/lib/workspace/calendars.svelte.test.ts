import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Calendar } from '#lib/tasks.js';

/** The server's calendar fetch: answers in order, one per call */
const t = vi.hoisted(() => ({
  answers: [] as unknown[],
  asked: [] as { url: string; cached: object; how: 'server' | 'direct' }[],
  db: null as unknown,
  /** This app fetches calendars itself (the Android and desktop apps) */
  direct: false,
  meta: new Map<string, string>(),
  changed: [] as unknown[],
}));
async function answer(url: string, cached: object, how: 'server' | 'direct') {
  t.asked.push({ url, cached, how });
  const a = t.answers.shift();
  if (a === 'offline') throw new (await import('#lib/api.js')).NetworkError('offline');
  if (a instanceof Error) throw a;
  return a;
}
vi.mock('#lib/calendar-direct.js', () => ({
  get fetchesDirectly() {
    return t.direct;
  },
  fetchDirect: (url: string, cached: object = {}) => answer(url, cached, 'direct'),
}));
vi.mock('#lib/api.js', () => {
  class NetworkError extends Error {}
  return {
    NetworkError,
    fetchCalendar: (url: string, cached: object = {}) => answer(url, cached, 'server'),
  };
});
vi.mock('#lib/app.svelte.js', () => ({
  app: {
    get db() {
      return t.db;
    },
    local: false,
    storage: {
      getMeta: async (key: string) => t.meta.get(key),
      setMeta: async (key: string, value: string) => void t.meta.set(key, value),
    },
    eventRemindersChanged: (events: unknown) => t.changed.push(events),
  },
}));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { undoable: () => {} } }));
vi.mock('#lib/report.js', () => ({ reportError: () => {} }));
vi.stubGlobal('navigator', { onLine: true });
// This device's "checked, unchanged" times (localStorage in the app)
const stored = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
});
const { EnsydoDb } = await import('#lib/storage.js');
const { sealed } = await import('#lib/sealed-store.js');
const { Calendars, loadable, refreshAfter, retryAfter, startMs, tryCalendar } =
  await import('./calendars.svelte.js');
type Workspace = import('./workspace.svelte.js').Workspace;

const DAY = '2026-10-29';
const ics = (...events: string[]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Holidays',
    ...events.flatMap((e) => e.split('\n')),
    'END:VCALENDAR',
  ].join('\r\n');
const event = (uid: string, title: string, start: string, end: string, extra = '') =>
  `BEGIN:VEVENT\nUID:${uid}\nSUMMARY:${title}\nDTSTART${start}\nDTEND${end}${extra ? `\n${extra}` : ''}\nEND:VEVENT`;
const body = ics(
  event('a', 'Lunch', ':20261029T120000', ':20261029T130000'),
  event('b', 'Trip', ';VALUE=DATE:20261028', ';VALUE=DATE:20261031'),
  event('c', 'Cancelled', ':20261029T090000', ':20261029T100000', 'STATUS:CANCELLED'),
  event('d', 'Breakfast', ':20261029T080000', ':20261029T083000'),
  event('e', 'Later', ':20261105T080000', ':20261105T090000'),
);
const ok = (b = body, etag = '"v1"') => ({ status: 200, body: b, etag, lastModified: null });

const calendar = (id: string, extra: Partial<Calendar> = {}) =>
  ({
    id,
    name: id,
    color: 'blue',
    source: { kind: 'ics', url: `https://cal.example/${id}.ics` },
    hidden: false,
    inToday: true,
    viaServer: true,
    order: 'a0',
    ...extra,
  }) as Calendar;

let n = 0;
function setUp(calendars: Calendar[], db = new EnsydoDb(`calendars-${n++}`)) {
  t.db = db;
  const ws = { data: { view: { calendars } }, nav: { today: DAY } };
  return new Calendars(ws as unknown as Workspace);
}

beforeEach(() => {
  t.answers = [];
  t.asked = [];
  t.direct = false;
  t.meta.clear();
  t.changed = [];
  stored.clear();
  vi.restoreAllMocks();
  base = Date.now();
});
/** The test's start: refreshLater's hours count from it */
let base = 0;

const HOUR = 3_600_000;
type Refresh = { refresh(c: Calendar[], day: string): Promise<void> };
/** The app's own round (every minute and on coming back), `hours` after the test's start */
async function refreshLater(cals: InstanceType<typeof Calendars>, list: Calendar[], hours: number) {
  const now = base + hours * HOUR;
  vi.spyOn(Date, 'now').mockReturnValue(now);
  await (cals as unknown as Refresh).refresh(list, DAY);
}

describe('Calendars', () => {
  it('fetches a calendar, keeps it on this device and lists its events by day', async () => {
    const home = calendar('home');
    const cals = setUp([home]);
    t.answers.push(ok());
    await cals.reload(home);
    expect(cals.states.get('home')).toMatchObject({
      error: null,
      loading: false,
      name: 'Holidays',
    });
    expect(await sealed(t.db as InstanceType<typeof EnsydoDb>).calendars.get('home')).toMatchObject(
      {
        etag: '"v1"',
        error: null,
      },
    );
    const day = cals.between(DAY, '2026-10-30');
    // All-day first (local midnight of its first day), then by start; cancelled ones left out.
    expect(day.map((e) => e.title)).toEqual(['Trip', 'Breakfast', 'Lunch']);
    expect(day[0]!.calendar).toBe(home);
    expect(cals.between('2026-11-01', '2026-11-30').map((e) => e.title)).toEqual(['Later']);
    expect(cals.between(DAY, '2026-10-30', () => false)).toEqual([]);
  });

  it('asks again with what it has when due, and keeps it when the calendar didn’t change', async () => {
    const home = calendar('home');
    const cals = setUp([home]);
    t.answers.push(ok(), { status: 304, body: '', etag: '"v1"', lastModified: null });
    await cals.reload(home);
    const db = t.db as InstanceType<typeof EnsydoDb>;
    const puts = vi.spyOn(db.calendars, 'put');
    await refreshLater(cals, [home], 3);
    expect(t.asked[1]!.cached).toEqual({ etag: '"v1"', lastModified: null });
    expect(cals.between(DAY, '2026-10-30')).toHaveLength(3);
    // Not stored again (the whole sealed file would be), only the time is kept
    expect(puts).not.toHaveBeenCalled();
    expect(cals.states.get('home')?.fetchedAt).toBe(Date.now());
  });

  it('a forced refresh fetches the whole file again (T4DvURTL)', async () => {
    const home = calendar('home');
    const cals = setUp([home]);
    t.answers.push(ok(), ok());
    await cals.reload(home);
    await cals.reloadAll();
    expect(t.asked.map((a) => a.cached)).toEqual([{}, {}]);
  });

  it('an unchanged file without a 304 isn’t stored again; Google’s DTSTAMPs don’t count', async () => {
    const home = calendar('home');
    const cals = setUp([home]);
    const stamped = (at: string) =>
      body.replaceAll('BEGIN:VEVENT', `BEGIN:VEVENT\r\nDTSTAMP:${at}`);
    // Google: no ETag, and every event stamped with the time of the request
    const google = (b: string) => ({ status: 200, body: b, lastModified: null });
    t.answers.push(google(stamped('20261029T100000Z')));
    await cals.reload(home);
    const db = t.db as InstanceType<typeof EnsydoDb>;
    const puts = vi.spyOn(db.calendars, 'put');
    t.answers.push(google(stamped('20261029T120000Z')));
    await refreshLater(cals, [home], 3);
    expect(t.asked).toHaveLength(2);
    expect(puts).not.toHaveBeenCalled();
    // The time counts after a restart too: not due again an hour later
    const again = setUp([home], db);
    await refreshLater(again, [home], 3.9);
    expect(t.asked).toHaveLength(2);
    // A real change is stored
    t.answers.push(google(stamped('20261029T150000Z').replace('Lunch', 'Brunch')));
    await refreshLater(again, [home], 6);
    expect(puts).toHaveBeenCalledOnce();
    expect(again.between(DAY, '2026-10-30').map((e) => e.title)).toContain('Brunch');
  });

  it('fetches a calendar again after 1 to 2 hours, not every few minutes (T4DvURTL)', async () => {
    const home = calendar('home');
    const cals = setUp([home]);
    t.answers.push(ok());
    await (cals as unknown as Refresh).refresh([home], DAY);
    await refreshLater(cals, [home], 0.9);
    expect(t.asked).toHaveLength(1);
    t.answers.push(ok());
    await refreshLater(cals, [home], 2.1);
    expect(t.asked).toHaveLength(2);
    // Jitter: between 1 and 2 hours, not the same for every check
    const waits = Array.from({ length: 50 }, (_, i) => refreshAfter('home', i * 1000));
    expect(Math.min(...waits)).toBeGreaterThanOrEqual(HOUR);
    expect(Math.max(...waits)).toBeLessThan(2 * HOUR);
    expect(new Set(waits).size).toBeGreaterThan(10);
  });

  it('backs off for hours when the host refuses (429, 403)', async () => {
    expect(retryAfter('upstream:429')).toBe(6 * HOUR);
    expect(retryAfter('upstream:403')).toBe(6 * HOUR);
    expect(retryAfter('timeout')).toBe(HOUR / 4);
    const home = calendar('home');
    const cals = setUp([home]);
    t.answers.push({ error: 'upstream', upstreamStatus: 429 });
    await (cals as unknown as Refresh).refresh([home], DAY);
    await refreshLater(cals, [home], 2);
    expect(t.asked).toHaveLength(1);
    t.answers.push(ok());
    await refreshLater(cals, [home], 6.1);
    expect(t.asked).toHaveLength(2);
  });

  it('a browser loads only the calendars the user agreed to send through the server (T4DvURTL)', async () => {
    const app = calendar('app', { viaServer: false });
    const agreed = calendar('agreed', { viaServer: true });
    const cals = setUp([app, agreed]);
    t.answers.push(ok());
    await (cals as unknown as Refresh).refresh([app, agreed], DAY);
    expect(t.asked).toEqual([{ url: agreed.source.url, cached: {}, how: 'server' }]);
    expect(loadable(app, false)).toBe(false);
    expect(loadable(app, true)).toBe(true);
  });

  it('nothing fetches a calendar not agreed to in a browser, Refresh and a new link neither', async () => {
    const app = calendar('app', { viaServer: false });
    const cals = setUp([app]);
    await cals.reload(app);
    await cals.reloadAll();
    expect(t.asked).toEqual([]);
  });

  it('a tab’s “unchanged” counts for the other tabs: they don’t fetch it again', async () => {
    const home = calendar('home');
    const db = new EnsydoDb(`calendars-${n++}`);
    const one = setUp([home], db);
    const two = setUp([home], db);
    t.answers.push(ok());
    await one.reload(home);
    t.answers.push({ status: 304, body: '', etag: '"v1"', lastModified: null });
    await refreshLater(one, [home], 3);
    await refreshLater(two, [home], 3.1);
    expect(t.asked).toHaveLength(2);
    expect(two.states.get('home')?.fetchedAt).toBe(base + 3 * HOUR);
  });

  it('the minute’s tick doesn’t read the cached files before something is due', async () => {
    const home = calendar('home');
    const cals = setUp([home]);
    t.answers.push(ok());
    await (cals as unknown as Refresh).refresh([home], DAY);
    const db = t.db as InstanceType<typeof EnsydoDb>;
    const reads = vi.spyOn(db.calendars, 'toArray');
    type Tick = { refresh(c: Calendar[], day: string, tick: boolean): Promise<void> };
    vi.spyOn(Date, 'now').mockReturnValue(base + 0.2 * HOUR);
    await (cals as unknown as Tick).refresh([home], DAY, true);
    expect(reads).not.toHaveBeenCalled();
    t.answers.push(ok());
    vi.spyOn(Date, 'now').mockReturnValue(base + 2.1 * HOUR);
    await (cals as unknown as Tick).refresh([home], DAY, true);
    expect(reads).toHaveBeenCalledOnce();
    expect(t.asked).toHaveLength(2);
  });

  it('the apps fetch every calendar themselves, never through the server (T4DvURTL)', async () => {
    t.direct = true;
    const app = calendar('app', { viaServer: false });
    const cals = setUp([app]);
    // A failure isn't tried again through the server
    t.answers.push({ error: 'unreachable', upstreamStatus: null });
    await (cals as unknown as Refresh).refresh([app], DAY);
    expect(t.asked).toEqual([{ url: app.source.url, cached: {}, how: 'direct' }]);
    expect(cals.states.get('app')?.error).toBe('unreachable');
  });

  it('a browser that doesn’t load a notifying calendar sends no event reminders (T4DvURTL)', async () => {
    // The server's event reminders are replaced by each upload: the app's, with that calendar's
    // events, must stay.
    const app = calendar('app', { viaServer: false, notify: '10' });
    const agreed = calendar('agreed', { viaServer: true, notify: '10' });
    const cals = setUp([app, agreed]);
    t.answers.push(ok());
    await cals.reload(agreed);
    expect(t.meta.get('eventReminders')).toBe('');
    expect(t.changed).toEqual([[]]);
    // Agreed to: its own again
    t.answers.push(ok());
    const both = setUp(
      [{ ...app, viaServer: true }, agreed],
      t.db as InstanceType<typeof EnsydoDb>,
    );
    await both.reload(agreed);
    expect(t.meta.get('eventReminders')).not.toBe('');
  });

  it('says why a fetch failed, keeping the events it had', async () => {
    const home = calendar('home');
    const cals = setUp([home]);
    t.answers.push(ok(), { error: 'upstream', upstreamStatus: 503 });
    await cals.reload(home);
    await cals.reload(home);
    expect(cals.states.get('home')?.error).toBe('upstream:503');
    expect(cals.between(DAY, '2026-10-30')).toHaveLength(3);
    t.answers.push({ error: 'timeout', upstreamStatus: null });
    await cals.reload(home);
    expect(cals.states.get('home')?.error).toBe('timeout');
  });

  it('says when a link doesn’t give a calendar', async () => {
    const home = calendar('home');
    const cals = setUp([home]);
    t.answers.push(ok('<html>not a calendar</html>'));
    await cals.reload(home);
    expect(cals.states.get('home')?.error).toBe('not_calendar');
    expect(cals.between(DAY, '2026-10-30')).toEqual([]);
  });

  it('offline: shows what’s cached and tries again later', async () => {
    const home = calendar('home');
    const cals = setUp([home]);
    t.answers.push(ok(), 'offline', new Error('bug'));
    await cals.reload(home);
    await cals.reload(home);
    expect(cals.states.get('home')).toMatchObject({ error: null, loading: false });
    await cals.reload(home);
    expect(cals.states.get('home')?.loading).toBe(false);
    // The next start, still offline: the events come from this device's copy.
    const again = setUp([home], t.db as InstanceType<typeof EnsydoDb>);
    t.answers.push('offline');
    await again.reload(home);
    expect(again.between(DAY, '2026-10-30')).toHaveLength(3);
  });

  it('tabs starting together fetch a due calendar once, not once each (C1nOEEAz)', async () => {
    // Web Locks as the browser has them: one holder per name, the others wait their turn (the
    // writes' shared ones don't).
    const held = new Map<string, Promise<unknown>>();
    const locks = {
      request: (name: string, ...args: unknown[]) => {
        const fn = args.at(-1) as () => Promise<unknown>;
        if ((args[0] as LockOptions).mode === 'shared') return fn();
        const run = (held.get(name) ?? Promise.resolve()).then(fn);
        held.set(
          name,
          run.catch(() => {}),
        );
        return run;
      },
    };
    vi.stubGlobal('navigator', { onLine: true, locks });
    try {
      const home = calendar('home');
      const work = calendar('work');
      const db = new EnsydoDb(`calendars-${n++}`);
      // 6 tabs of one browser (one database), as after an update reloaded them all.
      const tabs = Array.from({ length: 6 }, () => setUp([home, work], db));
      for (let i = 0; i < 12; i++) t.answers.push(ok());
      type Refresh = { refresh(c: Calendar[], day: string): Promise<void> };
      await Promise.all(tabs.map((c) => (c as unknown as Refresh).refresh([home, work], DAY)));
      expect(t.asked.map((a) => a.url).sort()).toEqual([home.source.url, work.source.url]);
      for (const c of tabs) {
        expect(c.between(DAY, '2026-10-30')).toHaveLength(6);
        expect(c.states.get('home')).toMatchObject({ error: null, loading: false });
      }
    } finally {
      vi.stubGlobal('navigator', { onLine: true });
    }
  });

  it('keys the same event in two calendars apart (VavkN6mq: Today crashed on the repeated key)', async () => {
    // An invite in a work and a private calendar, or one feed added twice: same UID in both.
    const work = calendar('work');
    const home = calendar('home');
    const cals = setUp([work, home]);
    t.answers.push(ok(), ok());
    await cals.reload(work);
    await cals.reload(home);
    const day = cals.between(DAY, '2026-10-30');
    expect(day.map((e) => `${e.calendar.id} ${e.title}`).sort()).toEqual([
      'home Breakfast',
      'home Lunch',
      'home Trip',
      'work Breakfast',
      'work Lunch',
      'work Trip',
    ]);
    expect(new Set(day.map((e) => e.key)).size).toBe(day.length);
  });

  it('leaves out hidden calendars', async () => {
    const hidden = calendar('hidden', { hidden: true });
    const cals = setUp([hidden]);
    t.answers.push(ok());
    await cals.reload(hidden);
    expect(cals.between(DAY, '2026-10-30')).toEqual([]);
  });

  it('starts an event at its time, an all-day one at local midnight', () => {
    expect(startMs({ allDay: true, start: DAY } as never)).toBe(new Date(2026, 9, 29).getTime());
    expect(startMs({ allDay: false, start: 42 } as never)).toBe(42);
  });
});

describe('an event as a task', () => {
  it('goes to the Inbox with its title, date, time, length and where', async () => {
    const { createList, generateKey, MemoryStorage, project, SyncEngine } =
      await import('@ensydo/kernel');
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: {
        pull: () => Promise.reject(new TypeError('offline')),
        push: () => Promise.reject(new TypeError('offline')),
      },
      userId: '00000000-0000-4000-8000-000000000001',
      masterKey: await generateKey(),
    });
    const inbox = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
    const data = {
      view: { calendars: [], inbox: null as unknown },
      engine: () => engine,
      edit: <T>(fn: () => Promise<T>) => fn(),
    };
    const cals = new Calendars({ data, nav: { today: DAY } } as unknown as Workspace);
    const tasks = async () => [...project(await engine.storage.all()).tasks.values()];
    // No Inbox yet: nothing.
    const lunch = {
      allDay: false,
      title: 'Lunch',
      start: new Date(2026, 9, 29, 12, 30).getTime(),
      end: new Date(2026, 9, 29, 13, 15).getTime(),
      location: 'Canteen',
      url: 'https://meet.example/x',
      calendar: calendar('home'),
    } as never;
    await cals.makeTask(lunch);
    expect(await tasks()).toEqual([]);

    data.view.inbox = project(await engine.storage.all()).inbox;
    await cals.makeTask(lunch);
    await cals.makeTask({
      allDay: true,
      title: '',
      start: '2026-10-30',
      end: '2026-10-31',
      location: null,
      url: null,
      calendar: calendar('home'),
    } as never);
    const [a, b] = (await tasks()).sort((x, y) => (x.title < y.title ? 1 : -1));
    expect(a).toMatchObject({
      listId: inbox,
      title: 'Untitled',
      start: { date: '2026-10-30', time: null },
      duration: null,
    });
    expect(b).toMatchObject({
      title: 'Lunch',
      body: 'Canteen\n\nhttps://meet.example/x',
      start: { date: DAY, time: '12:30' },
      duration: 45,
    });
  });
});

describe('tryCalendar', () => {
  it('checks a link before it’s added', async () => {
    t.answers.push(ok());
    expect(await tryCalendar('https://cal.example/a.ics')).toMatchObject({
      ok: true,
      name: 'Holidays',
    });
    t.answers.push({ error: 'blocked', upstreamStatus: null });
    expect(await tryCalendar('https://cal.example/a.ics')).toEqual({ ok: false, error: 'blocked' });
    t.answers.push(ok('nope'));
    expect(await tryCalendar('https://cal.example/a.ics')).toEqual({
      ok: false,
      error: 'not_calendar',
    });
    t.answers.push('offline');
    expect(await tryCalendar('https://cal.example/a.ics')).toEqual({ ok: false, error: 'offline' });
    t.answers.push(new Error('bug'));
    await expect(tryCalendar('https://cal.example/a.ics')).rejects.toThrow('bug');
  });
});
