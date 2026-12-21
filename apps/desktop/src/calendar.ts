// The kernel's shell, by path: the desktop app has no package dependencies of its own (esbuild
// bundles what it imports).
import {
  CALENDAR_MAX_BYTES,
  CalendarFetchFailure,
  fetchCalendarWith,
  type CalendarFetch,
  type CalendarTransport,
  type CalendarValidators,
} from '../../../packages/kernel/src/shell/calendar-fetch';

/**
 * External calendars fetched by the desktop app's main process (T4DvURTL), for the web app's
 * `ensydoDesktop.fetchCalendar`: Node's fetch isn't held back by CORS, so calendars don't pass
 * through our server. The limits and error codes are the kernel's (the server's); no private-address
 * blocklist (that protects the server), so a calendar on the user's own network works.
 */
export const nodeTransport: CalendarTransport = async (url, headers, deadline) => {
  const signal = AbortSignal.timeout(Math.max(1, deadline - Date.now()));
  let res: Response;
  try {
    // Redirects one at a time: core counts them. Node decompresses gzip, deflate and br itself.
    res = await fetch(url, { headers, redirect: 'manual', signal });
  } catch {
    throw new CalendarFetchFailure(signal.aborted ? 'timeout' : 'unreachable');
  }
  return {
    status: res.status,
    header: (name) => res.headers.get(name) ?? undefined,
    text: async () => {
      if (Number(res.headers.get('content-length')) > CALENDAR_MAX_BYTES) {
        void res.body?.cancel().catch(() => undefined);
        throw new CalendarFetchFailure('too_large');
      }
      const reader = res.body?.getReader();
      if (!reader) return '';
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > CALENDAR_MAX_BYTES) {
            void reader.cancel().catch(() => undefined);
            throw new CalendarFetchFailure('too_large');
          }
          chunks.push(value);
        }
      } catch (err) {
        if (err instanceof CalendarFetchFailure) throw err;
        throw new CalendarFetchFailure(signal.aborted ? 'timeout' : 'unreachable');
      }
      return new TextDecoder().decode(Buffer.concat(chunks));
    },
  };
};

/** What the page sent as the kept copy's ETag / Last-Modified, checked */
export function validators(raw: unknown): CalendarValidators {
  if (!raw || typeof raw !== 'object') return {};
  const { etag, lastModified } = raw as Record<string, unknown>;
  return {
    ...(typeof etag === 'string' && etag.length <= 512 ? { etag } : {}),
    ...(typeof lastModified === 'string' && lastModified.length <= 128 ? { lastModified } : {}),
  };
}

export function fetchCalendar(
  url: unknown,
  cached: unknown,
  timeoutMs?: number,
): Promise<CalendarFetch> {
  if (typeof url !== 'string' || url.length > 4096)
    return Promise.resolve({ error: 'invalid_url', upstreamStatus: null });
  return fetchCalendarWith(nodeTransport, url, validators(cached), timeoutMs);
}
