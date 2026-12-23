import { Lexer } from 'marked';

/**
 * The signs in a line of Markdown, found without going through the rest of the text again for each:
 * what `markdown-parser.ts` puts in the place of marked's own searches. They read the same; where
 * a search can't be saved, its length is taken off a `Search`.
 */

/** Characters that may still be gone through for ends that aren't there, in one text */
export interface Search {
  left: number;
}

const SPACE = /\s/;
const SIGN = /[\p{P}\p{S}]/u;
const LEFT = 1;
const RIGHT = 2;
const EITHER = 3;

/** The character that ends at `at` */
function charBefore(text: string, at: number): string {
  const low = text.charCodeAt(at - 1);
  return at > 1 && low >= 0xdc00 && low <= 0xdfff ? text.slice(at - 2, at) : text.slice(at - 1, at);
}
export const charAt = (text: string, at: number) =>
  at < text.length ? String.fromCodePoint(text.codePointAt(at)!) : '';

/**
 * Which end of a mark a run of `*`, `_` or `~` can be, by what's around it: marked's
 * `emStrongRDelimAst`, `emStrongRDelimUnd` and `delRDelim`.
 */
function sideOf(sign: string, before: string, after: string): number {
  // (To `*`, a `~` is a letter: `**~~a~~**`.)
  const kind = (c: string) =>
    !c || SPACE.test(c) ? 'space' : (sign === '*' && c === '~') || !SIGN.test(c) ? 'word' : 'sign';
  const [left, right] = [kind(before), kind(after)];
  if (left === 'word') return right !== 'word' ? RIGHT : sign === '_' ? 0 : EITHER;
  if (right === 'word') return LEFT;
  if (left === 'space') return right === 'sign' ? LEFT : 0;
  return right === 'space' ? RIGHT : EITHER;
}

/** Finds the first of many numbers that's small enough, in a few steps */
class Lowest {
  private readonly tree: Int32Array;
  private readonly size: number;
  constructor(values: Int32Array) {
    let size = 1;
    while (size < values.length) size *= 2;
    this.size = size;
    this.tree = new Int32Array(2 * size).fill(2 ** 31 - 1);
    this.tree.set(values, size);
    for (let i = size - 1; i > 0; i--)
      this.tree[i] = Math.min(this.tree[2 * i]!, this.tree[2 * i + 1]!);
  }
  /** The first place from `from` on with at most `most`, -1 for none */
  first(from: number, most: number): number {
    if (from >= this.size) return -1;
    let i = from + this.size;
    while (this.tree[i]! > most) {
      while (i & 1) i >>= 1;
      if (!i) return -1;
      i++;
    }
    while (i < this.size) i = this.tree[2 * i]! <= most ? 2 * i : 2 * i + 1;
    return i - this.size;
  }
}

/** The runs of one sign in a text, and which of them ends a mark */
class Runs {
  readonly starts: number[] = [];
  readonly lengths: number[] = [];
  private readonly sides: number[] = [];
  /** By a mark's length modulo 3 (some runs can't end some marks) */
  private readonly sums: { open: Int32Array; skipped: Int32Array; lowest: Lowest }[] = [];

  constructor(text: string, sign: string, only?: number) {
    for (let at = 0; (at = text.indexOf(sign, at)) >= 0;) {
      const start = at;
      while (text[at] === sign) at++;
      if (only && at - start !== only) continue;
      this.starts.push(start);
      this.lengths.push(at - start);
      this.sides.push(sideOf(sign, charBefore(text, start), charAt(text, at)));
    }
  }

  /** The first run that starts at `at` or later */
  from(at: number): number {
    let low = 0;
    let high = this.starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.starts[middle]! < at) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  private sumsFor(rest: number) {
    return (this.sums[rest] ??= (() => {
      const count = this.starts.length;
      const open = new Int32Array(count + 1);
      const skipped = new Int32Array(count + 1);
      for (let i = 0; i < count; i++) {
        const length = this.lengths[i]!;
        const side = this.sides[i]!;
        const skip = side === EITHER && rest > 0 && (rest + length) % 3 === 0;
        const step = side === LEFT ? length : side && !skip ? -length : 0;
        open[i + 1] = open[i]! + step;
        skipped[i + 1] = skipped[i]! + (skip ? length : 0);
      }
      return { open, skipped, lowest: new Lowest(open) };
    })());
  }

