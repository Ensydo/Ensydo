import type { CalendarFetch, CalendarValidators } from '@ensydo/kernel/calendar-fetch';
import { desktop } from './native/desktop';

/**
 * Whether this app fetches calendars itself (T4DvURTL): the desktop app (its
 * main process) isn't held back by CORS, so its calendars never pass through
 * our server. Browsers (the web app, the PWA, the extension) can't: they go through the server,
 * and only for calendars the user agreed to (`viaServer`).
 */
export const fetchesDirectly: boolean = !!desktop?.fetchCalendar;

/**
 * Fetches a calendar on this device. A failure comes back as `{ error }` and is never retried
 * through the server: that would send the link there without the user's say.
 */
export async function fetchDirect(
  url: string,
  cached: CalendarValidators = {},
): Promise<CalendarFetch> {
  if (!desktop?.fetchCalendar) throw new Error('No direct fetch here');
  return desktop.fetchCalendar(url, cached);
}
