/**
 * The parity corpus of the native notes editor (AhwwSInz): each description as the web editor
 * reads it (`doc`, Tiptap's JSON) and writes it back (`out`), for the Rust model in
 * crates/ensydo-core (`markdown`), whose tests (tests/markdown_corpus.rs) must read and write the
 * same. An edit on Android then writes a description byte for byte as an edit on the web would.
 * After changing the schema, Tiptap or the samples:
 * `UPDATE_RUST_FIXTURES=1 pnpm vitest run markdown-rust-corpus` (in apps/web).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { getSchema } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { markdownParser } from './markdown-parser.js';
import { markdownSchema } from './markdown-schema.js';
import { LINES, PLACES } from './markdown-typed-lines.js';
import { SafeCodeBlock } from './safe-markdown.js';

const file = `${cwd()}/../../crates/ensydo-core/fixtures/markdown/corpus.json`;
const extensions = [...markdownSchema({ readonly: true }), SafeCodeBlock];
const manager = new MarkdownManager({ extensions, marked: markdownParser() as never });
const schema = getSchema(extensions);

/** A list in a list in a list … */
const stairs = (mark: string, levels: number) =>
  Array.from(
    { length: levels },
    (_, i) => `${' '.repeat(i * mark.indexOf(' ') + i)}${mark}x${i}`,
  ).join('\n');

