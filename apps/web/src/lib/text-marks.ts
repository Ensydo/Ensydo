/**
 * Links and marks in a text in one pass, whatever is in it (a title or description may be someone
 * else's): a regular expression looks through what follows again for every `[` or `*` that isn't
 * closed.
 */

export interface LinkForm {
  /** Whether a label may be empty, and go over a line's end */
  loose?: boolean;
  /** Pictures (`![label](address)`): those only, or as links too (else the `!` stays before one) */
  pictures?: 'only' | 'too';
  /**
   * Where the address in the parentheses that open before `at` ends (after its `)`), and what it
   * is; null: no link
   */
  address(text: string, at: number): { end: number; url: string } | null;
  /** Other matches wanted, found with it from left to right (a `g` expression) */
  other?: RegExp;
}
export interface FoundLink {
  index: number;
  end: number;
  /** A Markdown link's */
  label?: string;
  url?: string;
  /** The match of `other` instead */
  other?: RegExpExecArray;
}

/** Every `[label](address)`, and what `other` matches between them */
export function* findLinks(text: string, form: LinkForm): Generator<FoundLink> {
  const { loose = false, pictures, address } = form;
  const opening = pictures === 'only' ? '![' : '[';
  const other = form.other && new RegExp(form.other);
  /** What's before it is taken */
  let from = 0;
  /** The next `](` with an address, where its label can start and where the link ends */
  let next: { at: number; start: number; end: number; url: string } | null = null;
  let searched = 0;
  /** The next link: only the first `[` since the `]` before a `](` can open its label */
  const link = (): FoundLink | null => {
    for (;;) {
      if (!next) {
        const at = text.indexOf('](', Math.max(from, searched));
        if (at < 0) {
          searched = text.length;
          return null;
        }
        let start = Math.max(from, at && text.lastIndexOf(']', at - 1) + 1);
        if (!loose) start += text.slice(start, at).lastIndexOf('\n') + 1;
        searched = at + 1;
        const found = address(text, at + 2);
        if (!found) continue;
        next = { at, start, ...found };
      }
      const { at, end, url } = next;
      let open = Math.max(from, next.start);
      while (open < at && !text.startsWith(opening, open)) open++;
      next.start = open;
      const label = text.slice(open + opening.length, at);
      if (open < at && (loose || label)) {
        const sign = pictures === 'too' && open > from && text[open - 1] === '!' ? 1 : 0;
        return { index: open - sign, end, label, url };
      }
      next = null;
    }
  };
  let match: RegExpExecArray | null | undefined;
  for (;;) {
    const found = link();
    if (other && match === undefined) {
      other.lastIndex = from;
      match = other.exec(text);
    }
    if (match && (!found || match.index < found.index)) {
      from = match.index + match[0].length;
      yield { index: match.index, end: from, other: match };
      match = undefined;
    } else if (found) {
      yield found;
      from = found.end;
      next = null;
      if (match && match.index < from) match = undefined;
    } else return;
  }
}

/** The text with every link of `form` as `by` writes it */
export function replaceLinks(
  text: string,
  form: LinkForm,
  by: (label: string, link: FoundLink) => string,
): string {
  let out = '';
  let last = 0;
  for (const link of findLinks(text, form)) {
    out += text.slice(last, link.index) + by(link.label ?? '', link);
    last = link.end;
  }
  return out + text.slice(last);
}

/** An address up to the next `)`: `[label](anything)` */
export function anyAddress(): LinkForm['address'] {
  let close = 0;
  return (text, at) => {
    if (close >= 0 && close < at) close = text.indexOf(')', at);
    return close < 0 ? null : { end: close + 1, url: text.slice(at, close) };
  };
}

/** An address as `form` (a `y` expression, its first group the address) has it */
export function addressLike(form: RegExp): LinkForm['address'] {
  return (text, at) => {
    form.lastIndex = at;
    const found = form.exec(text);
    return found && { end: form.lastIndex, url: found[1]! };
  };
}

const SPACE = /\s/;
const LINE_END = /[\n\r\u2028\u2029]/g;

export interface MarkForm {
  /** The signs around it, those tried first at one place first (`**` before `*`) */
  signs: readonly string[];
  /** Whether a mark may open after this character ('' at the start) and close before that one */
  after?: (char: string) => boolean;
  before?: (char: string) => boolean;
  /** One character alone only when no longer text closes (as the core's `strip_emphasis`) */
  long?: boolean;
}

/**
 * The text with what's between two of the same sign, in one line and without spaces inside of the
 * signs, as `by` writes it (null: left as it is)
 */
export function replaceMarks(
  text: string,
  { signs, after, before, long = false }: MarkForm,
  by: (inside: string, sign: string) => string | null,
): string {
  if (!signs.some((sign) => text.includes(sign))) return text;
  /** For each sign, up to where there's known to be none that closes */
  const none = signs.map(() => -1);
  const firsts = new Set(signs.map((sign) => sign[0]!));
  let lineEnd = -1;
  let out = '';
  let last = 0;
  const closing = (sign: string, k: number, from: number) => {
    if (from <= none[k]!) return -1;
    let at = text.indexOf(sign, from);
    for (; at >= 0 && at < lineEnd; at = text.indexOf(sign, at + 1))
      if (!SPACE.test(text[at - 1]!) && (!before || before(text[at + sign.length] ?? '')))
        return at;
    none[k] = at < 0 ? text.length : lineEnd;
    return -1;
  };
  for (let i = 0; i < text.length; i++) {
    if (!firsts.has(text[i]!)) continue;
    // (The character before it isn't one of the mark before.)
    if (after && ((i > 0 && i === last) || !after(text[i - 1] ?? ''))) continue;
    if (i >= lineEnd) {
      LINE_END.lastIndex = i;
      lineEnd = LINE_END.exec(text)?.index ?? text.length;
    }
    for (const [k, sign] of signs.entries()) {
      const start = i + sign.length;
      if (!text.startsWith(sign, i) || start >= lineEnd || SPACE.test(text[start]!)) continue;
      let end = closing(sign, k, start + (long ? 2 : 1));
      if (long && end < 0 && start + 1 < lineEnd && text.startsWith(sign, start + 1))
        end = start + 1;
      if (end < 0) continue;
      const made = by(text.slice(start, end), sign);
      const to = end + sign.length;
      out += text.slice(last, i) + (made ?? text.slice(i, to));
      last = to;
      i = to - 1;
      break;
    }
  }
  return out + text.slice(last);
}

/**
 * The signs with a backslash as characters nothing looks for: "24\. Dec" and "a\_b" have no marks
 * in them. `asRead` makes them signs again.
 */
export const hideEscapes = (text: string): string =>
  text.replace(/\\([!-/:-@[-`{-~])/g, (_, sign: string) =>
    String.fromCharCode(HIDDEN + sign.charCodeAt(0)),
  );
const HIDDEN = 0xe000;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', nbsp: '\u00a0', '#32': ' ' };

/**
 * What's left of a line of Markdown without its marks as it reads: the signs `hideEscapes` hid,
 * and the ones the editor writes in words ("Milk &amp; eggs", 6oMzaW6t)
 */
export const asRead = (text: string): string =>
  text
    .replace(/<\/?(?:strong|em)>/g, '')
    .replace(/&(amp|lt|gt|nbsp|#32);/g, (_, name: string) => ENTITIES[name]!)
    .replace(/[\ue021-\ue07e]/g, (sign) => String.fromCharCode(sign.charCodeAt(0) - HIDDEN));
