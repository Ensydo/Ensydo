import {
  Lexer,
  Marked,
  Tokenizer,
  type MarkedExtension,
  type Token,
  type Tokens,
  type TokensList,
} from 'marked';
import { charAt, linkIn, masked, referenceIn, Signs, type Search } from './markdown-signs';

/**
 * marked, reading any text in time: a description, comment or note may come from someone else in a
 * shared list. As it comes, it looks through the rest of the text again for every sign that isn't
 * closed, and calls itself for every list or quote in another until the stack is full. Here
 * - lists, quotes and marks nest as deep as in the core (`ensydo_core::markdown`, MAX_DEPTH and
 *   MAX_INLINE_DEPTH), but for the quotes marked nests in each other for lines without their `>`
 *   (MAX_QUOTE_LINES);
 * - the signs of a line are found in one pass (`markdown-signs.ts`), and what can't be is limited to
 *   so much work in one text (counted, not timed: the same text always reads the same);
 * - what was done anew for every block or sign, though it's the same each time, is done once.
 *
 * What's past a limit is shown as it's written: no text is left out.
 */
const MAX_DEPTH = 16;
const MAX_INLINE_DEPTH = 16;
/** Characters gone through for the ends of links, addresses and tags that aren't there */
const SEARCH_WORK = 20_000_000;
/** The same for the lines of a quote that go on without its `>`: each takes the quote up again */
const QUOTE_WORK = 100_000_000;
const MAX_QUOTE_LINES = 300;
/** What a line takes, next to a character, where marked splits a text into its lines */
const LINE_WORK = 20;
/** What it takes besides to begin one of them: a few lines may do so again and again */
const QUOTE_CALL = 1000;
/** Lines of a list's item taken one by one, before the rest up to an empty line goes at once */
const MAX_LINES = 3000;
/** Cells a table may have more than are written (short rows get their missing ones) */
const MISSING_CELLS = 50_000;
/** How far a sign looks ahead for an email address */
const ADDRESS_AHEAD = 1000;
/** Conversion calls a list's level takes, at most (the list, its item, what's in it) */
const CALLS_PER_LEVEL = 3;

interface Limits {
  search: Search;
  quotes: Search;
  /** How many quotes are going on without their `>` */
  quoteLines: number;
  blocks: number;
  inline: number;
  /** How deep in the tokens the document is being made from them (`noteBlocks` keeps it) */
  converting: number;
}
const LIMITS = new WeakMap<object, Limits>();

/** What a list of blocks is read into */
interface Block {
  tokens: Token[];
  /** How many lines were added to the last one, a text */
  lines: number;
  /** How much of the text was left where no heading was found, and where that ends */
  lead: number;
  plain: number;
  /** The same for where spaces and empty lines were last found, and where they end */
  space: number;
  solid: number;
}

/** The limits of a parser made here (none for another) */
export const limitsOf = (marked: object): Limits | undefined => LIMITS.get(marked);

const plainInline = (src: string): Token[] => [{ type: 'text', raw: src, text: src }];
const plainBlock = (src: string): Token[] => {
  const text = src.trim();
  return text ? [{ type: 'paragraph', raw: src, text, tokens: plainInline(text) }] : [];
};

type LexerOptions = ConstructorParameters<typeof Lexer<string, string>>[0];
/**
 * A line that goes on with the text before it, whatever follows: it starts with a word, a number
 * or a sign that starts nothing (`a)`, `iv.` and `1.` start a list).
 */
