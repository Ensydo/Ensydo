/** Lower case, without accents: "Café" finds "cafe". */
export const fold = (s: string) =>
  // Plain ASCII (most text) has no accents to take off: far quicker over thousands of tasks.
  ASCII.test(s) ? s.toLowerCase() : s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
// eslint-disable-next-line no-control-regex -- the whole ASCII range on purpose
const ASCII = /^[\x00-\x7f]*$/;

/** The letters of `term` appear in `text` in that order (gaps allowed): "rpt" finds "report". */
function subsequence(term: string, text: string): boolean {
  let at = 0;
  for (const c of term) {
    at = text.indexOf(c, at) + 1;
    if (!at) return false;
  }
  return true;
}

/**
 * Whether a task's text matches what was typed in the page filter. Every word must match: in the
 * title loosely (its letters in order), in the description and tags as written. Both are folded
 * (case, accents).
 */
export function fuzzyMatches(query: string, title: string, rest: string[] = []): boolean {
  return fuzzyMatcher(query)(fold(title), rest.map(fold));
}

/**
 * fuzzyMatches for many texts: the query folded once, the texts given already folded (fold),
 * so a filter over thousands of tasks can keep their folded text.
 */
export function fuzzyMatcher(query: string): (title: string, rest: string[]) => boolean {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  return (t, others) => terms.every((w) => subsequence(w, t) || others.some((o) => o.includes(w)));
}
