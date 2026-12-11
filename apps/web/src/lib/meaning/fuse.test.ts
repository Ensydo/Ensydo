import { describe, expect, it } from 'vitest';
import { relatedRows } from './fuse.js';

describe("both searches' related rows (n232y15P)", () => {
  const tasks = new Map(
    ['a', 'b', 'x', 'y', 'z', 'gone'].map((id) => [id, { id, ok: id !== 'z' }]),
  );
  const get = (id: string) => (id === 'gone' ? undefined : tasks.get(id));
  const keep = (t: { ok: boolean }) => t.ok;

  it('adds the related tasks the rows lack, best first, the ones kept and known only', () => {
    const ids = (r: { id: string }[]) => r.map((t) => t.id);
    expect(ids(relatedRows(['a', 'b'], ['b', 'x', 'gone', 'z', 'y'], get, keep))).toEqual([
      'x',
      'y',
    ]);
    // A task the model named twice shows once
    expect(ids(relatedRows([], ['x', 'x', 'y'], get, keep))).toEqual(['x', 'y']);
    // At most `extra`, counted after what was dropped
    expect(ids(relatedRows([], ['z', 'x', 'y', 'a'], get, keep, 2))).toEqual(['x', 'y']);
    expect(relatedRows(['a'], [], get, keep)).toEqual([]);
  });
});
