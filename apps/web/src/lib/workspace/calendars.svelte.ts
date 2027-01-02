/* eslint-disable svelte/prefer-svelte-reactivity -- the maps are replaced as a whole in $state.raw, dates are arithmetic */
import {
  calendarContentHash,
  createItem,
  eventNotifyOf,
  eventReminders,
  META_EVENT_REMINDERS,
  orderAtEnd,
  purgeItems,
  REMINDER_HORIZON_DAYS,
} from '@ensydo/kernel';
import type { CalendarOccurrence } from '@ensydo/kernel/calendar';
import { feedback } from '#lib/feedback.svelte.js';
import { app } from '#lib/app.svelte.js';
import { parseInWorker } from '#lib/calendar-worker.js';
import { fetchCalendar, NetworkError, type CalendarFetch } from '#lib/api.js';
import { fetchDirect, fetchesDirectly } from '#lib/calendar-direct.js';
import { addDays, localDate } from '#lib/dates.js';
import { m } from '#lib/i18n.js';
import { reportError } from '#lib/report.js';
import type { CachedCalendar } from '#lib/storage.js';
import type { Calendar } from '#lib/tasks.js';
import type { Workspace } from './workspace.svelte.js';
import { sealed } from '../sealed-store';
import { coversDay, eventDay, startMs, withCalendar } from '../calendars';

/** A failed fetch as one code: the host's status goes with `upstream` ("upstream:404"). */
const errorCode = (res: { error: string; upstreamStatus: number | null }) =>
  res.error === 'upstream' && res.upstreamStatus ? `upstream:${res.upstreamStatus}` : res.error;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * How often a shown calendar is fetched again while the app is open: every 1 to 2 hours, a
 * different time each round, so a user's calendars (and on the server path, every user's) don't
 * all go at once (T4DvURTL). Google refreshes subscriptions every 12–24 h, Outlook.com every 3–4,
 * Proton every 4–16: more often only risks the host's 429s.
 */
export const REFRESH_MS = HOUR;
/** The jitter on top, up to */
const JITTER_MS = HOUR;
/** After a failure */
const RETRY_MS = 15 * 60 * 1000;
/** After the host refused (429, 403): it may be rate limiting us */
const BACKOFF_MS = 6 * HOUR;

