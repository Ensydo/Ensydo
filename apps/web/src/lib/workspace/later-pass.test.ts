import type { LocalRecord } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { readLater, showLater } from './later-pass';

const rec = (id: string, body = id) =>
  ({ id, spaceId: 'S', payload: { body } }) as unknown as LocalRecord;

/** Storage holding these records, all of them "later", that counts its reads */
function fakeStorage(ids: string[]) {
  const rows = new Map(ids.map((id) => [id, rec(id)]));
  const reads: string[][] = [];
  return {
    rows,
    reads,
    storage: {
      laterIds: async () => [...rows.keys()],
      getMany: async (want: string[]) => (reads.push(want), want.map((id) => rows.get(id))),
    },
  };
}

describe('readLater', () => {
  it('reads every later record not in the view yet, page by page, idling between slices', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `r${i}`);
    const { storage, reads } = fakeStorage(ids);
    const view = new Set(['r0', 'r5']);
    const into = new Map<string, LocalRecord>();
    let idles = 0;
    const n = await readLater({
      storage,
      has: (id) => view.has(id),
      idle: async () => void idles++,
      live: () => true,
      into,
      page: 3,
      // Every page is its own slice
      sliceMs: -1,
    });
    expect(n).toBe(8);
    expect([...into.keys()].sort()).toEqual(ids.filter((id) => !view.has(id)));
    expect(reads.map((r) => r.length)).toEqual([3, 3, 2]);
    // Before the first page, and between pages
    expect(idles).toBe(3);
  });

  it('keeps out what the view got meanwhile, and what was deleted meanwhile', async () => {
    const { storage, rows } = fakeStorage(['a', 'b', 'c', 'd']);
    const view = new Set<string>();
    const into = new Map<string, LocalRecord>();
    let page = 0;
    await readLater({
      storage,
      has: (id) => view.has(id),
      idle: async () => {
        // After the first page: a sync brought a newer c, d was deleted for good.
        if (page++ === 1) {
          view.add('c');
          rows.delete('d');
        }
      },
      live: () => true,
      into,
      page: 2,
      sliceMs: -1,
    });
    expect([...into.keys()].sort()).toEqual(['a', 'b']);
  });

  it('stops when no longer wanted, keeping nothing new after that', async () => {
    const { storage, reads } = fakeStorage(['a', 'b', 'c', 'd']);
    let live = true;
    const into = new Map<string, LocalRecord>();
    const n = await readLater({
      storage,
      has: () => false,
      idle: async () => {
        if (reads.length === 1) live = false;
      },
      live: () => live,
      into,
      page: 2,
      sliceMs: -1,
    });
    expect(n).toBeNull();
    expect(reads).toHaveLength(1);
    expect([...into.keys()]).toEqual(['a', 'b']);
  });

  it('with nothing left out, ends at once', async () => {
    const { storage, reads } = fakeStorage([]);
    const n = await readLater({
      storage,
      has: () => false,
      idle: async () => {},
      live: () => true,
      into: new Map(),
    });
    expect(n).toBe(0);
    expect(reads).toEqual([]);
  });
});

describe('showLater (a0A0osC8)', () => {
  it('shows a part at a time, skipping what the view has, until all are in', () => {
    const read = new Map(Array.from({ length: 12 }, (_, i) => [`r${i}`, rec(`r${i}`)] as const));
    // A read since brought r1 (newer): the later pass's copy doesn't replace it.
    const newer = rec('r1', 'newer');
    const view = new Map([['r1', newer]]);
    const parts: string[][] = [];
    while (read.size) parts.push(showLater(read, view, 5).map((r) => r.id));
    expect(parts).toEqual([
      ['r0', 'r2', 'r3', 'r4', 'r5'],
      ['r6', 'r7', 'r8', 'r9', 'r10'],
      ['r11'],
    ]);
    expect(view.size).toBe(12);
    expect(view.get('r1')).toBe(newer);
  });
});
