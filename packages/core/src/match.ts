/**
 * How search matches words (yhph53in: our own matcher, no search library).
 * The rules live here so every client finds the same: the app's search and its marks
 * (apps/web search-hits.ts), the CLI's `--search` and MCP `search_tasks`.
 *
 * - Case, accents and ß don't matter: "cafe" finds "Café", "strasse" finds "Straße".
 * - ä/ö/ü also match ae/oe/ue, both ways: "muell" finds "Müll" and "Müll" finds "Muell". Only
 *   where one side has the umlaut, so "due" doesn't find "during".
 * - A word is found anywhere in a word ("port" finds "Report"); one that starts a word ranks
 *   higher (`tasks.ts` `search`). A single character only at a word's start ("r" finds
 *   "Report" and "the rest", not "port"; X5I8Y5Dw): one letter inside words matches nearly
 *   everything, and it's what's typed first.
 * - When nothing matches at all, words of 5+ letters may have one typo (a letter wrong, missing,
 *   extra or two swapped) against the start of a word: "meetnig" finds "meeting".
 */

/** What folding leaves alone that should still match its plain letters */
const LETTERS: Record<string, string> = {
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ς: 'σ',
};
const LETTER = /[ßæœøłđς]/g;
const UMLAUT = /([aou])̈/gi;

/** Any code unit past ASCII (surrogates too) */
const NOT_ASCII = /[\u0080-\uffff]/;
/** Runs of text that isn't ASCII */
const NON_ASCII = /[\u0080-\uffff]+/g;
const VOWEL = /[aou]/i;

/** Short runs folded before (dashes, arrows, an umlaut: the same few over and over) */
const runs = [new Map<string, string>(), new Map<string, string>()];

function foldRun(run: string, digraphs: boolean): string {
  if (run.length > 4) return foldRunNow(run, digraphs);
  const seen = runs[+digraphs]!;
  let out = seen.get(run);
  if (out === undefined) {
    if (seen.size > 2000) seen.clear();
    seen.set(run, (out = foldRunNow(run, digraphs)));
  }
  return out;
}

function foldRunNow(run: string, digraphs: boolean): string {
  let d = run.normalize('NFKD');
  if (digraphs) d = d.replace(UMLAUT, '$1e');
  return d
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(LETTER, (c) => LETTERS[c]!);
}

/**
 * Folds only the runs of text that isn't ASCII (NFKD works letter by letter, so that's the same
 * as folding it whole): most text is ASCII, and the marks' regex over all of it was most of a
 * first search's time (X5I8Y5Dw). An umlaut's dots written apart ("u" + U+0308) take the vowel
 * before the run along.
 */
function foldWith(s: string, digraphs: boolean): string {
  if (!NOT_ASCII.test(s)) return s.toLowerCase();
  return s
    .replace(NON_ASCII, (run, at: number) => {
      const before = s[at - 1];
      return digraphs && before && VOWEL.test(before)
        ? foldRun(before + run, true).slice(1)
        : foldRun(run, digraphs);
    })
    .toLowerCase();
}

/** Lower case, without accents, ß as ss, ä as a: "Straße Café" → "strasse cafe" */
export const fold = (s: string) => foldWith(s, false);

/**
 * Like `fold`, but ä/ö/ü as ae/oe/ue ("Müll" → "muell"). For text without a/o/u umlauts it's
 * `fold`'s result.
 */
export const foldUmlauts = (s: string) => foldWith(s, true);

/** A query word, prepared: folded both ways, and whether a typo is allowed */
export interface Word {
  /** Folded (`fold`) */
  plain: string;
  /** With the query's own umlauts as ae/oe/ue; `plain` when it has none */
  umlauts: string;
  /** One typo allowed (only when nothing matches without, and 5+ letters) */
  typo: boolean;
  /** Found only where a word starts: a single character (X5I8Y5Dw) */
  start: boolean;
}

/** The query's words, prepared for matching */
export function queryWords(query: string): Word[] {
  return query
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      const plain = fold(w);
      return { plain, umlauts: foldUmlauts(w), typo: false, start: [...plain].length === 1 };
    })
    .filter((w) => w.plain);
}

