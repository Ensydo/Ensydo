/**
 * markdown-lite against random Markdown (u6vvre0Z): what a description shows before the editor
 * loads goes into the page as HTML, so whatever is typed or synced in, it must come out as only
 * the tags and attributes the editor makes, balanced, with every `<` of the text escaped, and in
 * time linear in its length (a long line of '>' once took seconds). Examples: markdown-lite.test.ts.
 * Runs: @ensydo/test-support/fuzz.
 */
import { fuzz } from '@ensydo/test-support/fuzz';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { inline, markdownLite } from './markdown-lite';

/** Pieces Markdown is made of, and what breaks parsers: brackets, entities, tags, bars */
const PIECES = [
  '# ',
  '## ',
  '###### ',
  '- ',
  '* ',
  '+ ',
  '1. ',
  '2) ',
  '- [ ] ',
  '- [x] ',
  '> ',
  '>> ',
  '    ',
  '  ',
  '\t',
  '\n',
  '\n\n',
  '\r\n',
  '```',
  '```js',
  '~~~',
  '---',
  '***',
  '|',
  ' | ',
  '|---|',
  ':--',
  '**',
  '__',
  '*',
  '_',
  '~~',
  '`',
  '[',
  ']',
  '(',
  ')',
  '![',
  '](',
  'http://a.b/c',
  'https://x.y/(z)',
  'www.e.de',
  'mailto:a@b',
  '<',
  '>',
  '<https://q.r>',
  '&',
  '&amp;',
  '&nbsp;',
  '&#39;',
  '&#x1F600;',
  '"',
  "'",
  '\\',
  '\\|',
  '<script>',
  '<img src=x onerror=1>',
  'javascript:',
  'word',
  'two words',
  'Größe',
  '😀',
  '\u0000',
  '\u0000' + '0' + '\u0000',
];

/** The most one ~20,000-character input may take (fuzz.ts: FUZZ_RUNS is the nightly) */
const LIMIT_MS = process.env.FUZZ_RUNS ? 1000 : 3000;

const markdown = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.array(fc.constantFrom(...PIECES), { maxLength: 30 }).map((p) => p.join('')),
  },
  { weight: 1, arbitrary: fc.string({ maxLength: 200, unit: 'grapheme' }) },
);

/** The tags the editor's HTML has, and which of them have no end tag */
const TAGS = new Set(
  'p br strong em s code pre a ul ol li label input span div h1 h2 h3 h4 h5 h6 blockquote hr table thead tbody tr th td'.split(
    ' ',
  ),
);
const VOID = new Set(['br', 'input', 'hr']);
const ATTRIBUTES = new Set([
  'class',
  'data-placeholder',
  'data-checked',
  'data-type',
  'data-align',
  'type',
  'disabled',
  'checked',
  'style',
  'colspan',
  'rowspan',
]);

/** Every tag is one of TAGS with ATTRIBUTES only, closed in order; no other `<` */
function wellFormed(html: string) {
  const open: string[] = [];
  const rest = html.replace(
    /<(\/?)([a-z0-9]+)((?:\s+[a-z-]+(?:="[^"<>]*")?)*)\s*>/g,
    (_, end: string, tag: string, attrs: string) => {
      expect(TAGS, `<${tag}> in ${html}`).toContain(tag);
      for (const [, name] of attrs.matchAll(/\s+([a-z-]+)(?:="[^"<>]*")?/g))
        expect(ATTRIBUTES, `${name}= in ${html}`).toContain(name);
      if (end) expect(open.pop(), `</${tag}> in ${html}`).toBe(tag);
      else if (!VOID.has(tag)) open.push(tag);
      return '';
    },
  );
  expect(open, html).toEqual([]);
  // What's left is text: escaped, so nothing in it opens a tag.
  expect(rest, html).not.toMatch(/[<>]/);
  expect(rest, html).not.toMatch(/&(?![a-zA-Z]+;|#\d+;|#x[0-9a-fA-F]+;)/);
}

describe('markdown-lite, any input', () => {
  it('shows only the editor’s tags, balanced and escaped', () => {
    fc.assert(
      fc.property(markdown, (md) => {
        wellFormed(markdownLite(md, 'Add details "here"'));
        wellFormed(inline(md));
      }),
      fuzz(300),
    );
  });

  it('keeps the words of plain text', () => {
    const words = fc.array(fc.constantFrom('milk', 'Größe', 'two', '😀', '42'), {
      minLength: 1,
      maxLength: 8,
    });
    fc.assert(
      fc.property(words, (w) => {
        expect(markdownLite(w.join(' '))).toBe(`<p>${w.join(' ')}</p>`);
      }),
      fuzz(),
    );
  });

  it('takes time linear in the length, whatever is repeated', () => {
    // Long runs of one piece are what makes a regular expression backtrack.
    const long = fc
      .tuple(
        fc.array(fc.constantFrom(...PIECES), { minLength: 1, maxLength: 3 }),
        fc.constantFrom(...PIECES),
      )
      .map(([run, end]) => run.join('').repeat(Math.ceil(20_000 / run.join('').length)) + end);
    fc.assert(
      fc.property(long, (md) => {
        const t0 = performance.now();
        markdownLite(md);
        // ~20,000 characters: a few ms when linear; a quadratic pattern takes seconds. (CI's
        // runners under coverage can be ~10× slower than the nightly's: more room there.)
        expect(performance.now() - t0, JSON.stringify(md.slice(0, 40))).toBeLessThan(LIMIT_MS);
      }),
      fuzz(20),
    );
  });
});
