import { localCrypto } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { MeaningIndex } from './index-store.js';
import { normalize } from './vectors.js';

const D = 8;
const along = (i: number) =>
  normalize(Float32Array.from({ length: D }, (_, j) => (j === i ? 1 : 0.05 * ((j % 3) - 1))));
const opts = { lift: 0.08, spread: 0.08, floor: 0, k: 5 };

describe('the meaning index, sealed in blocks (n232y15P)', async () => {
  const c = await localCrypto();
  const key = c.key(c.newKey());
  const fresh = (model = 'm1', k = key) => new MeaningIndex(c, k, model, D);

  it('asks for new and changed tasks, and takes out the ones gone', () => {
    const ix = fresh();
    expect(
      ix.diff(
        [
          ['a', 'k1'],
          ['b', 'k1'],
        ],
        true,
      ),
    ).toEqual(['a', 'b']);
    ix.put([
      { id: 'a', key: 'k1', vecs: [along(0)] },
      { id: 'b', key: 'k1', vecs: [along(1), along(2)] },
    ]);
    expect(ix.count).toBe(2);
    // Not everything read yet: 'b' missing stays
    expect(ix.diff([['a', 'k1']], false)).toEqual([]);
    expect(ix.count).toBe(2);
    // 'a' changed, 'b' is gone, 'c' is new
    expect(
      ix.diff(
        [
          ['a', 'k2'],
          ['c', 'k1'],
        ],
        true,
      ),
    ).toEqual(['a', 'c']);
    expect(ix.count).toBe(1);
  });

  it('stores blocks sealed, reads them back, and searches the same', () => {
    const ix = fresh();
    // IDs long enough that random ciphertext doesn't hold one by chance ('t3' did, 1 run in ~10)
    const tasks = Array.from({ length: 7 }, (_, i) => ({
      id: `task-id-${i}`,
      key: 'k',
      vecs: [along(i)],
    }));
    ix.put(tasks);
    const { put, drop } = ix.flush();
    expect(drop).toEqual([]);
    expect(put).toHaveLength(1);
    // Nothing readable in what's stored: no task ID in the clear
    expect(new TextDecoder().decode(put[0]!.s)).not.toContain('task-id-3');
    // Nothing changed: nothing to write
    expect(ix.flush()).toEqual({ put: [], drop: [] });

    const back = fresh();
    expect(back.open(put)).toEqual([]);
    expect(back.count).toBe(7);
    // With the key of the texts it was read from (ult3oach: a changed task gives no reason)
    expect(back.search(along(3), opts)).toMatchObject([{ id: 'task-id-3', row: 0, key: 'k' }]);
    expect(back.search(along(3), opts)).toEqual(ix.search(along(3), opts));
    // Known: unchanged tasks aren't asked for again
    expect(
      back.diff(
        tasks.map((t) => [t.id, t.key]),
        true,
      ),
    ).toEqual([]);
  });

  it('drops blocks of another model or another key, and empty ones', () => {
    const ix = fresh();
    ix.put([{ id: 'a', key: 'k', vecs: [along(0)] }]);
    const { put } = ix.flush();
    expect(fresh('m2').open(put)).toEqual([put[0]!.id]);
    expect(fresh('m1', c.key(c.newKey())).open(put)).toEqual([put[0]!.id]);
    // The only task gone: its block goes too
    ix.diff([], true);
    expect(ix.flush()).toEqual({ put: [], drop: [put[0]!.id] });
  });

  it('opens new blocks after the stored ones, never reusing an ID', () => {
    const ix = fresh();
    ix.put([{ id: 'a', key: 'k', vecs: Array.from({ length: 500 }, () => along(0)) }]);
    ix.put([{ id: 'b', key: 'k', vecs: [along(1)] }]);
    const rows = ix.flush().put;
    expect(rows.map((r) => r.id)).toEqual(['b0', 'b1']);
    const back = fresh();
    back.open(rows);
    back.put([{ id: 'c', key: 'k', vecs: Array.from({ length: 500 }, () => along(2)) }]);
    expect(back.flush().put.map((r) => r.id)).toEqual(['b2']);
  });
});
