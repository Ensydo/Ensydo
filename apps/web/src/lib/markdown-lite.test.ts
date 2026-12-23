import { describe, expect, it } from 'vitest';
import { markdownLite } from './markdown-lite';

// What the editor's getHTML gives for the same Markdown (compared in a browser).
describe('markdownLite', () => {
  it('shapes blocks as the editor does', () => {
    expect(markdownLite('One\nline\n\nTwo')).toBe('<p>One\nline</p><p>Two</p>');
    expect(markdownLite('# A\n\n### B')).toBe('<h1>A</h1><h3>B</h3>');
    expect(markdownLite('#### C\n\n###### D')).toBe('<h4>C</h4><h6>D</h6>');
    // A table, in the box it scrolls in; a picture as the link to it the editor shows.
    expect(markdownLite('a\n\n| A | B |\n| :-- | --: |\n| **1** | x \\| y |\n\nb')).toBe(
      '<p>a</p><div class="tableWrapper"><table><tbody>' +
        '<tr><th data-align="left"><p>A</p></th><th data-align="right"><p>B</p></th></tr>' +
        '<tr><td data-align="left"><p><strong>1</strong></p></td><td data-align="right"><p>x | y</p></td></tr>' +
        '</tbody></table></div><p>b</p>',
    );
    expect(markdownLite('a | b\nc')).toBe('<p>a | b\nc</p>');
    expect(markdownLite('![chart](https://x.y/c.png)')).toBe('<p><a>chart</a></p>');
    expect(markdownLite('- one\n- two\n  - nested\n- three')).toBe(
      '<ul><li><p>one</p></li><li><p>two</p><ul><li><p>nested</p></li></ul></li><li><p>three</p></li></ul>',
    );
    expect(markdownLite('Text\n- a\n\n  more\n\n- b')).toBe(
      '<p>Text</p><ul><li><p>a</p><p>more</p></li><li><p>b</p></li></ul>',
    );
    expect(markdownLite('- [x] eggs')).toBe(
      '<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" disabled checked><span></span></label><div><p>eggs</p></div></li></ul>',
    );
    expect(markdownLite('> a\n> b\n\nc')).toBe('<blockquote><p>a\nb</p></blockquote><p>c</p>');
    expect(markdownLite('```\n<x>\n```')).toBe('<pre><code>&lt;x&gt;</code></pre>');
    // Its language as the editor's class (a ```mermaid block is drawn from it, diagrams.ts),
    // only a plain word.
    expect(markdownLite('```mermaid\nA-->B\n```')).toBe(
      '<pre><code class="language-mermaid">A--&gt;B</code></pre>',
    );
    expect(markdownLite('``` js x\n1\n```')).toBe('<pre><code class="language-js">1</code></pre>');
    expect(markdownLite('```js"x\n1\n```')).toBe('<pre><code>1</code></pre>');
  });

  it('shows empty paragraphs a line tall', () => {
    expect(markdownLite('a\n\n\n\n&nbsp;\n\nb')).toBe('<p>a</p><p><br></p><p><br></p><p>b</p>');
    expect(markdownLite('a\n\n')).toBe('<p>a</p><p><br></p>');
    expect(markdownLite('- one\n- \n\n- two')).toBe(
      '<ul><li><p>one</p></li><li><p><br></p></li><li><p>two</p></li></ul>',
    );
    expect(markdownLite('a &amp; b')).toBe('<p>a &amp; b</p>');
  });

  it('has no empty last line after a list, quote or code, as the editor hides it (SximaIG3)', () => {
    expect(markdownLite('Goal\n\n- one\n- two\n\n')).toBe(
      '<p>Goal</p><ul><li><p>one</p></li><li><p>two</p></li></ul>',
    );
    expect(markdownLite('> quoted\n\n')).not.toMatch(/<p><br><\/p>$/);
    expect(markdownLite('```\nx\n```\n\n')).toBe('<pre><code>x</code></pre>');
    // After a paragraph it's the writer's own line.
    expect(markdownLite('a\n\n')).toBe('<p>a</p><p><br></p>');
  });

  it('marks text inline, links without a target', () => {
    expect(markdownLite('**b** *i* `c` [t](https://x.y) https://a.b/c.')).toBe(
      '<p><strong>b</strong> <em>i</em> <code>c</code> <a>t</a> <a>https://a.b/c</a>.</p>',
    );
  });

  // Found by markdown-lite.property.test.ts (u6vvre0Z): marks crossed, <strong><em>x</strong></em>.
  it('nests marks as the editor does, never crossed', () => {
    expect(markdownLite('***x*** ___y___')).toBe(
      '<p><strong><em>x</em></strong> <strong><em>y</em></strong></p>',
    );
    expect(markdownLite('a ****** b')).toBe('<p>a <strong>*</strong>* b</p>');
    // As the editor writes bold inside italic, and italic at the end of bold.
    expect(markdownLite('***a** b*')).toBe('<p><em><strong>a</strong> b</em></p>');
    expect(markdownLite('**bold *it***')).toBe('<p><strong>bold <em>it</em></strong></p>');
    // A link's address that holds the sign between the two parts.
    expect(markdownLite('**# https://x.y/(z)* javascript:***')).not.toContain('<em></a>');
  });

  it('escapes everything else', () => {
    expect(markdownLite('<img src=x onerror="alert(1)"> & [x](javascript:alert(1))')).toBe(
      '<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; <a>x</a></p>',
    );
    expect(markdownLite('', 'Say "hi"')).toBe(
      '<p class="is-editor-empty" data-placeholder="Say &quot;hi&quot;"><br></p>',
    );
  });

  // One recursion per '>' overflowed the stack on a line of a few thousand.
  it('renders a line of 19,000 ">" without overflowing the stack', () => {
    const html = markdownLite('>'.repeat(19_000) + ' x');
    expect(html).toContain('x');
  });

  // A long line took 4 s at 19,000 characters: the table-row check backtracked quadratically.
  // Timed against itself (4x the line, ~4x the time; quadratic is ~16x), not a fixed budget:
  // runners under load are many times slower, and the load comes and goes (jdXMDG9F).
  it('takes time linear in the length of a long line', () => {
    const perCall = (text: string) => {
      const at = performance.now();
      let calls = 0;
      do {
        markdownLite(text);
        calls++;
      } while (performance.now() - at < 20);
      return (performance.now() - at) / calls;
    };
    for (const unit of ['>', 'word ']) {
      // 8× the length: linear is ~8×, quadratic ~64×, and the bound of 24 sits ~3× from each, so
      // coverage and a busy runner don't reach it (4× and < 9 went red at 10.5, zv0DgP3b).
      const short = unit.repeat(1000) + ' x';
      const long = unit.repeat(8000) + ' x';
      // Rounds interleaved, the fastest of each: load only ever adds time.
      const rounds = Array.from({ length: 5 }, () => [perCall(short), perCall(long)] as const);
      const ratio = Math.min(...rounds.map(([, l]) => l)) / Math.min(...rounds.map(([s]) => s));
      expect(ratio, unit).toBeLessThan(24);
    }
  });

  it('still nests ordinary quotes', () => {
    expect(markdownLite('> a\n>> b')).toContain('<blockquote><p>b</p></blockquote>');
  });
});
