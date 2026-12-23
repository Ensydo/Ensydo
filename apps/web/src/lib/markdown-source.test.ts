/** What an edit leaves of the text around it (BynIksBc), by example and over random texts and edits. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { fuzz } from '@ensydo/test-support/fuzz';
import { getSchema, type JSONContent } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import type { Node } from '@tiptap/pm/model';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { markdownParser } from './markdown-parser.js';
import { markdownSchema } from './markdown-schema.js';
import { noteBlocks, sourceOf } from './markdown-source.js';
import { STYLES } from './markdown-styles.fixture.js';
import { markdownWriter } from './markdown-writer.js';
import { SafeCodeBlock } from './safe-markdown.js';
import { withoutTrailingLine } from './trailing-line.js';

const extensions = [...markdownSchema({ readonly: false }), SafeCodeBlock];
const manager = noteBlocks(new MarkdownManager({ extensions, marked: markdownParser() as never }));
const schema = getSchema(extensions);
/** What each block was made of (without the attributes the schema adds, as on Android) */
const made = new WeakMap<Node, JSONContent>();
const read = (md: string) => {
  const json = manager.parse(md);
  const nodes = schema.nodeFromJSON(json).children;
  nodes.forEach((n, i) => made.set(n, json.content?.[i] ?? { type: 'paragraph' }));
  return nodes;
};
const anew = (nodes: readonly Node[]) =>
  manager.serialize({ type: 'doc', content: nodes.map((n) => n.toJSON()) });
const p = (text: string) => schema.node('paragraph', null, text ? [schema.text(text)] : []);

/** `nodes` as the editor hands them over to be written: without the line it keeps at the end */
const kept = (nodes: readonly Node[]) =>
  withoutTrailingLine(schema.node('doc', null, nodes.length ? nodes : [p('')])).children;

/** `md` with its blocks changed, as it's saved */
function edited(md: string, change: (nodes: Node[]) => Node[]) {
  const nodes = kept(read(md));
  const source = sourceOf(manager, md, nodes);
  expect(source, JSON.stringify(md)).not.toBeNull();
  const now = kept(change([...nodes]));
  return markdownWriter(manager)(schema.node('doc', null, now), source);
}

/** Blocks as people write them, not as the editor does */
const WRITTEN = [
  'milk & *eggs*',
  'a __b__ _c_ <b>d</b>',
  'Title\n===',
  '## Closed ##',
  '* a\n* b\n    * c',
  '+ a\n\n+ b',
  '3) a\n4) b',
  '- a\n- [ ] b\n- c',
  '1\\. not a list',
  '\\# not a title',
  '> a\nb',
  '~~~js title="x"\n1\n~~~',
  '    code\n      more',
  '***',
  '| A |\n|---|\n| 1 | 2 |',
  '[![i](https://e.com/a.png)](https://e.com)',
  '[a](<https://e.com/a b>) https://e.com/a_b?x=1&y=2',
  '[a][1] and ![p](https://e.com/p.png)',
  '- a\n\n  ---\n\n- # b',
  '1. a\n   - b\n     1. c',
  '  indented  ',
  '<div>\nx\n</div>',
];

