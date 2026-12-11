import { describe, expect, it } from 'vitest';
import { oneLine } from './routine-description';
import { descriptionHtml } from './routine-description-html';

describe('oneLine', () => {
  it('joins lines and drops control characters', () => {
    expect(oneLine('  Before bed\n\n  no phone \r\n')).toBe('Before bed no phone');
    expect(oneLine('a\u0001b\tc')).toBe('ab c');
  });
});

describe('descriptionHtml', () => {
  it('shows inline marks, escaped', () => {
    expect(descriptionHtml('**no phone**, *herbs*, ~~cake~~, `<b>`')).toBe(
      '<strong>no phone</strong>, <em>herbs</em>, <s>cake</s>, <code>&lt;b&gt;</code>',
    );
    expect(descriptionHtml('<img src=x onerror=alert(1)>')).toBe(
      '&lt;img src=x onerror=alert(1)&gt;',
    );
  });

  it('links web and mail addresses, brackets in them too', () => {
    expect(descriptionHtml('Now: [Dune](https://en.wikipedia.org/wiki/Dune_(novel))')).toBe(
      'Now: <a href="https://en.wikipedia.org/wiki/Dune_(novel)" target="_blank" rel="noopener noreferrer">Dune</a>',
    );
    expect(descriptionHtml('[mail](mailto:a@b.c) [w](www.example.com)')).toContain(
      'href="https://www.example.com"',
    );
    expect(descriptionHtml('[me](mailto:a@b.c)')).toContain('href="mailto:a@b.c"');
  });

  it('never links other schemes, and escapes the address', () => {
    expect(descriptionHtml('[x](javascript:alert(1))')).toBe('<a>x</a>');
    expect(descriptionHtml('[x](https://a.b/?q="><script>)')).toContain(
      'href="https://a.b/?q=&quot;&gt;&lt;script&gt;"',
    );
  });

  it('links bare addresses too; a stray bracket before a link stays text', () => {
    expect(descriptionHtml('see https://x.y/a?b=1&c=2')).toBe(
      'see <a href="https://x.y/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">https://x.y/a?b=1&amp;c=2</a>',
    );
    expect(descriptionHtml('see https://x.y', false)).toBe('see <a>https://x.y</a>');
    expect(descriptionHtml('[foo [a](https://x.y)')).toBe(
      '[foo <a href="https://x.y" target="_blank" rel="noopener noreferrer">a</a>',
    );
  });

  it('marks link text without an address on cards', () => {
    expect(descriptionHtml('[**Dune**](https://example.com)', false)).toBe(
      '<a><strong>Dune</strong></a>',
    );
  });

  it('leaves links in code spans as typed', () => {
    expect(descriptionHtml('`[a](https://x.y)` [b](https://x.y)')).toBe(
      '<code>[a](https://x.y)</code> <a href="https://x.y" target="_blank" rel="noopener noreferrer">b</a>',
    );
  });
});
