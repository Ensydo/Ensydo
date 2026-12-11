import { flushSync } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import { describe, expect, it } from 'vitest';
import { KeyedSet } from './keyed-set.svelte.js';

/** A derived per row reading `has(row)` (a template's {@const}) and an effect showing it: how often each derived ran */
function rows(set: { has(k: string): boolean }, n: number) {
  const runs = Array.from({ length: n }, () => 0);
  const seen: boolean[] = [];
  const stop = $effect.root(() => {
    for (let i = 0; i < n; i++) {
      const lit = $derived.by(() => {
        runs[i]!++;
        return set.has(`r${i}`);
      });
      $effect(() => {
        seen[i] = lit;
      });
    }
  });
  flushSync();
  return { runs, seen, stop };
}

describe('KeyedSet', () => {
  it('a change wakes only the rows of the keys it changed', () => {
    const set = new KeyedSet<string>();
    const r = rows(set, 300);
    expect(r.runs.every((x) => x === 1)).toBe(true);
    set.add('r5');
    flushSync();
    expect(r.seen[5]).toBe(true);
    expect(r.runs.filter((x) => x > 1)).toHaveLength(1);
    set.add('r7');
    set.delete('r5');
    flushSync();
    expect([r.seen[5], r.seen[7]]).toEqual([false, true]);
    expect(r.runs.reduce((a, b) => a + b)).toBe(300 + 3);
    set.clear();
    flushSync();
    expect(r.seen[7]).toBe(false);
    expect(r.runs.reduce((a, b) => a + b)).toBe(300 + 4);
    r.stop();
  });

  it('SvelteSet wakes every row (why it exists)', () => {
    const set = new SvelteSet<string>();
    const r = rows(set, 50);
    set.add('r5');
    flushSync();
    expect(r.runs.reduce((a, b) => a + b)).toBeGreaterThan(50 + 1);
    r.stop();
  });

  it('a key asked about before it was added, inside an effect, is tracked from the first read', () => {
    const set = new KeyedSet<string>();
    let seen: boolean | undefined;
    const stop = $effect.root(() => {
      $effect(() => {
        seen = set.has('x');
      });
    });
    flushSync();
    expect(seen).toBe(false);
    set.add('x');
    flushSync();
    expect(seen).toBe(true);
    stop();
  });

  it('size, iteration and empty', () => {
    const set = new KeyedSet(['a']);
    let sizes = 0;
    let empties = 0;
    let size = 0;
    let empty = true;
    const stop = $effect.root(() => {
      $effect(() => {
        sizes++;
        size = set.size;
      });
      $effect(() => {
        empties++;
        empty = set.empty;
      });
    });
    flushSync();
    expect([size, empty, [...set]]).toEqual([1, false, ['a']]);
    set.add('b');
    set.add('b');
    flushSync();
    expect([size, empty]).toEqual([2, false]);
    expect(empties).toBe(1);
    set.clear();
    flushSync();
    expect([size, empty, set.has('a')]).toEqual([0, true, false]);
    expect(empties).toBe(2);
    expect(set.delete('a')).toBe(false);
    const seen: string[] = [];
    new KeyedSet(['p', 'q']).forEach((v) => seen.push(v));
    expect(seen).toEqual(['p', 'q']);
    expect(sizes).toBe(3);
    stop();
  });

  it('outside a reaction, has() reads the set as it is', () => {
    const set = new KeyedSet(['a']);
    expect([set.has('a'), set.has('b')]).toEqual([true, false]);
    set.delete('a');
    expect(set.has('a')).toBe(false);
  });

  it('a key deleted and added again while read, and one read by two readers', () => {
    const set = new KeyedSet(['k']);
    const seen: boolean[][] = [[], []];
    const stop = $effect.root(() => {
      for (const s of seen)
        $effect(() => {
          s.push(set.has('k'));
        });
    });
    flushSync();
    set.delete('k');
    flushSync();
    set.add('k');
    flushSync();
    expect(seen).toEqual([
      [true, false, true],
      [true, false, true],
    ]);
    stop();
  });
});