describe('a description edited', () => {
  it('keeps every other block as it was written, whichever is edited', () => {
    // (Bullets among boxes are several lists for the editor, all written anew when one changes.)
    const md = WRITTEN.filter((b) => !/^ |^- a\n- \[/.test(b)).join('\n\n') + '\n';
    const count = read(md).length;
    for (let i = 0; i < count; i++) {
      const out = edited(md, (nodes) => nodes.with(i, p('CHANGED')));
      const [before, after] = out.split('CHANGED') as [string, string];
      expect(md.startsWith(before), before).toBe(true);
      expect(md.endsWith(after), after).toBe(true);
    }
  });

  it('is what it was when nothing is changed, or all is undone', () => {
    for (const md of [
      ...WRITTEN,
      '',
      '\n\na\n\n\n\nb  \n\n\n',
      '[a]: https://e.com',
      'a\n# b\ntext\n- c\n```\nopen',
    ])
      if (md) expect(edited(md, (nodes) => nodes)).toBe(md);
  });

  it('keeps addresses given apart from their links', () => {
    const md = 'x\n\n[a][1] b\n\n[1]: https://e.com\n\ny';
    expect(edited(md, (n) => n.with(0, p('z')))).toBe('z\n\n[a][1] b\n\n[1]: https://e.com\n\ny');
    expect(edited(md, (n) => n.with(2, p('z')))).toBe('x\n\n[a][1] b\n\n[1]: https://e.com\n\nz');
    expect(edited(md, (n) => n.slice(0, 1))).toBe('x\n\n[1]: https://e.com');
    expect(edited('[1]: https://e.com', () => [p('z')])).toBe('z\n\n[1]: https://e.com');
    expect(edited(md, () => [])).toBe('');
  });

  it("doesn't let a block swallow its new neighbour, or be swallowed", () => {
    expect(edited('- a\n\nx\n\n    code', (n) => n.toSpliced(1, 1))).toBe('- a\n\n```\ncode\n```');
    expect(edited('x\n\n    code', (n) => n.with(0, p('y')))).toBe('y\n\n    code');
    expect(edited('```\nopen', (n) => [...n, p('x')])).toBe('```\nopen\n```\n\nx');
  });

  it('keeps a link whose address was given in a block that goes or changes', () => {
    const quote = '[a][1] x\n\n> [1]: https://e.com\n> q\n\nz';
    expect(edited(quote, (n) => n.toSpliced(1, 1))).toBe('[a](https://e.com) x\n\nz');
    expect(edited(quote, (n) => n.with(2, p('y')))).toBe(quote.replace('z', 'y'));
    const list = '- a\n\n  [1]: https://e.com\n\n[a][1] x\n\n* z';
    expect(edited(list, (n) => n.with(0, p('b')))).toBe('b\n\n[a](https://e.com) x\n\n* z');
  });

  it('knows an address given twice from the text below it', () => {
    const md = 'Links\n\n[docs]: https://e.com\n\n[docs]: https://f.com\n\ndocs\n\nend';
    expect(edited(md, (n) => n.with(1, p('NEW')))).toContain('[docs]: https://e.com\n\nNEW\n\nend');
    expect(edited(md, (n) => n.toSpliced(1, 1))).not.toMatch(/^docs$/m);
    expect(edited(md, (n) => n.with(2, p('END')))).toBe(md.replace(/end$/, 'END'));
  });

  it('keeps a last block that shows nothing, and all above it', () => {
    for (const last of ['<!-- c -->', '&nbsp;', '<div></div>', '<!-- c -->\n'])
      for (const above of ['# T', '* b', '```\nx\n```']) {
        const md = `1\\. n\n\n* b\n\n${above}\n\n${last}`;
        expect(edited(md, (n) => n)).toBe(md);
        expect(edited(md, (n) => n.with(0, p('Q')))).toBe(md.replace('1\\. n', 'Q'));
      }
  });

  it('writes a list anew that would be read otherwise below or above its new neighbour', () => {
    const list = '- g\n\n# Head\n\n- [x] c\nnote';
    expect(edited(list, (n) => n.toSpliced(1, 1))).toBe('- g\n\n- [x] c\n\nnote');
    const bare = 'Todo\n\n- [ ]\n\nl\n\n- [x] b';
    const nodes = [...read(bare)].toSpliced(2, 1);
    expect(edited(bare, (n) => n.toSpliced(2, 1))).toBe(anew(nodes));
    const rule = 'Total:\n2. eggs\n---\n\n* x';
    expect(edited(rule, (n) => n.toSpliced(2, 1))).toBe('Total:\n\n2. eggs\n\n- x');
    // (Next to each other from the start, they stay.)
    const two = '* a\n\n1) b\n\n* c';
    expect(edited(two, (n) => n.with(0, read('- d')[0]!))).toBe('- d\n\n1) b\n\n* c');
  });

  it('takes its time only once for many blocks right below each other', () => {
    const md = `x\n\n${'# a\n'.repeat(3000)}Total:\n2. eggs\n---\n\ny`;
    const start = performance.now();
    const out = edited(md, (n) => n.toSpliced(-2, 1));
    // (A few hundredths of a second; read again from each block on, it's minutes.)
    expect(performance.now() - start).toBeLessThan(4000);
    expect(out).toBe(`x\n\n${'# a\n'.repeat(3000)}Total:\n\n2. eggs\n\ny`);
  });

  it('takes its time only once for many lists right below each other', () => {
    const md = '- a\n* b\n'.repeat(4000);
    const start = performance.now();
    const out = edited(md, (n) => n.toSpliced(n.length / 2, 1));
    // (Read again, or walked through, from each list on, it's minutes.)
    expect(performance.now() - start).toBeLessThan(4000);
    expect(out.match(/a/g)!.length + out.match(/b/g)!.length).toBe(7999);
  });

  it('writes nothing for nothing', () => {
    expect(edited('* a', () => [p('')])).toBe('');
  });
});

const block = fc.constantFrom(
  ...WRITTEN,
  'text',
  '- a\n- b',
  '# T',
  '```\nx\n```',
  '[1]: https://e.com',
  '[1]: https://f.com',
  '> [2]: https://g.com\n> q',
  '[c][2] or [d][3]',
  '- a\n\n  [3]: https://h.com',
  '<!-- c -->',
  '- [ ]',
  '- [x] c',
  '1',
);
const text = fc
  .array(fc.tuple(block, fc.constantFrom('\n\n', '\n\n', '\n\n\n\n', '\n')), {
    minLength: 1,
    maxLength: 7,
  })
  .map((b) => b.map(([md, gap]) => md + gap).join(''));
const edit = fc.record({
  at: fc.nat(20),
  kind: fc.constantFrom('put', 'remove', 'double', 'swap', 'change'),
  block: fc
    .constantFrom('NEW', '- n\n- m', '1. n', '', '```\nn\n```', '# N')
    .map((md) => (md ? read(md)[0]! : p(''))),
});
type Edit = typeof edit extends fc.Arbitrary<infer T> ? T : never;
function apply(nodes: Node[], { at, kind, block }: Edit): Node[] {
  const i = nodes.length ? at % nodes.length : 0;
  const here = nodes[i];
  if (kind === 'put' || !here) return nodes.toSpliced(i, 0, block);
  if (kind === 'remove') return nodes.toSpliced(i, 1);
  if (kind === 'double') return nodes.toSpliced(i, 0, here);
  if (kind === 'change') return nodes.with(i, block);
  return nodes.toSpliced(i, 1).toSpliced(0, 0, here);
}
/** (Without the empty lines below a list of boxes: Tiptap's reader drops some, whoever wrote them.) */
const json = (nodes: readonly Node[]) => {
  const blocks: Node[] = [];
  for (const n of nodes)
    if (n.type.name !== 'paragraph' || n.childCount || blocks.at(-1)?.type.name !== 'taskList')
      blocks.push(n);
  return JSON.stringify(blocks.map((n) => n.toJSON()));
};

describe('any description, any edits', () => {
  it('reads back as well as one written anew', () => {
    fc.assert(
      fc.property(text, fc.array(edit, { maxLength: 4 }), (md, edits) => {
        // (marked hands out another text than it read for a numbered list right below a quote.)
        fc.pre(!/^>.*\n\d\) /m.test(md));
        let now: Node[] = [];
        const out = edited(md, (nodes) => (now = edits.reduce(apply, nodes)));
        if (!edits.length) expect(out).toBe(md);
        now = [...kept(now)];
        const want = json(now);
        // (What the editor's own Markdown doesn't bring back either is not this one's to keep.)
        if (json(kept(read(anew(now)))) !== want) return;
        const is = json(kept(read(out)));
        // (The empty lines around an address given twice are lines of the text or not, by which of
        // the two is left.)
        const twice =
          md.split('[1]:').length > 2 || md.split('[2]:').length > 2 || md.split('[3]:').length > 2;
        const lines = (doc: string) => (twice ? doc.replaceAll(',{"type":"paragraph"}', '') : doc);
        expect(lines(is), JSON.stringify({ md, out })).toBe(lines(want));
      }),
      fuzz(200),
    );
  });
});

