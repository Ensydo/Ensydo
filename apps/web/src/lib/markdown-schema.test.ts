import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import {
  cellAttributes,
  looksLikeMarkdown,
  markdownSchema,
  ownMarkdown,
  textOnlyHtml,
} from './markdown-schema.js';
import { SafeCodeBlock } from './safe-markdown.js';

const extensions = [...markdownSchema({ readonly: true }), SafeCodeBlock];
const manager = new MarkdownManager({ extensions });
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