/** How long after `at` a calendar is due again: 1–2 h, the same for the same check */
export function refreshAfter(id: string, at: number): number {
  let h = 2166136261;
  for (const ch of `${id}:${at}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return REFRESH_MS + ((h >>> 0) % 1000) * (JITTER_MS / 1000);
}

/** How long after a failure (its code) a calendar is tried again */
export function retryAfter(error: string): number {
  return error === 'upstream:429' || error === 'upstream:403' ? BACKOFF_MS : RETRY_MS;
}

/**
 * Whether this app loads the calendar: the apps fetch every calendar themselves; a browser only
 * those the user agreed to load through the server (T4DvURTL).
 */
export const loadable = (c: Pick<Calendar, 'viaServer'>, direct = fetchesDirectly) =>
  direct || c.viaServer;

/** A calendar fetched by this app itself, or through the server (only `loadable` ones) */
function fetchFeed(url: string, cached: { etag?: string; lastModified?: string } = {}) {
  return fetchesDirectly ? fetchDirect(url, cached) : fetchCalendar(url, cached);
}

/**
 * When each calendar was last found unchanged (by its link), on this device: a file that hasn't
 * changed isn't stored again (the whole sealed row would be), but the time counts for the next
 * fetch, across restarts and tabs.
 */
const CHECKED_KEY = 'ensydo:calendar-checked';
type Checked = Record<string, { url: string; at: number }>;

function readChecked(): Checked {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(CHECKED_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Checked) : {};
  } catch {
    return {};
  }
}

function writeChecked(update: (all: Checked) => void) {
  try {
    const all = readChecked();
    update(all);
    globalThis.localStorage?.setItem(CHECKED_KEY, JSON.stringify(all));
  } catch {
    // Storage full or off: the next fetch comes sooner, nothing else.
  }
}

/** When the kept copy was last fetched or found unchanged (ms), or 0 */
export function lastChecked(entry: CachedCalendar | undefined, checked = readChecked()): number {
  if (!entry) return 0;
  const seen = checked[entry.id];
  return Math.max(entry.fetchedAt, seen?.url === entry.url ? seen.at : 0);
}
/** Occurrences are kept from this many days back to this many ahead */
const PAST_DAYS = 30;
const FUTURE_DAYS = 400;

/** An event as the views show it: an occurrence with its calendar (`withCalendar`: its key is
 * unique across calendars) */
export interface CalendarEvent extends CalendarOccurrence {
  calendar: Calendar;
}

/** How many events some days have */
export const eventCount = (days: ScheduleDay[]) =>
  days.reduce((n, d) => n + d.chips.length + d.rows.length, 0);

/** A day of the Schedule: its events, those over the whole day (`chips`) apart from the timed */
export interface ScheduleDay {
  day: string;
  chips: CalendarEvent[];
  rows: CalendarEvent[];
}

export interface CalendarState {
  /** When it was last fetched or checked (ms), or null if never */
  fetchedAt: number | null;
  error: string | null;
  /** Fetching now */
  loading: boolean;
  /** The calendar's own name (X-WR-CALNAME), for new calendars */
  name: string | null;
}

/**
 * External calendars' events: fetched by the app itself (Android, desktop) or through the server
 * in a browser, for the calendars the user agreed to (it can't keep or read them; see
 * docs/architecture/calendars.md), cached on this device, and parsed into occurrences. Hidden
 * calendars aren't fetched.
 */
export class Calendars {
  /** Occurrences by calendar ID */
  occurrences = $state.raw(new Map<string, CalendarOccurrence[]>());
  states = $state.raw(new Map<string, CalendarState>());
  /** The event whose details show in the sheet (phones; desktop uses popovers) */
  sheet = $state<{ event: CalendarEvent; day: string } | null>(null);
  /**
   * Desktop: an event search opened (zwPKuwNj). The calendar goes to its day (CalendarPage) and the
   * event's popover opens there (EventButton), which clears this.
   */
  reveal = $state<{ key: string; calendarId: string; day: string } | null>(null);
  #parsedFor = new Map<string, { body: string; day: string }>();
  #running = new Set<string>();

  constructor(private readonly w: Workspace) {}

  init() {
    // The calendars alone, not the whole view: that's new on every edit and sync, its calendars
    // only when one of them changed, and each run reads every cached feed out of IndexedDB.
    const shown = $derived(this.w.data.view.calendars);
    // Fetch what's due whenever the calendars change, every few minutes, and when the app
    // comes back to the foreground.
    $effect(() => {
      const db = app.db;
      const calendars = shown;
      const day = this.w.nav.today;
      if (!db || !this.w.data.loaded) return;
      void this.refresh(calendars, day);
      const tick = () => {
        if (document.visibilityState === 'visible') void this.refresh(calendars, day, true);
      };
      const timer = setInterval(tick, 60_000);
      document.addEventListener('visibilitychange', tick);
      return () => {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', tick);
      };
    });
  }

  /** The shown calendars' events overlapping these local days (end exclusive), by start. */
  between(from: string, to: string, filter: (c: Calendar) => boolean = () => true) {
    const start = new Date(`${from}T00:00`).getTime();
    const end = new Date(`${to}T00:00`).getTime();
    const out: CalendarEvent[] = [];
    for (const calendar of this.w.data.view.calendars) {
      if (calendar.hidden || !filter(calendar)) continue;
      for (const o of this.occurrences.get(calendar.id) ?? []) {
        if (o.status === 'cancelled') continue;
        const overlaps = o.allDay
          ? (o.start as string) < to && (o.end as string) > from
          : (o.start as number) < end &&
            ((o.end as number) > start || (o.start as number) >= start);
        if (overlaps) out.push(withCalendar(o, calendar));
      }
    }
    return out.sort((a, b) => startMs(a) - startMs(b) || a.title.localeCompare(b.title));
  }

  /**
   * What Today and Upcoming show of the calendars (`inToday`) over `days` days from `from`, by
   * day, the days without events left out.
   */
  schedule(from: string, days: number): ScheduleDay[] {
    const out: ScheduleDay[] = [];
    for (let i = 0; i < days; i++) {
      const day = addDays(from, i);
      const events = this.between(day, addDays(day, 1), (c) => c.inToday);
      const chips = events.filter((e) => coversDay(e, day));
      const rows = events.filter((e) => !coversDay(e, day));
      if (chips.length || rows.length) out.push({ day, chips, rows });
    }
    return out;
  }

  /** Opens an event found by search as the calendar does: its sheet on phones, its popover in the
   * calendar (at its day) on desktop */
  open = (event: CalendarEvent) => {
    const day = eventDay(event);
    if (this.w.shell.phone) {
      this.sheet = { event, day };
      return;
    }
    this.reveal = { key: event.key, calendarId: event.calendar.id, day };
    this.w.nav.show('calendar');
  };

  /**
   * A task in the Inbox with the event's title, date and time, where to find it and what it says.
   */
  makeTask = async (event: CalendarEvent) => {
    const { data } = this.w;
    const inbox = data.view.inbox;
    if (!inbox) return;
    const start = event.allDay ? null : new Date(event.start as number);
    const due = start
      ? {
          date: localDate(start),
          time: `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`,
        }
      : { date: event.start as string, time: null };
    const minutes =
      start && !event.allDay ? Math.round(((event.end as number) - start.getTime()) / 60_000) : 0;
    // Where, the call or its link, then what it says (Rv6Ratd8; its code isn't in the start)
    const { descriptionText } = await import('#lib/event-text.js');
    const body = [
      event.location,
      event.joinUrl ?? event.url,
      descriptionText(event.description, event.joinUrl),
    ]
      .map((s) => s?.trim())
      .filter((s): s is string => !!s)
      .join('\n\n');
    const id = await data.edit(() =>
      createItem(data.engine(), inbox.id, {
        title: event.title || m.untitled(),
        body,
        start: due,
        duration: minutes >= 5 && minutes <= 24 * 60 ? minutes : null,
        order: orderAtEnd(inbox),
      }),
    );
    // It's in the Inbox, not here: Show goes there; Undo takes it out again.
    if (id)
      feedback.undoable(
        m.event_task_made(),
        () => data.edit(() => purgeItems(data.engine(), [id])),
        {
          short: m.undo_task_added(),
          to: { listId: inbox.id, taskId: id },
        },
      );
  };

  /** Fetches one calendar now (the refresh button, a new or changed link). */
  async reload(calendar: Calendar) {
    await this.update(calendar, this.w.nav.today, true);
    await this.storeReminders().catch((err: unknown) => reportError('event reminders', err));
  }

  /** The calendars this app shows and loads */
  #loaded() {
    return this.w.data.view.calendars.filter((c) => !c.hidden && loadable(c));
  }

  /**
   * Fetches every shown calendar now (the calendar's Refresh, T4DvURTL): not waiting for its time,
   * and a file that looks unchanged is read again too.
   */
  async reloadAll() {
    const day = this.w.nav.today;
    await Promise.all(this.#loaded().map((c) => this.update(c, day, true)));
    await this.storeReminders().catch((err: unknown) => reportError('event reminders', err));
  }

  /** Some shown calendar is being fetched */
  get refreshing(): boolean {
    return this.#loaded().some((c) => this.states.get(c.id)?.loading);
  }

  /** The shown calendars whose last fetch failed */
  get failed(): Calendar[] {
    return this.#loaded().filter((c) => this.states.get(c.id)?.error);
  }

  /** When all shown calendars were last fetched or checked (the oldest), or null if one never was */
  get updatedAt(): number | null {
    let oldest: number | null = null;
    for (const c of this.#loaded()) {
      const at = this.states.get(c.id)?.fetchedAt;
      if (!at) return null;
      oldest = oldest === null ? at : Math.min(oldest, at);
    }
    return oldest;
  }

  /**
   * This device's event reminders (Rv6Ratd8): worked out from the shown calendars that notify,
   * kept in meta when they changed, and handed on (the tab's schedule, the Android snapshot, the
   * upload to the server: core's event-reminders.ts). Runs after the calendars were read, so a
   * calendar still loading doesn't drop its events in between.
   */
  async storeReminders(now = Date.now()) {
    if (!app.db || app.local) return;
    const storage = app.storage;
    if (!storage) return;
    const shown = this.w.data.view.calendars.filter(
      (c) => !c.hidden && eventNotifyOf(c.notify) !== 'off',
    );
    // A calendar that notifies but isn't loaded here (a browser, not agreed to): the server's
    // event reminders replace the user's, so this device sends none and the ones an app sent stay.
    if (shown.some((c) => !loadable(c))) {
      if ((await storage.getMeta(META_EVENT_REMINDERS)) === '') return;
      await storage.setMeta(META_EVENT_REMINDERS, '');
      app.eventRemindersChanged([]);
      return;
    }
    const notifying = shown.map((calendar) => ({
      calendar,
      occurrences: this.occurrences.get(calendar.id) ?? [],
    }));
    // From a day back, so a push or a tab that comes late still finds its event (only coming ones
    // go to the server), to the horizon; by the hour, so the list doesn't change every minute.
    const from = Math.floor(now / HOUR) * HOUR - DAY;
    const events = eventReminders(
      notifying,
      from,
      REMINDER_HORIZON_DAYS + 1,
      // Not those the user declined
      (o, c) => this.declined(o, c),
    );
    const json = JSON.stringify(events);
    const before = (await storage.getMeta(META_EVENT_REMINDERS)) ?? '[]';
    if (json === before) return;
    await storage.setMeta(META_EVENT_REMINDERS, json);
    app.eventRemindersChanged(events);
  }

  /**
   * When the next calendar is due (ms): the minute's tick does nothing before then, not even read
   * the cached files (each a sealed row of up to 10 MB) to find nothing is due.
   */
  #nextDue = 0;

  private async refresh(calendars: Calendar[], day: string, tick = false) {
    if (tick && Date.now() < this.#nextDue) return;
    this.#nextDue = Infinity;
    const ids = new Set(calendars.map((c) => c.id));
    // Forget removed calendars.
    const db = app.db!;
    const cached = await sealed(db)
      .calendars.toArray()
      .catch(() => [] as CachedCalendar[]);
    const gone = cached.filter((c) => !ids.has(c.id)).map((c) => c.id);
    if (gone.length) await sealed(db).calendars.bulkDelete(gone);
    if (gone.length) writeChecked((all) => gone.forEach((id) => delete all[id]));
    await Promise.all(
      calendars
        .filter((c) => !c.hidden && loadable(c))
        .map((c) => this.update(c, day, false, cached)),
    );
    await this.storeReminders().catch((err: unknown) => reportError('event reminders', err));
  }

  private async update(calendar: Calendar, day: string, force: boolean, all?: CachedCalendar[]) {
    // A browser never fetches a calendar the user didn't agree to send through the server
    if (!loadable(calendar) || this.#running.has(calendar.id)) return;
    this.#running.add(calendar.id);
    try {
      const db = app.db!;
      const url = calendar.source.url;
      let entry = all
        ? all.find((c) => c.id === calendar.id)
        : await sealed(db).calendars.get(calendar.id);
      if (entry && entry.url !== url) entry = undefined;
      // Show what's cached at once, then fetch if it's due.
      if (entry?.body) await this.parse(calendar.id, entry.body, day);
      this.setState(calendar.id, entry, false);
      const seen = lastChecked(entry);
      const wait = entry?.error ? retryAfter(entry.error) : refreshAfter(calendar.id, seen);
      const due = !entry || force || Date.now() - seen > wait;
      // Not due: looked at again then; fetched (or offline): in a while, whatever happens
      this.#nextDue = Math.min(
        this.#nextDue,
        !due ? seen + wait : navigator.onLine ? Date.now() + RETRY_MS : 0,
      );
      if (!due || !navigator.onLine) return;
      this.setState(calendar.id, entry, true);
      // One tab at a time: tabs starting together (an update reloads them all) would each fetch
      // every calendar, more at once than the server takes from one user (C1nOEEAz). The others
      // then find it fetched.
      const fetchIt = () => this.fetchDue(calendar, day, force, entry, seen);
      await (navigator.locks
        ? navigator.locks.request(`ensydo:calendar:${calendar.id}`, fetchIt)
        : fetchIt());
    } finally {
      this.#running.delete(calendar.id);
    }
  }

  private async fetchDue(
    calendar: Calendar,
    day: string,
    force: boolean,
    entry: CachedCalendar | undefined,
    seen: number,
  ) {
    const db = app.db!;
    const url = calendar.source.url;
    if (!force) {
      const now = await sealed(db)
        .calendars.get(calendar.id)
        .catch(() => undefined);
      if (now && now.url === url && lastChecked(now) > seen) {
        // Another tab fetched it meanwhile.
        if (now.body && now.error === null) {
          try {
            await this.parse(calendar.id, now.body, day);
          } catch {
            // Its tab found it isn't a calendar and kept the old body: shown as is.
          }
        }
        this.setState(calendar.id, now, false);
        return;
      }
    }
    let next: CachedCalendar;
    try {
      // Forced: the whole file again, not "unchanged since"
      const res: CalendarFetch = await fetchFeed(
        url,
        entry?.body && !force ? { etag: entry.etag, lastModified: entry.lastModified } : {},
      );
      if ('error' in res) {
        next = {
          ...(entry ?? { id: calendar.id, url, body: null }),
          fetchedAt: Date.now(),
          error: errorCode(res),
        };
      } else if (res.status === 304 && entry?.body) {
        next = { ...entry, fetchedAt: Date.now(), error: null };
      } else {
        next = {
          id: calendar.id,
          url,
          body: res.body,
          hash: await calendarContentHash(res.body),
          etag: res.etag,
          lastModified: res.lastModified,
          fetchedAt: Date.now(),
          error: null,
        };
      }
    } catch (err) {
      if (!(err instanceof NetworkError)) reportError('calendar fetch', err);
      // Offline or our server is down: try again on the next tick.
      this.#nextDue = 0;
      this.setState(calendar.id, entry, false);
      return;
    }
    // Unchanged (a 304, or the same content: Google and iCloud don't answer 304): not parsed or
    // stored again; only the time is kept.
    if (entry && unchanged(entry, next, force)) {
      writeChecked((all) => (all[calendar.id] = { url, at: next.fetchedAt }));
      // New validators for the same content (rare): kept, for the next 304
      if (next.etag !== entry.etag || next.lastModified !== entry.lastModified)
        await sealed(db).calendars.put({
          ...entry,
          etag: next.etag,
          lastModified: next.lastModified,
        });
      this.setState(calendar.id, entry, false);
      return;
    }
    if (next.body && next.error === null) {
      try {
        await this.parse(calendar.id, next.body, day);
      } catch {
        next = { ...next, body: entry?.body ?? null, error: 'not_calendar' };
      }
    }
    await sealed(db).calendars.put(next);
    this.setState(calendar.id, next, false);
  }

  private async parse(id: string, body: string, day: string) {
    const done = this.#parsedFor.get(id);
    if (done && done.body === body && done.day === day) return;
    const from = new Date(`${addDays(day, -PAST_DAYS)}T00:00`).getTime();
    const to = new Date(`${addDays(day, FUTURE_DAYS)}T00:00`).getTime();
    const parsed = await parseInWorker(body, { from, to });
    this.#parsedFor.set(id, { body, day });
    this.#names.set(id, parsed.name);
    this.occurrences = new Map(this.occurrences).set(id, parsed.occurrences);
  }

  #names = new Map<string, string | null>();

  /**
   * The user's own addresses in a calendar's events: their account's, and the calendar's name as
   * they gave it or as its feed has it (Google's are named by their owner's address), so renaming
   * it keeps them.
   */
  own(calendar: Pick<Calendar, 'id' | 'name'>): string[] {
    return [app.me?.email, calendar.name, this.states.get(calendar.id)?.name]
      .map((a) => a?.trim().toLowerCase())
      .filter((a): a is string => !!a);
  }

  /** An event the user declined (ATTENDEE;PARTSTAT=DECLINED with one of their addresses) */
  declined(o: Pick<CalendarOccurrence, 'declinedBy'>, calendar: Pick<Calendar, 'id' | 'name'>) {
    if (!o.declinedBy?.length) return false;
    const own = this.own(calendar);
    return o.declinedBy.some((a) => own.includes(a));
  }

  private setState(id: string, entry: CachedCalendar | undefined, loading: boolean) {
    this.states = new Map(this.states).set(id, {
      fetchedAt: lastChecked(entry) || null,
      error: entry?.error ?? null,
      loading,
      name: this.#names.get(id) ?? null,
    });
  }
}

/**
 * The fetch found what's kept: a good copy (no error) with the same content. A forced fetch
 * stores and reads it again all the same.
 */
export function unchanged(entry: CachedCalendar, next: CachedCalendar, force: boolean): boolean {
  if (force || entry.error !== null || next.error !== null || !entry.body) return false;
  return next.body === entry.body || (!!entry.hash && next.hash === entry.hash);
}

/** Where an event starts, in ms (all-day: local midnight) */
export { startMs };

/** Checks a link before a calendar is added: fetches and parses it once. */
export async function tryCalendar(
  url: string,
): Promise<{ ok: true; name: string | null; count: number } | { ok: false; error: string }> {
  let res;
  try {
    res = await fetchFeed(url);
  } catch (err) {
    if (err instanceof NetworkError) return { ok: false, error: 'offline' };
    throw err;
  }
  if ('error' in res) return { ok: false, error: errorCode(res) };
  try {
    const now = Date.now();
    const parsed = await parseInWorker(res.body, {
      from: now - PAST_DAYS * 86_400_000,
      to: now + FUTURE_DAYS * 86_400_000,
    });
    return { ok: true, name: parsed.name, count: parsed.occurrences.length };
  } catch {
    return { ok: false, error: 'not_calendar' };
  }
}