const PLAIN_LINE =
  / {0,3}(?:(?:\p{L}+|\d+)(?:[.)](?=\S)|(?![\p{L}\d.)]))|\[[^[\]\\\n]*\](?!:)|["'(/{}.,;%&@?]).*(?=\n|$)/uy;
/** A line that makes something of the one above it: a heading or a table */
const UNDERLINE = /[ \t]*[|:=-]/y;
const EMPTY_LINE = /\n[ \t]*(?:\n|$)/;
const TAG_ATTRIBUTES =
  /^<[a-z][\w-]*(?:\s+[a-z:_][\w.:-]*(?:\s*=\s*"[^"]*"|\s*=\s*'[^']*'|\s*=\s*[^\s"'=<>`]+)?)*/i;
/** What ends a tag that isn't an element */
const TAG_ENDS: [start: string, end: string][] = [
  ['<!--', '-->'],
  ['<![CDATA[', ']]>'],
  ['<!', '>'],
  ['<?', '?>'],
];
const SIGN = /[\p{P}\p{S}]/u;
/** A quote's line without its `>` */
const LAZY_LINE = /\n(?! {0,3}>)[^\n]/;
/** Thrown where a quote can't be read, or only in too long a time */
const UNREADABLE = new Error('A quote that can’t be read');
const TABLE_HEAD = /^[^\n]*\n([ \t|:]*-[ \t|:-]*)(?:\n|$)/;
const CHECKBOX = /^[-+*]\s+\[[ xX]\]\s/;
const ADDRESS_START = /^(?:(?:https?|ftp):\/\/|www\.)[a-z\d-]/i;

/** Where the lines end that surely go on with the one before `from` */
function plainEnd(src: string, from: number): number {
  // (Any other line can't be a heading's first one, the next of these may be.)
  PLAIN_LINE.lastIndex = 0;
  if (!PLAIN_LINE.test(src)) return from;
  let end = from;
  while (src[end] === '\n') {
    PLAIN_LINE.lastIndex = end + 1;
    const line = PLAIN_LINE.exec(src);
    if (!line) break;
    const next = end + 1 + line[0].length;
    UNDERLINE.lastIndex = next + 1;
    if (UNDERLINE.test(src)) break;
    end = next;
  }
  return end;
}

/** Finds nothing: what marked would look for one by one is done at once in `masked` */
const NOTHING = /(?!)/g;

/** `text` up to its first empty line */
const upToBlank = (text: string) => {
  const end = text.indexOf('\n\n');
  return end < 0 ? text : text.slice(0, end);
};
const count = (text: string, sign: string) => text.split(sign).length - 1;

const { lheading, table, paragraph, blockquote } = Lexer.rules.block.gfm;
/** One of marked's rules with a part of it changed */
function changed(rule: RegExp, part: string, by: string): RegExp {
  if (!rule.source.includes(part)) throw new Error(`marked's rule has no ${part}`);
  return new RegExp(rule.source.replace(part, () => by));
}
/** The lines a heading's underline is looked for in */
const HEADING_LINES = changed(lheading, '+?)\\n {0,3}(=+|-+) *(?:\\n+|$)', '+)');
const anyTable = table.source.slice(1);
/** A row of `~` starts code at its first three: all shorter ones were tried too, each to the end */
const FENCES = '|~{3,})[^\\n]*\\n';
const FENCE = '|~{3})[^\\n]*\\n';
const BLOCK = {
  ...Lexer.rules.block.gfm,
  table: changed(table, FENCES, FENCE),
  blockquote: changed(blockquote, FENCES, FENCE),
  // A table ends a paragraph at its first two lines, whatever its rows are: none is looked at.
  paragraph: changed(
    changed(paragraph, anyTable, `${anyTable.slice(0, anyTable.indexOf('(?:\\n((?:'))}(?:\\n|$)`),
    FENCES,
    FENCE,
  ),
};

/** Escaped signs, for `replace` only: marked's search for them one by one finds none */
class Escaped extends RegExp {
  readonly all: RegExp;
  constructor(all: RegExp) {
    super(all.source, all.flags);
    this.all = all;
  }
  override exec() {
    return null;
  }
  override [Symbol.replace](text: string, by: unknown): string {
    return text.replace(this.all, by as string);
  }
}

const { anyPunctuation } = Lexer.rules.inline.gfm;
const INLINE = {
  ...Lexer.rules.inline.gfm,
  reflinkSearch: NOTHING,
  anyPunctuation: new Escaped(anyPunctuation),
  blockSkip: NOTHING,
};

/**
 * How much of a text without any sign in its first `ADDRESS_AHEAD` characters is taken at once, 0
 * for more: not to the middle of an address or of spaces (two of them before a line's end break it).
 */
function lineBit(src: string): number {
  const near = src.slice(0, ADDRESS_AHEAD);
  for (const end of [
    /[\w.!#$%&'*+/=?`{|}~:-]*$/,
    /(?:(?:https?|ftp):\/?|[\w.!#$%&'*+/=?`{|}~-]*)$/i,
  ]) {
    const word = near.search(end);
    if (word > 0) return near.slice(0, word).trimEnd().length || word;
  }
  const rest = /[\w.!#$%&'+/=?{|}-]*/y;
  rest.lastIndex = ADDRESS_AHEAD;
  return ADDRESS_AHEAD + rest.exec(src)![0].replace(/_.*/s, '').length;
}

const ADDRESS_PIECES = /[^\s<?!.,:;*_'"~()&]+|&|[?!.,:;*_'"~)]+/y;
const IN_BRACKETS = /\([^\s<)]*/y;
/**
 * The address `src` starts with, without the signs that end the sentence around it, as marked cuts
 * them off: it goes through the whole address again for each of them.
 */
function withoutEnd(src: string, search: Search): string {
  const pieces: string[] = [];
  for (let at = 0; ;) {
    const open = src[at] === '(';
    if (open && search.left <= 0) break;
    const piece = open ? IN_BRACKETS : ADDRESS_PIECES;
    piece.lastIndex = at;
    let found = piece.exec(src)?.[0];
    if (!found) break;
    at += found.length;
    if (open && src[at] !== ')') {
      search.left -= found.length;
      break;
    }
    if (open) found += src[at++];
    pieces.push(found);
  }
  for (;;) {
    const last = pieces.at(-1);
    if (!last || !/^[?!.,:;*_'"~)]/.test(last)) return pieces.join('');
    // (`&amp;` at the end goes whole, whatever signs are after it.)
    const entity = last[0] === ';' && pieces.at(-3) === '&' && /^[a-z\d]+$/i.test(pieces.at(-2)!);
    pieces.length -= entity ? 3 : 1;
  }
}

/** The lines Tiptap's reading of a checklist at the start of `src` can take: it went through all */
function checklistOf(src: string): string {
  const line = /([^\S\n]*)([^\n]*)(?:\n|$)/y;
  let level = -1;
  let blank = false;
  while (line.lastIndex < src.length) {
    const at = line.lastIndex;
    const [, space = '', text = ''] = line.exec(src)!;
    const inside = level >= 0 && space.length > level;
    if (!text || inside) {
      blank = !text;
      continue;
    }
    // (An item after an empty line is a list of its own to it.)
    if (level >= 0 && blank) return src.slice(0, at);
    if (/^[-+*]\s+\[[ xX]\]\s/.test(text)) level = space.length;
    else return src.slice(0, at);
    blank = false;
  }
  return src;
}

/** Whether a checklist starts here: spaces and empty lines before it are gone through once */
function atChecklist(src: string, block?: Block): boolean {
  if (!/\s/.test(src[0] ?? '')) return CHECKBOX.test(src);
  if (!block) return CHECKBOX.test(src.trimStart());
  if (src.length > block.space || src.length <= block.solid) {
    block.space = src.length;
    block.solid = src.trimStart().length;
  }
  return CHECKBOX.test(src.slice(src.length - block.solid));
}

/** What Tiptap's search for code in a table takes: from each run of backticks to its line's end */
function codeWork(rows: string): number {
  let work = 0;
  for (const row of rows.split('\n')) if (row.includes('`')) work += count(row, '`') * row.length;
  return work;
}

type Extension = NonNullable<MarkedExtension['extensions']>[number];
/** Tiptap's own readers, asked only where their block starts and with no more than they need */
function bounded(extension: Extension, limits: Limits): Extension {
  if (!('tokenizer' in extension) || !('start' in extension)) return extension;
  const { name, start, tokenizer } = extension;
  if (!start || (name !== 'taskList' && name !== 'table')) return extension;
  const table = name === 'table';
  type Reader = { lexer: { block?: Block } };
  return {
    ...extension,
    // (Tiptap's says there's a table one character on wherever one didn't start: a line above a
    // table with other columns came apart into its letters. marked itself ends a text at a table.)
    start: table
      ? () => -1
      : function (this: unknown, src: string) {
          return atChecklist(src, (this as Reader).lexer.block) ? 0 : -1;
        },
    tokenizer(src, tokens) {
      if (
        table
          ? !TABLE_HEAD.exec(src)?.[1]!.includes('|')
          : !atChecklist(src, (this as Reader).lexer.block)
      )
        return undefined;
      if (table && limits.search.left <= 0) return undefined;
      const text = table ? upToBlank(src) : checklistOf(src);
      const code = table ? codeWork(text) : 0;
      // (Usual rows are read whatever is left of the work: they take next to none.)
      if (code > 100 * text.length && (limits.search.left -= code) < 0) return undefined;
      const { inlineQueue } = this.lexer;
      const queued = inlineQueue.length;
      const token = tokenizer.call(this, text, tokens);
      // (What it read in vain would be taken for the text before the next line, which was lost.)
      if (!token) inlineQueue.length = queued;
      if (!token && table) limits.search.left -= 5 * text.length;
      return token;
    },
  };
}

/** A parser of its own (see `ownMarkdown`) with these limits */
export function markdownParser(): Marked {
  const limits: Limits = {
    search: { left: 0 },
    quotes: { left: 0 },
    quoteLines: 0,
    blocks: 0,
    inline: 0,
    converting: 0,
  };

  class BoundedTokenizer extends Tokenizer {
    declare lexer: BoundedLexer;
    override emStrong(src: string, maskedSrc: string, prevChar = '') {
      const sign = src[0]!;
      if (sign !== '*' && sign !== '_') return undefined;
      const { signs } = this.lexer;
      const run = signs.runLength(src);
      const next = charAt(src, run);
      if (!next || /\s/.test(next)) return undefined;
      if (SIGN.test(next) && next !== '~') {
        if (prevChar && !this.rules.inline.punctuation.test(prevChar)) return undefined;
      } else if (sign === '_' && this.rules.other.unicodeAlphaNumeric.test(prevChar))
        return undefined;
      const mark = signs.mark(src, maskedSrc, run);
      if (!mark) return undefined;
      const raw = src.slice(0, mark.all);
      const [type, taken] = Math.min(run, mark.end) % 2 ? ['em', 1] : ['strong', 2];
      const text = raw.slice(taken, -taken);
      const tokens = this.lexer.inlineTokens(text);
      return { type, raw, text, tokens } as Tokens.Em | Tokens.Strong;
    }
    override del(src: string, maskedSrc: string, prevChar = '') {
      if (src[0] !== '~') return undefined;
      const { signs } = this.lexer;
      const run = signs.runLength(src);
      const next = charAt(src, run);
      if (run > 2 || !next || /\s/.test(next)) return undefined;
      if (SIGN.test(next) && prevChar && !this.rules.inline.punctuation.test(prevChar))
        return undefined;
      const mark = signs.mark(src, maskedSrc, run);
      if (!mark) return undefined;
      const raw = src.slice(0, mark.all);
      const text = raw.slice(run, -run);
      return { type: 'del', raw, text, tokens: this.lexer.inlineTokens(text) } as Tokens.Del;
    }
    override codespan(src: string) {
      return src[0] === '`' && this.lexer.signs.codeEnds(src) ? super.codespan(src) : undefined;
    }
    override link(src: string) {
      if (!/^!?\[/.test(src)) return undefined;
      const part = linkIn(src, this.lexer.signs, limits.search);
      const link = part && super.link(part.src);
      if (part && !link) limits.search.left -= part.failed;
      return link;
    }
    override reflink(src: string, links: TokensList['links']) {
      if (!/^!?\[/.test(src)) return undefined;
      if (this.lexer.addresses.size)
        return super.reflink(referenceIn(src, this.lexer.signs, limits.search), links);
      return { type: 'text', raw: src[0]!, text: src[0]! } as Tokens.Text;
    }
    override tag(src: string) {
      if (src[0] !== '<') return undefined;
      const end = TAG_ENDS.find(([start]) => src.startsWith(start))?.[1];
      if (end) return this.lexer.signs.ahead(src, end) ? super.tag(src) : undefined;
      if (limits.search.left <= 0) return undefined;
      const tag = super.tag(src);
      if (!tag) limits.search.left -= TAG_ATTRIBUTES.exec(src)?.[0].length ?? 0;
      return tag;
    }
    override inlineText(src: string) {
      // At every character it looks through the rest of the word for the @ of an address.
      const near = super.inlineText(src.slice(0, ADDRESS_AHEAD));
      if (!near || near.raw.length < ADDRESS_AHEAD) return near;
      const raw = src.slice(0, lineBit(src));
      return raw ? ({ ...near, raw, text: raw } as Tokens.Text) : super.inlineText(src);
    }
    override url(src: string) {
      if (!ADDRESS_START.test(src)) return super.url(src.slice(0, ADDRESS_AHEAD));
      return super.url(withoutEnd(src, limits.search));
    }
    override table(src: string) {
      const head = TABLE_HEAD.exec(src);
      // (Dashes alone are a heading's underline.)
      if (!head || !/[|:]/.test(head[1]!)) return undefined;
      if (!super.table(head[0])) return undefined;
      const found = this.rules.block.table.exec(src);
      if (!found) return undefined;
      const [raw, , columns = '', rows = ''] = found;
      const cells = count(columns, '|') * count(rows, '\n');
      if (cells > MISSING_CELLS + 2 * count(raw, '|'))
        return plainBlock(raw)[0] as unknown as Tokens.Table;
      return super.table(src);
    }
    override lheading(src: string) {
      const { block } = this.lexer;
      // (What isn't a heading from one line on isn't from the next one either.)
      if (src.length < block.lead && src.length > block.plain) return undefined;
      const heading = super.lheading(src);
      if (!heading) {
        const lines = HEADING_LINES.exec(src)?.[0].length ?? 0;
        block.lead = src.length;
        block.plain = src.length - lines;
      }
      return heading;
    }
    /** The lines that surely go on with this one are taken with it: marked adds them one by one */
    override text(src: string) {
      const token = super.text(src);
      if (!token) return token;
      let end = token.raw.length;
      if (this.lexer.goesOn()) {
        const empty = src.search(EMPTY_LINE);
        end = empty < 0 ? src.length : empty;
      } else end = plainEnd(src, end);
      if (end === token.raw.length) return token;
      this.lexer.inlineQueue.pop();
      const raw = src.slice(0, end);
      return { type: 'text', raw, text: raw, tokens: this.lexer.inline(raw) } as Tokens.Text;
    }
    override def(src: string) {
      const def = super.def(src);
      // (In the middle of a text it's no address, only a line of it.)
      return def && this.lexer.goesOn() ? undefined : def;
    }
    /**
     * For each line that goes on without a `>`, marked reads the list or quote before it again, all
     * of it, in this one. A quote with too many of them is shown as it's written.
     */
    override blockquote(src: string) {
      const { lexer } = this;
      const found = this.rules.block.blockquote.exec(src);
      if (!found) return undefined;
      const { inQuote, quote, parts, lineLength } = lexer;
      const queued = lexer.inlineQueue.length;
      const { top } = lexer.state;
      lexer.inQuote = true;
      lexer.quote = count(found[0], '\n');
      lexer.lineLength = found[0].length / (lexer.quote + 1);
      lexer.parts = 0;
      limits.quoteLines++;
      // (One that takes too much leaves some for those after it.)
      const kept = limits.quoteLines > 1 ? 0 : Math.max(0, limits.quotes.left) / 10;
      limits.quotes.left -= kept;
      try {
        // (One with a `>` on every line is read at once, whatever the others took.)
        if (LAZY_LINE.test(found[0])) lexer.charge(limits.quoteLines > 1 ? 15 * src.length : 0);
        const read = super.blockquote(src);
        // (It may end early, at code, and all its lines are gone through again for the next one.)
        limits.quotes.left -= lexer.splitting(found[0].length - (read?.raw.length ?? 0));
        return read;
      } catch (error) {
        if (error !== UNREADABLE) throw error;
        lexer.inlineQueue.length = queued;
        lexer.state.top = top;
        const raw = found[0].trimEnd();
        return { type: 'blockquote', raw, text: raw, tokens: plainBlock(raw) } as Tokens.Blockquote;
      } finally {
        lexer.inQuote = inQuote;
        lexer.quote = quote;
        lexer.parts = parts;
        lexer.lineLength = lineLength;
        limits.quoteLines--;
        if (kept) limits.quotes.left = Math.max(0, limits.quotes.left) + kept;
      }
    }
    override list(src: string) {
      if (!this.lexer.inQuote) return super.list(src);
      this.lexer.charge(this.lexer.splitting(src.length));
      const list = super.list(src) ?? this.lexer.ownBlock(src);
      // (Tiptap reads lists marked doesn't know, `a. b`, which made it throw.)
      if (list?.type !== 'list') throw UNREADABLE;
      return list as Tokens.List;
    }
  }

  class BoundedLexer extends Lexer {
    /** The addresses the text gives for links (`[a]: https://…`) */
    readonly addresses = new Map<string | symbol, TokensList['links'][string]>();
    /** The piece of text whose signs are read */
    signs = new Signs('');
    /** Whether a quote is read, not yet what's in it */
    inQuote = false;
    /** The quote's lines, and how many parts of it were read, each after lines without a `>` */
    quote = 0;
    parts = 0;
    /** How long its lines are, on average */
    lineLength = 1;
    block: Block = { tokens: [], lines: 0, lead: 0, plain: 0, space: 0, solid: 0 };
    constructor(options?: LexerOptions) {
      super(options);
      const { tokenizer } = this.options;
      if (tokenizer) tokenizer.rules = { ...tokenizer.rules, block: BLOCK, inline: INLINE };
      // marked lists all of a text's addresses for every bit of text in it, only for its own
      // `masked`: to it there are none.
      const { addresses } = this;
      this.tokens.links = new Proxy(this.tokens.links, {
        get: (_, name) => addresses.get(name),
        set: (_, name, value) => !!addresses.set(name, value),
      });
    }
    override lex(src: string) {
      // (Tiptap reads what's in a checkbox again while it makes the document: the same text.)
      if (!limits.converting) {
        limits.search.left = SEARCH_WORK;
        limits.quotes.left = QUOTE_WORK;
      }
      return super.lex(src);
    }
    /** One more line for the text before it: whether there were too many */
    goesOn(): boolean {
      const { block } = this;
      if (block.tokens.at(-1)?.type === 'text') block.lines++;
      else block.lines = 0;
      return block.lines > MAX_LINES;
    }
    /** The block Tiptap's readers find at the start of `src` */
    ownBlock(src: string): Token | undefined {
      // (They may go through all its lines, several times as slowly as marked.)
      this.charge(10 * src.length);
      for (const read of this.options.extensions?.block ?? []) {
        const token = read.call({ lexer: this as Lexer }, src, []);
        if (token) return token as Token;
      }
      return undefined;
    }
    /** The work to split so much of the quote into its lines and put them together again */
    splitting(length: number) {
      return length + (LINE_WORK * length) / this.lineLength;
    }
    /** Work for a quote that goes on */
    charge(work: number) {
      limits.quotes.left -= work + QUOTE_CALL;
      if (limits.quotes.left < 0 || limits.quoteLines > MAX_QUOTE_LINES) throw UNREADABLE;
    }
    override blockTokens(src: string, tokens?: Token[], clipped?: boolean): Token[];
    override blockTokens(src: string, tokens?: TokensList, clipped?: boolean): TokensList;
    override blockTokens(src: string, tokens: Token[] = [], clipped = false) {
      if (limits.blocks + limits.converting / CALLS_PER_LEVEL >= MAX_DEPTH) {
        tokens.push(...plainBlock(src));
        return tokens;
      }
      // (Only a quote's own blocks are clipped: these are for a line that goes on.)
      if (clipped && this.parts++) this.charge(this.quote);
      const { block, inQuote } = this;
      this.block = { tokens, lines: 0, lead: 0, plain: 0, space: 0, solid: 0 };
      this.inQuote = false;
      limits.blocks++;
      try {
        return super.blockTokens(src, tokens, clipped);
      } finally {
        limits.blocks--;
        this.block = block;
        this.inQuote = inQuote;
      }
    }
    /** What a numbered list or a checklist reads in itself, not through `blockTokens` (our patch) */
    nested(src: string, read: (src: string) => Token[]) {
      if (limits.blocks + limits.converting / CALLS_PER_LEVEL >= MAX_DEPTH) return plainBlock(src);
      limits.blocks++;
      try {
        return read(src);
      } finally {
        limits.blocks--;
      }
    }
    override inlineTokens(src: string, tokens: Token[] = []) {
      if (limits.inline >= MAX_INLINE_DEPTH) {
        tokens.push(...plainInline(src));
        return tokens;
      }
      const { signs } = this;
      this.signs = new Signs(src);
      limits.inline++;
      try {
        return super.inlineTokens(src, tokens);
      } finally {
        limits.inline--;
        this.signs = signs;
      }
    }
  }

  const marked = new Marked();
  type Options = typeof marked.defaults;
  marked.Lexer = BoundedLexer as typeof marked.Lexer;
  marked.lexer = (src, options) =>
    new BoundedLexer((options ?? marked.defaults) as LexerOptions).lex(src);
  const { use } = marked;
  marked.use = (...packs) =>
    use.apply(
      marked,
      packs.map((pack) => ({
        ...pack,
        extensions: pack.extensions?.map((e) => bounded(e, limits)) ?? null,
      })),
    );
  const hooks = new marked.Hooks();
  hooks.emStrongMask = function (this: { lexer: BoundedLexer }, src: string) {
    return masked(src, this.lexer.addresses, limits.search);
  } as typeof hooks.emStrongMask;
  marked.setOptions({ hooks, tokenizer: new BoundedTokenizer() } as unknown as Options);
  LIMITS.set(marked, limits);
  return marked;
}
