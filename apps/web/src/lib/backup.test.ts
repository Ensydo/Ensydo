import {
  encryptedSize,
  generateKey,
  generateRecoveryKey,
  readBackup,
  wrapWithRecoveryKey,
  type SyncEngine,
} from '@ensydo/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EnsydoDb } from './storage';

const refsOf = (n: number, size = 100) =>
  Array.from({ length: n }, (_, i) => ({
    space: '00000000-0000-4000-8000-000000000001',
    id: `00000000-0000-4000-8000-0000000${String(i).padStart(5, '0')}`,
    item: '00000000-0000-4000-8000-000000000002',
    size,
  }));
const refs = refsOf(10);
/** The attachments the account has (attachmentRefs) */
let current = refs;

vi.mock('@ensydo/kernel', async (original) => ({
  ...(await original<typeof import('@ensydo/kernel')>()),
  attachmentRefs: () => current,
}));
vi.mock('./native/platform', () => ({ isNative: false, isBackground: false }));
// What the browser grants and what's used: the files stored by the test's fake database.
const QUOTA = 1024 * 1024 * 1024;
let usage = () => 0;
vi.stubGlobal('navigator', {
  storage: { estimate: async () => ({ quota: QUOTA, usage: usage() }) },
});

const { makeBackup } = await import('./backup');

