import { describe, expect, it } from 'vitest';
import { reordered } from './flip.js';

const spots = (ids: string[]) =>
  new Map(ids.map((id, i) => [id, { el: null as unknown as HTMLElement, x: 0, y: i * 40, h: 40 }]));

describe('reordered', () => {
  it('none when rows only slid (a card closed, a row came or went)', () => {
    expect(reordered(spots(['card:d', 'a', 'b']), spots(['d', 'a', 'b']))).toEqual(new Set());
    expect(reordered(spots(['a', 'b', 'c']), spots(['a', 'x', 'b', 'c']))).toEqual(new Set());
  });
  it('the row moved, not the ones it passed', () => {
    expect(reordered(spots(['a', 'b', 'c', 'd']), spots(['b', 'c', 'd', 'a']))).toEqual(
      new Set(['a']),
    );
    expect(reordered(spots(['a', 'b', 'c', 'd']), spots(['d', 'a', 'b', 'c']))).toEqual(
      new Set(['d']),
    );
  });
});
