import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DexieStorage, EnsydoDb } from './storage';
import { closeWrites, noteRefused, takeRefused, writing } from './write-gate';

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

describe.each([
  ['with Web Locks', true],
  ['without them', false],
])('a logout closing the database, %s', (_, locked) => {
  let n = 0;
  let db = { name: '' };
  beforeEach(() => {
    db = { name: `gate-${locked}-${n++}` };
    if (!locked) vi.stubGlobal('navigator', {});
  });
  afterEach(() => vi.unstubAllGlobals());

  it('waits for the writes under way', async () => {
    const did: string[] = [];
    let end!: () => void;
    const write = writing(db, () => new Promise<void>((r) => (end = r))).then(() =>
      did.push('written'),
    );
    await tick();
    const closing = closeWrites(db).then((open) => {
      did.push('closed');
      return open;
    });
    await tick();
    expect(did).toEqual([]);
    end();
    (await closing)!();
    await write;
    expect(did).toEqual(['written', 'closed']);
  });

  it('keeps a write waiting until it opens again', async () => {
    const open = await closeWrites(db);
    const write = vi.fn(() => Promise.resolve('stored'));
    const done = writing(db, write);
    await tick();
    expect(write).not.toHaveBeenCalled();
    open!();
    expect(await done).toBe('stored');
    // And the next one too.
    expect(await writing(db, write)).toBe('stored');
  });

  it('doesn’t wait for a write that hangs, and leaves the database open', async () => {
    void writing(db, () => new Promise(() => {}));
    await tick();
    expect(await closeWrites(db, 30)).toBeNull();
    // (Node leaves a lock given up on in the queue; browsers take it out.)
    if (locked) return;
    expect(await writing(db, () => Promise.resolve('stored'))).toBe('stored');
  });

  it('a write that fails does so for its caller, and the next logout still closes', async () => {
    await expect(writing(db, () => Promise.reject(new Error('full')))).rejects.toThrow('full');
    const open = await closeWrites(db, 100);
    expect(open).not.toBeNull();
    open!();
  });
});

describe('another tab’s or the service worker’s storage while one logs out', () => {
  const change = {
    records: (s: DexieStorage) => s.remove(['x']),
    unchanged: (s: DexieStorage) => s.removeUnchanged(new Map([['x', 1]])),
    modify: (s: DexieStorage) => s.modify(['x'], () => undefined),
    steps: (s: DexieStorage) =>
      s.modifyInSteps(
        ['x'],
        () => undefined,
        () => Promise.resolve(),
      ),
    meta: (s: DexieStorage) => s.setMeta('cursors', '{}'),
    update: (s: DexieStorage) => s.updateMeta('cursors', () => '{}'),
  };
  it.each(Object.entries(change))('%s: refused once the data is gone', async (name, run) => {
    const one = new EnsydoDb(`gone-${name}`);
    const two = new EnsydoDb(`gone-${name}`);
    await two.open();
    const other = new DexieStorage(two);
    // (Its key is made before.)
    await other.setMeta('deviceId', 'x');
    const open = await closeWrites(one);
    const done = vi.fn();
    const write = run(other);
    write.then(done, done);
    await tick();
    expect(done).not.toHaveBeenCalled();
    await one.delete();
    open!();
    await expect(write).rejects.toThrow();
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain(`gone-${name}`);
    // Logged in again, it starts empty and takes changes.
    const again = new DexieStorage(new EnsydoDb(`gone-${name}`));
    await again.setMeta('cursors', '{"b":2}');
    expect([await again.getMeta('cursors'), await again.all()]).toEqual(['{"b":2}', []]);
  });

  it('stored when the user stays logged in', async () => {
    const db = new EnsydoDb('stays');
    const storage = new DexieStorage(db);
    await storage.setMeta('deviceId', 'x');
    const open = await closeWrites(db);
    const write = storage.setMeta('cursors', '{"a":1}');
    await tick();
    expect(await storage.getMeta('cursors')).toBeUndefined();
    open!();
    await write;
    expect(await storage.getMeta('cursors')).toBe('{"a":1}');
  });
});

describe('the note of a refused change', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is there once', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    });
    expect(takeRefused()).toBe(false);
    noteRefused();
    expect(takeRefused()).toBe(true);
    expect(takeRefused()).toBe(false);
  });

  it("doesn't stop the start where storage is blocked", () => {
    const blocked = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.stubGlobal('sessionStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
    noteRefused();
    expect(takeRefused()).toBe(false);
  });
});
