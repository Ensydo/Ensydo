import { describe, expect, it } from 'vitest';
import { highlight, plainMarkdown, queryWords, snippet, type Piece } from './search-hits.js';

/** Hits in [brackets], for reading */
const show = (pieces: Piece[] | null) =>
  pieces?.map((p) => (p.hit ? `[${p.text}]` : p.text)).join('') ?? null;

describe('search hits', () => {
  it('marks the words as written, ignoring case and accents', () => {
    expect(show(highlight('Café au lait for Ann', queryWords('cafe ANN')))).toBe(
      '[Café] au lait for [Ann]',
    );
    expect(show(highlight('Banana bandana', queryWords('ban ana')))).toBe('[Banana] [ban]d[ana]');
    expect(show(highlight('Nothing here', queryWords('x')))).toBe('Nothing here');
    expect(show(highlight('Große Straße, Muell', queryWords('strasse gross müll')))).toBe(
      '[Groß]e [Straße], [Muell]',
    );
  });

  it('shows the text around the first word, cut at spaces', () => {
    const text =
      'We talked about the offsite for a long while and then decided the venue should be near the lake, not in town.';
    expect(show(snippet(text, queryWords('venue'), 20))).toBe(
      '…then decided the [venue] should be near the lake, not in town.',
    );
    expect(show(snippet('Short venue', queryWords('venue')))).toBe('Short [venue]');
    expect(snippet('No match', queryWords('venue'))).toBeNull();
    // Short enough for the window: not cut before the word.
    expect(show(snippet('Bring the old passport and a photo', queryWords('photo'), 18, 90))).toBe(
      'Bring the old passport and a [photo]',
    );
  });

  it('reads markdown as plain text', () => {
    expect(plainMarkdown('# Plan\n- [ ] **book** the [venue](https://x.test)\n> _soon_')).toBe(
      'Plan book the venue soon',
    );
    // What the editor escapes, so it doesn't become a list (6oMzaW6t).
    expect(plainMarkdown('24\\. Dec\n\\- x\n\\# y')).toBe('24. Dec - x # y');
    expect(plainMarkdown('Milk &amp; eggs, a\\_b\\_c, \\*\\*x\\*\\*, 2 &lt; 3')).toBe(
      'Milk & eggs, a_b_c, **x**, 2 < 3',
    );
  });
});
