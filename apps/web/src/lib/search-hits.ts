/**
 * What search shows of a hit: the words found, marked, in the title and in a bit of the text
 * around them when they're in the description, checklist or a comment (SearchDialog). The marks
 * come from core's matcher (match.ts: case, accents, ß, umlauts as ae/oe/ue, typos when the
 * search fell back to them), so they show what search matched, on the text as written.
 */
import { anyAddress, asRead, hideEscapes, replaceLinks } from './text-marks';
import { matchesAny, matchRanges, searchWords, type SearchWord } from '@ensydo/kernel';

export type Piece = { text: string; hit: boolean };

/** The query's words, prepared like core's search does (match.ts): no typos allowed */
export const queryWords = (query: string): SearchWord[] => searchWords(query);

/** Where the words are in `text`, as [start, end) ranges of it, merged and in order */
const ranges = matchRanges;

function pieces(text: string, rs: [number, number][]): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const [a, b] of rs) {
    if (a > at) out.push({ text: text.slice(at, a), hit: false });
    out.push({ text: text.slice(a, b), hit: true });
    at = b;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}

/** `text` with the words marked */
export function highlight(text: string, words: SearchWord[]): Piece[] {
  return pieces(text, ranges(text, words));
}

/** Whether `text` has any of the words */
export const hasAny = (text: string, words: SearchWord[]) => matchesAny(text, words);

/**
 * Markdown as it reads: no markers, links as their text, one line. Good enough for a snippet;
 * the task itself shows it formatted.
 */
export function plainMarkdown(md: string): string {
  const label = (text: string) => text;
  const text = replaceLinks(
    hideEscapes(md),
    { loose: true, pictures: 'only', address: anyAddress() },
    label,
  );
  const plain = replaceLinks(text, { loose: true, address: anyAddress() }, label)
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|\W)[*_](\S[^*_]*\S|\S)[*_](?=\W|$)/g, '$1$2');
  return asRead(plain).replace(/\s+/g, ' ').trim();
}

/**
 * The bit of `text` around the first of the words in it: about `radius` characters before it and
 * `after` after, cut at a space where there's one near, with … where it was cut. Null when none
 * is in it.
 */
export function snippet(
  text: string,
  words: SearchWord[],
  radius = 36,
  after = radius * 2,
): Piece[] | null {
  const rs = ranges(text, words);
  const first = rs[0];
  if (!first) return null;
  // Near the end, the window starts earlier instead of cutting a text that would fit.
  let start = Math.max(0, Math.min(first[0] - radius, text.length - radius - after));
  let end = Math.min(text.length, first[1] + after);
  if (start > 0) {
    const space = text.indexOf(' ', start);
    if (space !== -1 && space < first[0]) start = space + 1;
  }
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end);
    if (space > first[1]) end = space;
  }
  const inside = rs
    .filter(([a, b]) => b > start && a < end)
    .map(([a, b]): [number, number] => [Math.max(a, start) - start, Math.min(b, end) - start]);
  const out = pieces(text.slice(start, end), inside);
  if (start > 0) out.unshift({ text: '…', hit: false });
  if (end < text.length) out.push({ text: '…', hit: false });
  return out;
}
