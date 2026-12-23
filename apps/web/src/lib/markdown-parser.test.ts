import { MarkdownManager } from '@tiptap/markdown';
import { Marked, type MarkedExtension } from 'marked';
import { describe, expect, it, vi } from 'vitest';
import { markdownParser } from './markdown-parser';
import { markdownSchema } from './markdown-schema';
import { noteBlocks } from './markdown-source';
import { SafeCodeBlock } from './safe-markdown';

const extensions = [...markdownSchema({ readonly: false }), SafeCodeBlock];
const manager = (marked: Marked) =>
  noteBlocks(new MarkdownManager({ extensions, marked: marked as never }));
const ours = manager(markdownParser());

interface Json {
  type?: string;
  text?: string;
  content?: Json[];
}
const textOf = (node: Json): string =>
  node.text ?? (node.content ?? []).map(textOf).join(node.type === 'doc' ? '\n' : '');
const depthOf = (node: Json): number => 1 + Math.max(0, ...(node.content ?? []).map(depthOf));

/** Lines with the next of `marks` before each, all a step further in than the one above */
const stairs = (marks: string[], lines: number) => {
  let indent = '';
  return Array.from({ length: lines }, (_, i) => {
    const mark = marks[i % marks.length]!;
    const line = `${indent}${mark}x${i}\n`;
    indent += ' '.repeat(mark.indexOf(' ') + 1);
    return line;
  }).join('');
};

/** Texts of up to `most` of `parts`, the same ones every time */
function* texts(parts: string[], count: number, most: number) {
  let seed = 1;
  const next = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  while (count--)
    yield Array.from({ length: 1 + next(most) }, () => parts[next(parts.length)]).join('');
}
type Extension = NonNullable<MarkedExtension['extensions']>[number];
/** Tiptap's reader of tables and checklists without two faults of its own, which ours leaves out too */
function mended(extension: Extension): Extension {
  if (!('tokenizer' in extension) || !['table', 'taskList'].includes(extension.name))
    return extension;
  const { tokenizer } = extension;
  return {
    ...extension,
    // (A line above a table with other columns came apart into its letters.)
    ...(extension.name === 'table' && { start: () => -1 }),
    tokenizer(src, tokens) {
      const { inlineQueue } = this.lexer;
      const queued = inlineQueue.length;
      const token = tokenizer.call(this, src, tokens);
      // (The line after one that only looked like a table was lost.)
      if (!token) inlineQueue.length = queued;
      return token;
    },
  };
}
/** marked itself */
function untouched(): Marked {
  const marked = new Marked();
  const { use } = marked;
  marked.use = (...packs) =>
    use.apply(
      marked,
      packs.map((pack) => ({ ...pack, extensions: pack.extensions?.map(mended) ?? null })),
    );
  return marked;
}
const plain = manager(untouched());
/** Reads `text` as marked does, or where marked throws (a list it doesn't know in a quote), at all */
const same = (text: string) => {
  const read = ours.parse(text);
  let expected = read;
  try {
    expected = plain.parse(text);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
  }
  expect(read, JSON.stringify(text)).toEqual(expected);
};

