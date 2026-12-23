import { describe, expect, it } from 'vitest';
import { getSchema, type JSONContent } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import { markdownParser } from './markdown-parser.js';
import {
  cellAttributes,
  looksLikeMarkdown,
  markdownSchema,
  ownMarkdown,
  textOnlyHtml,
} from './markdown-schema.js';
import { SafeCodeBlock } from './safe-markdown.js';

const extensions = [...markdownSchema({ readonly: true }), SafeCodeBlock];
const manager = new MarkdownManager({ extensions, marked: markdownParser() as never });
const schema = getSchema(extensions);
/** A description read by the editor (into a document it can hold) and written back, as an edit of it does */
function kept(markdown: string) {
  const json = manager.parse(markdown);
  schema.nodeFromJSON(json).check();
  return manager.serialize(json).trim();
}

describe('a description read and written back', () => {
  // Found by markdown-schema.property.test.ts (u6vvre0Z): the item came in as "1. milk\n", and
  // every edit wrote one more empty line under it.
  it('keeps a list item that reads like a number, without growing', () => {
    const md = '- 1. milk\n\n- [x] eggs';
    expect(kept(md)).toBe(md);
    expect(kept(kept(kept(md)))).toBe(md);
  });

  it('keeps a table', () => {
    const table = '| Name | Count |\n| --- | --- |\n| Apples | 2 |\n| Pears | 30 |';
    const out = kept(`Before\n\n${table}\n\nAfter`);
    expect(out).toContain('Apples');
    // One empty line between it and the text around it, as between any two blocks.
    expect(out).toMatch(/^Before\n\n\| Name/);
    expect(out).toMatch(/\|\n\nAfter$/);
    // The same table when read again, whatever its padding.
    const cells = (md: string) =>
      JSON.stringify(manager.parse(md))
        .match(/"text":"[^"]*"/g)
        ?.join(' ');
    expect(cells(out)).toBe(cells(`Before\n\n${table}\n\nAfter`));
    expect(manager.parse(out).content?.map((n) => n.type)).toEqual([
      'paragraph',
      'table',
      'paragraph',
    ]);
  });

  it("keeps a table's marks, links and lined-up columns", () => {
    const out = kept('| A | B |\n| :-- | --: |\n| **b** | [x](https://example.com) |');
    expect(out).toContain('**b**');
    expect(out).toContain('[x](https://example.com)');
    expect(out).toMatch(/\| ?:-+ ?\| ?-+: ?\|/);
  });

  it('keeps a picture, with its text and title', () => {
    expect(kept('See ![a chart](https://example.com/c.png) here')).toBe(
      'See ![a chart](https://example.com/c.png) here',
    );
    // (A line of its own: Tiptap's paragraph hands a lone picture on as a block, which the
    // editor crashed on.)
    expect(kept('Text\n\n![a chart](https://example.com/c.png)')).toBe(
      'Text\n\n![a chart](https://example.com/c.png)',
    );
    expect(kept('![](https://example.com/c.png "Chart")')).toBe(
      '![](https://example.com/c.png "Chart")',
    );
  });

  it('keeps headings of every level as they are', () => {
    for (const level of [1, 2, 3, 4, 5, 6]) {
      const md = `${'#'.repeat(level)} Head`;
      expect(kept(md)).toBe(md);
      expect(manager.parse(md).content?.[0]?.attrs?.level).toBe(level);
    }
  });

  it('keeps what it always kept', () => {
    for (const md of [
      '**bold *both* bold** and ~~gone~~ `code`',
      '- a\n  - b\n- c',
      '1. a\n2. b',
      '- [ ] open\n- [x] done',
      '> said',
      '```ts\nconst a = 1;\n```',
      '[text](https://example.com)',
      'line one\nline two',
    ])
      expect(kept(md)).toBe(md);
  });

  it("gives a cell nothing from a member's raw HTML but how its text is lined up", () => {
    const el = { getAttribute: () => '9000' } as unknown as HTMLElement;
    const attrs = cellAttributes({});
    expect(attrs.align!.parseHTML!(el)).toBe(null);
    expect(attrs.align!.parseHTML!({ getAttribute: () => 'right' } as unknown as HTMLElement)).toBe(
      'right',
    );
    expect(attrs.align!.renderHTML!({ align: 'right' })).toEqual({ 'data-align': 'right' });
    expect(attrs.align!.renderHTML!({ align: 'fixed; position: fixed' })).toEqual({});
    expect(attrs.colspan!.parseHTML!(el)).toBe(1);
    expect(attrs.rowspan!.parseHTML!(el)).toBe(1);
    expect(attrs.colwidth!.parseHTML!(el)).toBe(null);
  });
});

