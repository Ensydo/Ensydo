/**
 * The editor's Markdown against random descriptions (u6vvre0Z): an edit of a task's details
 * writes its whole description back as the editor serialises it, so what it writes must read back
 * as the same document and be written the same way again. If not, every edit (or every device
 * opening it) changes text nobody touched, and the change syncs (a description that keeps moving).
 * The examples are in markdown-schema.test.ts. Runs: @ensydo/test-support/fuzz.
 */
import { fuzz } from '@ensydo/test-support/fuzz';
import { getSchema, type JSONContent } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { markdownParser } from './markdown-parser.js';
import { markdownSchema } from './markdown-schema.js';
import { SafeCodeBlock } from './safe-markdown.js';

const extensions = [...markdownSchema({ readonly: true }), SafeCodeBlock];
const manager = new MarkdownManager({ extensions, marked: markdownParser() as never });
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

const items = (start: (i: number) => string) =>
  fc
    .array(text, { minLength: 1, maxLength: 3 })
    .map((ts) => ts.map((t, i) => `${start(i)}${t}`).join('\n'));
const bullets = items(() => '- ');
const numbers = items((i) => `${i + 1}. `);
const checks = items((i) => (i % 2 ? '- [x] ' : '- [ ] '));
const code = fc.constantFrom('```\ncode <x>\n```', '```ts\na\n  b\n```');
/** Every line of `s` indented by `n` */
const indented = (s: string, n: number) => s.replace(/^(?=.)/gm, ' '.repeat(n));
/** Under a list item: more text, a list, code or a quote, as far in as its text or a bit less */
const under = fc
  .tuple(
    fc.constantFrom(['- ', 2], ['1. ', 3], ['1. ', 2], ['- [ ] ', 2], ['10. ', 4], ['10. ', 3]),
    text,
    fc.constantFrom('\n', '\n\n'),
    fc.oneof(
      text,
      bullets,
      numbers,
      checks,
      code,
      text.map((t) => `> ${t}`),
    ),
    fc.option(text, { nil: undefined }),
  )
  .map(
    ([[mark, n], t, gap, inside, next]) =>
      `${mark}${t}${gap}${indented(inside, n as number)}${next === undefined ? '' : `\n${mark}${next}`}`,
  );
const block = fc.oneof(
  text,
  text.map((t) => `# ${t}`),
  text.map((t) => `### ${t}`),
  fc.tuple(text, text).map((ts) => `${ts.join('\n')}\n---`),
  bullets,
  numbers,
  checks,
  under,
  text.map((t) => `> ${t}`),
  fc.oneof(bullets, numbers, under).map((l) => l.replace(/^/gm, '> ')),
  fc.constant('---'),
  code,
  code.map((c) => indented(c, 1)),
  fc.constant('| A | B |\n| --- | --- |\n| 1 | 2 |'),
);
/** A description: blocks with an empty line between them, as the editor writes them */
const description = fc.array(block, { minLength: 1, maxLength: 6 }).map((b) => b.join('\n\n'));
/** Any description: blocks right under each other as well, and empty items */
const anything = fc
  .array(
    fc.tuple(
      fc.oneof({ weight: 6, arbitrary: block }, fc.constantFrom('- 1.', '-', '1.', '- ')),
      fc.constantFrom('\n\n', '\n'),
    ),
    { minLength: 1, maxLength: 6 },
  )
  .map((b) =>
    b
      .map(([md, gap]) => md + gap)
      .join('')
      .trimEnd(),
  );
/** Its words, in order of the alphabet */
const words = (md: string) =>
  (md.match(/[\p{L}\p{N}😀]+/gu) ?? []).filter((w) => !/^(\d+|nbsp|amp|lt|gt)$/.test(w)).sort();

/** The text of its code blocks that isn't one the generators made */
const brokenCode = (node: JSONContent): string[] => {
  const text = (node.content ?? []).map((n) => n.text ?? '').join('');
  if (node.type === 'codeBlock') return ['code <x>', 'a\n  b'].includes(text) ? [] : [text];
  return (node.content ?? []).flatMap(brokenCode);
};

describe("the editor's Markdown, any description", () => {
  it('settles after one edit: written again, it stays the same', () => {
    fc.assert(
      fc.property(description, (md) => {
        const once = written(md);
        expect(written(once), JSON.stringify({ md, once })).toBe(once);
        // (Python and YAML mean something by their spaces. Not for code one space in under a
        // checkbox: aGYplQqw.)
        const known = /- \[.\][^]*\n\n ```/.test(md);
        for (const out of known ? [] : [md, once])
          expect(brokenCode(manager.parse(out)), JSON.stringify({ md, out })).toEqual([]);
      }),
      fuzz(100),
    );
  });

  // (Code under a list in a numbered item was gone after two edits, EAlziNGt.)
  it('is one the editor can hold, and no edit loses a word of it', () => {
    fc.assert(
      fc.property(anything, (md) => {
        const once = written(md);
        expect(words(once), JSON.stringify({ md, once })).toEqual(words(md));
        const twice = written(once);
        expect(words(twice), JSON.stringify({ md, once, twice })).toEqual(words(md));
      }),
      fuzz(100),
    );
  });
});
