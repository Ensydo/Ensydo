/**
 * A description edited keeps the text of every block the edit didn't touch as it was written
 * (BynIksBc): `*` for a list stays `*`, a heading underlined stays so, and nothing is lost that the
 * editor can't hold (a link's title around a picture, what follows a code block's language).
 * Written anew are only the blocks that changed. `ensydo_core::markdown::serialize_over` does the
 * same for Android (fixtures/markdown/source.json).
 */
import type { JSONContent } from '@tiptap/core';
import type { MarkdownManager } from '@tiptap/markdown';
import type { Node } from '@tiptap/pm/model';
import { limitsOf } from './markdown-parser.js';

/** A block of the source: where it is (from its first line's start to its last one's end) and its nodes */
interface Piece {
  start: number;
  end: number;
  /** Its first node in the document read, and how many it is (a list of bullets and boxes: more) */
  at: number;
  count: number;
}

export interface Source {
  text: string;
  pieces: Piece[];
  /** The document read from it */
  nodes: readonly Node[];
  /** The text's end from a last block on that shows nothing (`<!-- … -->`) and isn't in `nodes` */
  closing: string;
  /** Reads a text as `nodes` were */
  read(markdown: string): readonly Node[];
  /** After which pieces (-1: before the first) there's text that is in none */
  apart?: readonly number[];
  /** The addresses given for links inside of pieces (a quote, a list) */
  inside?: ReadonlyMap<number, readonly string[]>;
  /** Whether the pieces from one to another read the same without what's around them */
  alone?: Map<string, boolean>;
  /** How many characters were read for that */
  readAgain?: number;
}

type Token = { type?: string; raw?: string };
/** What this needs of Tiptap's manager, whose types call it private */
interface Parser {
  parse(markdown: string): JSONContent;
  parseToken(token: Token, top?: boolean): JSONContent | JSONContent[] | null;
  createImplicitEmptyParagraphsFromSpace(token: Token, ...at: number[]): JSONContent[];
}

/** Where the blocks are in a text just read; `count`: the nodes they and the empty lines made */
interface Reading {
  markdown: string;
  text: string;
  pieces: Piece[];
  count: number;
  /** A block's text wasn't found */
  lost: boolean;
}
const readings = new WeakMap<object, Reading>();

