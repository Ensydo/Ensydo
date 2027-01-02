/** Links in task titles: Markdown links (`[text](url)`) and plain URLs. */
import { addressLike, findLinks, type LinkForm } from './text-marks.js';

/** A link part also says where it is in the title (`from` to `to`, as written). */
export type TitlePart = { text: string; href?: string; from?: number; to?: number };

/**
 * How long the mouse rests on a link being written (the details' title or description) before its
 * menu (open, copy, edit, remove) shows. A click opens the link itself (8soyYMrN; was 400 ms).
 */
export const LINK_REST_MS = 200;

/**
 * How long the mouse rests on a link to a task before the task shows beside it (TaskLinkPeek,
 * Q0MjQaym): longer than the menu's, a whole card shouldn't come up as the mouse passes by.
 */
export const PEEK_REST_MS = 400;

/** Only web and mail links open; anything else (javascript:, data:) stays text. */
export function safeHref(url: string): string | null {
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(url)
    ? url
    : /^www\./i.test(url) || /^[^\s/]+\.[a-z]{2,}(\/|$)/i.test(url)
      ? `https://${url}`
      : null;
  if (!withScheme) return null;
  try {
    const u = new URL(withScheme);
    return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

// A Markdown link, or a URL starting with a scheme or "www.". Trailing punctuation isn't part of a
// plain URL ("see https://x.org." ends before the dot).
const LINK: LinkForm = {
  address: addressLike(/((?:[^()\s]|\([^()\s]*\))+)\)/y),
  other: /\b(?:https?:\/\/|mailto:|www\.)[^\s<>]*[^\s<>.,;:!?'")\]]/gi,
};

/** Splits a title into text and links, for showing it. */
export function titleParts(title: string): TitlePart[] {
  const parts: TitlePart[] = [];
  let last = 0;
  for (const { index, end, label, url, other } of findLinks(title, LINK)) {
    const address = url ?? other![0];
    const href = safeHref(address);
    if (!href) continue;
    if (index > last) parts.push({ text: title.slice(last, index) });
    parts.push({ text: label ?? address, href, from: index, to: end });
    last = end;
  }
  if (last < title.length) parts.push({ text: title.slice(last) });
  return parts;
}

/**
 * The title with the link written from `from` to `to` changed to `text` linking to `href`
 * (Markdown, or bare when the text is the address), or to plain text without `href`.
 */
export function replaceTitleLink(
  title: string,
  { from, to }: { from: number; to: number },
  text: string,
  href?: string,
) {
  // A Markdown link's text ends at the first ] and can't break the line.
  const label = text.replace(/[\]\n]/g, ' ').trim();
  const link = !href
    ? label
    : !label || safeHref(label) === href
      ? label || href
      : `[${label}](${href})`;
  return title.slice(0, from) + link + title.slice(to);
}

/** A link in a text as it was when its menu opened: how it was written there (`raw`), and where */
export interface WrittenLink {
  raw: string;
  from: number;
}

/**
 * `replaceTitleLink` for a text that may have changed since the link's menu opened (another device):
 * the link is looked up again in `now`, the nearest one written the same. Null: it's gone.
 */
export function replaceLinkAgain(now: string, link: WrittenLink, text: string, href?: string) {
  let found: { from: number; to: number } | null = null;
  for (const { href: to, from, to: end } of titleParts(now)) {
    if (!to || from === undefined || end === undefined || now.slice(from, end) !== link.raw)
      continue;
    if (!found || Math.abs(from - link.from) < Math.abs(found.from - link.from))
      found = { from, to: end };
  }
  return found && replaceTitleLink(now, found, text, href);
}

/** The title as read: Markdown links as their text (for sorting, search and notifications). */
export const plainTitle = (title: string) =>
  titleParts(title)
    .map((p) => p.text)
    .join('');