  /** The run that ends the mark whose `length` signs are right before the run `first`, and how much of it */
  end(first: number, length: number, threes = true): { at: number; length: number } | undefined {
    const { open, skipped, lowest } = this.sumsFor(threes ? length % 3 : 0);
    const found = lowest.first(first + 1, open[first]! - length);
    if (found < 0) return undefined;
    const run = this.lengths[found - 1]!;
    const over = length + open[found]! - open[first]!;
    const between = skipped[found]! - skipped[first]!;
    return { at: this.starts[found - 1]!, length: Math.min(run, run + over + between) };
  }
}

/** What's known about one piece of text while its signs are read */
export class Signs {
  private masked: string | undefined;
  private runs: Record<string, Runs> = {};
  private readonly lasts = new Map<string, number>();
  /** Where the last run of so many ` is */
  private codes: Map<number, number> | undefined;
  private run = { from: -1, to: -1 };

  constructor(readonly text: string) {}

  private runsOf(sign: string, only?: number) {
    return (this.runs[sign + (only ?? '')] ??= new Runs(this.masked!, sign, only));
  }

  /** Whether `end` comes anywhere after the start of `src`, the rest of the text */
  ahead(src: string, end: string): boolean {
    let last = this.lasts.get(end);
    if (last === undefined) this.lasts.set(end, (last = this.text.lastIndexOf(end)));
    return last >= this.text.length - src.length;
  }

