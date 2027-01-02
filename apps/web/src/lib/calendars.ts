import type { CalendarOccurrence } from '@ensydo/kernel/calendar';
import { EVENT_NOTIFY, eventNotifyOf } from '@ensydo/kernel';
import { addDays, dayInText, localDate, reminderLabel } from './dates';
import { formatTime } from './format.svelte';
import { m } from './i18n';
import { colorBg, colorVars, parseColor, solidClass } from './colors';
import type { Calendar } from './tasks';

/** What a calendar fetch error code says (server codes, plus not_calendar and offline). */
export function calendarError(error: string): string {
  const [code = '', upstreamStatus] = error.split(':');
  const messages: Record<string, () => string> = {
    invalid_url: m.calendars_error_invalid_url,
    blocked: m.calendars_error_blocked,
    unreachable: m.calendars_error_unreachable,
    timeout: m.calendars_error_timeout,
    too_large: m.calendars_error_too_large,
    too_many_redirects: m.calendars_error_too_many_redirects,
    upstream: () => m.calendars_error_upstream({ status: String(upstreamStatus ?? '?') }),
    not_calendar: m.calendars_error_not_calendar,
    rate_limited: m.calendars_error_rate_limited,
    offline: m.calendars_error_offline,
  };
  return (messages[code] ?? m.calendars_error_other)();
}

/** A pasted calendar link as stored (webcal:// means https://), or null if it isn't one. */
export function normalizeCalendarUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim().replace(/^webcals?:\/\//i, 'https://'));
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** A calendar's colour, blue if it has none we know */
const known = (color: string) => (parseColor(color) ? color : 'blue');
/** What a calendar's notification setting says ('off', 'alarms', minutes before as a string) */
export function calendarNotifyLabel(value: string): string {
  const notify = eventNotifyOf(value);
  if (notify === 'off') return m.calendars_notify_off();
  if (notify === 'alarms') return m.calendars_notify_alarms();
  if (notify === '0') return m.calendars_notify_start();
  return reminderLabel(-Number(notify), true);
}

/** The notification choices of a calendar, in Settings' order */
export const calendarNotifyChoices = () =>
  EVENT_NOTIFY.map((value) => ({ value, label: calendarNotifyLabel(value) }));

/** A calendar's link, short: its host, then "/…/" and its last part ("calendar.google.com/…/basic.ics") */
export function shortCalendarUrl(url: string): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    if (!parts.length) return u.host;
    return parts.length === 1 ? `${u.host}/${parts[0]}` : `${u.host}/…/${parts.at(-1)}`;
  } catch {
    return url;
  }
}

/**
 * A calendar's colour as a solid mark; `free`: an event marked free (TRANSP:TRANSPARENT,
 * Rv6Ratd8) drawn lighter, a ring in the colour instead
 */
export const calendarDot = (color: string, free = false) =>
  free ? `ring-1 ring-inset ring-tint ${colorVars(known(color))}` : colorBg(known(color));
/**
 * An event's strong fill with readable text (4.5:1; calendar refinement); `free`: one marked free
 * drawn lighter, a faint tint inside a hairline of the colour (it doesn't book the time)
 */
export const eventTint = (color: string, free = false) =>
  free
    ? `bg-tint/8 dark:bg-tint/10 text-tint-chip ring-1 ring-inset ring-tint/40 ${colorVars(known(color))}`
    : solidClass(known(color));
/** A coloured item under the pointer: its own fill a touch deeper (light) or brighter (dark), not
 *  swapped for a pale tint */
export const TINT_HOVER = 'hover:brightness-95 dark:hover:brightness-110';

const hm = (ms: number) => {
  const d = new Date(ms);
  return formatTime(d.getHours(), d.getMinutes());
};

/**
 * When an event happens, as seen from `day`: "09:00–09:30", "until 11:00", "all day", or for a
 * multi-day all-day event "until Tuesday", named as it is from `today`.
 */
export function eventTime(e: CalendarOccurrence, day = localDate(), today = localDate()): string {
  if (e.allDay) {
    const last = addDays(e.end as string, -1);
    return last > day ? m.schedule_until({ day: dayInText(last, today) }) : m.schedule_all_day();
  }
  const start = e.start as number;
  const end = e.end as number;
  const startDay = localDate(new Date(start));
  const endDay = localDate(new Date(end - 1));
  if (endDay > day && startDay < day) return m.schedule_all_day();
  if (endDay > day) return `${hm(start)}–`;
  if (startDay < day) return m.schedule_until({ day: hm(end) });
  return end > start ? `${hm(start)}–${hm(end)}` : hm(start);
}

/** The time column of a timed event on `day` ("09:00"), or null for all-day ones. */
export function eventStartLabel(e: CalendarOccurrence, day: string): string | null {
  if (e.allDay) return null;
  const start = e.start as number;
  return localDate(new Date(start)) < day ? null : hm(start);
}

/** Events that cover the whole of `day` (all-day, or timed across it) go on top as chips. */
export const coversDay = (e: CalendarOccurrence, day: string) =>
  e.allDay || eventStartLabel(e, day) === null;

/** When an occurrence starts and ends (ms; an all-day one's local midnights) */
export const startMs = (o: CalendarOccurrence) =>
  o.allDay ? new Date(`${o.start as string}T00:00`).getTime() : (o.start as number);
export const endMs = (o: CalendarOccurrence) =>
  o.allDay ? new Date(`${o.end as string}T00:00`).getTime() : (o.end as number);

/** The local day an event starts on: where the calendar opens for it */
export const eventDay = (o: CalendarOccurrence) =>
  o.allDay ? (o.start as string) : localDate(new Date(o.start as number));

/** An occurrence as the views show it, with its calendar. Its `key` is the occurrence's key (unique
 * only within one calendar: the event's UID) under the calendar's id, so the same event in two
 * calendars (an invite in a work and a private one, a feed added twice) gives two keys: the
 * merged views key their lists by it (VavkN6mq: Today crashed with each_key_duplicate). */
export const withCalendar = (o: CalendarOccurrence, calendar: Calendar) => ({
  ...o,
  key: `${calendar.id}/${o.key}`,
  calendar,
});
