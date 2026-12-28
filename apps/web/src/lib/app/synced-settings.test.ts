import {
  generateKey,
  MemoryStorage,
  SyncEngine,
  updateSettings,
  type Transport,
} from '@ensydo/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SyncedSettings } from './synced-settings.svelte';
import { allSaved } from '../saving';
import { DEFAULT_ACCENT } from '../appearance';
import { formats } from '../format.svelte';

const reportError = vi.hoisted(() => vi.fn());
vi.mock('../report', () => ({ reportError }));

const offline: Transport = {
  pull: async () => {
    throw new Error('offline');
  },
  push: async () => {
    throw new Error('offline');
  },
};

async function engine(storage = new MemoryStorage()) {
  return SyncEngine.create({
    storage,
    transport: offline,
    userId: '00000000-0000-4000-8000-000000000001',
    masterKey: await generateKey(),
  });
}

async function settingsFields(e: SyncEngine) {
  const rec = (await e.storage.all()).find((r) => r.payload?.type === 'settings');
  return rec?.payload?.type === 'settings' ? rec.payload.fields : null;
}

describe('synced preferences', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("start from the device's copy, before anything is unlocked", () => {
    store.set('ensydo:show-counts', 'false');
    const s = new SyncedSettings(
      () => null,
      () => {},
    );
    expect(s.showCounts.current).toBe(false);
    // Swipes default to right = Done, left = Select (U7GCY2G4).
    expect(s.swipeRight.current).toBe('complete');
    expect(s.swipeLeft.current).toBe('select');
  });

  it('carry a choice made while they were per device into the settings record, once', async () => {
    store.set('ensydo:notify-all', 'true');
    store.set('ensydo:swipe-left', '"none"');
    store.set('ensydo:show-counts', 'true'); // the default: nothing to carry
    const e = await engine();
    const s = new SyncedSettings(
      () => e,
      () => {},
    );
    s.load(null, true);
    await vi.waitFor(async () => expect((await settingsFields(e))?.notifyAll).toBe(true));
    const fields = await settingsFields(e);
    expect(fields?.swipeLeft).toBe('none');
    expect(fields?.showCounts).toBeUndefined();
  });

  it('keep a choice left on this device to itself until all of the account is here (AGvzrtMO)', async () => {
    store.set('ensydo:swipe-left', '"none"');
    store.set('ensydo:notify-all', 'true');
    const e = await engine();
    const s = new SyncedSettings(
      () => e,
      () => {},
    );
    // The first sync is under way: the account's record may be in it.
    s.load(null, false);
    await s.update({ showCounts: false });
    expect(await settingsFields(e)).toEqual({ showCounts: false });
    // It is, with another choice: that one shows. What it doesn't have carries over now.
    await updateSettings(e, { swipeLeft: 'complete' });
    s.load(await settingsFields(e), true);
    expect(s.swipeLeft.current).toBe('complete');
    await vi.waitFor(async () => expect((await settingsFields(e))?.notifyAll).toBe(true));
    expect((await settingsFields(e))?.swipeLeft).toBe('complete');
  });

  it('leave nothing to the next account at a logout, nor come back before somebody opens (VpYYdP0k)', async () => {
    const e = await engine();
    let current: SyncEngine | null = e;
    const s = new SyncedSettings(
      () => current,
      () => {},
    );
    s.openedBy({ id: 'a' });
    await s.update({ alwaysReports: true, swipeLeft: 'none', accent: 'red', weekStart: 'sun' });
    const record = await settingsFields(e);
    current = null;
    s.forget();
    // Its record is still on screen, and a tip counted late still says so.
    s.load(record, false);
    await s.update({ tipsSeen: { late: 'now' } });
    expect([...store]).toEqual([['ensydo:settings-of', '']]);

    const next = await engine();
    current = next;
    s.openedBy({ id: 'b' });
    s.load(null, true);
    expect(s.alwaysReports.current).toBe(false);
    expect(s.swipeLeft.current).toBe('select');
    expect(s.values.accent).toBe(DEFAULT_ACCENT);
    expect(formats.week).toBe('auto');
    // Theirs work from here on, and nothing of the other's went along.
    await s.update({ showCounts: false });
    expect(await settingsFields(next)).toEqual({ showCounts: false });
  });

  /** The settings at a start of the page where `me` opens */
  const opened = (me: { id: string }, engine: SyncEngine | null = null) => {
    const s = new SyncedSettings(
      () => engine,
      () => {},
    );
    s.openedBy(me);
    return s;
  };
  const YES = 'ensydo:always-reports';

  it('are not the next account’s when the last one’s session only ended (VpYYdP0k)', () => {
    opened({ id: 'a' }).alwaysReports.current = true;
    expect(opened({ id: 'a' }).alwaysReports.current).toBe(true);
    expect(opened({ id: 'b' }).alwaysReports.current).toBe(false);
    expect(store.has(YES)).toBe(false);
  });

  it('of a local profile go into an account only with Start syncing (VpYYdP0k)', () => {
    opened({ id: 'l' }).alwaysReports.current = true;
    // Its data moves into the account signed in to next (move.ts).
    store.set('ensydo:move', JSON.stringify({ me: { id: 'l' }, at: 1 }));
    expect(opened({ id: 'a' }).alwaysReports.current).toBe(true);
    // Somebody else's don't, whatever waits to move.
    expect(opened({ id: 'b' }).alwaysReports.current).toBe(false);
    // Logged out of, it keeps its data here: whoever signs in next is somebody else.
    store.delete('ensydo:move');
    opened({ id: 'l' }).alwaysReports.current = true;
    expect(opened({ id: 'c' }).alwaysReports.current).toBe(false);
    expect(store.has(YES)).toBe(false);
  });

  it('from before copies had an owner stay with the last one here (VpYYdP0k)', () => {
    const before = (kept: Record<string, string>) => {
      store.clear();
      store.set(YES, 'true');
      for (const [k, v] of Object.entries(kept)) store.set(k, v);
      return opened({ id: 'a' }).alwaysReports.current;
    };
    const user = (id: string) => JSON.stringify({ id, local: true });
    expect(before({ 'ensydo:me': user('a') })).toBe(true);
    expect(before({ 'ensydo:me': user('b') })).toBe(false);
    // Logged out: nobody knows whose they are.
    expect(before({ 'ensydo:account': '1' })).toBe(false);
    expect(before({ 'ensydo:local-left': user('b') })).toBe(false);
    // Start syncing under way during the update; a device nobody was logged in on.
    expect(before({ 'ensydo:move': JSON.stringify({ me: { id: 'b' }, at: 1 }) })).toBe(true);
    expect(before({})).toBe(true);
  });

  it('of a change still being stored at a logout don’t come back (VpYYdP0k)', async () => {
    const e = await engine();
    const s = opened({ id: 'a' }, e);
    const storing = s.update({ alwaysReports: true });
    // A record meanwhile: what's stored is read once the change is.
    s.load({ alwaysReports: false }, true);
    s.forget();
    await storing;
    expect(s.alwaysReports.current).toBe(false);
    expect(store.has(YES)).toBe(false);
  });

  it('keep to themselves in a tab still on the last account (VpYYdP0k)', async () => {
    const e = await engine();
    const old = opened({ id: 'a' }, e);
    opened({ id: 'b' }).swipeLeft.current = 'none';
    // The old tab's changes and records don't get into the next one's copies, nor theirs into it.
    await old.update({ alwaysReports: true });
    old.load({ alwaysReports: true, showCounts: false }, true);
    expect(old.swipeLeft.current).toBe('select');
    await allSaved();
    expect(await settingsFields(e)).toEqual({ alwaysReports: true });
    old.forget();
    const next = opened({ id: 'b' });
    expect(next.swipeLeft.current).toBe('none');
    expect(next.alwaysReports.current).toBe(false);
    expect(next.showCounts.current).toBe(true);
  });

  it('don’t stop the start when the storage is full (VpYYdP0k)', async () => {
    const s = new SyncedSettings(
      () => null,
      () => {},
    );
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    s.openedBy({ id: 'a' });
    await s.update({ showCounts: false });
    expect(s.showCounts.current).toBe(false);
    s.forget();
    expect(s.showCounts.current).toBe(true);
  });

  it('remind at the time by default, but keep an explicit None (93x0Zqy4)', () => {
    const s = new SyncedSettings(
      () => null,
      () => {},
    );
    expect(s.defaultReminder.current).toBe(0);
    s.load({}, true);
    expect(s.defaultReminder.current).toBe(0);
    s.load({ defaultReminder: null }, true);
    expect(s.defaultReminder.current).toBeNull();
    // A device's copy of that None holds before the record is read.
    const next = new SyncedSettings(
      () => null,
      () => {},
    );
    expect(next.defaultReminder.current).toBeNull();
  });

  it('carry no default reminder into the record for someone who never picked one', async () => {
    const e = await engine();
    const s = new SyncedSettings(
      () => e,
      () => {},
    );
    s.load(null, true);
    s.showCounts.current = false;
    await vi.waitFor(async () => expect((await settingsFields(e))?.showCounts).toBe(false));
    expect((await settingsFields(e))?.defaultReminder).toBeUndefined();
  });

  it('take what the record says over the copy, and keep the copy in step', () => {
    store.set('ensydo:show-counts', 'false');
    const s = new SyncedSettings(
      () => null,
      () => {},
    );
    s.load({ showCounts: true, showDone: true }, true);
    expect(s.showCounts.current).toBe(true);
    expect(store.get('ensydo:show-counts')).toBe('true');
    // A filter isn't synced (it is per device): the record's old field is left alone.
    expect(store.get('ensydo:show-done')).toBeUndefined();
  });

  it('save a change to the record and the copy', async () => {
    const e = await engine();
    const s = new SyncedSettings(
      () => e,
      () => {},
    );
    s.swipeRight.current = 'complete';
    expect(s.swipeRight.current).toBe('complete');
    expect(store.get('ensydo:swipe-right')).toBe('"complete"');
    await vi.waitFor(async () => expect((await settingsFields(e))?.swipeRight).toBe('complete'));
  });

  // DMQRVoyQ: a reload right after a change (the update's, a test's) cut its write off, and the
  // record's older choice came back; `storePending` and `saved` wait for what `saving` counts.
  it('count a change as a local write until the record has it', async () => {
    const e = await engine();
    const s = new SyncedSettings(
      () => e,
      () => {},
    );
    s.habitsHidden.current = ['mine', 'list:home'];
    await allSaved();
    expect((await settingsFields(e))?.habitsHidden).toEqual(['mine', 'list:home']);
  });

  // TbKy5mLC: a tip counted while the local database refused writes rejected with nobody
  // waiting, and the unexpected-error toast came up over the phone's + for 6 s.
  it('report a change the local database refuses, and keep it until the page goes', async () => {
    const e = await engine();
    const s = new SyncedSettings(
      () => e,
      () => {},
    );
    const refused = new DOMException('Refused', 'UnknownError');
    vi.spyOn(e.storage, 'modify').mockRejectedValue(refused);
    vi.spyOn(e.storage, 'setMeta').mockRejectedValue(refused);
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => void unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      s.tipsSeen.current = { 'add-drag': '2026-11-09' };
      s.setTagColors({ work: 'red' });
      await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(2));
      // (Node tells of unhandled rejections after the microtasks: give it a turn.)
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
    expect(unhandled).toEqual([]);
    expect(reportError).toHaveBeenCalledWith('settings not saved', refused);
    expect(s.tipsSeen.current).toEqual({ 'add-drag': '2026-11-09' });
  });

  it('sync what the calendar hides (lists, habits, deadlines), showing everything by default', async () => {
    const e = await engine();
    const s = new SyncedSettings(
      () => e,
      () => {},
    );
    expect(s.calendarHidden.current).toEqual([]);
    await s.update({ calendarHidden: ['list:abc', 'deadlines'] });
    expect((await settingsFields(e))?.calendarHidden).toEqual(['list:abc', 'deadlines']);
    // Changed on another device: stored, then read.
    await updateSettings(e, { calendarHidden: ['habit:x'] });
    s.load({ calendarHidden: ['habit:x'] }, true);
    await vi.waitFor(() => expect(s.calendarHidden.current).toEqual(['habit:x']));
  });

  // ruEDnnlU (calendar-view.spec JzEIUm07): the record as stored by an earlier change came back
  // while a later one was still being written, and put the earlier choice back on screen: a quick
  // second click (an area's switch right after Show all) then worked from it.
  it('keep a choice still being written when an older copy of the record comes back', async () => {
    const storage = new MemoryStorage();
    const e = await engine(storage);
    const s = new SyncedSettings(
      () => e,
      () => {},
    );
    s.load({}, true);
    s.calendarHidden.current = ['list:garden', 'list:q4', 'deadlines'];
    const second = s.update({ calendarHidden: [] });
    // The first change's record, read before the second is stored
    s.load({ calendarHidden: ['list:garden', 'list:q4', 'deadlines'] }, true);
    expect(s.calendarHidden.current).toEqual([]);
    // A record that came meanwhile counts once it's written, as stored by then (with another
    // device's change merged in, say), not as it came…
    s.load({ calendarHidden: ['habit:old'] }, true);
    expect(s.calendarHidden.current).toEqual([]);
    // (In the storage the engine reads, as the kernel reads it there, not through its JS object.)
    const read = storage.get.bind(storage);
    vi.spyOn(storage, 'get').mockImplementation(async (id) => {
      const r = await read(id);
      return r?.payload?.type === 'settings'
        ? { ...r, payload: { ...r.payload, fields: { calendarHidden: ['habit:x'] } } }
        : r;
    });
    await second;
    // (The two writes finish in either order: the last one done reads the record.)
    await vi.waitFor(() => expect(s.calendarHidden.current).toEqual(['habit:x']));
    vi.restoreAllMocks();
    // …and every record after that.
    await updateSettings(e, { calendarHidden: ['habit:y'] });
    s.load({ calendarHidden: ['habit:y'] }, true);
    await vi.waitFor(() => expect(s.calendarHidden.current).toEqual(['habit:y']));
  });

  // 3kophPod (habits-sidebar.spec): a record that came while a later change was written was the
  // earlier change's, read before the later one was stored. Taken as it came once that was done,
  // it put the earlier choice back (Teeth's routines hidden again), and the next switch worked from it.
  it("don't put an earlier change back once a later one is stored", async () => {
    const e = await engine();
    const s = new SyncedSettings(
      () => e,
      () => {},
    );
    s.load({}, true);
    await s.update({ habitsHidden: ['category:teeth'] });
    const second = s.update({ habitsHidden: [] });
    // The first change's record, read before the second is stored
    s.load({ habitsHidden: ['category:teeth'] }, true);
    await second;
    expect(s.habitsHidden.current).toEqual([]);
    expect((await settingsFields(e))?.habitsHidden).toEqual([]);
  });

  // xDzlhfj8 (calendar-view.spec, "Show all, an area's switch"): the earlier change's record can
  // also come after the later one is stored: read before it, held (a motion, a busy page), shown
  // after it. Nothing was being written any more, so it put the earlier choice back.
  it('keep a stored choice when a record read before it comes late', async () => {
    const e = await engine();
    const s = new SyncedSettings(
      () => e,
      () => {},
    );
    s.load({}, true);
    await s.update({ calendarHidden: ['list:q4'], accent: 'red', timeFormat: '24' });
    await s.update({ calendarHidden: [], accent: 'green', timeFormat: '12' });
    s.load({ calendarHidden: ['list:q4'], accent: 'red', timeFormat: '24' }, true);
    expect(s.calendarHidden.current).toEqual([]);
    expect(s.values.accent).toBe('green');
    expect(formats.time).toBe('12');
    // Nor once the stored record was looked at.
    await new Promise((r) => setTimeout(r, 20));
    expect(s.calendarHidden.current).toEqual([]);
    expect(s.values.accent).toBe('green');
    expect(formats.time).toBe('12');
  });

  // I6pQ6eQD: these were taken from every record as it came, past the guard, so a tag colour
  // picked while an earlier record came back was gone with the next pick.
  it('keep tag colours, the accent and formats still being written, too', async () => {
    const e = await engine();
    const s = new SyncedSettings(
      () => e,
      () => {},
    );
    s.load({}, true);
    await s.update({ tagColors: { a: 'red' }, accent: 'blue', weekStart: 'mon' });
    const later = s.update({ tagColors: { a: 'red', b: 'blue' }, accent: null, weekStart: 'sun' });
    // The first change's record, read before the second is stored
    s.load({ tagColors: { a: 'red' }, accent: 'blue', weekStart: 'mon' }, true);
    expect(s.values.accent).toBeNull();
    expect(formats.week).toBe('sun');
    s.setTagColor('c', 'green');
    await later;
    await allSaved();
    const all = { a: 'red', b: 'blue', c: 'green' };
    expect(s.values.tagColors).toEqual(all);
    expect((await settingsFields(e))?.tagColors).toEqual(all);
    // None picked any more (a record without them): the defaults.
    const rec = (await e.storage.all()).find((r) => r.payload?.type === 'settings')!;
    await e.storage.modify([rec.id], (r) =>
      r?.payload?.type === 'settings' ? { ...r, payload: { ...r.payload, fields: {} } } : r,
    );
    s.load({}, true);
    await vi.waitFor(() =>
      expect(s.values).toMatchObject({ tagColors: {}, accent: DEFAULT_ACCENT }),
    );
    expect(formats.week).toBe('auto');
  });
});
