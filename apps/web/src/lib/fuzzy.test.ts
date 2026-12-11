import { describe, expect, it } from 'vitest';
import { fuzzyMatches } from './fuzzy.js';

describe('fuzzyMatches', () => {
  it('finds the letters of the title in order, ignoring case and accents', () => {
    expect(fuzzyMatches('rpt', 'Write report')).toBe(true);
    expect(fuzzyMatches('CAFE', 'Café order')).toBe(true);
    expect(fuzzyMatches('tpw', 'Write report')).toBe(false);
  });
  it('needs every word, each from the title or as written in the description or tags', () => {
    expect(fuzzyMatches('report work', 'Write report', ['', 'work'])).toBe(true);
    expect(fuzzyMatches('report home', 'Write report', ['', 'work'])).toBe(false);
    expect(fuzzyMatches('invoice', 'Call Bob', ['about the invoice'])).toBe(true);
    // Loose matching is for the title only: a long description would match almost anything.
    expect(fuzzyMatches('ivc', 'Call Bob', ['about the invoice'])).toBe(false);
  });
  it('an empty query matches everything', () => {
    expect(fuzzyMatches('  ', 'Anything')).toBe(true);
  });
});