// Each of these lost or changed text nobody had touched, at the first edit or the second.
describe('a description whose edit changed more than was typed (EAlziNGt)', () => {
  /** Settled by one write, the marks and links still in it */
  const settled = (md: string) => {
    const once = kept(md);
    expect(kept(once)).toBe(once);
    return once;
  };

  it('keeps the items after a first number that is further in', () => {
    expect(settled(' 1. a\n2. b\n3. c')).toBe('1. a\n2. b\n3. c');
    expect(settled('  1. first\n 2. second\n3. third\n\nafter')).toBe(
      '1. first\n2. second\n3. third\n\nafter',
    );
  });

  it('keeps code in a numbered item where it is, under a list too', () => {
    const code = '1. a\n\n   ```\n   x\n     y\n   ```';
    expect(settled(code)).toContain('x\n     y');
    const below = settled('1. a\n   - b\n\n   ```\n   code\n   ```');
    expect(below).toContain('code');
    expect(below).toContain('- b');
  });

  it('keeps the spaces in code that is less far in than the text of its item', () => {
    const fence = '```';
    expect(settled(`1. a\n  ${fence}\n  x\n    y\n  ${fence}\n2. b`)).toContain('   x\n     y\n');
    expect(settled(`10. a\n   ${fence}yaml\n   k:\n     v: 1\n   ${fence}\n11. b`)).toContain(
      '    k:\n      v: 1\n',
    );
    // A numbered line in it is code, not the next item.
    const numbered = `1. a\n   ${fence}\n   1. x\n   ${fence}\n2. b`;
    expect(settled(numbered)).toBe(numbered);
  });

  it('keeps the steps after a quote right under a step', () => {
    expect(settled('1. Open it\n> note\n2. Close it\n3. Done')).toBe(
      '1. Open it\n   > note\n2. Close it\n3. Done',
    );
  });

  it('keeps the steps after a quote of any length under a step', () => {
    // (Tiptap reads a list 64 lines at a time.)
    for (const lines of [1, 61, 62, 63, 64, 126, 127, 500]) {
      const [list, ...more] = manager.parse(`1. a\n${'> b\n'.repeat(lines)}2. c`).content!;
      expect([list!.content!.length, more.length], `${lines}`).toEqual([2, 0]);
      const last = manager.parse(`1. a\n${'> b\n'.repeat(lines)}\nc`).content!;
      expect(last.map((n) => n.type)).toEqual(['orderedList', 'blockquote', 'paragraph']);
    }
  });

  it('looks through a very long quote under a step once', () => {
    const long = `1. a\n${'> b\n'.repeat(30_000)}2. c`;
    const start = performance.now();
    expect(manager.parse(long).content).toHaveLength(1);
    // (Some hundredths of a second; looked through from each of its lines on, 9 s.)
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('keeps a table right under a numbered item', () => {
    const out = settled('1. a\n   | A | B |\n   | --- | --- |\n   | 1 | 2 |');
    expect(JSON.stringify(manager.parse(out))).toContain('"type":"table"');
  });

  it('keeps a numbered line further in than the ones after it', () => {
    expect(settled('1. c\n   - d\n     1. e\n   2. h')).toContain('1. e');
  });

  it('reads more text under a checkbox in a list', () => {
    expect(settled('- p\n  - [ ] milk\n\n    2 **litres**')).toContain('2 **litres**');
  });

  it('keeps code whose fence is up to three spaces in, or that has a fence in it', () => {
    expect(settled(' ```\n code\n ```')).toBe('```\ncode\n```');
    const nested = '````\n```\ncode\n```\n````';
    expect(settled(nested)).toBe(nested);
  });

  it('reads an empty numbered item in a bullet, with a line under it', () => {
    expect(settled('- 1.\nx')).toContain('x');
    expect(settled('-\n- b')).toBe('-\n- b');
  });

  it('keeps a line under a nested list as it was written', () => {
    const link = '[milk](https://example.com/milk)';
    expect(settled(`1. ${link}\n  - \`milk\`\n**milk**\n- [ ] ~~milk~~`)).toBe(
      `1. ${link}\n   - \`milk\`\n   **milk**\n\n- [ ] ~~milk~~`,
    );
  });

  it('keeps a link in the line under a quoted list', () => {
    const out = settled('> 1. milk\n[milk](https://example.com/milk)');
    expect(out).toContain('[milk](https://example.com/milk)');
    expect(out).not.toContain('\\[');
  });

  it('writes no stars where a mark could not be read back (6oMzaW6t)', () => {
    const written = (text: string) =>
      manager.serialize({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'buy milk' },
              { type: 'text', text, marks: [{ type: 'italic' }] },
            ],
          },
        ],
      });
    expect(written('y')).toBe('buy milk*y*');
    // "milk*!*" shows its stars.
    expect(written('!')).toBe('buy milk!');
  });

  it('reads a word with a full stop at the start of a line as text (6oMzaW6t)', () => {
    for (const word of ['Nr.', 'Dr.', 'Mo.', 'ca.', 'nr.', 'ST.', 'Mix.', 'mild.', 'Hr)']) {
      const line = `${word} 5 Uhr`;
      expect(manager.parse(line).content?.[0], word).toMatchObject({ type: 'paragraph' });
      // (Written with the sign escaped where an older app reads a list.)
      const written = manager.serialize(manager.parse(line));
      expect(written.replace('\\', '')).toBe(line);
      expect(manager.parse(written)).toEqual(manager.parse(line));
    }
    for (const marker of ['1.', 'a.', 'B)', 'i.', 'iv.', 'XX.', 'aa.', 'ab.', 'bb.'])
      expect(manager.parse(`${marker} x`).content?.[0], marker).toMatchObject({
        type: 'orderedList',
      });
  });

  it('keeps a heading of two lines one heading', () => {
    expect(settled('**milk**\n`milk`\n---')).toBe('**milk**\n`milk`\n---');
    expect(settled('a\nb\n===')).toBe('a\nb\n===');
  });
});