/** Descriptions written by hand: every part of the schema, and what Tiptap reads its own way. */
const samples = [
  // Text and marks
  'Just a sentence.',
  'a *b* _c_ __d__ **e** ***f***',
  '**bold *both* bold** and ~~gone~~ `code`',
  'x ~y~ z',
  '**a**b and a**b**c',
  '*a **b** c*',
  '**unclosed and *also',
  '`code with *stars*` and ``double `tick` code``',
  'a\\*b \\_c\\_ \\[d\\] \\`e\\` \\~f\\~ \\\\g',
  '_a_b a_b_c snake_case_name 2*3*4',
  '<b>x</b> 1 < 2 & 3 > 0',
  '&nbsp;x &amp; &lt; &copy; &#169;',
  '"quotes" and \'single\' — dashes – ellipsis…',
  'Größe 😀 中文 עברית',
  'text  trailing   ',
  '  leading spaces',
  // Lines and paragraphs
  'line one\nline two',
  'a  \nb',
  'a\\\nb',
  'a\n\nb',
  'a\n\n\nb',
  'a\n\n\n\nb',
  '\n\nstarts after empty lines',
  'ends with empty lines\n\n\n',
  '\n\n',
  // Headings
  '# H1\n\n## H2\n\n### H3\n\n#### H4\n\n##### H5\n\n###### H6',
  '# h *i* **b** `c` [l](https://example.com)',
  'Setext\n===',
  'Setext two\n---',
  '#notheading',
  '\\# not a heading',
  '####### seven',
  '# closed #',
  // Lists
  '- a\n- b\n- c',
  '* x\n* y',
  '+ x',
  '1. a\n2. b',
  '1) a\n2) b',
  '3. a\n4. b',
  '- a\n  - b\n    - c\n- d',
  '1. a\n   - b\n2. c',
  '- a\n\n- b',
  '- a\n\n  para',
  '- a\n- [ ] b',
  '- 1. milk\n\n- [x] eggs',
  // Lines that only look like a list or a heading (6oMzaW6t).
  ...['- 1. a\n  1. b', '- 1. a\n\n  2. b\n- c', '- 1. milk\n\n  1. x\n- y'],
  ...['- 24\\. Dez\n  - a', '- S\\. 12\n  1. a', '- 2\\) b\n  - [ ] a', '- 1\\. a\n\n  b'],
  'Dr. Who at 5\nNr. 5\n\nMo. 5 pm',
  'A. Smith\nM. Jones\nC. Brown',
  'a. x\nb. y\n\nk. z',
  'i. x\nii. y\niii. z\nv. w',
  'h. x\ni. y\nj. z\n4. n',
  '- z. B. so\n  \\- x\n  #tag\n- \\# y\n\n  1\\. z',
  '1\\. a\n\n\\- b\n1\\. c\n24. Dec\n\\===\n\n\\---\n\niv\\. d',
  '- [ ] \\# a  \n  \\+ b\n- [ ] 2. c',
  '> \\- a\n>\n> z\\. B. b',
  '- **bold** item\n- *it* item',
  '- ',
  '-\n- b',
  '- a\nlazy continuation',
  // A word with a full stop is no marker (6oMzaW6t)
  ...['Nr. 5', 'Dr. Smith', 'Mo. 9 Uhr', 'ca. 5 kg', 'ST. x', 'Mix. x', 'mild. x', 'Hr) x'],
  '- Nr. 5\n- ca. 5\n\nDr. Smith\nnr. 5',
  'a. x\nb. y\n   i. z\n   ii. z\nNr. 5',
  // A list right below a line of text in a quote, a bullet or a checkbox (6oMzaW6t)
  ...['> a. x\n> b. y', '> Text\n>\n> a) x\n> b) y', '- x\n  a. y\n  b. z\n- c'],
  ...['- x\n  3. y\n  4. z', '- [ ] x\n  a. y\n  b. z\n- [ ] c', '- [ ] x\n  6. y'],
  ...['- x\n\n- [ ] y\n  A) z', '> - [ ] x\n>   g) y', '- x\n  Dr. y\n  z. B. so'],
  ...['- > a. x\n  > b. y', '- - x\n    a. y', '> - > a. x', '- [ ] x\n  > a. y'],
  ...['x\na) y\n   - z\n   - c\nb) d', '> Text\na. y\nb. z', '- x\n  > q\ni. y'],
  ...['aa. x\nab. y', 'ab. x', 'bb. x', 'iv. x', 'XL. x', 'mi. x', 'B) x'],
  // Lists and quotes in each other, up to where both apps stop and past it
  stairs('- ', 16),
  stairs('1. ', 20),
  stairs('- [ ] ', 20),
  `${'> '.repeat(20)}deep`,
  // What an edit changed or lost (EAlziNGt)
  ' 1. a\n2. b\n3. c',
  '1. a\n  ```\n  x\n    y\n      z\n  ```\n2. b',
  '10. a\n   ```yaml\n   k:\n     v: 1\n   ```\n11. b',
  '1.  a\n   ```\n   x\n     y\n   ```',
  'Steps:\n\n1. Open it\n> note\n2. Close it\n3. Done',
  '1. a\n> q\nmore\n2. b',
  '1. b\n - [ ] x\n  > g',
  '1. b\n   - [ ] x\n    > g',
  '1. b\n   - [ ] x\n    # h',
  '1. b\n - [ ] \n  f',
  '- [ ] x\n > g',
  '1. \n - \n   - b',
  '1. \n - \n   > a',
  '1. c\n - d\n1\\. qae\n 2. h',
  '1. c\n   - d\n     1. e\n   2. h',
  '1. a\n   | A | B |\n   | --- | --- |\n   | 1 | 2 |',
  '1. a\n\n   | A | B |\n   | --- | --- |\n   | 1 | 2 |',
  '- a\n  | A | B |\n  | --- | --- |\n  | 1 | 2 |',
  '- p\n  - [ ] milk\n\n    2 litres',
  '- p\n  - [ ] milk\n\n    2 **litres**\n\n    x',
  '1. a\n   ```\n   1. x\n   ```\n2. b',
  '1. ```\n   a\n     b\n   ```\n2. c',
  '1. a\n   > 1. b\n   c\n2. d',
  '  1. first\n 2. second\n3. third\n\nafter',
  // (Not here: a line right below an empty item in an item, "- -\nx" or "- 1.\nx". The web takes it
  // into the outer item, Rust as a paragraph below the list; both keep its text.)
  '- 1.',
  '- # h\nx',
  '- 1. a\nx',
  '- > q\n\nx',
  '-\nx',
  '- ---\nx',
  '- a\n- &nbsp;\n- &amp;nbsp;',
  '- 1. a\n  2. **b**',
  '1. [milk](https://example.com/milk)\n  - `milk`\n**milk**\n- [ ] ~~milk~~',
  '> 1. milk\n[milk](https://example.com/milk)',
  '**milk**\n`milk`\n---',
  'a\nb\n===',
  '1. a\n\n   ```\n   x\n     y\n   ```\n2. b',
  '1. a\n  - b\n    ```\n    x\n    ```',
  '1. a\n   - b\n   ```\n   x\n   ```',
  '1. a\n   - b\n\n   more',
  '- a\n  ```\n  c\n  ```\n  x **y**',
  '- b\n ```\n x\n ```',
  '  ```\n  x\n  ```',
  '````\n```\nx\n```\n````',
  '- 1. a\n\n  > q',
  // Checklists
  '- [ ] open\n- [x] done\n- [X] upper',
  '- [ ] a\n  - [x] b\n    - [ ] c',
  '- [ ] ',
  '- [ ] a\n\n- [ ] b',
  '- [ ] a\n  - b',
  '- [x] **done** with [link](https://example.com)',
  '* [ ] star box',
  '[ ] not in a list',
  // Quotes
  '> said',
  '> a\n> b',
  '> a\n>\n> b',
  '> a\n> - b',
  '> # h\n> - [ ] t',
  '> > nested',
  // Code
  '```ts\nconst a = 1;\n```',
  '```\nplain\n```',
  '~~~\nx\n~~~',
  '    indented code',
  '```mermaid\ngraph TD\n  A-->B\n```',
  '```js fixed inset-0\nx\n```',
  '```\n<b> & *not* markdown\n```',
  '```\n```',
  '```\ncode\n\n\nwith gaps\n```',
  'before\n```\ncode\n```\nafter',
  // Rules
  '---',
  '***',
  '___',
  'a\n\n---\n\nb',
  // Links and pictures
  '[text](https://example.com)',
  '[t](http://x.com "title")',
  "[t](http://x.com 'single')",
  '[**bold** link](https://example.com)',
  '<https://x.com>',
  'https://x.com bare',
  'www.example.com',
  'mail me@example.com',
  '[task](https://app.ensydo.com/t/AhwwSInz)',
  'https://app.ensydo.com/t/AhwwSInz',
  '[a](https://example.com/a_b_(c))',
  '[ref][1]\n\n[1]: https://example.com',
  'See ![a chart](https://example.com/c.png) here',
  'Text\n\n![a chart](https://example.com/c.png)',
  '![](https://example.com/c.png "Chart")',
  '!not a picture [link](https://example.com)',
  // Tables
  '| Name | Count |\n| --- | --- |\n| Apples | 2 |\n| Pears | 30 |',
  '| A | B |\n| :-- | --: |\n| **b** | [x](https://example.com) |',
  '| a | b | c |\n|:-:|---|--:|\n| 1 | 2 | 3 |',
  '| a |\n|---|\n| `x\\|y` |',
  '| a | b |\n|---|---|\n| only one |',
  '| a |\n|---|',
  'Before\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nAfter',
  'a | b',
  // HTML
  '<div>block html</div>',
  'inline <span>html</span> here',
  '<!-- comment -->',
  // Mixed, as people write notes
  '# Groceries\n\n- [ ] milk\n- [x] eggs\n- [ ] bread\n\nAsk **Anna** about the `oven`.',
  'Steps:\n1. open the door\n2. walk in\n\nThen see [the docs](https://example.com/docs "Docs").',
  // Found by review: kept by Tiptap, lost or read otherwise before
  '- a\n\n\n- b',
  '- a\n- b\n\n\n- c',
  '1. Step\n  - detail\n  - detail2\n2. Next',
  '10. a\n   - b',
  '1. a\n  2. b',
  '- [ ] a\n - [ ] b',
  'https://github.com/foo/bar_baz/blob/main/__init__.py',
  'https://x.com/_private_ ok',
  'https://x.com/a*b*c and (https://x.com/p) and https://x.com/q.',
  '- [ ]\n- b',
  '1. [ ] task',
  '1. a\n2) b',
  '- &amp;nbsp;',
  '- a\n -b',
  '- a\n  - b\n    - c\n      - d\n        - e\n          - f',
  '> > > > > deep quote',
  '1. a\n   1. b\n      1. c\n         - [ ] d',
  '***a*** **_b_** *__c__* ~~**d**~~',
  'Meeting notes\n\n## Decisions\n\n- ship it\n  - on Friday\n- ~~wait~~\n\n> remember the review\n\n```\nnpm run build\n```',
];

