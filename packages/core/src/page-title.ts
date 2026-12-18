/**
 * A web page's title from its HTML (u16iJLeB): the server's pass-through
 * (crates/ensydo-server/src/link_title.rs) and the Android app, which fetches pages itself, read it
 * the same way.
 */

/** Longer titles are cut */
export const MAX_TITLE_LENGTH = 300;

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  middot: '·',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
};

/** HTML character references in a title (numeric, and the common named ones). */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, ref: string) => {
    if (ref[0] === '#') {
      const code =
        ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : Number(ref.slice(1));
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : whole;
    }
    return NAMED[ref.toLowerCase()] ?? whole;
  });
}

const metaContent = (html: string, prop: string) => {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!new RegExp(`(?:property|name)\\s*=\\s*["']?${prop}["'\\s/>]`, 'i').test(tag)) continue;
    const content = /content\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if (content) return content[1] ?? content[2];
  }
  return undefined;
};

/** A page's title from its HTML: `<title>`, else `og:title`/`twitter:title`; null if none. */
export function pageTitle(html: string): string | null {
  // Not one inside an inline SVG (its <title> is an image's caption).
  const outside = html.replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, '');
  const candidates = [
    /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(outside)?.[1],
    metaContent(outside, 'og:title'),
    metaContent(outside, 'twitter:title'),
  ];
  for (const raw of candidates) {
    if (raw === undefined) continue;
    const title = decodeEntities(raw.replace(/<[^>]*>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (!title) continue;
    return title.length > MAX_TITLE_LENGTH ? `${title.slice(0, MAX_TITLE_LENGTH - 1)}…` : title;
  }
  return null;
}