describe('the same on Android', () => {
  // For crates/ensydo-core/tests/markdown_source.rs. After changing how blocks are kept:
  // `UPDATE_RUST_FIXTURES=1 pnpm vitest run markdown-source` (in apps/web).
  const file = `${cwd()}/../../crates/ensydo-core/fixtures/markdown/source.json`;
  const doc = (nodes: readonly Node[]) => ({
    type: 'doc',
    content: nodes.map((n) => made.get(n) ?? n.toJSON()),
  });
  const entries = fc
    .sample(fc.tuple(text, fc.array(edit, { minLength: 1, maxLength: 3 })), {
      seed: 1,
      numRuns: 200,
    })
    .map(([md, edits]) => {
      let now: Node[] = [];
      const out = edited(md, (nodes) => (now = edits.reduce(apply, nodes)));
      return { md, before: doc(read(md)), now: doc(now.length ? now : [p('')]), out };
    });
  for (const style of Object.values(STYLES)) {
    if (style.includes('\r')) continue;
    const md = `Above\n\n${style}\n\nBelow\n`;
    const now = read(md).with(0, p('CHANGED'));
    entries.push({
      md,
      before: doc(read(md)),
      now: doc(now),
      out: edited(md, () => now),
    });
  }
  const written = `[\n${entries.map((e) => JSON.stringify(e)).join(',\n')}\n]\n`;
  if (env.UPDATE_RUST_FIXTURES) writeFileSync(file, written);

  it('is what the fixture says', () => {
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe(written);
  });
});
