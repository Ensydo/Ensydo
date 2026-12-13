import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Readable } from 'node:stream';
import { BLOCKED_CODE, hostOf, isBlockedAddress, safeLookup } from './outbound';

export { isBlockedAddress };

/**
 * Fetching external calendars for browsers, which can't fetch them themselves (calendar hosts
 * send no CORS headers; the Android and desktop apps do, with @ensydo/core/calendar-fetch's limits,
 * the same as here). The calendar passes
 * through unencrypted: it's never stored, and neither its URL nor its content is logged or put
 * in traces. Errors carry a code only.
 */

/** Largest calendar we pass on (after decompression) */
export const MAX_CALENDAR_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;

export type CalendarFetchError =
  | 'invalid_url'
  | 'blocked'
  | 'unreachable'
  | 'timeout'
  | 'too_large'
  | 'too_many_redirects'
  | 'upstream'
  | 'not_calendar';

export class CalendarError extends Error {
  constructor(
    readonly code: CalendarFetchError,
    /** The calendar host's status, for `upstream` */
    readonly upstreamStatus?: number,
  ) {
    super(code);
    this.name = 'CalendarError';
  }
}

export interface CalendarResponse {
  status: 200 | 304;
  body: string;
  etag: string | undefined;
  lastModified: string | undefined;
}

export interface CalendarFetchOptions {
  /** ETag / Last-Modified the client has, for a 304 */
  etag?: string;
  lastModified?: string;
  /** Host names allowed even when they resolve to a private address (a calendar on the LAN) */
  allowHosts?: readonly string[];
  timeoutMs?: number;
}

/** A calendar link as the user pasted it: webcal(s):// means https. */
export function calendarUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim().replace(/^webcals?:\/\//i, 'https://'));
  } catch {
    throw new CalendarError('invalid_url');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new CalendarError('invalid_url');
  return url;
}

/** Fetches a calendar, following redirects; only GET so far (accounts need more methods later). */
export async function fetchCalendar(
  raw: string,
  opts: CalendarFetchOptions = {},
): Promise<CalendarResponse> {
  let url = calendarUrl(raw);
  const deadline = Date.now() + (opts.timeoutMs ?? TIMEOUT_MS);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await request(url, opts, deadline);
    const location = res.headers.location;
    if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.statusCode !== 304) {
      res.resume();
      if (!location) throw new CalendarError('upstream', res.statusCode);
      try {
        url = calendarUrl(new URL(location, url).href);
      } catch {
        throw new CalendarError('upstream', res.statusCode);
      }
      continue;
    }
    const header = (name: string) => {
      const v = res.headers[name];
      return typeof v === 'string' ? v : undefined;
    };
    if (res.statusCode === 304) {
      res.resume();
      return { status: 304, body: '', etag: header('etag'), lastModified: header('last-modified') };
    }
    if (res.statusCode !== 200) {
      res.resume();
      throw new CalendarError('upstream', res.statusCode);
    }
    const body = await readBody(res, deadline);
    // Only a calendar goes back: anything else would make this a proxy for any page on the web.
    if (!isCalendar(body)) throw new CalendarError('not_calendar');
    return { status: 200, body, etag: header('etag'), lastModified: header('last-modified') };
  }
  throw new CalendarError('too_many_redirects');
}

/**
 * Whether `body` is an iCalendar file, by the clients' own rule (@ensydo/core's calendar parser,
 * parseText): a line that begins BEGIN:VCALENDAR, after a byte order mark if any.
 */
export const isCalendar = (body: string) => /^BEGIN:VCALENDAR/im.test(body.replace(/^\uFEFF/, ''));

function request(url: URL, opts: CalendarFetchOptions, deadline: number): Promise<IncomingMessage> {
  const host = hostOf(url);
  const allowed = (opts.allowHosts ?? []).some((h) => h.toLowerCase() === host.toLowerCase());
  // An address in the URL skips the lookup, so it's checked here.
  if (isIP(host) && !allowed && isBlockedAddress(host)) throw new CalendarError('blocked');
  const headers: Record<string, string> = {
    accept: 'text/calendar, */*;q=0.5',
    'accept-encoding': 'gzip, deflate, br',
    'user-agent': 'ensydo-calendar/1 (+https://ensydo.com)',
  };
  if (opts.etag) headers['if-none-match'] = opts.etag;
  if (opts.lastModified) headers['if-modified-since'] = opts.lastModified;
  // Credentials in the link (https://user:pass@host/…) become Basic auth.
  if (url.username || url.password) {
    const user = decodeURIComponent(url.username);
    const pass = decodeURIComponent(url.password);
    headers.authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
  }
  const target = new URL(url.href);
  target.username = '';
  target.password = '';
  const lib = target.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(
      target,
      {
        method: 'GET',
        headers,
        lookup: safeLookup(allowed),
        // A fresh connection each time, so every request goes through the address check.
        agent: false,
        timeout: deadline - Date.now(),
      },
      resolve,
    );
    req.on('timeout', () => req.destroy(new CalendarError('timeout')));
    req.on('error', (err: NodeJS.ErrnoException) => {
      if (err instanceof CalendarError) return reject(err);
      // Only a code goes on: the message may contain the host name.
      reject(new CalendarError(err.code === BLOCKED_CODE ? 'blocked' : 'unreachable'));
    });
    req.end();
  });
}

function readBody(res: IncomingMessage, deadline: number): Promise<string> {
  const length = Number(res.headers['content-length']);
  if (length > MAX_CALENDAR_BYTES) {
    res.destroy();
    return Promise.reject(new CalendarError('too_large'));
  }
  const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase();
  let stream: Readable = res;
  if (encoding === 'gzip' || encoding === 'x-gzip') stream = res.pipe(createGunzip());
  else if (encoding === 'deflate') stream = res.pipe(createInflate());
  else if (encoding === 'br') stream = res.pipe(createBrotliDecompress());
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => fail(new CalendarError('timeout')), deadline - Date.now());
    let settled = false;
    const fail = (err: CalendarError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
      // After rejecting: destroying emits 'aborted' at once.
      res.destroy();
      stream.destroy();
    };
    stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_CALENDAR_BYTES) fail(new CalendarError('too_large'));
      else chunks.push(chunk);
    });
    stream.on('error', () => fail(new CalendarError('unreachable')));
    res.on('aborted', () => fail(new CalendarError('unreachable')));
    stream.on('end', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
  });
}
