/**
 * What an external calendar's event card shows (EventDetails, Rv6Ratd8): its description as text
 * with clickable links (web, mail, phone; Google's HTML links kept), without the join block a
 * call button replaces (Proton's ~-~%~!~ and Google's -::~:~::~ marker lines and what's between
 * them), the call service's name, the map link and the user's own answer. Only text and checked
 * hrefs come out: nothing from a calendar is ever put on the page as HTML.
 */
import type { CalendarOccurrence, EventAttendee } from '@ensydo/kernel/calendar';

export type DescPart = { text: string; href?: string };

/** Only web, mail and phone links open; anything else stays text. */
export function eventHref(url: string): string | null {
  const raw = url.trim();
  if (/^tel:/i.test(raw)) {
    const digits = raw.slice(4).replace(/[^\d+*#,;]/g, '');
    return /\d{3,}/.test(digits) ? `tel:${digits}` : null;
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw)
    ? raw
    : /^www\./i.test(raw)
      ? `https://${raw}`
      : null;
  if (!withScheme) return null;
  try {
    const u = new URL(withScheme);
    return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1));
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return ENTITIES[e.toLowerCase()] ?? whole;
  });
}

const BLOCK_END = /^\/(p|div|li|ul|ol|h[1-6]|tr|table|blockquote)$/i;

/**
 * The tags that make a description HTML. Anything else in <…> is text: Outlook's plain text has
 * "Join<https://teams…>" and "Ann <ann@example.com>".
 */
const TAGS =
  'a|abbr|b|blockquote|body|br|code|div|em|font|h[1-6]|head|hr|html|i|img|li|meta|ol|p|pre|s|small|span|strike|strong|style|script|sub|sup|table|tbody|td|th|thead|title|tr|u|ul';
