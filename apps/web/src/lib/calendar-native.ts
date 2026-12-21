import { CapacitorHttp } from '@capacitor/core';
import {
  CalendarFetchFailure,
  checkSize,
  fetchCalendarWith,
  type CalendarFetch,
  type CalendarTransport,
  type CalendarValidators,
} from '@ensydo/kernel/calendar-fetch';

/**
 * The Android app's calendar fetch (T4DvURTL): Capacitor's native HTTP for calendars only. The
 * global CapacitorHttp patch of `fetch` stays off: it would reroute sync and everything else.
 * Redirects are followed by core's fetchCalendarWith, so its limit holds.
 */
const transport: CalendarTransport = async (url, headers, deadline) => {
  const left = Math.max(1, deadline - Date.now());
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CalendarFetchFailure('timeout')), left);
  });
  try {
    const res = await Promise.race([
      CapacitorHttp.get({
        url,
        headers,
        responseType: 'text',
        connectTimeout: left,
        readTimeout: left,
        disableRedirects: true,
      }),
      timedOut,
    ]);
    const found = new Map(
      Object.entries(res.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]),
    );
    return {
      status: res.status,
      header: (name) => found.get(name.toLowerCase()),
      // Read whole by the native side (CapacitorHttp can't stream or stop early), so the 10 MB
      // limit only refuses it after the download. Not text (an object parsed from JSON): not a
      // calendar.
      text: async () => checkSize(typeof res.data === 'string' ? res.data : ''),
    };
  } finally {
    clearTimeout(timer);
  }
};

export function nativeFetchCalendar(
  url: string,
  cached: CalendarValidators = {},
): Promise<CalendarFetch> {
  return fetchCalendarWith(transport, url, cached);
}