describe('a line that only looks like a list or a heading (6oMzaW6t)', () => {
  type Json = { type: string; text?: string; attrs?: object; content?: Json[] };
  const text = (value: string): Json => ({ type: 'text', text: value });
  const p = (...content: Json[]): Json => ({ type: 'paragraph', content });
  const br: Json = { type: 'hardBreak' };
  const list = (type: string, item: string, ...content: Json[]): Json => ({
    type,
    content: [{ type: item, content }],
  });
  /** What stands where, whatever its attributes */
  const shape = (node: Json): string =>
    `${node.type}${node.text ?? ''}(${(node.content ?? []).map(shape).join()})`;

  it('reads an abbreviation at the start of a line as text', () => {
    for (const line of ['Dr. Who at 5', 'Nr. 5', 'Mo. 5 pm', 'Mr. Smith\nMs. Jones'])
      expect(shape(manager.parse(line) as Json), line).toBe(
        shape({ type: 'doc', content: [p(text(line))] }),
      );
  });

  it('keeps a numbered list under a bullet whose text starts with a number', () => {
    for (const md of ['- 1. a\n  1. b', '- 1. a\n\n  2. b\n- c', '- 1. milk\n\n  1. x\n- y']) {
      expect(kept(md)).toBe(md);
      expect(shape(manager.parse(kept(md)) as Json)).toBe(shape(manager.parse(md) as Json));
    }
  });

  it('keeps the initials of names under each other', () => {
    const names = kept('A. Smith\nM. Jones\nC. Brown');
    for (const name of ['A. Smith', 'M. Jones', 'C. Brown']) expect(names).toContain(name);
  });

  it('still reads a list of letters or numerals', () => {
    for (const md of ['a. x\nb. y\nc. z', 'i. x\nii. y\niii. z', 'A) x\nB) y'])
      expect((manager.parse(md) as Json).content?.map((n) => n.content?.length)).toEqual([
        md.split('\n').length,
      ]);
  });

  const places: Record<string, (line: string) => Json> = {
    'a paragraph': (line) => p(text(line)),
    'the line below another': (line) => p(text(`A\n${line}`)),
    'the line after a break': (line) => p(text('A'), br, text(line)),
    'a quote': (line) => ({ type: 'blockquote', content: [p(text(line))] }),
    'a bullet': (line) => list('bulletList', 'listItem', p(text(line))),
    'a numbered item': (line) => list('orderedList', 'listItem', p(text(line))),
    'a checkbox': (line) => list('taskList', 'taskItem', p(text(line))),
    "a bullet's second line": (line) => list('bulletList', 'listItem', p(text(`A\n${line}`))),
    "a checkbox's line after a break": (line) =>
      list('taskList', 'taskItem', p(text('A'), br, text(line))),
    "a bullet's second paragraph": (line) =>
      list('bulletList', 'listItem', p(text('A')), p(text(line))),
  };
  it.each(Object.entries(places))('keeps it as text in %s', (_, place) => {
    const lines = ['# x', '#', '#x', '- x', '-', '+ x', '1. x', '24. Dec', '1) x', '2.'];
    lines.push('---', '===', '- - -', 'a. x', 'z. B. so', 'iv. x', 'Dr. Who', '- [ ] x');
    for (const line of lines) {
      const doc = { type: 'doc', content: [place(line)] };
      const md = manager.serialize(doc);
      expect(shape(manager.parse(md) as Json), md).toBe(shape(doc));
    }
  });
});

