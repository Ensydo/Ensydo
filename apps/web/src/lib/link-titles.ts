import { CapacitorHttp } from '@capacitor/core';
import { pageTitle } from '@ensydo/kernel/page-title';
import { fetchLinkTitle } from './api';
import { isNative } from './native/platform';
import { addressLike, findLinks, type LinkForm } from './text-marks';

/**
 * A link typed or pasted into what's being written (a new task's title, a description) becomes
 * `[page title](url)` once the page's title is known (u16iJLeB).
 * The Android app reads the page itself (native HTTP: no CORS, nobody else sees the link). On the
 * web only the server could (other sites don't let a browser read them), so there it's the
 * server's pass-through, and only when the user switched it on (Settings › Privacy, off by
 * default). Links already written as Markdown, or whose page has no title, stay as they are.
 * Neither links nor titles go into telemetry or error reports.
 */

// A Markdown link, an autolink (`<url>`), inline code (left alone), or a plain web address.
// Trailing punctuation isn't part of a plain one, as in links.ts.
const FORMS: LinkForm = {
  address: addressLike(/(https?:\/\/[^\s()]+)\)/iy),
  other: /<(https?:\/\/[^\s<>]+)>|(`[^`\n]*`)|\b(https?:\/\/[^\s<>`]*[^\s<>`.,;:!?'")\]])/gi,
};

const strip = (s: string) => s.replace(/^https?:\/\//i, '').replace(/\/$/, '');

type Bare = { url: string; from: number; to: number };

/** The links in `text` still written as their address: plain, `<url>` or `[url](url)`. */
function bareLinks(text: string): Bare[] {
  const found: Bare[] = [];
  for (const { index, end, label, url: href, other } of findLinks(text, FORMS)) {
    const [, auto, code, plain] = other ?? [];
    if (code) continue;
    const url = href ?? auto ?? plain;
    if (!url || (label !== undefined && strip(label.trim()) !== strip(url))) continue;
    found.push({ url, from: index, to: end });
  }
  return found;
}

/** The addresses whose titles `text` could take (each once); `skip`: links left alone (tasks). */
export function linksToTitle(text: string, skip: (url: string) => boolean = () => false): string[] {
  return [...new Set(bareLinks(text).map((l) => l.url))].filter((u) => !skip(u));
}

/** A title as a Markdown link's text: one line, no brackets (they'd end it early). */
export function linkLabel(title: string): string {
  return title.replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, ' ').trim();
}

/** `text` with the bare links that have a title in `titles` written as `[title](url)`. */
export function withLinkTitles(text: string, titles: ReadonlyMap<string, string>): string {
  let out = '';
  let last = 0;
  for (const { url, from, to } of bareLinks(text)) {
    const title = titles.get(url);
    const label = title && linkLabel(title);
    if (!label) continue;
    out += text.slice(last, from) + `[${label}](${url})`;
    last = to;
  }
  return out + text.slice(last);
}

/** Whether links get titles here: always in the Android app, on the web when switched on. */
export function linkTitlesOn(serverOn: boolean, signedIn: boolean): boolean {
  return isNative || (serverOn && signedIn);
}

/** Pages a native fetch reads at most (its whole answer is in memory) */
const NATIVE_MAX_CHARS = 1024 * 1024;

async function nativeTitle(url: string): Promise<string | null> {
  const res = await CapacitorHttp.get({
    url,
    headers: { accept: 'text/html, application/xhtml+xml;q=0.9, */*;q=0.1' },
    responseType: 'text',
    connectTimeout: 8_000,
    readTimeout: 8_000,
  });
  const type = Object.entries(res.headers ?? {}).find(([k]) => k.toLowerCase() === 'content-type');
  if (res.status !== 200 || (type && !/html/i.test(String(type[1])))) return null;
  return typeof res.data === 'string' ? pageTitle(res.data.slice(0, NATIVE_MAX_CHARS)) : null;
}

/** Titles found this session, by address (null: none), so a link typed twice is read once. */
const known = new Map<string, Promise<string | null>>();

/** The page's title, or null (none, unreadable, offline). Never throws. */
export function linkTitle(url: string): Promise<string | null> {
  let title = known.get(url);
  if (!title) {
    title = (isNative ? nativeTitle(url) : fetchLinkTitle(url)).catch(() => {
      // Offline or unreachable: asked again the next time it's typed.
      known.delete(url);
      return null;
    });
    known.set(url, title);
    if (known.size > 200) known.delete(known.keys().next().value!);
  }
  return title;
}

/** The titles of `urls` that have one. */
export async function linkTitles(urls: readonly string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  await Promise.all(
    urls.map(async (url) => {
      const title = await linkTitle(url);
      if (title) found.set(url, title);
    }),
  );
  return found;
}
