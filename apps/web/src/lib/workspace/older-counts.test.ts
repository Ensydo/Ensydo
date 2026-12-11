import { describe, expect, it, vi } from 'vitest';
import { OlderCounts } from './older-counts.svelte.js';

/** A count that answers when told to */
const pending = () => {
  const answers: ((n: number) => void)[] = [];
  const count = vi.fn(() => new Promise<number>((resolve) => answers.push(resolve)));
  return { count, answer: (n: number) => answers.shift()!(n) };
};
const flush = () => new Promise((resolve) => setTimeout(resolve));

describe('OlderCounts', () => {
  it('counts once, then keeps the count until cleared', async () => {
    const { count, answer } = pending();
    const counts = new OlderCounts(count, () => {});
    expect(counts.get('')).toBeUndefined();
    expect(counts.get('')).toBeUndefined();
    answer(3);
    await flush();
    expect(counts.get('')).toBe(3);
    expect(count).toHaveBeenCalledTimes(1);
    counts.clear();
    expect(counts.get('')).toBeUndefined();
    expect(count).toHaveBeenCalledTimes(2);
  });

  it('counts again by itself when cleared while counting', async () => {
    const { count, answer } = pending();
    const counts = new OlderCounts(count, () => {});
    counts.get('s');
    counts.clear();
    // Read meanwhile (Search after a sync): the first count still runs, so nothing new starts.
    expect(counts.get('s')).toBeUndefined();
    answer(1);
    await flush();
    // That count is stale: dropped, and asked again without waiting for another reader.
    expect(count).toHaveBeenCalledTimes(2);
    answer(2);
    await flush();
    expect(counts.get('s')).toBe(2);
  });

  it('reports a failed count and asks again on the next read', async () => {
    const onerror = vi.fn();
    const count = vi.fn().mockRejectedValueOnce(new Error('idb')).mockResolvedValueOnce(4);
    const counts = new OlderCounts(count, onerror);
    counts.get('');
    await flush();
    expect(onerror).toHaveBeenCalledOnce();
    counts.get('');
    await flush();
    expect(counts.get('')).toBe(4);
  });
});
