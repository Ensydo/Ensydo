/**
 * A description never loses what somebody typed (6oMzaW6t: "Nr. 5" came back as "5", a numbered
 * list): real lines (markdown-typed-lines.ts) in every place, saved, read, edited elsewhere and
 * saved again read as they were typed. The random ones: @ensydo/test-support/fuzz.
 */
import { fuzz } from '@ensydo/test-support/fuzz';
import { getSchema, type JSONContent } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { markdownParser } from './markdown-parser.js';
import { markdownSchema } from './markdown-schema.js';
import { LINES, paragraph, PLACES, text } from './markdown-typed-lines.js';
import { SafeCodeBlock } from './safe-markdown.js';

const extensions = [...markdownSchema({ readonly: true }), SafeCodeBlock];
const manager = new MarkdownManager({ extensions, marked: markdownParser() as never });
const schema = getSchema(extensions);

/** The lines on screen (spaces as one, and none at the ends, as they're drawn) */
function lines(node: JSONContent): string[] {
  const inside = node.content ?? [];
  if (!['paragraph', 'heading', 'codeBlock'].includes(node.type!)) return inside.flatMap(lines);
  return inside
    .map((n) => (n.type === 'hardBreak' ? '\n' : (n.text ?? `(${n.type})`)))
    .join('')
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean);
}

/** The lines after saving, reading and an edit elsewhere, twice */
function kept(content: JSONContent[]) {
  let doc: JSONContent = { type: 'doc', content };
  schema.nodeFromJSON(doc).check();
  const saved: string[] = [];
  for (let i = 0; i < 2; i++) {
    saved.push(manager.serialize(doc));
    doc = manager.parse(saved.at(-1)!);
    schema.nodeFromJSON(doc).check();
    doc.content!.unshift(paragraph(text('Edit')));
  }
  return { saved, lines: lines(doc).filter((line) => line !== 'Edit') };
}

/** Not kept yet, each for one place only */
const KNOWN = new Set<string>([]);

describe('what somebody typed in a description', () => {
  it.each(Object.keys(PLACES))('is kept %s', (place) => {
    const lost = LINES.flatMap((line) => {
      if (KNOWN.has(`${place}: ${line}`)) return [];
      const content = PLACES[place]!(line);
      const typed = lines({ type: 'doc', content });
      const now = kept(content);
      return JSON.stringify(now.lines) === JSON.stringify(typed) ? [] : [{ line, ...now }];
    });
    expect(lost).toEqual([]);
  });

  it('is kept in any order, with bold and italic parts', () => {
    const line = fc.constantFrom(...LINES);
    const places = Object.keys(PLACES).filter((p) => !/bold|italic|link/.test(p));
    const block = fc.oneof(
      fc.tuple(fc.constantFrom(...places), line).map(([place, x]) => PLACES[place]!(x)),
      fc
        .tuple(line, line, fc.constantFrom('bold', 'italic', 'strike'))
        .map(([a, b, type]) => [paragraph(text(`${a} `), text(b.trim(), [{ type }]))]),
    );
    fc.assert(
      fc.property(fc.array(block, { minLength: 1, maxLength: 4 }), (blocks) => {
        const content = blocks.flat();
        const typed = lines({ type: 'doc', content });
        const now = kept(content);
        expect(now.lines, JSON.stringify(now.saved)).toEqual(typed);
      }),
      fuzz(200),
    );
  });
});
