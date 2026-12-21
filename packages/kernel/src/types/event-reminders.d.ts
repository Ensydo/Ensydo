import {
  ALL_DAY_AT,
  EVENT_ITEM_PREFIX,
  EVENT_NOTIFY,
  MAX_EVENT_REMINDERS,
  META_EVENT_REMINDERS,
} from '../data/event-reminders';
export { ALL_DAY_AT, EVENT_ITEM_PREFIX, EVENT_NOTIFY, MAX_EVENT_REMINDERS, META_EVENT_REMINDERS };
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
export declare const isEventReminder: (itemId: string | undefined | null) => boolean;
export type EventNotify = (typeof EVENT_NOTIFY)[number];
/** A calendar's notification setting as the app reads it: unknown values are off */
export declare const eventNotifyOf: (value: string | null | undefined) => EventNotify;
export interface NotifyingCalendar {
  id: string;
  name: string;
  notify: string;
  notifyAllDay: boolean;
  hidden?: boolean;
}
/** When an event reminds under a calendar's setting (ms, sorted), past ones included. */
export declare function eventFireTimes(
  o: Pick<CalendarOccurrence, 'allDay' | 'start' | 'alarms' | 'status'>,
  calendar: Pick<NotifyingCalendar, 'notify' | 'notifyAllDay'>,
): number[];
/**
 * The coming event reminders of every shown calendar that notifies, from `from` up to `days`
 * ahead, the nearest `max`. `skip` leaves events out (those the user declined).
 */
export declare function eventReminders(
  calendars: {
    calendar: NotifyingCalendar;
    occurrences: readonly CalendarOccurrence[];
  }[],
  from: number,
  days: number,
  skip?: (o: CalendarOccurrence, calendar: NotifyingCalendar) => boolean,
  max?: number,
): EventReminder[];
/** The event reminders kept in meta (none if missing or unreadable) */
export declare function readEventReminders(json: string | undefined | null): EventReminder[];
