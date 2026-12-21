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
/** Lower case, without accents, ß as ss, ä as a: "Straße Café" → "strasse cafe" */
export declare const fold: (s: string) => string;
/**
 * Like `fold`, but ä/ö/ü as ae/oe/ue ("Müll" → "muell"). For text without a/o/u umlauts it's
 * `fold`'s result.
 */
export declare const foldUmlauts: (s: string) => string;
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
export declare function queryWords(query: string): Word[];
/** The words with a typo allowed where they're long enough */
export declare const withTypos: (words: Word[]) => Word[];
/** Whether a typo-tolerant search has anything to try (a word of 5+ letters) */
export declare const typoWorthy: (words: Word[]) => boolean;
/** Whether the folded text has a word starting at `i` */
export declare const startsWord: (text: string, i: number) => boolean;
/** Where `word` is in `text` from `from` on (only at word starts with `start`), or -1 */
export declare function find(text: string, word: string, start: boolean, from?: number): number;
/**
 * Whether `a` and `b` are at most one edit apart: one letter changed, added or left out, or two
 * neighbours swapped.
 */
export declare function oneEdit(a: string, b: string): boolean;
/** A text folded both ways, for `hits` */
export interface Folded {
  plain: string;
  /** `foldUmlauts` of it; null when it has no umlauts (then the same as `plain`) */
  umlauts: string | null;
}
export declare const folded: (text: string) => Folded;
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
export declare function hits(t: Folded, w: Word, limit?: number): Generator<Hit>;
/** Whether the text has the word (see `hits`) */
export declare function has(t: Folded, w: Word): boolean;
/**
 * About how many places the words are in, from `from` on (and `umlautFrom` in `t.umlauts`), at
 * most `cap`: hits of several words that overlap count once, and of the two folded texts the one
 * with more (each has the same places, spelled two ways). For the "+N more" of a found task: no
 * ranges mapped back onto the text (`ranges`), and no fold when `t` is at hand (tasks.ts keeps
 * one per task).
 */
export declare function countHits(
  t: Folded,
  words: Word[],
  cap?: number,
  from?: number,
  umlautFrom?: number,
): number;
/** Whether `text` has every word */
export declare const hasAll: (text: string, words: Word[]) => boolean;
/** Whether `text` has any of the words */
export declare const hasAny: (text: string, words: Word[]) => boolean;
/** Where the words are in `text`, as [start, end) ranges of it, merged and in order */
export declare function ranges(text: string, words: Word[]): [number, number][];