/** The words with a typo allowed where they're long enough */
export const withTypos = (words: Word[]): Word[] =>
  words.map((w) => ({ ...w, typo: [...w.plain].length >= 5 }));

/** Whether a typo-tolerant search has anything to try (a word of 5+ letters) */
export const typoWorthy = (words: Word[]) => withTypos(words).some((w) => w.typo);

const WORD_CHAR = /[\p{L}\p{N}]/u;
/** A letter or digit (ASCII without a regex: this runs for every hit) */
function isWordChar(c: string | undefined): boolean {
  if (c === undefined) return false;
  const n = c.charCodeAt(0);
  if (n < 128) return (n >= 97 && n <= 122) || (n >= 48 && n <= 57) || (n >= 65 && n <= 90);
  return WORD_CHAR.test(c);
}

/** Whether the folded text has a word starting at `i` */
export const startsWord = (text: string, i: number) => i === 0 || !isWordChar(text[i - 1]);

/** Where `word` is in `text` from `from` on (only at word starts with `start`), or -1 */
export function find(text: string, word: string, start: boolean, from = 0): number {
  let at = text.indexOf(word, from);
  if (start) while (at !== -1 && !startsWord(text, at)) at = text.indexOf(word, at + 1);
  return at;
}

/**
 * Whether `a` and `b` are at most one edit apart: one letter changed, added or left out, or two
 * neighbours swapped.
 */
export function oneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const n = a.length;
  const m = b.length;
  if (Math.abs(n - m) > 1) return false;
  let i = 0;
  while (i < n && i < m && a[i] === b[i]) i++;
  if (n === m) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  return n > m ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/**
 * The length of the start of `text` at `at` (a word start) that's one edit from `w`, or -1. The
 * same length first, then one longer, then one shorter.
 */
function typoAt(text: string, at: number, w: string): number {
  let end = at;
  while (end < text.length && isWordChar(text[end])) end++;
  for (const len of [w.length, w.length + 1, w.length - 1]) {
    if (len < 1 || at + len > end) continue;
    if (oneEdit(w, text.slice(at, at + len))) return len;
  }
  return -1;
}

/**
 * Where `w` may be in the folded `text` with one typo: calls `found(start, length)` for each word
 * start that's one edit from it (a place may come twice), until it returns true; returns whether
 * one did. Every such place has the word's first half or its second (less the middle letter)
 * unchanged, so only those places are tried. No generator or set: this runs on every task when
 * nothing matched without typos.
 */
function typoScan(text: string, w: string, found: (at: number, len: number) => boolean): boolean {
  const k = w.length >> 1;
  const head = w.slice(0, k);
  const tail = w.slice(k + 1);
  for (let i = text.indexOf(head); i !== -1; i = text.indexOf(head, i + 1)) {
    if (!startsWord(text, i)) continue;
    const len = typoAt(text, i, w);
    if (len > 0 && found(i, len)) return true;
  }
  for (let i = text.indexOf(tail); i !== -1; i = text.indexOf(tail, i + 1)) {
    // The word would start at most k + 2 letters before (one letter added before the tail).
    let at = i;
    while (at > 0 && isWordChar(text[at - 1]) && i - at <= k + 1) at--;
    if (i - at < k - 1 || !startsWord(text, at)) continue;
    const len = typoAt(text, at, w);
    if (len > 0 && found(at, len)) return true;
  }
  return false;
}

/** A text folded both ways, for `hits` */
export interface Folded {
  plain: string;
  /** `foldUmlauts` of it; null when it has no umlauts (then the same as `plain`) */
  umlauts: string | null;
}

export const folded = (text: string): Folded => {
  const plain = fold(text);
  if (!NOT_ASCII.test(text)) return { plain, umlauts: null };
  const umlauts = foldUmlauts(text);
  return { plain, umlauts: umlauts === plain ? null : umlauts };
};

/** A place a word was found: in which of the two folded texts, where, how long */
export interface Hit {
  inUmlauts: boolean;
  at: number;
  length: number;
}

/**
 * Every place `w` is in the text, at most `limit`: as typed in either fold, the query's umlauts as
 * ae/oe/ue in the plain one, then (with `w.typo`) one typo off.
 */
