/** Links in task titles: Markdown links (`[text](url)`) and plain URLs. */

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
// plain URL ("see https://x.org." ends before the dot). (A label is at most
// 2,000 characters, so a long title is read in one pass.)
const LINK =
  /\[([^\]\n]{1,2000})\]\(((?:[^()\s]|\([^()\s]*\))+)\)|\b((?:https?:\/\/|mailto:|www\.)[^\s<>]*[^\s<>.,;:!?'")\]])/gi;

/** Splits a title into text and links, for showing it. */
export function titleParts(title: string): TitlePart[] {
  const parts: TitlePart[] = [];
  let last = 0;
  for (const match of title.matchAll(LINK)) {
    const [whole, label, url, plain] = match;
    const href = safeHref((url ?? plain)!);
    if (!href) continue;
    if (match.index > last) parts.push({ text: title.slice(last, match.index) });
    parts.push({ text: label ?? plain!, href, from: match.index, to: match.index + whole.length });
    last = match.index + whole.length;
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

/** The title as read: Markdown links as their text (for sorting, search and notifications). */
export const plainTitle = (title: string) =>
  titleParts(title)
    .map((p) => p.text)
    .join('');