describe('makeBackup', () => {
  it('fetches attachments several at a time and writes them in order', async () => {
    let inFlight = 0;
    let most = 0;
    const engine = {
      backupRecords: async () => ({ records: [], skipped: 0 }),
      storage: { all: async () => [] },
      spaces: async () => [],
      files: {
        get: async (_space: string, id: string) => {
          most = Math.max(most, ++inFlight);
          // Later ones come back first.
          await new Promise((r) => setTimeout(r, 30 - refs.findIndex((f) => f.id === id) * 2));
          inFlight--;
          if (id === refs[3]!.id) throw new Error('gone');
          return new TextEncoder().encode(id);
        },
      },
    } as unknown as SyncEngine;
    const parts: Uint8Array[] = [];
    const res = await makeBackup(
      {
        engine,
        db: null,
        userId: refs[0]!.space,
        recovery: await wrapWithRecoveryKey(await generateKey(), await generateRecoveryKey()),
        files: true,
      },
      (c) => void parts.push(c.slice()),
    );
    expect(most).toBeGreaterThan(1);
    expect(res).toMatchObject({ files: 9, missing: 1 });
    const read: string[] = [];
    async function* chunks() {
      yield* parts;
    }
    await readBackup(chunks(), {
      head: async () => {},
      file: async (f) => void read.push(new TextDecoder().decode(f.data)),
    });
    expect(read).toEqual(refs.filter((_, i) => i !== 3).map((f) => f.id));
  });

  const recovery = async () =>
    wrapWithRecoveryKey(await generateKey(), await generateRecoveryKey());
  type Cached = { id: string; data: { length: number }; at: number };
  const fakeDb = (stored: Map<string, Cached>, counts: { scans: number; deletes: number }) => ({
    files: {
      get: async (id: string) => stored.get(id),
      put: async (f: Cached) => void stored.set(f.id, f),
      each: async (fn: (f: Cached) => void) => {
        counts.scans++;
        for (const f of stored.values()) fn(f);
      },
      bulkDelete: async () => void counts.deletes++,
    },
  });
  const fetching = (fetched: string[]) =>
    ({
      backupRecords: async () => ({ records: [], skipped: 0 }),
      storage: { all: async () => [] },
      spaces: async () => [],
      files: {
        get: async (_space: string, id: string) => {
          fetched.push(id);
          return new TextEncoder().encode(id);
        },
      },
    }) as unknown as SyncEngine;

  const sizeOf = (stored: Map<string, Cached>) => () =>
    [...stored.values()].reduce((t, f) => t + f.data.length, 0);

  it('caches what it fetched, without reading the cache back', async () => {
    const stored = new Map<string, Cached>();
    usage = sizeOf(stored);
    const counts = { scans: 0, deletes: 0 };
    const fetched: string[] = [];
    const res = await makeBackup(
      {
        engine: fetching(fetched),
        db: fakeDb(stored, counts) as unknown as EnsydoDb,
        userId: refs[0]!.space,
        recovery: await recovery(),
        files: true,
      },
      () => {},
    );
    expect(counts.scans).toBe(0);
    expect(res.files).toBe(10);
    expect(stored.size).toBe(10);
    // The next one downloads nothing.
    fetched.length = 0;
    const src = {
      engine: fetching(fetched),
      db: fakeDb(stored, counts) as unknown as EnsydoDb,
      userId: refs[0]!.space,
      recovery: await recovery(),
      files: true,
    };
    await makeBackup(src, () => {});
    expect(fetched).toEqual([]);
  });

  it('with more files than fit, keeps the same ones cached and fetches only the rest', async () => {
    // Storage full up to the pressure line (80 % of the quota) but for 5 of the 36-byte files.
    const stored = new Map<string, Cached>([
      ['other', { id: 'other', data: { length: Math.floor(QUOTA * 0.8) - 5 * 36 }, at: 0 }],
    ]);
    usage = sizeOf(stored);
    const counts = { scans: 0, deletes: 0 };
    const run = async () => {
      const fetched: string[] = [];
      await makeBackup(
        {
          engine: fetching(fetched),
          db: fakeDb(stored, counts) as unknown as EnsydoDb,
          userId: refs[0]!.space,
          recovery: await recovery(),
          files: true,
        },
        () => {},
      );
      return fetched.length;
    };
    expect(await run()).toBe(10);
    expect(stored.size).toBe(6);
    const kept = [...stored.keys()];
    expect(await run()).toBe(5);
    expect(await run()).toBe(5);
    expect([...stored.keys()]).toEqual(kept);
    expect(counts.deletes).toBe(0);
  });

  describe('after a logout emptied the cache (C9FIcUbd)', () => {
    const many = refsOf(80, 1000);
    /** An attachment's bytes as uploaded: as long as encryptedSize(size) says */
    const bytesOf = async (ref: (typeof many)[number]) =>
      new Uint8Array(await encryptedSize(ref.size)).fill(many.indexOf(ref) % 251);
    const emptyDb = (stored: Map<string, Cached>) => ({
      ...fakeDb(stored, { scans: 0, deletes: 0 }),
      files: {
        ...fakeDb(stored, { scans: 0, deletes: 0 }).files,
        toCollection: () => ({ primaryKeys: async () => [...stored.keys()] }),
      },
    });
    /** A very slow connection: every download takes far longer than the test may run */
    const slowNetwork = (fetched: string[]) =>
      ({
        backupRecords: async () => ({ records: [], skipped: 0 }),
        storage: { all: async () => [] },
        spaces: async () => [],
        files: {
          get: async (_space: string, id: string) => {
            fetched.push(id);
            await new Promise((r) => setTimeout(r, 5_000));
            return bytesOf(many.find((f) => f.id === id)!);
          },
        },
      }) as unknown as SyncEngine;
    /** The backup made the day before, with `refs`' attachments, as the folder hands it over */
    const earlierBackup = async (refs: typeof many) => {
      const parts: Uint8Array[] = [];
      current = refs;
      const files = new Map<string, Uint8Array>();
      for (const ref of refs) files.set(ref.id, await bytesOf(ref));
      await makeBackup(
        {
          engine: {
            backupRecords: async () => ({ records: [], skipped: 0 }),
            storage: { all: async () => [] },
            spaces: async () => [],
            files: { get: async (_s: string, id: string) => files.get(id)! },
          } as unknown as SyncEngine,
          db: null,
          userId: many[0]!.space,
          recovery: await recovery(),
          files: true,
        },
        (c) => void parts.push(c.slice()),
      );
      return parts;
    };
    const opened = { n: 0, closed: 0 };
    const folder = (parts: Uint8Array[]) => async () => {
      opened.n++;
      return (async function* () {
        try {
          // In pieces that don't line up with the zip's entries.
          const all = new Uint8Array(parts.reduce((t, p) => t + p.length, 0));
          let at = 0;
          for (const p of parts) all.set(p, (at += p.length) - p.length);
          for (let i = 0; i < all.length; i += 777) yield all.subarray(i, i + 777);
        } finally {
          opened.closed++;
        }
      })();
    };
    const backedUp = async (parts: Uint8Array[]) => {
      const ids: string[] = [];
      async function* chunks() {
        yield* parts;
      }
      await readBackup(chunks(), {
        head: async () => {},
        file: async (f) => void ids.push(f.id),
      });
      return ids;
    };
    afterEach(() => {
      current = refs;
      opened.n = opened.closed = 0;
    });

    it('takes the attachments from the earlier backup on the device, not over the network', async () => {
      const earlier = await earlierBackup(many);
      const stored = new Map<string, Cached>();
      usage = sizeOf(stored);
      const fetched: string[] = [];
      current = many;
      const parts: Uint8Array[] = [];
      const res = await makeBackup(
        {
          engine: slowNetwork(fetched),
          db: emptyDb(stored) as unknown as EnsydoDb,
          userId: many[0]!.space,
          recovery: await recovery(),
          files: true,
          earlier: folder(earlier),
        },
        (c) => void parts.push(c.slice()),
      );
      // Nothing asked of the network (each fetch there takes 5 s): no wall-clock budget, which a
      // busy runner can overrun (jdXMDG9F).
      expect(fetched).toEqual([]);
      expect(res).toMatchObject({ files: 80, missing: 0 });
      expect(await backedUp(parts)).toEqual(many.map((f) => f.id));
      // And cached for the next one.
      expect(stored.size).toBe(80);
      expect(opened).toEqual({ n: 1, closed: 1 });
    });

    it('downloads only what the earlier backup lacks or has with the wrong size', async () => {
      // The day before: all but the last 5, and #3 cut short.
      const day = many.slice(0, 75).map((f, i) => (i === 3 ? { ...f, size: 10 } : f));
      const earlier = await earlierBackup(day);
      const stored = new Map<string, Cached>();
      usage = sizeOf(stored);
      const fetched: string[] = [];
      current = many;
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      try {
        const run = makeBackup(
          {
            engine: slowNetwork(fetched),
            db: emptyDb(stored) as unknown as EnsydoDb,
            userId: many[0]!.space,
            recovery: await recovery(),
            files: true,
            earlier: folder(earlier),
          },
          () => {},
        );
        await vi.runAllTimersAsync();
        expect(await run).toMatchObject({ files: 80, missing: 0 });
      } finally {
        vi.useRealTimers();
      }
      expect(fetched.sort()).toEqual([many[3]!, ...many.slice(75)].map((f) => f.id).sort());
    });

    it('a few new attachments are downloaded without reading the earlier backup through', async () => {
      const earlier = await earlierBackup(many);
      const stored = new Map<string, Cached>();
      for (const ref of many.slice(0, 70))
        stored.set(ref.id, { id: ref.id, data: await bytesOf(ref), at: 0 });
      usage = sizeOf(stored);
      const fetched: string[] = [];
      current = many;
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      try {
        const run = makeBackup(
          {
            engine: slowNetwork(fetched),
            db: emptyDb(stored) as unknown as EnsydoDb,
            userId: many[0]!.space,
            recovery: await recovery(),
            files: true,
            earlier: folder(earlier),
          },
          () => {},
        );
        await vi.runAllTimersAsync();
        await run;
      } finally {
        vi.useRealTimers();
      }
      expect(opened.n).toBe(0);
      expect(fetched).toHaveLength(10);
    });

    it('an unreadable earlier backup leaves it all to the server', async () => {
      const stored = new Map<string, Cached>();
      usage = sizeOf(stored);
      const fetched: string[] = [];
      current = many;
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      try {
        const run = makeBackup(
          {
            engine: slowNetwork(fetched),
            db: emptyDb(stored) as unknown as EnsydoDb,
            userId: many[0]!.space,
            recovery: await recovery(),
            files: true,
            earlier: folder([new TextEncoder().encode('not a zip')]),
          },
          () => {},
        );
        await vi.runAllTimersAsync();
        expect(await run).toMatchObject({ files: 80, missing: 0 });
      } finally {
        vi.useRealTimers();
      }
      expect(fetched).toHaveLength(80);
      expect(opened).toEqual({ n: 1, closed: 1 });
    });
  });
});