const KNOWN_TAG = new RegExp(`^(${TAGS})$`, 'i');
const HAS_TAG = new RegExp(`<\\/?(${TAGS})(?=[\\s/>])[^>]*>`, 'i');
/** What's inside these never shows */
const HIDDEN = /<(style|script|head|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

/**
 * An HTML description (Google writes them) as parts: tags dropped, line breaks for <br> and
 * block ends, "• " for list items, <a href> kept as links (when their href is one we open).
 */
function htmlParts(html: string): DescPart[] {
  const out: DescPart[] = [];
  let link: { href: string | null; text: string } | null = null;
  const text = (t: string) => {
    if (!t) return;
    if (link) link.text += t;
    else out.push({ text: t });
  };
  const TAG = /<\s*(\/?)\s*([a-z][a-z0-9]*)(?=[\s/>])([^>]*)>|<!--[\s\S]*?-->/gi;
  html = html.replace(HIDDEN, '');
  let last = 0;
  for (const m of html.matchAll(TAG)) {
    text(decodeEntities(html.slice(last, m.index)).replace(/[ \t]*\n[ \t]*/g, ' '));
    last = m.index + m[0].length;
    const [, close, name = '', attrs = ''] = m;
    const tag = `${close}${name.toLowerCase()}`;
    // Not a tag we know: text ("<https://…>" in a mixed description)
    if (name && !KNOWN_TAG.test(name)) text(decodeEntities(m[0]));
    else if (tag === 'br') text('\n');
    else if (tag === 'li') text('\n• ');
    else if (BLOCK_END.test(tag)) text('\n');
    else if (tag === 'a') {
      const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const url = href ? decodeEntities(href[1] ?? href[2] ?? href[3] ?? '') : '';
      link = { href: url ? eventHref(url) : null, text: '' };
    } else if (tag === '/a' && link) {
      const l: { href: string | null; text: string } = link;
      link = null;
      const label = l.text.trim() ? l.text : (l.href ?? '');
      out.push(l.href ? { text: label, href: l.href } : { text: label });
    }
  }
  text(decodeEntities(html.slice(last)).replace(/[ \t]*\n[ \t]*/g, ' '));
  if (link) out.push({ text: (link as { text: string }).text });
  return out;
}

// A web or mail link, an address, or a phone number in international form
const PLAIN_LINK =
  /\b((?:https?:\/\/|mailto:|tel:|www\.)[^\s<>]*[^\s<>.,;:!?'")\]])|\b([\w.+-]+@[\w-]+(?:\.[\w-]+)+)\b|(\+\d[\d ()/-]{6,}\d)/gi;

/** Plain text as parts, its links found */
function linkify(text: string): DescPart[] {
  const out: DescPart[] = [];
  let last = 0;
  for (const m of text.matchAll(PLAIN_LINK)) {
    const [whole, url, mail, phone] = m;
    const href = url
      ? eventHref(url)
      : mail
        ? eventHref(`mailto:${mail}`)
        : eventHref(`tel:${phone}`);
    if (!href) continue;
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ text: whole, href });
    last = m.index + whole.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** A line that marks a join block: Proton's "~-~-~%~!~%~!~", Google's "-::~:~::~:~::-" */
const isMarker = (line: string) => {
  const t = line.trim();
  return t.length >= 10 && t.includes('~') && /^[~\-:%!]+$/.test(t);
};

/**
 * The text without the join block (from a marker line to the next, both included, or just a
 * marker line left alone), when the event has a join button to replace it.
 */
function withoutJoinBlock(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!isMarker(lines[i]!)) {
      out.push(lines[i]!);
      continue;
    }
    const end = lines.findIndex((l, j) => j > i && isMarker(l));
    if (end !== -1) i = end;
  }
  return out.join('\n');
}

/**
 * The description as the card shows it: text and links, the join block out when `joinUrl` is
 * there (the button replaces it), blank runs shortened. Null when nothing's left.
 */
export function descriptionParts(
  raw: string | null | undefined,
  joinUrl: string | null | undefined,
): DescPart[] | null {
  const source = raw?.replace(/\r\n?/g, '\n').trim();
  if (!source) return null;
  const isHtml = HAS_TAG.test(source);
  let parts = isHtml ? htmlParts(source) : [{ text: source }];
  // The join block works on the text: links inside it go with it.
  if (joinUrl) {
    const joined = parts.map((p) => p.text).join('');
    if (joined.split('\n').some(isMarker)) {
      const kept = withoutJoinBlock(joined);
      // Keep the links of what's left (HTML ones by their text, which stays the same)
      const links = parts.filter((p) => p.href);
      parts = [{ text: kept }];
      for (const l of links) {
        parts = parts.flatMap((p) => {
          if (p.href) return [p];
          const at = p.text.indexOf(l.text);
          if (at === -1 || !l.text) return [p];
          return [
            { text: p.text.slice(0, at) },
            l,
            { text: p.text.slice(at + l.text.length) },
          ].filter((x) => x.text);
        });
      }
    }
  }
  // Plain text gets its links found
  parts = parts.flatMap((p) => (p.href ? [p] : linkify(p.text)));
  // Tidy: no blank runs, no space at the ends
  const tidy: DescPart[] = [];
  for (const p of parts) {
    const text = p.href ? p.text : p.text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
    const prev = tidy.at(-1);
    if (prev && !prev.href && !p.href) prev.text = (prev.text + text).replace(/\n{3,}/g, '\n\n');
    else tidy.push({ ...p, text });
  }
  if (tidy[0] && !tidy[0].href) tidy[0].text = tidy[0].text.trimStart();
  const end = tidy.at(-1);
  if (end && !end.href) end.text = end.text.trimEnd();
  const out = tidy.filter((p) => p.text);
  return out.length ? out : null;
}

/** The description as plain text with its links' addresses (Make task copies it) */
export function descriptionText(
  raw: string | null | undefined,
  joinUrl: string | null | undefined,
): string {
  return (descriptionParts(raw, joinUrl) ?? [])
    .map((p) =>
      !p.href || p.href === p.text || p.href.replace(/^(mailto|tel):/, '') === p.text
        ? p.text
        : p.href.startsWith('http')
          ? `[${p.text}](${p.href})`
          : p.text,
    )
    .join('');
}

const SERVICES: [RegExp, string][] = [
  [/(^|\.)meet\.google\.com$/, 'Google Meet'],
  [/(^|\.)zoom(gov)?\.(us|com)$/, 'Zoom'],
  [/^teams\.(microsoft|live)\.com$/, 'Microsoft Teams'],
  [/(^|\.)webex\.com$/, 'Webex'],
  [/^meet\.proton\.me$/, 'Proton Meet'],
  [/^(meet\.jit\.si|8x8\.vc)$/, 'Jitsi Meet'],
  [/(^|\.)whereby\.com$/, 'Whereby'],
  [/(^|\.)gotomeeting\.com$|^meet\.goto\.com$/, 'GoTo Meeting'],
];

/** The call service of a join link ("Proton Meet"), or null for one we don't name */
export function joinService(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return SERVICES.find(([re]) => re.test(host))?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Where the location opens: a link as the location opens itself; an exact spot (GEO) a map pin;
 * else a map search for the text. Null without a location or spot.
 */
export function locationHref(
  location: string | null | undefined,
  geo: { lat: number; lon: number } | null | undefined,
): string | null {
  const text = location?.trim();
  if (text && /^(https?:\/\/|www\.)\S+$/i.test(text)) return eventHref(text);
  if (geo)
    return `https://www.openstreetmap.org/?mlat=${geo.lat}&mlon=${geo.lon}#map=17/${geo.lat}/${geo.lon}`;
  return text ? `https://www.openstreetmap.org/search?query=${encodeURIComponent(text)}` : null;
}

/** The user's own answer to an event (they're among its guests by one of `mine`), or null */
export function myAnswer(
  e: Pick<CalendarOccurrence, 'attendees'>,
  mine: readonly (string | null | undefined)[],
): EventAttendee['status'] | null {
  const own = new Set(mine.filter((a): a is string => !!a).map((a) => a.trim().toLowerCase()));
  return e.attendees?.find((a) => own.has(a.email))?.status ?? null;
}

/** The guests' answers counted ("3 yes · 1 maybe"), organizer included */
export function answerCounts(attendees: readonly EventAttendee[]) {
  const counts = { yes: 0, no: 0, maybe: 0, pending: 0 };
  for (const a of attendees) counts[a.status]++;
  return counts;
}
