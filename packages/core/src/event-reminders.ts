/**
 * Notifications for external calendars' events (Rv6Ratd8), per calendar: off, the events' own
 * alarms, or a fixed time before the start; all-day events at 9:00 that day or never. Events
 * aren't records: each device works the times out from its own copy of the calendars and keeps
 * them in its meta (META_EVENT_REMINDERS), so whatever uploads the reminder schedule (a tab, the
 * service worker, the Android app's background run) sends them along, and whatever shows a
 * reminder finds the event's title there. The server gets the same as for a task: a time and an
 * opaque token (reminders.ts), never the event. Plain TypeScript without ical.js: the app start
 * reads these.
 */
import type { CalendarOccurrence } from './calendar';

/** An event's reminder, as this device keeps it */
export interface EventReminder {
  /** `event:<calendar id>/<occurrence key>`: the reminder's item ID (it only goes into its token) */
  id: string;
  /** When it fires (ms) */
  at: number;
  title: string;
  allDay: boolean;
  /** As the occurrence's: epoch ms (timed) or local dates (all-day, end exclusive) */
  start: number | string;
  end: number | string;
  /** The calendar's name, for the notification's header */
  calendar: string;
  location: string | null;
}

/** The item IDs of event reminders start with this (record IDs are UUIDs, the nudge's has none) */
export const EVENT_ITEM_PREFIX = 'event:';
export const isEventReminder = (itemId: string | undefined | null) =>
  !!itemId?.startsWith(EVENT_ITEM_PREFIX);

/** The meta key this device keeps its event reminders under (JSON, EventReminder[]) */
export const META_EVENT_REMINDERS = 'eventReminders';

/** The choices, in the order Settings shows them; minutes as strings ('0': at the start) */
export const EVENT_NOTIFY = ['off', 'alarms', '0', '10', '30', '60'] as const;
export type EventNotify = (typeof EVENT_NOTIFY)[number];

/** A calendar's notification setting as the app reads it: unknown values are off */
export const eventNotifyOf = (value: string | null | undefined): EventNotify =>
  (EVENT_NOTIFY as readonly string[]).includes(value ?? '') ? (value as EventNotify) : 'off';

/** All-day events remind at this time of their first day */
export const ALL_DAY_AT = '09:00';

/** Event reminders kept per device, at most (the nearest) */
export const MAX_EVENT_REMINDERS = 500;

export interface NotifyingCalendar {
  id: string;
  name: string;
  notify: string;
  notifyAllDay: boolean;
  hidden?: boolean;
}

/** Local midnight of a 'YYYY-MM-DD' */
const midnight = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y!, m! - 1, d).getTime();
};

/** When an event reminds under a calendar's setting (ms, sorted), past ones included. */
export function eventFireTimes(
  o: Pick<CalendarOccurrence, 'allDay' | 'start' | 'alarms' | 'status'>,
  calendar: Pick<NotifyingCalendar, 'notify' | 'notifyAllDay'>,
): number[] {
  const notify = eventNotifyOf(calendar.notify);
  if (notify === 'off' || o.status === 'cancelled') return [];
  if (o.allDay && !calendar.notifyAllDay) return [];
  const start = o.allDay ? midnight(o.start as string) : (o.start as number);
  let times: number[];
  if (notify === 'alarms') times = (o.alarms ?? []).map((min) => start + min * 60_000);
  else if (o.allDay) {
    const [h, mi] = ALL_DAY_AT.split(':').map(Number);
    const [y, m, d] = (o.start as string).split('-').map(Number);
    times = [new Date(y!, m! - 1, d, h, mi).getTime()];
  } else times = [start - Number(notify) * 60_000];
  return [...new Set(times.filter((t) => Number.isFinite(t)))].sort((a, b) => a - b);
}

/**
 * The coming event reminders of every shown calendar that notifies, from `from` up to `days`
 * ahead, the nearest `max`. `skip` leaves events out (those the user declined).
 */
export function eventReminders(
  calendars: { calendar: NotifyingCalendar; occurrences: readonly CalendarOccurrence[] }[],
  from: number,
  days: number,
  skip: (o: CalendarOccurrence, calendar: NotifyingCalendar) => boolean = () => false,
  max = MAX_EVENT_REMINDERS,
): EventReminder[] {
  const to = from + days * 86_400_000;
  const out: EventReminder[] = [];
  for (const { calendar, occurrences } of calendars) {
    if (calendar.hidden || eventNotifyOf(calendar.notify) === 'off') continue;
    for (const o of occurrences) {
      const times = eventFireTimes(o, calendar).filter((t) => t >= from && t < to);
      if (!times.length || skip(o, calendar)) continue;
      for (const at of times)
        out.push({
          id: `${EVENT_ITEM_PREFIX}${calendar.id}/${o.key}`,
          at,
          title: o.title,
          allDay: o.allDay,
          start: o.start,
          end: o.end,
          calendar: calendar.name,
          location: o.location,
        });
    }
  }
  return out.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)).slice(0, max);
}

/** The event reminders kept in meta (none if missing or unreadable) */
export function readEventReminders(json: string | undefined | null): EventReminder[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v)
      ? (v as EventReminder[]).filter(
          (r) => r && typeof r.id === 'string' && isEventReminder(r.id) && Number.isFinite(r.at),
        )
      : [];
  } catch {
    return [];
  }
}
