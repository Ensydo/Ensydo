import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Readable } from 'node:stream';
import { pageTitle } from '@ensydo/core/page-title';
import { BLOCKED_CODE, hostOf, isBlockedAddress, safeLookup } from './outbound';

/**
 * A web page's title, for a link typed into a task on the web (u16iJLeB): browsers
 * can't read other sites' pages (CORS), so the app asks the server, only when the user switched it
 * on in Settings. The server reads the start of the page and answers with its title alone; neither
 * the link nor the page is stored, logged or put in traces. Errors carry a code only. Like calendar
 * links (src/calendar.ts) it never reaches the server's own network.
 */

/** How much of a page is read at most: the title is in its head */
export const MAX_PAGE_BYTES = 512 * 1024;
const TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 5;

export type LinkTitleError =
  'invalid_url' | 'blocked' | 'unreachable' | 'timeout' | 'too_many_redirects' | 'upstream';

export class LinkTitleFetchError extends Error {
  constructor(readonly code: LinkTitleError) {
    super(code);
    this.name = 'LinkTitleFetchError';
  }
}

export interface LinkTitleOptions {
  /** Host names allowed even when they resolve to a private address (tests) */
  allowHosts?: readonly string[];
  /** The user's languages, for the page's (their Accept-Language) */
  language?: string;
  timeoutMs?: number;
}

function pageUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new LinkTitleFetchError('invalid_url');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new LinkTitleFetchError('invalid_url');
  // Never sent on: a title isn't worth someone's password.
  url.username = '';
  url.password = '';
  url.hash = '';
  return url;
}

/** The page's title, or null when it has none (or isn't a web page). */
export async function fetchLinkTitle(
  raw: string,
  opts: LinkTitleOptions = {},
): Promise<string | null> {
  let url = pageUrl(raw);
  const deadline = Date.now() + (opts.timeoutMs ?? TIMEOUT_MS);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await request(url, opts, deadline);
    if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400) {
      res.resume();
      const location = res.headers.location;
      if (!location) throw new LinkTitleFetchError('upstream');
      try {
        // Checked again like the first: scheme here, address at connection time.
        url = pageUrl(new URL(location, url).href);
      } catch {
        throw new LinkTitleFetchError('upstream');
      }
      continue;
    }
    if (res.statusCode !== 200) {
      res.resume();
      throw new LinkTitleFetchError('upstream');
    }
    const type = String(res.headers['content-type'] ?? '').toLowerCase();
    if (type && !/html/.test(type)) {
      res.destroy();
      return null;
    }
    const head = await readHead(res, deadline);
    return pageTitle(decode(head, charsetOf(type)));
  }
  throw new LinkTitleFetchError('too_many_redirects');
}

function request(url: URL, opts: LinkTitleOptions, deadline: number): Promise<IncomingMessage> {
  const host = hostOf(url);
  const allowed = (opts.allowHosts ?? []).some((h) => h.toLowerCase() === host.toLowerCase());
  // An address in the URL skips the lookup, so it's checked here.
  if (isIP(host) && !allowed && isBlockedAddress(host)) throw new LinkTitleFetchError('blocked');
  const headers: Record<string, string> = {
    accept: 'text/html, application/xhtml+xml;q=0.9, */*;q=0.1',
    'accept-encoding': 'gzip, deflate, br',
    'user-agent': 'Mozilla/5.0 (compatible; ensydo-link-title/1; +https://ensydo.com)',
  };
  if (opts.language) headers['accept-language'] = opts.language;
  const lib = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(
      url,
      {
        method: 'GET',
        headers,
        lookup: safeLookup(allowed),
        // A fresh connection each time, so every request goes through the address check.
        agent: false,
        timeout: Math.max(1, deadline - Date.now()),
      },
      resolve,
    );
    req.on('timeout', () => req.destroy(new LinkTitleFetchError('timeout')));
    req.on('error', (err: NodeJS.ErrnoException) => {
      if (err instanceof LinkTitleFetchError) return reject(err);
      // Only a code goes on: the message may contain the host name.
      reject(new LinkTitleFetchError(err.code === BLOCKED_CODE ? 'blocked' : 'unreachable'));
    });
    req.end();
  });
}

/** The page's start: up to its `</head>` or MAX_PAGE_BYTES, whichever comes first. */
function readHead(res: IncomingMessage, deadline: number): Promise<Buffer> {
  const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase();
  let stream: Readable = res;
  if (encoding === 'gzip' || encoding === 'x-gzip') stream = res.pipe(createGunzip());
  else if (encoding === 'deflate') stream = res.pipe(createInflate());
  else if (encoding === 'br') stream = res.pipe(createBrotliDecompress());
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = (err?: LinkTitleFetchError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(Buffer.concat(chunks).subarray(0, MAX_PAGE_BYTES));
      // After settling: destroying emits 'aborted' at once.
      res.destroy();
      stream.destroy();
    };
    const timer = setTimeout(
      () => finish(new LinkTitleFetchError('timeout')),
      Math.max(1, deadline - Date.now()),
    );
    stream.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      // Enough read: the rest of the page doesn't matter (a chunk boundary in "</head>" only
      // means reading one chunk more).
      if (size >= MAX_PAGE_BYTES || /<\/head\s*>/i.test(chunk.toString('latin1'))) finish();
    });
    // What came before a broken stream may hold the title.
    stream.on('error', () => (size ? finish() : finish(new LinkTitleFetchError('unreachable'))));
    res.on('aborted', () => (size ? finish() : finish(new LinkTitleFetchError('unreachable'))));
    stream.on('end', () => finish());
  });
}

function charsetOf(contentType: string): string | undefined {
  return /charset\s*=\s*"?([\w-]+)/i.exec(contentType)?.[1];
}

/** The bytes as text: in the header's charset, else the page's `<meta charset>`, else UTF-8. */
export function decode(bytes: Buffer, headerCharset?: string): string {
  const sniffed = bytes.subarray(0, 4096).toString('latin1');
  const meta =
    /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(sniffed)?.[1] ??
    /<meta[^>]+content\s*=\s*["'][^"']*charset=([\w-]+)/i.exec(sniffed)?.[1];
  for (const label of [headerCharset, meta, 'utf-8']) {
    if (!label) continue;
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // A charset Node doesn't know: the next guess.
    }
  }
  return bytes.toString('utf8');
}
