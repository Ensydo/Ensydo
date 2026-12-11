import 'fake-indexeddb/auto';
import { flushSync } from 'svelte';
import { expect, it, vi } from 'vitest';
import type { Calendar } from '#lib/tasks.js';

// Svelte's client build (vitest project `client`): Calendars' effect runs as in the app.

const t = vi.hoisted(() => ({ db: null as unknown, fetched: 0 }));
vi.mock('#lib/api.js', () => ({
  NetworkError: class extends Error {},
  fetchCalendar: async () => {
    t.fetched++;
    return { error: 'timeout', upstreamStatus: null };
  },
}));
vi.mock('#lib/app.svelte.js', () => ({
  app: {
    get db() {
      return t.db;
    },
  },
}));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { undoable: () => {} } }));
vi.mock('#lib/report.js', () => ({ reportError: () => {} }));
vi.stubGlobal('navigator', { onLine: true });
vi.stubGlobal('document', {
  documentElement: {},
  visibilityState: 'visible',
  addEventListener: () => {},
  removeEventListener: () => {},
});
const { EnsydoDb } = await import('#lib/storage.js');
const { Calendars } = await import('./calendars.svelte.js');
type Workspace = import('./workspace.svelte.js').Workspace;

const DAY = '2026-10-29';
const LINK = 'https://cal.example/home.ics';
const body = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:a',
  'SUMMARY:Lunch',
  'DTSTART:20261029T120000',
  'DTEND:20261029T130000',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

it('reads the cached calendars again only when they change, not on every edit or sync', async () => {
  const db = new EnsydoDb('calendars-client');
  t.db = db;
  await db.calendars.put({
    id: 'home',
    url: LINK,
    body,
    etag: '"v1"',
    fetchedAt: Date.now(),
    error: null,
  });
  // Every cached file, bodies and all (up to MBs each), out of IndexedDB.
  const reads = vi.spyOn(db.calendars, 'toArray');
  const home = {
    id: 'home',
    name: 'Home',
    color: 'blue',
    source: { kind: 'ics', url: LINK },
    hidden: false,
    inToday: true,
    viaServer: true,
    order: 'a0',
  } as Calendar;
  // The data's view: a new one on every edit and sync, its calendars kept while unchanged.
  const calendars = [home];
  let view = $state.raw({ calendars });
  const ws = {
    data: {
      get view() {
        return view;
      },
      loaded: true,
    },
    nav: { today: DAY },
  };
  const cals = new Calendars(ws as unknown as Workspace);
  const stop = $effect.root(() => cals.init());
  flushSync();
  await vi.waitFor(() => expect(cals.occurrences.get('home')).toHaveLength(1));
  expect(reads).toHaveBeenCalledTimes(1);

  for (let i = 0; i < 5; i++) {
    view = { calendars };
    flushSync();
  }
  await new Promise((r) => setTimeout(r, 10));
  expect(reads).toHaveBeenCalledTimes(1);

  // A calendar changed (renamed, hidden, one added): read again.
  view = { calendars: [{ ...home, name: 'Family' }] };
  flushSync();
  await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
  // (Fetched recently: nothing was due.)
  expect(t.fetched).toBe(0);
  stop();
});