/** An address given for links, as marked reads it: given twice, the second is no token */
const ADDRESS =
  /^ {0,3}\[(?:\\.|[^[\]\\])+\]: *(?:\n[ \t]*)?(?:<[^\n>]*>|[^<\s]\S*)(?:(?: +(?:\n[ \t]*)?| *\n[ \t]*)(?:"[^"]*"|'[^'\n]*'|\([^()]*\)))? *(?:\n+|$)/;

/** Where `raw` is in `text`, with nothing but empty lines and addresses between it and `from`, or -1 */
function next(text: string, raw: string, from: number): number {
  for (;;) {
    if (text.startsWith(raw, from)) return from;
    const skipped = ADDRESS.exec(text.slice(from, from + 4000))?.[0].length;
    if (skipped) from += skipped;
    else if (/\s/.test(text.charAt(from))) from++;
    else return -1;
  }
}

/** Has `manager` note where the blocks are in what it reads: `sourceOf` needn't read it again. */
export function noteBlocks(manager: MarkdownManager): MarkdownManager {
  const parser = manager as unknown as Parser;
  const { parse, parseToken, createImplicitEmptyParagraphsFromSpace } = parser;
  let reading: Reading | null = null;
  let from = 0;
  let depth = 0;
  const limits = limitsOf(manager.instance);
  const took = (token: Token, made: JSONContent[], block: boolean) => {
    if (!reading) return;
    const { text, pieces } = reading;
    const raw = token.raw ?? '';
    const at = next(text, raw, from);
    if (at < 0) reading.lost = true;
    from = Math.max(at, from);
    const body = raw.trim();
    if (block && body && made.length) {
      const first = from + raw.indexOf(body[0]!);
      // (With the spaces after it, which a list's text comes without.)
      const last = first + body.length;
      const end = last + /^[^\S\n]*(?=\n|$)|/.exec(text.slice(last, last + 100))![0].length;
      pieces.push({
        start: text.lastIndexOf('\n', first - 1) + 1,
        end,
        at: reading.count,
        count: made.length,
      });
    }
    from += raw.length;
    reading.count += made.length;
  };
  parser.parse = function (markdown) {
    const text = markdown.replace(/\r\n?/g, '\n');
    reading = { markdown, text, pieces: [], count: 0, lost: false };
    from = depth = 0;
    try {
      const parsed = parse.call(this, markdown);
      readings.set(manager, reading);
      return parsed;
    } finally {
      reading = null;
    }
  };
  // Of the blocks at the top only: those in them are read by the same functions.
  parser.parseToken = function (token, top) {
    depth++;
    if (limits) limits.converting = depth;
    try {
      const parsed = parseToken.call(this, token, top);
      if (depth === 1)
        took(token, parsed === null ? [] : Array.isArray(parsed) ? parsed : [parsed], true);
      return parsed;
    } finally {
      depth--;
      if (limits) limits.converting = depth;
    }
  };
  parser.createImplicitEmptyParagraphsFromSpace = function (token, ...at) {
    const made = createImplicitEmptyParagraphsFromSpace.call(this, token, ...at);
    if (!depth) took(token, made, false);
    return made;
  };
  return manager;
}

/**
 * Where the blocks of `nodes` are in `markdown`, which `manager` (`noteBlocks`) read last; null
 * when that can't be told
 */
export function sourceOf(
  manager: MarkdownManager,
  markdown: string,
  nodes: readonly Node[],
): Source | null {
  const reading = readings.get(manager);
  if (!reading || reading.lost || reading.markdown !== markdown) return null;
  const { count } = reading;
  let { text, pieces } = reading;
  let closing = '';
  const read = (part: string) => {
    const json = manager.parse(part);
    return json.content?.length ? nodes[0]!.type.schema.nodeFromJSON(json).children : [];
  };
  // (The empty line below a closing list may be left out of `nodes`: trailing-line.ts.)
  // (Nothing but addresses given for links: the editor has one empty line, the text none.)
  if (!count && nodes.length === 1 && !nodes[0]!.childCount)
    return { text, pieces, nodes: [], closing, read };
  if (count !== nodes.length && count !== nodes.length + 1) return null;
  const last = pieces.at(-1);
  if (last && last.at === nodes.length) {
    const rest = text.slice(0, last.start).trimEnd().length;
    closing = text.slice(rest);
    text = text.slice(0, rest);
    pieces = pieces.slice(0, -1);
  }
  let end = 0;
  for (const p of pieces) {
    if (p.start < end || p.at + p.count > nodes.length) return null;
    end = p.end;
  }
  return { text, pieces, nodes, closing, read };
}

/** Characters read again to see whether blocks can stand alone: past it they're written anew */
const READ_AGAIN = 5_000_000;
/** More blocks changed than this (times those they were) are written anew, not looked for */
const LOOK = 250_000;

/** For each of `now`, the block of `before` it is, in order, or -1 */
function matched(before: readonly Node[], now: readonly Node[]): Int32Array {
  const found = new Int32Array(now.length).fill(-1);
  let a = 0;
  while (a < now.length && a < before.length && now[a]!.eq(before[a]!)) found[a] = a++;
  let n = now.length;
  let b = before.length;
  while (n > a && b > a && now[n - 1]!.eq(before[b - 1]!)) found[--n] = --b;
  const rows = n - a;
  const cols = b - a;
  if (!rows || !cols || rows * cols > LOOK) return found;
  // The longest run of blocks in both.
  const longest = new Uint16Array((rows + 1) * (cols + 1));
  const same = new Uint8Array(rows * cols);
  for (let i = rows - 1; i >= 0; i--)
    for (let j = cols - 1; j >= 0; j--) {
      const eq = now[a + i]!.eq(before[a + j]!);
      if (eq) same[i * cols + j] = 1;
      longest[i * (cols + 1) + j] = eq
        ? longest[(i + 1) * (cols + 1) + j + 1]! + 1
        : Math.max(longest[(i + 1) * (cols + 1) + j]!, longest[i * (cols + 1) + j + 1]!);
    }
  for (let i = 0, j = 0; i < rows && j < cols;)
    if (same[i * cols + j]) found[a + i++] = a + j++;
    else if (longest[(i + 1) * (cols + 1) + j]! >= longest[i * (cols + 1) + j + 1]!) i++;
    else j++;
  return found;
}

/** Whether what comes after `raw`, a source's last block, would be read as a part of it */
function open(raw: string): boolean {
  const fence = /^ {0,3}(`{3,}|~{3,})/.exec(raw)?.[1];
  if (fence) {
    const last = raw.slice(raw.lastIndexOf('\n') + 1).trim();
    return (
      !raw.includes('\n') || last.length < fence.length || last !== fence[0]!.repeat(last.length)
    );
  }
  const html = /^ {0,3}<(!--|!\[CDATA\[|!|\?|(?:pre|script|style|textarea)\b)/i.exec(raw)?.[1];
  if (!html) return false;
  const name = html.toLowerCase();
  const end = { '!--': '-->', '![cdata[': ']]>', '!': '>', '?': '?>' }[name] ?? `</${name}>`;
  return !raw.toLowerCase().includes(end);
}

/** The first block from `nodes[i]` on, `step` by `step`, that isn't an empty line: its index */
function blockFrom(nodes: readonly Node[], i: number, step: 1 | -1): number {
  while (nodes[i]?.isTextblock && !nodes[i]!.childCount) i += step;
  return i;
}
const LIST = /List$/;

/** The addresses given inside of each piece that has some */
function addressesInside({ text, pieces, nodes }: Source): Map<number, string[]> {
  const inside = new Map<number, string[]>();
  if (!text.includes(']:')) return inside;
  pieces.forEach((p, k) => {
    if (nodes[p.at]!.isTextblock) return;
    const given = text.slice(p.start, p.end).matchAll(/^[ \t>*+\-\d.)]*(\[[^\]\n]+\]:.*)/gm);
    const lines = [...given].map(([, line]) => line!);
    if (lines.length) inside.set(k, lines);
  });
  return inside;
}

/** The addresses given in `between`, each with its name (what's before the first is its own) */
function definitions(between: string): [name: string, definition: string][] {
  return between
    .split(/\n(?= {0,3}\[[^\]\n]+\]:)/)
    .map((d): [string, string] => [/^\s*\[([^\]]+)\]:/.exec(d)?.[1]!.toLowerCase() ?? d, d.trim()])
    .filter(([, d]) => d);
}

/** `now` written: what's still as in `source` with its text, the rest by `write` (its index) */
export function writeOver(
  source: Source,
  now: readonly Node[],
  write: (index: number) => string,
): string {
  const { text, nodes, closing } = source;
  if (!nodes.length && now.length === 1 && now[0]!.isTextblock && !now[0]!.childCount)
    return text + closing;
  const found = matched(nodes, now);
  if (now.length === nodes.length && found.every((at, i) => at === i)) return text + closing;
  const out = over(source, now, found, write);
  // It makes an empty line, which below a paragraph would be one of the text's.
  if (closing && out && now.at(-1)!.type.name !== 'paragraph') return out.trimEnd() + closing;
  // (An address given before, inside of a block, is no token for marked: its line end is a line.)
  if (source.inside?.size && /(^|\n) {0,3}\[[^\]\n]+\]:[^\n]*$/.test(out)) return out;
  // A file's last line end stays, whatever is above it.
  return out && (text + closing).endsWith('\n') && !out.endsWith('\n') ? `${out}\n` : out;
}

function over(
  source: Source,
  now: readonly Node[],
  found: Int32Array,
  write: (index: number) => string,
  /** Pieces with addresses inside that are still there, but can't keep their text */
  rewritten: ReadonlySet<number> = new Set(),
): string {
  const { text, pieces, nodes } = source;
  /** Whether `now` from `i` on is the source's `count` blocks from `at` on */
  const are = (i: number, at: number, count: number) => {
    for (let k = 0; k < count; k++) if (found[i + k] !== at + k) return false;
    return true;
  };
  /** What's between the piece `i` and the next one (-1: before the first): its text, its empty lines */
  const after = (i: number): { between: string; at: number; count: number } => {
    const p = pieces[i];
    const next = pieces[i + 1];
    const at = p ? p.at + p.count : 0;
    return {
      between: text.slice(p?.end ?? 0, next?.start ?? text.length),
      at,
      count: (next?.at ?? nodes.length) - at,
    };
  };
  /** The first piece that starts at the source's block `at` or later */
  const pieceFrom = (at: number) => {
    let low = 0;
    for (let high = pieces.length; low < high;) {
      const mid = (low + high) >> 1;
      if (pieces[mid]!.at < at) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  let out = '';
  /** Adds `text` below what's written, an empty line between */
  const add = (text: string) => (out += (out || i ? '\n\n' : '') + text);
  // Addresses given apart from their links (`[a]: https://…`) are in no block. They stay below the
  // block above them, or above the next one that's still there; without either they go to the end.
  // (Never above a block they were below, or the other way round: Tiptap reads a list's items at
  // once, so a link there is one only with its address above it.)
  source.apart ??= [-1, ...pieces.keys()].filter((i) => after(i).between.trim());
  const apart = new Set(source.apart);
  const given = new Set<string>();
  /** Those among `gaps` (once), without the ones given before: they'd read as empty lines */
  const addresses = (gaps: number[]) =>
    gaps
      .filter((i) => apart.delete(i))
      .flatMap((i) => definitions(after(i).between))
      .filter(([name]) => !given.has(name) && given.add(name))
      .map(([, definition]) => definition)
      .join('\n');

  let i = 0;
  /** The piece `out` ends with (-1: nothing written yet), null after a block written anew */
  let last: number | null = -1;
  /** Up to which piece they're known to read the same when they follow one another */
  let sure = -1;
  /** Whether `out` ends with addresses, which take the empty lines below them */
  let addressed = false;
  /** Has the pieces up to `to` in `out`, as they were from the start or from `last` on */
  const took = (to: number) => {
    for (const k of source.apart!) {
      if (k >= last! && k < to && apart.delete(k))
        for (const [name] of definitions(after(k).between)) given.add(name);
    }
  };
  /** Whether there's no empty line between the piece `k` and the next one */
  const tight = (k: number) =>
    k >= 0 && k < pieces.length - 1 && !/\n[ \t]*\n/.test(after(k).between);
  // A link whose address was given inside of a block that's gone or changed is written with it.
  source.inside ??= addressesInside(source);
  const lost: string[] = [];
  if (source.inside.size) {
    const where = new Map([...found].map((at, i) => [at, i]));
    for (const [k, lines] of source.inside) {
      const { at, count } = pieces[k]!;
      const i = where.get(at);
      if (i === undefined || rewritten.has(k) || !are(i, at, count))
        lost.push(...lines.map((line) => line.slice(0, line.indexOf(']:') + 1).toLowerCase()));
    }
  }
  const linkless = (k: number) => {
    if (rewritten.has(k)) return true;
    if (!lost.length) return false;
    const raw = text.slice(pieces[k]!.start, pieces[k]!.end).toLowerCase();
    return lost.some((name) => raw.includes(name));
  };
  /**
   * Whether the pieces `a` to `b` read the same without what was around them, the text's end below
   * them (`last`) or more. (`- [ ]` is a box only with a line end.)
   */
  const alone = (a: number, b: number, last: boolean) => {
    const known = (source.alone ??= new Map<string, boolean>());
    const key = `${a} ${b} ${last}`;
    let same = known.get(key);
    if (same === undefined) {
      const given = [
        ...source.apart!.map((k) => after(k).between.trim()),
        ...[...source.inside!].flatMap(([k, lines]) => (k < a || k > b ? lines : [])),
      ].join('\n');
      const raw = text.slice(pieces[a]!.start, pieces[b]!.end) + (last ? '' : '\n');
      source.readAgain = (source.readAgain ?? 0) + given.length + raw.length;
      if (source.readAgain > READ_AGAIN) return false;
      const was = nodes.slice(pieces[a]!.at, pieces[b]!.at + pieces[b]!.count);
      const is = source.read(given ? `${given}\n\n${raw}` : raw);
      const more = is.length - was.length;
      same =
        more >= 0 &&
        is.every((n, k) =>
          k < more ? given && n.isTextblock && !n.childCount : n.eq(was[k - more]!),
        );
      known.set(key, same);
    }
    return same;
  };
  /** The text ends in a line end, which it keeps */
  const lineEnd = text.endsWith('\n') || !!source.closing;
  const kindOf = (blocks: readonly Node[], i: number) => blocks[i]?.type.name ?? '';
  const listsKnown = new Map<string, boolean>();
  /**
   * Whether the lists that follow each other from `nodes[a]` on, `step` by `step`, are of the same
   * kinds as those from `now[b]` on. (Known for all of them once it's asked for one.)
   */
  const sameLists = (a: number, b: number, step: 1 | -1): boolean => {
    const walked: string[] = [];
    let same: boolean | undefined;
    for (; same === undefined; a += step, b += step) {
      a = blockFrom(nodes, a, step);
      b = blockFrom(now, b, step);
      const key = `${a} ${b} ${step}`;
      const [before, after] = [kindOf(nodes, a), kindOf(now, b)];
      if (!LIST.test(before) && !LIST.test(after)) same = true;
      else if (before !== after) same = false;
      else same = listsKnown.get(key);
      walked.push(key);
    }
    for (const key of walked) listsKnown.set(key, same);
    return same;
  };
  /**
   * Whether the lists above the piece `k` (`step` -1) or below it, a list too, were there from the
   * start: they're what's now from the block `is` on, and were from `was` on. (With another marker
   * than `-` the next one was a list apart, and written anew it has that.)
   */
  const beside = (k: number, was: number, is: number, step: 1 | -1) => {
    // (Nor with an address between them, which may go elsewhere.)
    if (after(step < 0 ? k - 1 : k).between.trim()) return false;
    was = blockFrom(nodes, was, step);
    if (!sameLists(was, is, step)) return false;
    const marker = (k: number) => text.slice(pieces[k]!.start, pieces[k]!.end).trimStart()[0]!;
    const other = marker(pieceFrom(was + 1) - 1);
    return marker(k) !== '-' || other === '-' || /\d/.test(other);
  };
  /** Pieces without an empty line between them that are all still there, and where each ends in `now` */
  let run: { from: number; to: number; ends: number[] } = { from: 0, to: -1, ends: [] };
  /** Up to which piece they can stand at `now[i]` as they were, from `index` on; -1: not even it */
  const standing = (i: number, index: number, follows: boolean): number => {
    if (linkless(index)) return -1;
    // (The run of the piece above goes on to the same end.)
    if (run.ends[index - 1 - run.from] !== i || index > run.to) {
      run = { from: index, to: index, ends: [i + pieces[index]!.count] };
      while (tight(run.to)) {
        const p = pieces[run.to + 1]!;
        const end = run.ends.at(-1)!;
        if (!are(end, p.at, p.count) || linkless(run.to + 1)) break;
        run.ends.push(end + p.count);
        run.to++;
      }
    }
    const { from, to, ends } = run;
    const fits = (to: number) => {
      const end = ends[to - from]!;
      const gap = after(to);
      const next = pieces[to + 1];
      const goesOn =
        are(end, gap.at, gap.count + (next?.count ?? 0)) &&
        (!!next || end + gap.count === now.length);
      const whole = goesOn && !tight(index - 1) && !tight(to);
      if (follows && whole) return true;
      const raw = text.slice(pieces[index]!.start, pieces[to]!.end);
      const above = kindOf(now, blockFrom(now, i - 1, -1));
      if (!follows) {
        // Indented, it would become a part of a list or indented code now above it.
        if (/^[ \t]/.test(raw) && (LIST.test(above) || above === 'codeBlock')) return false;
        // Two lists that come to stand together may be read as one.
        if (LIST.test(above) && LIST.test(now[i]!.type.name))
          if (!beside(index, pieces[index]!.at - 1, i - 1, -1)) return false;
      }
      if (!goesOn && LIST.test(now[end - 1]!.type.name)) {
        const below = kindOf(now, blockFrom(now, end, 1));
        if (LIST.test(below) && !beside(to, gap.at, end, 1)) return false;
      }
      if (end < now.length && !next && open(text.slice(pieces[to]!.start, pieces[to]!.end)))
        return false;
      return whole || alone(index, to, end === now.length && !lineEnd);
    };
    // (What follows the last one is mostly why they don't; then ever fewer, to read them seldom.)
    for (let less = 0; ; less = less ? less * 2 : 1) {
      if (fits(Math.max(to - less, index))) return Math.max(to - less, index);
      if (to - less <= index) return -1;
    }
  };
  // Nearly all of a long text is as it was, above and below what's typed: taken in one go.
  let head = 0;
  while (head < now.length && found[head] === head) head++;
  let tail = now.length;
  while (tail > 0 && found[tail - 1] === nodes.length - now.length + tail - 1) tail--;
  // (Not the piece next to it, nor those it's with: they may have been read with what's changed.)
  let above = lost.length ? -1 : pieceFrom(head) - 2;
  while (tight(above)) above--;
  if (above >= 0) {
    out = text.slice(0, pieces[above]!.end);
    took(above);
    i = pieces[above]!.at + pieces[above]!.count;
    last = above;
  }
  for (;;) {
    const gap: ReturnType<typeof after> | null = last === null ? null : after(last);
    /** Whether the next piece was with the last one, and isn't known to read the same with it */
    const parted: boolean = last !== null && last >= sure && tight(last);
    if (
      gap &&
      i >= tail &&
      !parted &&
      nodes.length - gap.at === now.length - i &&
      (!lost.length || last === pieces.length - 1)
    ) {
      out += text.slice(pieces[last!]?.end ?? 0);
      took(pieces.length);
      break;
    }
    // The next piece, right after the last one as it was, or any other.
    const next: Piece | null | undefined = gap && pieces[last! + 1];
    /** What's between them, when they still follow one another */
    const follows: typeof gap =
      i < now.length && gap && next && !parted && are(i, gap.at, gap.count + next.count)
        ? gap
        : null;
    /** Adds the addresses below the last piece */
    const below = () => {
      if (last === null || last < 0 || last >= pieces.length - 1) return;
      const below = addresses([last]);
      if (below) add(below);
      addressed = !!below;
    };
    if (!follows) below();
    if (i >= now.length) break;
    const index: number = follows ? last! + 1 : pieceFrom(found[i]!);
    const piece = pieces[index];
    if (piece && (follows || are(i, piece.at, piece.count))) {
      const raw = text.slice(piece.start, piece.end);
      const from: number = i + (follows?.count ?? 0);
      if (!follows || index > sure) sure = standing(from, index, !!follows);
      if (sure >= index) {
        if (follows) {
          took(index);
          out += follows.between + raw;
        } else {
          const above = addresses([...apart].filter((k) => k < index));
          if (above) add(above);
          add(raw);
        }
        addressed = false;
        i = from + piece.count;
        last = index;
        continue;
      }
      if (source.inside.has(index) && !rewritten.has(index))
        return over(source, now, found, write, new Set([...rewritten, index]));
    }
    if (follows) below();
    add(write(i) || (addressed ? '&nbsp;' : ''));
    addressed = false;
    i++;
    last = null;
  }
  // Nothing but empty lines is no text (markdown-writer.ts).
  if (!out.replaceAll('&nbsp;', '').trim()) return '';
  const rest = addresses([...apart]);
  if (rest) {
    // Before the empty lines at the end, which are lines of the text.
    const end = /(\n[ \t]*)*$/.exec(out)!.index;
    out = `${out.slice(0, end)}\n\n${rest}${out.slice(end)}`;
  }
  return out;
}