  /** Whether the code `src` starts with ends anywhere */
  codeEnds(src: string): boolean {
    if (!this.codes) {
      this.codes = new Map();
      for (const { 0: run, index } of this.text.matchAll(/`+/g)) this.codes.set(run.length, index);
    }
    const last = this.codes.get(this.runLength(src)) ?? -1;
    return last > this.text.length - src.length;
  }

  /** How many of its first sign `src` starts with */
  runLength(src: string): number {
    const at = this.text.length - src.length;
    if (at < this.run.from || at >= this.run.to) {
      let to = 1;
      while (src[to] === src[0]) to++;
      this.run = { from: at, to: at + to };
    }
    return this.run.to - at;
  }

  /**
   * How long the mark is whose `length` signs `src` starts with, and how many signs end it. `masked`
   * is the whole text with everything covered that isn't a mark.
   */
  mark(src: string, masked: string, length: number): { all: number; end: number } | undefined {
    if (this.masked !== masked) {
      this.masked = masked;
      this.runs = {};
    }
    const sign = src[0]!;
    const from = Math.max(0, masked.length - src.length + length);
    const runs = this.runsOf(sign, sign === '~' ? length : undefined);
    let first = runs.from(from + 1);
    if (sign !== '~') first += this.orphan(sign, from) ? 1 : 0;
    const end = runs.end(first, length, sign !== '~');
    return end && { all: length + end.at - from + end.length, end: end.length };
  }

  /** Whether the next `sign` is alone in a mark of the other one (`__a * b__`): it ends nothing */
  private orphan(sign: string, from: number): boolean {
    const own = this.runsOf(sign);
    const other = this.runsOf(sign === '*' ? '_' : '*');
    const alone = own.from(from);
    const opens = other.from(from);
    const [at = Infinity, next = Infinity] = [own.starts[alone], own.starts[alone + 1]];
    const [start = Infinity, end = Infinity] = [other.starts[opens], other.starts[opens + 1]];
    return (
      own.lengths[alone] === 1 &&
      other.lengths[opens] === 2 &&
      other.lengths[opens + 1]! >= 2 &&
      start < at &&
      at < end &&
      end < next
    );
  }
}

// (Two brackets deep, as marked reads them. Code of more than one ` can be read in two ways.)
const LABEL = /!?\[(?:[^[\]\\`]|\\[\s\S]|`(?!`)[^`]+`(?!`)|\[(?:[^[\]\\]|\\[\s\S])*\])*/y;
/**
 * What comes after `[…]` at `at`: where that is (its `(` or `[`), 0 if there's no such label, or
 * undefined if only marked can say.
 */
function labelEnd(text: string, at: number, search: Search): number | undefined {
  LABEL.lastIndex = at;
  const end = at + (LABEL.exec(text)?.[0].length ?? 0);
  if (text[end] === ']') return end + 1;
  search.left -= end - at;
  return text[end] === '`' ? undefined : 0;
}

const SPACES = /\s*/y;
const HREF = /[^ \t\n\x00-\x1f]*/y; // eslint-disable-line no-control-regex
const TITLES: Record<string, RegExp> = {
  '"': /(?:\\[\s\S]|[^"\\])*/y,
  "'": /(?:\\[\s\S]|[^'\\])*/y,
  '(': /(?:\\[\s\S]|[^)\\])*/y,
};
const endOf = (sticky: RegExp, text: string, at: number) => {
  sticky.lastIndex = at;
  return at + (sticky.exec(text)?.[0].length ?? 0);
};

/** Where the `)` of the `(` before `from` is, if there's no space before it; -1 for nowhere */
function closing(text: string, from: number): number {
  let open = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i]!;
    if (c === ' ' || c < ' ' || c === '\x7f') return -1;
    if (c === '\\') i++;
    else if (c === '(') open++;
    else if (c === ')' && !open--) return i;
  }
  return -1;
}

/**
 * As much of `src` as marked needs for the link or image it starts with, undefined if it starts
 * with none; `failed` is what looking for it in vain costs.
 */
export function linkIn(
  src: string,
  signs: Signs,
  search: Search,
): { src: string; failed: number } | undefined {
  if (search.left <= 0 || !signs.ahead(src, '](')) return undefined;
  const label = labelEnd(src, 0, search);
  if (label === undefined) return { src, failed: src.length };
  if (!label || src[label] !== '(') return undefined;
  const start = endOf(SPACES, src, label + 1);
  if (src[start] === '<') return { src, failed: src.length };
  // (Not after a space: there may be a title alone.)
  const spaced = start > label + 1;
  const close = spaced ? -1 : closing(src, start);
  if (close >= 0) return { src: src.slice(0, close + 1), failed: close };
  const end = endOf(HREF, src, start);
  const after = endOf(SPACES, src, end);
  const next = src[after] ?? '';
  const titleAt = (at: number) => {
    const title = TITLES[src[at] ?? ''];
    return title ? endOf(title, src, at + 1) : 0;
  };
  const alone = spaced ? titleAt(start) : 0;
  const title = after > end ? titleAt(after) : 0;
  const failed = Math.max(after, alone, title);
  // (With brackets left open or escaped, marked still takes some.)
  const last = src.lastIndexOf(')', end - 1);
  if (last >= start || next === ')' || title || alone) return { src, failed };
  search.left -= failed;
  return undefined;
}

/** `src` up to where `[a]` ends at the latest, or all of it if it can be `[a][b]` */
export function referenceIn(src: string, signs: Signs, search: Search): string {
  if (search.left > 0 && signs.ahead(src, '][')) {
    const label = labelEnd(src, 0, search);
    if (label === undefined) search.left -= src.length;
    if (label === undefined || (label && src[label] === '[')) return src;
  }
  return src.slice(0, endOf(PLAIN_LABEL, src, src[0] === '!' ? 2 : 1) + 3);
}
const TO_BRACKET = /[^<>]*/y;
const PLAIN_LABEL = /(?:\\[\s\S]|[^[\]\\])*/y;

const { reflink, nolink, anyPunctuation } = Lexer.rules.inline.gfm;
const sticky = (regex: RegExp, more = '') =>
  new RegExp(regex.source.replace(/^\^/, '') + more, 'y');
const REFLINK = sticky(reflink);
const NOLINK = sticky(nolink, '(?!\\()');
const covered = (length: number) => `[${'a'.repeat(Math.max(0, length - 2))}]`;

/** `text` with every piece covered that `find` gives the end of, looking at each `signs` */
function cover(text: string, signs: RegExp, find: (at: number) => { end: number; hide: boolean }) {
  const out: string[] = [];
  let done = 0;
  signs.lastIndex = 0;
  for (let found; (found = signs.exec(text));) {
    const { end, hide } = find(found.index);
    if (hide) {
      out.push(text.slice(done, found.index), covered(end - found.index));
      done = end;
    }
    signs.lastIndex = Math.max(end, found.index + 1);
  }
  return done ? out.join('') + text.slice(done) : text;
}

/** Escapes covered as marked does it: after `\\😀`, which gets shorter, it leaves one character out */
function withoutEscapes(text: string): string {
  const escape = new RegExp(anyPunctuation.source, 'gu');
  const out: string[] = [];
  let done = 0;
  for (let found; (found = escape.exec(text));) {
    out.push(text.slice(done, found.index), '++');
    done = escape.lastIndex;
    escape.lastIndex += found[0].length - 2;
  }
  return out.join('') + text.slice(done);
}

/** Where a link or image without brackets in its text ends (`blockSkip` in marked), 0 for none */
function plainLinkEnd(text: string, at: number, search: Search): number {
  let i = at + 1;
  const fail = () => {
    search.left -= i - at;
    return 0;
  };
  for (;;) {
    const c = text[i];
    if (c === undefined || c === '[') return fail();
    if (c === ']') break;
    if (c === '`') {
      const end = codeEnd(text, i);
      if (!end) return fail();
      i = end;
    } else i++;
  }
  if (text[++i] !== '(') return fail();
  for (let open = 1; open;) {
    const c = text[++i];
    if (c === undefined || (c === '(' && ++open > 2)) return fail();
    if (c === '\\') {
      if (++i >= text.length) return fail();
    } else if (c === ')') open--;
  }
  return i + 1;
}

/** Where the code ends whose first ` is at `at`, 0 if the next run of them doesn't end it */
function codeEnd(text: string, at: number): number {
  let from = at;
  while (text[from] === '`') from++;
  const next = text.indexOf('`', from);
  if (next < 0) return 0;
  let to = next;
  while (text[to] === '`') to++;
  return to - next === from - at ? to : 0;
}

/**
 * The text with the links, escapes, code and tags in it covered, where `*` isn't a mark: marked's
 * own, which made the whole text anew for each of them.
 */
export function masked(
  text: string,
  links: ReadonlyMap<string | symbol, unknown>,
  search: Search,
): string {
  let out = text;
  if (links.size) {
    const references = new Signs(text).ahead(text, '][');
    out = cover(text, /!?\[/g, (at) => {
      if (search.left <= 0) return { end: at, hide: false };
      const label = references ? labelEnd(text, at, search) : 0;
      let found: RegExpExecArray | null = null;
      if (label === undefined || (label && text[label] === '[')) {
        REFLINK.lastIndex = at;
        found = REFLINK.exec(text);
        if (!found) search.left -= label === undefined ? text.length - at : label - at;
      }
      if (!found) {
        NOLINK.lastIndex = at;
        found = NOLINK.exec(text);
      }
      if (!found) return { end: at, hide: false };
      const [raw] = found;
      return { end: at + raw.length, hide: links.has(raw.slice(raw.lastIndexOf('[') + 1, -1)) };
    });
  }
  out = withoutEscapes(out);
  const plain = out;
  return cover(plain, /[[`<]/g, (at) => {
    let end = 0;
    if (plain[at] === '[') {
      if (search.left > 0) end = plainLinkEnd(plain, at, search);
    } else if (plain[at] === '`') {
      end = codeEnd(plain, at);
      if (!end) {
        // (The next run of them may start one.)
        let next = at;
        while (plain[next] === '`') next++;
        return { end: next, hide: false };
      }
    } else {
      const next = endOf(TO_BRACKET, plain, at + 1);
      if (plain[at + 1] !== ' ' && plain[next] === '>') end = next + 1;
    }
    return { end: end || at, hide: end > 0 };
  });
}
