/**
 * The editor's Markdown against random descriptions (u6vvre0Z): an edit of a task's details
 * writes its whole description back as the editor serialises it, so what it writes must read back
 * as the same document and be written the same way again. If not, every edit (or every device
 * opening it) changes text nobody touched, and the change syncs (a description that keeps moving).
 * The examples are in markdown-schema.test.ts. Runs: @ensydo/core/fuzz.
 */
import { fuzz } from '@ensydo/core/fuzz';
import { getSchema } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { markdownSchema } from './markdown-schema.js';
import { SafeCodeBlock } from './safe-markdown.js';

const extensions = [...markdownSchema({ readonly: true }), SafeCodeBlock];
const manager = new MarkdownManager({ extensions });
const schema = getSchema(extensions);

/** Read into a document the editor can hold, and written back */
function written(markdown: string) {
  const json = manager.parse(markdown);
  schema.nodeFromJSON(json).check();
  return manager.serialize(json);
}

/** A line's text, with marks */
const word = fc.constantFrom('milk', 'two words', 'Größe', '😀', 'x', '1. milk');
const span = fc.oneof(
  word,
  word.map((w) => `**${w}**`),
  word.map((w) => `*${w}*`),
  word.map((w) => `~~${w}~~`),
  word.map((w) => `\`${w}\``),
  word.map((w) => `[${w}](https://example.com/${encodeURIComponent(w)})`),
);
const text = fc.array(span, { minLength: 1, maxLength: 4 }).map((s) => s.join(' '));

/**
 * A description: blocks with an empty line between them, as the editor writes them. (Not yet a
 * line right under a list item, a quote or a line of text, nor lists in lists: the parser reads
 * those as other blocks than the editor wrote, https://app.ensydo.com/t/EAlziNGt.)
 */
const items = (start: (i: number) => string) =>
  fc
    .array(text, { minLength: 1, maxLength: 3 })
    .map((ts) => ts.map((t, i) => `${start(i)}${t}`).join('\n'));
const block = fc.oneof(
  text,
  text.map((t) => `# ${t}`),
  text.map((t) => `### ${t}`),
  items(() => '- '),
  items((i) => `${i + 1}. `),
  items((i) => (i % 2 ? '- [x] ' : '- [ ] ')),
  text.map((t) => `> ${t}`),
  fc.constant('---'),
  fc.constant('```\ncode <x>\n```'),
  fc.constant('| A | B |\n| --- | --- |\n| 1 | 2 |'),
);
const description = fc.array(block, { minLength: 1, maxLength: 6 }).map((b) => b.join('\n\n'));

describe("the editor's Markdown, any description", () => {
  it('settles after one edit: written again, it stays the same', () => {
    fc.assert(
      fc.property(description, (md) => {
        const once = written(md);
        expect(written(once), JSON.stringify({ md, once })).toBe(once);
      }),
      fuzz(100),
    );
  });
});
