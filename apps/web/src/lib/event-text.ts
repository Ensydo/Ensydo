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

// (From the first space of a run only: from each, a long run without a break took seconds.)
const BEFORE_BREAK = /(?<![ \t])[ \t]+\n/g;
const AROUND_BREAK = /(?:(?<![ \t])[ \t]+)?\n[ \t]*/g;

const BLOCK_END = /^\/(p|div|li|ul|ol|h[1-6]|tr|table|blockquote)$/i;

/**
 * The tags that make a description HTML. Anything else in <…> is text: Outlook's plain text has
 * "Join<https://teams…>" and "Ann <ann@example.com>".
 */
const TAGS =
  'a|abbr|b|blockquote|body|br|code|div|em|font|h[1-6]|head|hr|html|i|img|li|meta|ol|p|pre|s|small|span|strike|strong|style|script|sub|sup|table|tbody|td|th|thead|title|tr|u|ul';
const KNOWN_TAG = new RegExp(`^(${TAGS})$`, 'i');
/** A tag's start; it's one when a `>` follows (`<\/?(TAGS)(?=[\s/>])[^>]*>`) */
const TAG_START = new RegExp(`<\\/?(${TAGS})(?=[\\s/>])`, 'i');

/**
 * Whether a description is HTML. The first tag's start decides: a `>` after it is one after
 * every later one too (the last `>` is checked, not a scan to the end at every `<`).
 */
function hasTag(s: string): boolean {
  const m = TAG_START.exec(s);
  return !!m && s.lastIndexOf('>') >= m.index + m[0].length;
}

/** What's inside these never shows (`<(style|script|head|title)\b[^>]*>[\s\S]*?<\/\1\s*>`) */
const HIDDEN_OPEN = /<(style|script|head|title)\b/iy;
const HIDDEN_CLOSE: Record<string, RegExp> = {
  style: /<\/style\s*>/gi,
  script: /<\/script\s*>/gi,
  head: /<\/head\s*>/gi,
  title: /<\/title\s*>/gi,
};

/**
 * The description without what's hidden, as `html.replace(HIDDEN, '')` with each scan done once:
 * an open tag needs a `>` (none past the last one), and a name whose closing tag wasn't found
 * after one isn't after a later one either.
 */
function withoutHidden(html: string): string {
  const lastGt = html.lastIndexOf('>');
  const unclosed = new Set<string>();
  let out = '';
  let from = 0;
  for (let at = html.indexOf('<'); at !== -1 && at < lastGt; at = html.indexOf('<', at + 1)) {
    HIDDEN_OPEN.lastIndex = at;
    const open = HIDDEN_OPEN.exec(html);
    const name = open?.[1]?.toLowerCase();
    if (!name || unclosed.has(name)) continue;
    const openEnd = html.indexOf('>', HIDDEN_OPEN.lastIndex);
    if (openEnd === -1) continue;
    const close = HIDDEN_CLOSE[name]!;
    close.lastIndex = openEnd + 1;
    if (!close.exec(html)) {
      unclosed.add(name);
      continue;
    }
    out += html.slice(from, at);
    from = close.lastIndex;
    at = from - 1;
  }
  return out + html.slice(from);
}

/** A tag or a comment at a `<` (`<\s*(\/?)\s*([a-z][a-z0-9]*)(?=[\s/>])([^>]*)>|<!--[\s\S]*?-->`) */
const TAG_AT = /<\s*(\/?)\s*([a-z][a-z0-9]*)(?=[\s/>])([^>]*)>/iy;
const COMMENT_AT = /<!--[\s\S]*?-->/y;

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
  html = withoutHidden(html);
  // Each `<` tried once, as matchAll would; both end on a `>`, a comment on a `-->`: past the last
  // one there's none (not a scan to the end at every `<`).
  const lastGt = html.lastIndexOf('>');
  const lastCommentEnd = html.lastIndexOf('-->');
  let last = 0;
  for (let at = html.indexOf('<'); at !== -1 && at < lastGt; at = html.indexOf('<', at)) {
    TAG_AT.lastIndex = at;
    COMMENT_AT.lastIndex = at;
    const m =
      TAG_AT.exec(html) ??
      (lastCommentEnd >= at + 4 && html.startsWith('<!--', at) ? COMMENT_AT.exec(html) : null);
    if (!m) {
      at++;
      continue;
    }
    text(decodeEntities(html.slice(last, at)).replace(AROUND_BREAK, ' '));
    last = at + m[0].length;
    at = last;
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
  text(decodeEntities(html.slice(last)).replace(AROUND_BREAK, ' '));
  if (link) out.push({ text: (link as { text: string }).text });
  return out;
}

// A web or mail link, an address, or a phone number in international form: together
// `\b(URL)|\b(MAIL)\b|(PHONE)` (gi), tried in this order at each position
const URL_AT = /\b(?:https?:\/\/|mailto:|tel:|www\.)[^\s<>]*[^\s<>.,;:!?'")\]]/iy;
const MAIL_AT = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/iy;
const MAIL_RUN = /[\w.+-]*/y;
const PHONE_AT = /\+\d[\d ()/-]{6,}\d/y;

const isWord = (c: string | undefined) => !!c && /\w/.test(c);

/**
 * Plain text as parts, its links found (what `matchAll` of the three together finds). An address
 * is tried once per run of `[\w.+-]`: every start inside the run fails as its first does (same
 * `@`, same host), so it isn't tried again at each word boundary (that was quadratic).
 */
function linkify(text: string): DescPart[] {
  const out: DescPart[] = [];
  let last = 0;
  let noMailBefore = 0;
  const at = (re: RegExp, i: number) => {
    re.lastIndex = i;
    return re.exec(text)?.[0];
  };
  for (let i = 0; i < text.length;) {
    let href: string | null = null;
    let whole = at(URL_AT, i);
    if (whole) href = eventHref(whole);
    else {
      // The address's \b: tried (and its run skipped) only where one is
      if (i >= noMailBefore && isWord(text[i - 1]) !== isWord(text[i])) {
        whole = at(MAIL_AT, i);
        if (whole) href = eventHref(`mailto:${whole}`);
        else noMailBefore = i + Math.max(1, at(MAIL_RUN, i)!.length);
      }
      if (!whole) {
        whole = at(PHONE_AT, i);
        if (whole) href = eventHref(`tel:${whole}`);
      }
    }
    if (!whole) {
      i++;
      continue;
    }
    if (href) {
      if (i > last) out.push({ text: text.slice(last, i) });
      out.push({ text: whole, href });
      last = i + whole.length;
    }
    i += whole.length;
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
  const isHtml = hasTag(source);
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
  // Tidy: no blank runs, no space at the ends. Blank runs are shortened once a run of text is
  // whole: the same as after each join (shortening twice changes nothing), in one pass.
  const tidy: DescPart[] = [];
  for (const p of parts) {
    const text = p.href ? p.text : p.text.replace(BEFORE_BREAK, '\n');
    const prev = tidy.at(-1);
    if (prev && !prev.href && !p.href) prev.text += text;
    else tidy.push({ ...p, text });
  }
  for (const p of tidy) if (!p.href) p.text = p.text.replace(/\n{3,}/g, '\n\n');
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
