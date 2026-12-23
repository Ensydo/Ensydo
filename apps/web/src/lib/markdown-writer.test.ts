/** The Markdown written while typing against Tiptap's own, over random documents and edits. */
import { fuzz } from '@ensydo/test-support/fuzz';
import { getSchema } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import { Fragment, type Node } from '@tiptap/pm/model';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { markdownParser } from './markdown-parser.js';
import { markdownSchema } from './markdown-schema.js';
import { markdownWriter } from './markdown-writer.js';
import { SafeCodeBlock } from './safe-markdown.js';

const extensions = [...markdownSchema({ readonly: false }), SafeCodeBlock];
const manager = new MarkdownManager({ extensions, marked: markdownParser() as never });
const schema = getSchema(extensions);
const read = (md: string) => schema.nodeFromJSON(manager.parse(md));
const tiptap = (doc: Node) => manager.serialize(doc.toJSON());

const BLOCKS = [
  'milk',
  '**two** [words](https://example.com) `code`',
  '# Title',
  'a\nb\n---',
  '- a\n- b\n  - c\n    1. d\n- e',
  '-\n- &nbsp;\n- b',
  '1. a\n2. b\n\n   more\n3. c',
  '4. a\n5. b',
  'a. x\nb. y',
  '- [ ] a\n- [x] b\n  - [ ] c',
  '> q\n>\n> - r',
  '```ts\na\n\n\nb\n```',
  '| A | B |\n| --- | --- |\n| 1 | 2 |',
  '---',
  '![p](https://example.com/p.png)',
  '&nbsp;',
  '',
].map((md) => (md ? read(md).child(0) : schema.node('paragraph')));

/** One edit: a block (or an item of a list) put in, taken out or doubled at a place */
const edit = fc.record({
  at: fc.nat(20),
  inside: fc.option(fc.nat(5), { nil: undefined }),
  kind: fc.constantFrom('put', 'remove', 'double'),
  block: fc.constantFrom(...BLOCKS),
});
const changed = (nodes: readonly Node[], at: number, kind: string, block: Node) => {
  const i = nodes.length ? at % nodes.length : 0;
  const here = nodes[i];
  const put = kind === 'put' || !here ? [block] : kind === 'double' ? [here, here] : [];
  return [...nodes.slice(0, i), ...put, ...nodes.slice(i + (kind === 'put' ? 0 : 1))];
};
function apply(doc: Node, e: { at: number; inside?: number; kind: string; block: Node }): Node {
  const list = doc.childCount ? doc.child(e.at % doc.childCount) : undefined;
  if (e.inside !== undefined && list?.type.name.endsWith('List')) {
    const items = changed(list.children, e.inside, e.kind === 'put' ? 'double' : e.kind, e.block);
    if (!items.length) return doc;
    return doc.copy(
      Fragment.from(doc.children.map((n) => (n === list ? list.copy(Fragment.from(items)) : n))),
    );
  }
  return doc.copy(Fragment.from(changed(doc.children, e.at, e.kind, e.block)));
}

describe('markdownWriter', () => {
  it('writes what Tiptap writes, after any edits', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...BLOCKS), { minLength: 1, maxLength: 8 }),
        fc.array(edit, { maxLength: 12 }),
        (blocks, edits) => {
          const write = markdownWriter(manager);
          let doc = schema.nodes.doc!.create(null, blocks);
          expect(write(doc)).toBe(tiptap(doc));
          for (const e of edits) {
            doc = apply(doc, e);
            expect(write(doc)).toBe(tiptap(doc));
          }
        },
      ),
      fuzz(200),
    );
  });

  it('writes only what an edit changed', () => {
    const doc = read(`${'Some text.\n\n'.repeat(50)}${'- item\n'.repeat(50)}`);
    const write = markdownWriter(manager);
    write(doc);
    const list = doc.child(50);
    const item = read('- other').child(0).child(0);
    const next = doc.copy(
      doc.content.replaceChild(50, list.copy(list.content.replaceChild(3, item))),
    );
    const spy = vi.spyOn(manager, 'renderNodeToMarkdown');
    expect(write(next)).toContain('- other');
    // The item, its paragraph and its text (Tiptap's own takes 200).
    expect(spy.mock.calls.length).toBeLessThan(6);
    spy.mockRestore();
  });
});
