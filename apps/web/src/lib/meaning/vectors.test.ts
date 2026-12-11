import { describe, expect, it } from 'vitest';
import { Block, decodeBlock, encodeBlock, normalize, quantize, related } from './vectors.js';

const D = 8;
/** A normalized vector pointing mostly along axis `i` */
const along = (i: number, lean = 0.1) =>
  normalize(Float32Array.from({ length: D }, (_, j) => (j === i ? 1 : lean * ((j % 3) - 1))));
const cos = (a: Float32Array, b: Float32Array) => a.reduce((s, x, j) => s + x * b[j]!, 0);

describe('the meaning index’s vectors (n232y15P)', () => {
  it('scores int8 rows within ~1% of the float cosine', () => {
    const v = along(2, 0.4);
    const q = along(3, 0.6);
    const out = new Int8Array(D);
    const scale = quantize(v, out);
    expect(Math.max(...out.map(Math.abs))).toBe(127);
    const b = new Block('b0', D);
    b.add('t', 'k', [v]);
    const best = new Map<string, number>();
    b.scan(q, best);
    expect(best.get('t')).toBeCloseTo(cos(q, v), 2);
    expect(scale).toBeGreaterThan(127);
  });

  it('gives a task its best piece’s score, and keeps others’ rows when one is removed', () => {
    const b = new Block('b0', D, 2);
    b.add('a', 'ka', [along(0), along(1)]);
    b.add('b', 'kb', [along(2)]);
    b.add('c', 'kc', [along(3), along(4), along(5)]);
    expect(b.n).toBe(6);
    const scores = (q: Float32Array) => {
      const m = new Map<string, number>();
      b.scan(q, m);
      return m;
    };
    expect(scores(along(1)).get('a')).toBeCloseTo(1, 2);
    expect(b.remove('b')).toBe(true);
    expect(b.remove('b')).toBe(false);
    expect(b.n).toBe(5);
    const s = scores(along(4));
    expect([...s.keys()]).toEqual(['a', 'c']);
    expect(s.get('c')).toBeCloseTo(1, 2);
    expect(s.get('a')!).toBeLessThan(0.5);
  });

  it('stores a block as bytes and reads it back, only for the same model', () => {
    const b = new Block('b3', D);
    b.add('a', 'ka', [along(0), along(6)]);
    b.add('é-ü', 'kb', [along(7)]);
    const bytes = encodeBlock(b, 'm1');
    const back = decodeBlock('b3', bytes, 'm1')!;
    expect(back.items).toEqual(b.items);
    expect(back.n).toBe(3);
    const m1 = new Map<string, number>();
    const m2 = new Map<string, number>();
    b.scan(along(6), m1);
    back.scan(along(6), m2);
    expect(m2).toEqual(m1);
    // Room for more after reading
    back.add('c', 'kc', [along(1)]);
    expect(back.n).toBe(4);
    expect(decodeBlock('b3', bytes, 'm2')).toBeNull();
    expect(decodeBlock('b3', bytes.subarray(0, bytes.length - 1), 'm1')).toBeNull();
    expect(decodeBlock('b3', new Uint8Array([1, 2, 3]), 'm1')).toBeNull();
  });

  it('finds the related tasks: well above the median, near the best, best first', () => {
    const scores = (top: [string, number][]) =>
      new Map([...top, ...['p', 'q', 'r', 's', 't'].map((id): [string, number] => [id, 0.7])]);
    const opts = { lift: 0.08, spread: 0.08, floor: 0, k: 10 };
    // 'b' and 'c' stand out; 'a' doesn't (0.04 over the median of 0.7)
    const best = scores([
      ['a', 0.74],
      ['b', 0.86],
      ['c', 0.8],
    ]);
    expect(related(best, opts).map((x) => x.id)).toEqual(['b', 'c']);
    // Too far below the best
    expect(related(best, { ...opts, spread: 0.05 }).map((x) => x.id)).toEqual(['b']);
    expect(related(best, { ...opts, k: 1 }).map((x) => x.id)).toEqual(['b']);
    // Nothing stands out (a query like "xyz" scores the same against everything)
    expect(related(scores([['a', 0.75]]), opts)).toEqual([]);
    expect(related(new Map(), opts)).toEqual([]);
    // Standing out isn't enough under the floor (ult3oach: a query with nothing related)
    expect(related(best, { ...opts, floor: 0.82 }).map((x) => x.id)).toEqual(['b']);
  });

  it('says which row matched, and counts rows after the title less', () => {
    const b = new Block('b0', 8);
    // 'x': its title off the query, its second row on it; 'y': its title a bit off the query
    b.add('x', 'kx', [along(1), along(6)]);
    b.add('y', 'ky', [normalize(Float32Array.from([0, 0, 0, 0, 0, 0, 0.9, 0.3]))]);
    const best = new Map<string, number>();
    const rows = new Map<string, number>();
    b.scan(along(6), best, rows);
    expect(rows.get('x')).toBe(1);
    expect(best.get('x')!).toBeGreaterThan(best.get('y')!);
    // With rows after the title counting 0.1 less, the title wins
    best.clear();
    b.scan(along(6), best, rows, 0.1);
    expect(best.get('y')!).toBeGreaterThan(best.get('x')!);
    expect(related(best, { lift: 0, spread: 1, floor: 0, k: 5 }, rows)).toEqual([
      { id: 'y', score: best.get('y'), row: 0 },
      { id: 'x', score: best.get('x'), row: 1 },
    ]);
  });
});
