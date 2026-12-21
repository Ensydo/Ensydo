/**
 * Fetching an external calendar's ICS file on the device itself (T4DvURTL): the desktop app's main
 * process (Node) and the Android app (native HTTP) aren't held back by CORS, so their calendars
 * never pass through our server. The server's fetch (crates/ensydo-server/src/calendar.rs) has the
 * same limits and error codes; its private-address blocklist protects the server only, so it isn't
 * here: a calendar on the user's own network works in the apps.
 *
 * The HTTP itself is the platform's (`CalendarTransport`); this has what's the same everywhere:
 * the link's form, the headers, redirects, the limits and the answer's shape. Imported as
 * `@ensydo/kernel/calendar-fetch`, so none of it is in the web app's start.
 */

import { base64 } from '@scure/base';

/** Largest calendar taken (after decompression) */
export const CALENDAR_MAX_BYTES = 10 * 1024 * 1024;
/** For the whole fetch, redirects included */
export const CALENDAR_TIMEOUT_MS = 20_000;
export const CALENDAR_MAX_REDIRECTS = 5;

export type CalendarFetchError =
  | 'invalid_url'
  | 'blocked'
  | 'unreachable'
  | 'timeout'
  | 'too_large'
  | 'too_many_redirects'
  | 'upstream';

/** A calendar fetched: new (200) or unchanged since the ETag / Last-Modified sent (304), or why not */
export type CalendarFetch =
  | { status: 200 | 304; body: string; etag?: string; lastModified?: string }
  | { error: string; upstreamStatus: number | null };

/** The ETag / Last-Modified of the copy kept, for a 304 */
export interface CalendarValidators {
  etag?: string;
  lastModified?: string;
}

/** A transport's failure, as one of the codes (never the URL or the host's message) */
export class CalendarFetchFailure extends Error {
  constructor(readonly code: CalendarFetchError) {
    super(code);
    this.name = 'CalendarFetchFailure';
  }
}

/** One answer of the host, redirects not followed */
export interface CalendarHop {
  status: number;
  /** A response header (any case), or undefined */
  header(name: string): string | undefined;
  /**
   * The body as text, decompressed; throws CalendarFetchFailure('too_large') past
   * CALENDAR_MAX_BYTES, ('timeout') past the deadline.
   */
  text(): Promise<string>;
}

/**
 * One GET without following redirects, given until `deadline` (ms since the epoch). Throws
 * CalendarFetchFailure ('timeout', 'unreachable') or anything else (read as 'unreachable').
 */
export type CalendarTransport = (
  url: string,
  headers: Record<string, string>,
  deadline: number,
) => Promise<CalendarHop>;

/** A calendar link as the user pasted it: webcal(s):// means https; only http(s). */
export function calendarLink(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim().replace(/^webcals?:\/\//i, 'https://'));
  } catch {
    throw new CalendarFetchFailure('invalid_url');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new CalendarFetchFailure('invalid_url');
  return url;
}

/**
 * What a hop asks for: the address without the credentials, which become Basic auth
 * (https://user:pass@host/…), and the headers.
 */
export function calendarRequest(
  url: URL,
  cached: CalendarValidators = {},
): { url: string; headers: Record<string, string> } {
  const headers: Record<string, string> = {
    accept: 'text/calendar, */*;q=0.5',
    'user-agent': 'ensydo-calendar/1 (+https://ensydo.com)',
  };
  if (cached.etag) headers['if-none-match'] = cached.etag;
  if (cached.lastModified) headers['if-modified-since'] = cached.lastModified;
  if (url.username || url.password) {
    const user = decodeURIComponent(url.username);
    const pass = decodeURIComponent(url.password);
    headers.authorization = `Basic ${base64.encode(new TextEncoder().encode(`${user}:${pass}`))}`;
  }
  const target = new URL(url.href);
  target.username = '';
  target.password = '';
  return { url: target.href, headers };
}

/**
 * Fetches a calendar with the platform's transport, following up to 5 redirects, within 20 s
 * and 10 MB. Never throws: failures come back as `{ error }`, as from the server.
 */
export async function fetchCalendarWith(
  transport: CalendarTransport,
  raw: string,
  cached: CalendarValidators = {},
  timeoutMs = CALENDAR_TIMEOUT_MS,
): Promise<CalendarFetch> {
  const failed = (error: CalendarFetchError, upstreamStatus: number | null = null) => ({
    error,
    upstreamStatus,
  });
  const deadline = Date.now() + timeoutMs;
  let url: URL;
  try {
    url = calendarLink(raw);
  } catch {
    return failed('invalid_url');
  }
  try {
    for (let hop = 0; hop <= CALENDAR_MAX_REDIRECTS; hop++) {
      if (Date.now() >= deadline) return failed('timeout');
      const req = calendarRequest(url, cached);
      const res = await transport(req.url, req.headers, deadline);
      const etag = res.header('etag');
      const lastModified = res.header('last-modified');
      if (res.status === 304) return { status: 304, body: '', etag, lastModified };
      if (res.status >= 300 && res.status < 400) {
        const location = res.header('location');
        if (!location) return failed('upstream', res.status);
        try {
          url = calendarLink(new URL(location, url).href);
        } catch {
          return failed('upstream', res.status);
        }
        continue;
      }
      if (res.status !== 200) return failed('upstream', res.status);
      const body = await res.text();
      return { status: 200, body, etag, lastModified };
    }
    return failed('too_many_redirects');
  } catch (err) {
    if (err instanceof CalendarFetchFailure) return failed(err.code);
    return failed(Date.now() >= deadline ? 'timeout' : 'unreachable');
  }
}

/** Throws too_large when `text` is past the limit in UTF-8 bytes (for transports that read it whole) */
export function checkSize(text: string): string {
  // A character is 1 to 3 UTF-8 bytes (a surrogate pair is 4 for 2): only near the limit is it
  // worth counting.
  if (
    text.length * 3 > CALENDAR_MAX_BYTES &&
    new TextEncoder().encode(text).length > CALENDAR_MAX_BYTES
  )
    throw new CalendarFetchFailure('too_large');
  return text;
}