describe('the signs in a line (6oMzaW6t)', () => {
  const doc = (...content: JSONContent[]) => ({
    type: 'doc',
    content: [{ type: 'paragraph', content }],
  });
  const text = (value: string, ...types: string[]) => ({
    type: 'text',
    text: value,
    marks: types.map((type) => ({ type })),
  });

  it('puts no backslash into an address', () => {
    for (const typed of ['https://example.com/a_b_c', 'www.example.com/a_b', 'a_b@example.com'])
      expect(manager.serialize(doc(text(`see ${typed} now`)))).toBe(`see ${typed} now`);
    expect(manager.serialize(doc(text('a_b https://example.com/a_b_')))).toBe(
      'a\\_b https://example.com/a_b\\_',
    );
  });

  it('opens a typed address with an "&" as it was typed', () => {
    const typed = 'https://example.com/?a=1&b=2';
    const read = manager.parse(manager.serialize(doc(text(typed))));
    expect(read.content![0]!.content).toEqual([
      { type: 'text', text: typed, marks: [{ type: 'link', attrs: { href: typed, title: null } }] },
    ]);
  });

  it('keeps bold with a sign at its end next to a letter', () => {
    const out = manager.serialize(doc(text('Note:', 'bold'), text('this')));
    expect(out).toBe('**Note**:this');
    expect(manager.serialize(doc(text('Note:', 'bold'), text(' this')))).toBe('**Note:** this');
  });

  it('keeps a line with four spaces before it text', () => {
    const out = manager.serialize(doc(text('    four')));
    expect(out).toBe('&#32;   four');
    expect(manager.parse(out).content![0]).toMatchObject({ type: 'paragraph' });
  });

  it('keeps signs that would make the line above a table, or go from a heading', () => {
    const br = { type: 'hardBreak' };
    expect(manager.serialize(doc(text('Oben'), br, text(':--')))).toBe('Oben  \n\\:--');
    const heading = { type: 'heading', attrs: { level: 2 }, content: [text('C #')] };
    expect(manager.serialize({ type: 'doc', content: [heading] })).toBe('## C \\#');
  });
});

describe("an editor's Markdown parser", () => {
  // Tiptap's own way adds them to the one parser every editor shares, for good (tPOajhXZ).
  it('has its own rules only, however many editors were opened before', () => {
    const rules = () => {
      const { marked } = ownMarkdown().options as { marked: typeof manager.instance };
      const own = new MarkdownManager({ extensions, marked });
      expect(own.parse('- [x] a\n- b').content?.map((n) => n.type)).toEqual([
        'taskList',
        'bulletList',
      ]);
      return own.instance.defaults.extensions?.block?.length;
    };
    const first = rules();
    expect(first).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) expect(rules()).toBe(first);
  });
});

describe('looksLikeMarkdown', () => {
  it('is true for text written as Markdown', () => {
    for (const text of [
      '# Title\n\ntext',
      'Steps:\n- one\n- two',
      '1. one\n2. two',
      '- [ ] open',
      '> quoted',
      'a [link](https://example.com)',
      '| a | b |\n| --- | --- |\n| 1 | 2 |',
      '```\ncode\n```',
      'some **bold** words',
      'run `pnpm check` first',
    ])
      expect(looksLikeMarkdown(text), text).toBe(true);
  });

  it('is false for plain text, which stays line by line', () => {
    for (const text of [
      'Just a sentence.',
      'Anna Example\nMain Street 1\n12345 Town',
      'snake_case_name and 2*3*4',
      '#hashtag and C#',
      '5 - 3 = 2',
      'https://example.com/a_b_c',
      'a | b',
    ])
      expect(looksLikeMarkdown(text), text).toBe(false);
  });
});

describe('textOnlyHtml', () => {
  it('is true for the styled lines a text editor or a chat copies beside the text', () => {
    for (const html of [
      '<meta charset="utf-8"><span>- [x] Thermobecher</span>',
      '<div style="color: #ccc"><div><span>- [ ] one</span></div><br></div>',
      '<html><body><p>## Title</p><p><font face="Arial">text</font></p></body></html>',
    ])
      expect(textOnlyHtml(html), html).toBe(true);
  });

  it('is false for HTML that says more (lists, links, headings, bold, checkboxes)', () => {
    for (const html of [
      '<ul><li>one</li></ul>',
      '<p>a <a href="https://example.com">link</a></p>',
      '<h2>Title</h2>',
      '<p><strong>bold</strong></p>',
      '<input type="checkbox" checked> done',
    ])
      expect(textOnlyHtml(html), html).toBe(false);
  });
});