export function* hits(t: Folded, w: Word, limit = Infinity): Generator<Hit> {
  let n = 0;
  const all = function* (text: string, word: string, inUmlauts: boolean): Generator<Hit> {
    for (
      let at = find(text, word, w.start);
      at !== -1 && n < limit;
      at = find(text, word, w.start, at + 1)
    ) {
      n++;
      yield { inUmlauts, at, length: word.length };
    }
  };
  yield* all(t.plain, w.plain, false);
  if (t.umlauts !== null && w.umlauts !== w.plain) yield* all(t.umlauts, w.umlauts, true);
  else if (t.umlauts !== null) yield* all(t.umlauts, w.plain, true);
  if (w.umlauts !== w.plain) yield* all(t.plain, w.umlauts, false);
  if (w.typo) {
    const seen = new Map<number, number>();
    typoScan(t.plain, w.plain, (at, length) => {
      seen.set(at, length);
      return n + seen.size >= limit;
    });
    for (const [at, length] of seen) yield { inUmlauts: false, at, length };
  }
}

/** Whether the text has the word (see `hits`) */
export function has(t: Folded, w: Word): boolean {
  if (find(t.plain, w.plain, w.start) !== -1) return true;
  if (t.umlauts !== null && find(t.umlauts, w.umlauts, w.start) !== -1) return true;
  if (w.umlauts !== w.plain && find(t.plain, w.umlauts, w.start) !== -1) return true;
  return w.typo && typoScan(t.plain, w.plain, () => true);
}

/**
 * About how many places the words are in, from `from` on (and `umlautFrom` in `t.umlauts`), at
 * most `cap`: hits of several words that overlap count once, and of the two folded texts the one
 * with more (each has the same places, spelled two ways). For the "+N more" of a found task: no
 * ranges mapped back onto the text (`ranges`), and no fold when `t` is at hand (tasks.ts keeps
 * one per task).
 */
export function countHits(t: Folded, words: Word[], cap = 99, from = 0, umlautFrom = 0): number {
  const spans: [number, number][][] = [[], []];
  for (const w of words) {
    for (const h of hits(t, w, cap * 4)) {
      if (h.at >= (h.inUmlauts ? umlautFrom : from))
        spans[+h.inUmlauts]!.push([h.at, h.at + h.length]);
    }
  }
  const merged = spans.map((list) => {
    list.sort((a, b) => a[0] - b[0]);
    let n = 0;
    let end = -1;
    for (const [a, b] of list) {
      if (a >= end) n++;
      end = Math.max(end, b);
    }
    return n;
  });
  return Math.min(Math.max(...merged), cap);
}

/** Whether `text` has every word */
export const hasAll = (text: string, words: Word[]) => {
  const t = folded(text);
  return words.every((w) => has(t, w));
};

/** Whether `text` has any of the words */
export const hasAny = (text: string, words: Word[]) => {
  const t = folded(text);
  return words.some((w) => has(t, w));
};

/**
 * `text` folded one way with, for each folded character, the index in `text` it came from (one
 * past the end last), to map hits back onto the text as written. Folds letter by letter (with its
 * accents), which gives the same as folding it whole.
 */
function mapped(text: string, umlauts: boolean): { out: string; from: number[] } {
  let out = '';
  const from: number[] = [];
  for (const m of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const f = foldWith(m[0], umlauts);
    out += f;
    for (let k = 0; k < f.length; k++) from.push(m.index);
  }
  from.push(text.length);
  return { out, from };
}

/** Where the words are in `text`, as [start, end) ranges of it, merged and in order */
export function ranges(text: string, words: Word[]): [number, number][] {
  if (!words.length || !text) return [];
  const t = folded(text);
  const plain = mapped(text, false);
  const uml = t.umlauts === null ? null : mapped(text, true);
  const found: [number, number][] = [];
  for (const w of words) {
    for (const h of hits(t, w)) {
      const { from } = h.inUmlauts ? uml! : plain;
      // A hit that ends inside a folded letter (the "u" of "ue") takes the whole letter.
      let end = h.at + h.length;
      while (end < from.length - 1 && from[end] === from[end - 1]) end++;
      found.push([from[h.at]!, from[end]!]);
    }
  }
  found.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of found) {
    const last = merged.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  return merged;
}
