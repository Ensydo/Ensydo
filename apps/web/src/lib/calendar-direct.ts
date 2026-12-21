import type { CalendarFetch, CalendarValidators } from '@ensydo/kernel/calendar-fetch';
import { desktop } from './native/desktop';
import { isNative } from './native/platform';

/**
 * Whether this app fetches calendars itself (T4DvURTL): the Android app (native HTTP) and the
 * desktop app (its main process) aren't held back by CORS, so their calendars never pass through
 * our server. Browsers (the web app, the PWA, the extension) can't: they go through the server,
 * and only for calendars the user agreed to (`viaServer`).
 */
export const fetchesDirectly: boolean = isNative || !!desktop?.fetchCalendar;

/**
 * Fetches a calendar on this device. A failure comes back as `{ error }` and is never retried
 * through the server: that would send the link there without the user's say.
 */
export async function fetchDirect(
  url: string,
  cached: CalendarValidators = {},
): Promise<CalendarFetch> {
  if (desktop?.fetchCalendar) return desktop.fetchCalendar(url, cached);
  // Loaded on first use: nothing of it in the web app's start.
  const { nativeFetchCalendar } = await import('./calendar-native');
  return nativeFetchCalendar(url, cached);
}