/** Random descriptions, from a fixed seed so the corpus stays the same file. */
function generated(): string[] {
  const word = fc.constantFrom(
    'milk',
    'two words',
    'Größe',
    '😀',
    'x',
    '1. milk',
    'a_b',
    '2*3',
    'https://example.com/a_b',
    '<b>',
    '&amp;',
  );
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
  const block = fc.oneof(
    text,
    text.map((t) => `# ${t}`),
    text.map((t) => `### ${t}`),
    items(() => '- '),
    items((i) => `${i + 1}. `),
    items((i) => (i % 2 ? '- [x] ' : '- [ ] ')),
    items((i) => (i % 2 ? '  - [ ] ' : '- [ ] ')),
    items((i) => `${'  '.repeat(i)}- `),
    items((i) => `${'   '.repeat(i)}1. `),
    items((i) => (i ? '  ' : '') + '- '),
    text.map((t) => `> ${t}`),
    fc.constant('---'),
    fc.constant('```\ncode <x>\n```'),
    fc.constant('```mermaid\ngraph LR\n  a-->b\n```'),
    fc.constant('| A | B |\n| --- | --- |\n| 1 | 2 |'),
  );
  const gap = fc.constantFrom('\n\n', '\n\n', '\n\n\n', '\n');
  return fc.sample(
    fc
      .tuple(fc.array(block, { minLength: 1, maxLength: 5 }), fc.array(gap, { maxLength: 4 }))
      .map(([bs, gs]) => bs.map((b, i) => (i ? (gs[i - 1] ?? '\n\n') + b : b)).join('')),
    { seed: 20261216, numRuns: 150 },
  );
}