describe('markdownParser', () => {
  it('reads short texts as marked does', () => {
    const parts =
      '*|_|~|`|[|]|(|)|<|>|!|-|#|\n|\n|\n\n| |a|b c|"|&|\\|1. |http://a.b|\t|@|.|- |> |- [ ] |- [x] |```|~~|**|a@b.c |[a](b)|[a]: http://x\n|[a]|  |    |&nbsp;|é|😀|1. [ ] |  - |<b>|</b>|www.a|&a;|;|?'
        .split('|')
        .concat('|', '|a|b|\n|-|-|\n');
    for (const text of texts(parts, 4000, 14)) same(text);
  }, 60_000);

  it('reads logs, code and quotes as marked does', () => {
    const parts = [
      ...[
        '0 * * * * a\n',
        'SELECT * FROM ',
        '3 * 4 ',
        '"_id": 5, ',
        '__init__ ',
        '*args ',
        '**kwargs',
      ],
      ...[
        '* ',
        '_ ',
        ' _',
        '*a',
        'b*',
        '**',
        '__',
        '***',
        '~~',
        '~',
        '\n',
        '\n\n',
        '\n- ',
        '\n- [ ] ',
      ],
      ...[
        '\n  ',
        '\nword',
        '\n[INFO] a',
        '\n[a]: b',
        '\n10.0.0.1 ',
        '\na. ',
        '\n> ',
        '\n> > ',
        '\n> - ',
      ],
      ...[
        '\n===',
        '\n---',
        '\n|-|',
        '|',
        '<b>',
        '</b>',
        '<!--',
        '-->',
        '<?',
        '?>',
        '<a b="c">',
        '漢字',
        '😀',
      ],
      ...[
        '[',
        '](',
        ')',
        '(',
        '][',
        ']',
        '"t"',
        "'",
        '`',
        '`x`',
        '\\',
        ' ',
        'word',
        '<',
        '[a](b)',
        ', ',
      ],
    ];
    for (const text of texts(parts, 4000, 14)) same(text);
    for (const text of texts(parts, 60, 300)) same(text);
  }, 60_000);

  it('still reads the marks, links and tables after a long log', () => {
    const end = '\n\n**bold** ~~strike~~ [a](http://b.c)';
    for (const line of [
      '0 * * * * /bin/a\n',
      'SELECT * FROM a WHERE b = 3 * 4\n',
      '{"_id": 5, "a": "b"}\n',
      '_handle_request: __init__ calls *args **kwargs\n',
      'a[0](x y) <init> [INFO] ~5 min\n',
      '> on we go\nwith a line\n',
    ]) {
      const read = JSON.stringify(ours.parse(line.repeat(2000) + end));
      for (const mark of ['bold', 'strike', 'link']) expect(read, line).toContain(`"${mark}"`);
    }
  });

  it('takes only its own rows for a table', () => {
    const cells = (count: number) => `|${'a|'.repeat(count)}\n|${'-|'.repeat(count)}\n`;
    const list = `${cells(12)}|b|\n${'- c\n'.repeat(1200)}`;
    const types = (text: string) => (ours.parse(text) as Json).content!.map(({ type }) => type);
    expect(types(list)).toEqual(['table', 'bulletList']);
    expect(types(cells(40) + '|b|c|d|\n'.repeat(300))).toEqual(['table']);
    // One with far too many cells is shown as it's written, and nothing after it is.
    expect(types(`${cells(1000)}${'|b|\n'.repeat(1000)}- c`)).toEqual(['paragraph', 'bulletList']);
  });

  it('finds an address wherever it starts in a long text without spaces', () => {
    for (let before = 985; before < 1005; before++)
      for (const address of ['https://a.b/c', 'www.a.b', 'abc@d.ef'])
        same('漢'.repeat(before) + address);
    same(`${'a'.repeat(990)}:${'b'.repeat(20)}@c.de`);
  });

  it('reads lists in a quote that goes on without its sign', () => {
    const quoted = (text: string) => (ours.parse(text) as Json).content![0]!;
    for (const mark of ['a.', 'a)', '1.', 'iv.']) {
      const quote = quoted(`> ${mark} x\ny`);
      expect(quote.type).toBe('blockquote');
      expect(quote.content![0]!.type, mark).toBe('orderedList');
      expect(textOf(quote), mark).toBe('x\ny');
    }
    expect(textOf(quoted('> 1. \nb'))).toBe('b');
  });

  /** With room for a slow machine: a fraction of it is usual, and it was many times that */
  const IN_TIME = 5000;
  const n = 40_000;
  const long: Record<string, string> = {
    'marks without an end': '**a '.repeat(n / 4),
    'strikes without an end': '~~a '.repeat(n / 4),
    'marks in marks': '*a '.repeat(n / 6) + ' a*'.repeat(n / 6),
    'marks of three kinds': '*a* _b **c__ '.repeat(n / 13),
    'links without an end': '[a](b (c '.repeat((4 * n) / 9),
    'links in links': '[a](b'.repeat(n / 10),
    'empty links': '[]('.repeat(n / 6),
    'links without a space': '[a](b)'.repeat((4 * n) / 6),
    'code in brackets': '[`a'.repeat((4 * n) / 3),
    'brackets and an address': `[x]: y\n\n${'[`a'.repeat(n / 3)}][x]`,
    'comments without an end': 'a <!--'.repeat((4 * n) / 6),
    'a run of stars': '*'.repeat(n),
    'a run of underscores': '_'.repeat(n),
    'underscores in a word': 'a_.'.repeat((4 * n) / 3),
    'words with signs in them': '_www.'.repeat(n / 5),
    'one word of signs': `${'+'.repeat(4 * n)}@`,
    'signs after an address': `www.a${')'.repeat(4 * n)}`,
    'entities after an address': `www.a${'&a;'.repeat((4 * n) / 3)}`,
    'tags without an end': '<b>'.repeat(n / 3),
    'short paragraphs': 'a\n\n'.repeat(n / 3),
    'items with lines between': '- [ ] a\n\nb\n\n'.repeat((4 * n) / 12),
    'a list with lines between': '- a\n\n'.repeat((4 * n) / 5),
    'empty lines in a checklist': `- [ ] a${'\n'.repeat(n)}  b`,
    'escaped signs': '\\* '.repeat((4 * n) / 3),
    'code in the line': '`a` '.repeat(n),
    links: '[a](b) '.repeat(n / 7),
    'addresses of links': Array.from({ length: (4 * n) / 20 }, (_, i) => `[a${i}]: http://x\n`)
      .concat('[a1] '.repeat((4 * n) / 10))
      .join(''),
    'a table with short rows': `|${'a|'.repeat(n / 8)}\n|${'-|'.repeat(n / 8)}\n${'|\n'.repeat(n / 4)}`,
    tables: '|a|b|\n|-|-|\n\n'.repeat((4 * n) / 14),
    'lists in lists': stairs(['- '], 280),
    'numbers in numbers': stairs(['1. '], 230),
    'checklists in checklists': stairs(['- [ ] '], 280),
    'a log under a bullet': `- b\n${'c\n'.repeat(4 * n)}`,
    'signs under a bullet': `- b\n${'~c\n'.repeat(4 * n)}`,
    'a log under a checkbox': `- a\n- [ ] b\n${'  c\n'.repeat(4 * n)}`,
    'addresses under a bullet': `- b\n${'[a]: b\n'.repeat(n)}`,
    'quotes that go on': '> > a\nb\n'.repeat(n / 8),
    'lists in quotes that go on': '> - a\nb\n'.repeat(n / 8),
    'more pieces than a stack holds': `[${'`a` '.repeat(4 * n)}](b)`,
    'a line above another table': `${'a|'.repeat(n / 2)}\n|-|\nb`,
    'lettered lists in quotes that go on': '> a. b\nc\n'.repeat(n / 20),
    'empty numbers in quotes that go on': '> 1. \n    b\n'.repeat(n / 24),
    'addresses in quotes that go on': '-\n >[a]: x\n'.repeat(n / 12),
    'quotes that end at code': '~\n>     a\n'.repeat(n / 10),
    'code of different lengths': '\\```|'.repeat((4 * n) / 5),
    'a run of waves under a line': `a\n${'~'.repeat(4 * n)}`,
    'a run of waves under a table': `|a|b|\n|-|-|\n${'~'.repeat(4 * n)}`,
    'quotes before an underline': '>\n===\n> '.repeat(n / 8),
    'code in quotes that go on': '\n===\n> ``` a'.repeat(n / 12),
    'code without an end in a table': `${'\\```` '.repeat((4 * n) / 6)}|a|\n|-|-|\n`,
    'empty lines in a comment': `<!--${'\n'.repeat(4 * n)}a`,
    'lines with only a no-break space': `a${'\u00a0\n\n'.repeat(2 * n)}`,
    'quotes in quotes': `${'> '.repeat(n / 2)}a`,
    // (More than a call takes as its arguments: these threw.)
    'a long item with a number': `1. a\n${'\n   b\n'.repeat(3 * n)}`,
    'a long item with a checkbox': `- [ ] a\n${'\n  b\n'.repeat(3 * n)}`,
  };
  it.each(Object.entries(long))('reads %s in time', (_, text) => {
    const from = performance.now();
    ours.parse(text);
    expect(performance.now() - from).toBeLessThan(IN_TIME);
  });

  it('reads many HTML tags in time, where there is a page to read them with', () => {
    // As much of a document as an empty tag needs (there's none in Node: tags are text there)
    const body = { childNodes: [], firstChild: null, nodeType: 1, nodeName: 'BODY' };
    class DOMParser {
      parseFromString = () => ({ body });
    }
    vi.stubGlobal('window', { DOMParser });
    try {
      const from = performance.now();
      const doc = manager(markdownParser()).parse('<b> a '.repeat(8000)) as Json;
      expect(performance.now() - from).toBeLessThan(IN_TIME);
      expect(textOf(doc)).toContain('a');
      expect(textOf(doc)).not.toContain('<b>');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('writes in time what it reads in time', () => {
    const spaces = ' '.repeat(100_000);
    for (const text of [
      `**a${spaces}b**`,
      `\`a${spaces}b\``,
      `|a${spaces}b|\n|-|\n`,
      '```a\n'.repeat(4 * n),
    ]) {
      const doc = ours.parse(text);
      const from = performance.now();
      const written = ours.serialize(doc);
      expect(performance.now() - from).toBeLessThan(IN_TIME);
      expect(written).toContain('a');
    }
    expect(ours.serialize(ours.parse('|a \t b|\n|-|\n'))).toBe('| a b |\n| --- |');
  });

  it('reads many quotes that go on as marked does', () => {
    const quotes = (doc: Json) => doc.content!.filter((n) => n.type === 'blockquote').length;
    const text = '> - line\nwrapped\n\n'.repeat(1000);
    const doc = ours.parse(text) as Json;
    expect(quotes(doc)).toBe(1000);
    expect(textOf(doc)).not.toContain('>');
    // One that's too long doesn't take the next ones with it.
    const after = ours.parse(`${'> - a\nb\n'.repeat(8000)}\nc\n\n> - d\ne`) as Json;
    const last = after.content!.at(-1)!;
    expect(last.type).toBe('blockquote');
    expect(textOf(last)).toBe('d\ne');
  });

  it('takes a line separator for a sign of the line it is in', () => {
    expect(textOf(ours.parse('a\u2028b\nc') as Json)).toBe('a\u2028b\nc');
    expect(textOf(ours.parse('> a\u2028b\nc') as Json)).toBe('a\u2028b\nc');
  });

  it('shows what is nested too deep as it is written, all of it', () => {
    for (const marks of [['- '], ['1. '], ['- [ ] '], ['- ', '1. ', '- [ ] ']])
      for (const levels of [60, 1000]) {
        const doc = ours.parse(stairs(marks, levels)) as Json;
        const text = textOf(doc);
        for (let i = 0; i < levels; i++) expect(text, marks.join()).toContain(`x${i}`);
        expect(depthOf(doc), marks.join()).toBeLessThan(60);
      }
  });

  it('keeps the text of marks, links, quotes, tags and tables past the limits', () => {
    const words = Array.from({ length: 8000 }, (_, i) => `w${i}`);
    for (const text of [
      words.map((w) => `[a](${w} (c `).join(''),
      words.map((w) => `> > ${w}\nb\n`).join(''),
      words.map((w) => `> - ${w}\nb\n`).join(''),
      `- b\n${words.map((w) => `~${w}\n`).join('')}`,
      words.map((w) => `**${w} `).join(''),
      words.map((w) => `<b>${w} `).join(''),
      `|${'a|'.repeat(4000)}\n|${'-|'.repeat(4000)}\n${words.map((w) => `|${w}\n`).join('')}`,
    ]) {
      const read = textOf(ours.parse(text) as Json);
      for (const word of ['w0', 'w4000', 'w7999']) expect(read).toContain(word);
    }
  });
});
