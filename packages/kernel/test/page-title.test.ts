import { describe, expect, it } from 'vitest';
import { decodeEntities, MAX_TITLE_LENGTH, pageTitle } from '@ensydo/kernel/page-title';

describe('page titles', () => {
  it('finds the title in HTML', () => {
    expect(pageTitle('<svg><title>icon</title></svg><title>Real</title>')).toBe('Real');
    expect(pageTitle("<meta content='Tw' name=twitter:title>")).toBe('Tw');
    expect(pageTitle('<title> </title><meta property="og:title" content="Fallback">')).toBe(
      'Fallback',
    );
    expect(pageTitle('<title>A <b>bold</b> move</title>')).toBe('A bold move');
    expect(pageTitle('<p>none</p>')).toBeNull();
    const long = pageTitle(`<title>${'x'.repeat(1000)}</title>`)!;
    expect(long).toHaveLength(MAX_TITLE_LENGTH);
    expect(long.endsWith('…')).toBe(true);
    expect(decodeEntities('&#x1F600; &#39; &mdash; &bogus; &#0;')).toBe("😀 ' — &bogus; &#0;");
  });
});
