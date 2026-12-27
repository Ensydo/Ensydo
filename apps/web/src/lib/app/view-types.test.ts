import { describe, expect, it, vi } from 'vitest';
import type { SyncEngine } from '@ensydo/kernel';
import { LOOKS_KEY, MOVED_KEY, moveViewTypes } from './view-types';

function store(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

const engine = { personalSpace: 'u1' } as SyncEngine;

// @feature:views.layout-sync
describe('carrying over view types from before (6zRmgfRH)', () => {
  it("moves this device's choices once per device", async () => {
    const s = store({
      [LOOKS_KEY]: JSON.stringify({
        A: { layout: 'board' },
        B: { notebook: true, layout: 'list' },
      }),
    });
    const move = vi.fn(async () => ['A']);
    expect(await moveViewTypes(engine, s, move)).toBe(true);
    expect(move).toHaveBeenCalledWith(engine, { A: 'board', B: 'notebook' });
    expect(s.map.get(MOVED_KEY)).toBe('1');
    // Once: not again on the next sync.
    expect(await moveViewTypes(engine, s, move)).toBe(false);
    expect(move).toHaveBeenCalledTimes(1);
    // Another account on this device carries none over: the looks don't say whose they were.
    expect(await moveViewTypes({ personalSpace: 'u2' } as SyncEngine, s, move)).toBe(false);
    expect(move).toHaveBeenCalledTimes(1);
  });

  it('writes nothing when this device never chose one', async () => {
    const move = vi.fn(async () => []);
    for (const s of [
      store(),
      store({ [LOOKS_KEY]: JSON.stringify({ A: { showDone: true } }) }),
      store({ [LOOKS_KEY]: 'not json' }),
    ]) {
      expect(await moveViewTypes(engine, s, move)).toBe(false);
      expect(s.map.get(MOVED_KEY)).toBe('1');
    }
    expect(move).not.toHaveBeenCalled();
  });

  it('tries again next time when the write failed', async () => {
    const s = store({ [LOOKS_KEY]: JSON.stringify({ A: { layout: 'board' } }) });
    const move = vi.fn(async () => Promise.reject(new Error('locked')));
    await expect(moveViewTypes(engine, s, move)).rejects.toThrow('locked');
    expect(s.map.has(MOVED_KEY)).toBe(false);
  });
});