/**
 * What people type (markdown-typed.test.ts), as the editor saves it: every line, each in one place.
 * (Not with a tab or spaces at its ends, which the two read differently: nobody sees them.)
 */
function typed(): string[] {
  const { 'italic right between letters': _, ...others } = PLACES;
  const places = Object.values(others);
  return LINES.filter((line) => line.trim() === line && !line.includes('\t')).map((line, i) =>
    manager.serialize({ type: 'doc', content: places[(i * 7) % places.length]!(line) }),
  );
}

type Entry = { md: string; doc: unknown; out: string };

/** A description read by the editor and written back, as an edit of it does */
function entry(md: string): Entry | null {
  const doc = manager.parse(md);
  try {
    schema.nodeFromJSON(doc).check();
  } catch {
    // (The editor can't hold it: an empty text, which it shows as one empty line.)
    return null;
  }
  return { md, doc, out: manager.serialize(doc) };
}

const read = [...new Set([...samples, ...generated(), ...typed()])]
  .map(entry)
  .filter((e): e is Entry => e !== null);
/** And what Tiptap wrote, read again: a note the web saved must read the same on Android. */
const corpus = [
  ...read,
  ...[...new Set(read.map((e) => e.out))]
    .filter((md) => !read.some((e) => e.md === md))
    .map(entry)
    .filter((e): e is Entry => e !== null),
];

describe('the native editor’s Markdown corpus', () => {
  // One description a line, so a change reads as a diff of the ones it touched.
  const written = `[\n${corpus.map((e) => JSON.stringify(e)).join(',\n')}\n]\n`;
  if (env.UPDATE_RUST_FIXTURES) writeFileSync(file, written);

  it('is what Tiptap reads and writes', () => {
    expect(existsSync(file), 'UPDATE_RUST_FIXTURES=1 pnpm vitest run markdown-rust-corpus').toBe(
      true,
    );
    expect(readFileSync(file, 'utf8')).toBe(written);
  });
});
