import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { MemoryStorage, type LocalRecord, type StorageAdapter } from './sync/storage';

/**
 * The core-pattern trial's web shell (crates/docs/adr-001-core-pattern.md): both Rust cores of
 * crates/ensydo-trial, built for Node by `crates/dev/trial-wasm.sh`, driven from TS. Their
 * storage effects are answered by a real `StorageAdapter` (`MemoryStorage`; Dexie implements the
 * same interface), which shows the proposed boundary fits today's storage.
 *
 * Skipped unless the binding is built; rust.yml builds it and sets RUST_TRIAL=1, which makes a
 * missing build fail instead.
 */
const built = `${cwd()}/../../crates/target/trial-wasm/ensydo_trial_wasm.js`;
const required = !!env.RUST_TRIAL;

interface Core {
  update(event: string): string;
  resolve(id: number, output: string): string;
  view(): string;
  free(): void;
}
interface Binding {
  OwnCore: new () => Core;
  CruxCore: new () => Core;
}

type Op =
  | { op: 'bySpace'; spaceId: string }
  | { op: 'getMany'; ids: string[] }
  | { op: 'putIfRev'; rows: { baseRev: number; record: LocalRecord }[] };
type Effect = { effect: 'storage' } & Op;
type Request = {
  id: number | null;
  effect: Effect | { effect: 'render' } | { effect: 'sync'; op: 'pushSoon' };
};
type Output =
  | { output: 'records'; records: LocalRecord[] }
  | { output: 'many'; records: (LocalRecord | null)[] }
  | { output: 'put'; conflicts: string[] }
  | { output: 'failed'; message: string };

class Conflict extends Error {}

/**
 * The shell's half of the storage boundary: each operation against a `StorageAdapter`.
 * `putIfRev` is a compare-and-set on `rev` inside one `modify` (one transaction): every row is
 * checked, and a throw from the last `fn` call aborts it when one had moved, so nothing is written
 * (`modify` calls `fn` once per ID, in order, before writing: MemoryStorage and DexieStorage).
 */
async function answer(storage: StorageAdapter, op: Op): Promise<Output> {
  try {
    switch (op.op) {
      case 'bySpace':
        return { output: 'records', records: await storage.bySpace(op.spaceId) };
      case 'getMany':
        return { output: 'many', records: (await storage.getMany(op.ids)).map((r) => r ?? null) };
      case 'putIfRev': {
        const rows = new Map(op.rows.map((r) => [r.record.id, r]));
        const ids = [...rows.keys()];
        const conflicts: string[] = [];
        try {
          await storage.modify(ids, (cur, id) => {
            const row = rows.get(id)!;
            if ((cur?.rev ?? 0) !== row.baseRev) conflicts.push(id);
            if (id === ids.at(-1) && conflicts.length) throw new Conflict();
            // `pending` holds bytes (its ciphertext), which JSON can't carry: the shell keeps its own.
            return { ...row.record, pending: cur?.pending ?? null };
          });
        } catch (e) {
          if (!(e instanceof Conflict)) throw e;
        }
        return { output: 'put', conflicts };
      }
    }
  } catch (e) {
    return { output: 'failed', message: String(e) };
  }
}

/** Sends an event and answers every storage request until none is left; logs the effects. */
async function run(core: Core, storage: StorageAdapter, event: object, log: Request['effect'][]) {
  let queue: Request[] = JSON.parse(core.update(JSON.stringify(event)));
  while (queue.length) {
    const next: Request[] = [];
    for (const { id, effect } of queue) {
      log.push(effect);
      if (id !== null && effect.effect === 'storage') {
        const out = await answer(storage, effect);
        next.push(...JSON.parse(core.resolve(id, JSON.stringify(out))));
      }
    }
    queue = next;
  }
}

const item = (id: string, title: string, order: string, rev = 1): LocalRecord => ({
  id,
  spaceId: 's1',
  keyId: 'k1',
  payload: {
    type: 'item',
    schema: 4,
    t: '0000000070000dev1',
    fields: { title, order },
  } as unknown as LocalRecord['payload'],
  seq: 3,
  dirty: false,
  rev,
  synced: null,
  pending: null,
});

async function seeded() {
  const storage = new MemoryStorage();
  await storage.modify(['a', 'b'], (_, id) =>
    id === 'a' ? item('a', 'First', 'a0') : item('b', 'Second', 'a1'),
  );
  return storage;
}

/** The binding, or undefined while it isn't built. */
const binding = (await import(/* @vite-ignore */ built).catch(() => undefined)) as
  Binding | undefined;

describe.skipIf(!binding && !required)('the Rust trial cores from TS', () => {
  it('is built (RUST_TRIAL)', () => {
    expect(binding, `build it with crates/dev/trial-wasm.sh (${built})`).toBeDefined();
  });

  describe.each(['OwnCore', 'CruxCore'] as const)('%s', (name) => {
    const make = () => new binding![name]();

    it('lists a space, completes a task in storage and asks for a push', async () => {
      const storage = await seeded();
      const core = make();
      const log: Request['effect'][] = [];
      await run(core, storage, { event: 'open', spaceId: 's1' }, log);
      expect(JSON.parse(core.view())).toEqual({
        spaceId: 's1',
        items: [
          { id: 'a', title: 'First', done: false },
          { id: 'b', title: 'Second', done: false },
        ],
        loading: false,
        error: null,
      });

      log.length = 0;
      const now = '2026-12-13T10:00:00.000Z';
      await run(
        core,
        storage,
        { event: 'complete', id: 'b', now, stamp: '00000000c0000dev1' },
        log,
      );
      expect(log.map((e) => ('op' in e ? `${e.effect}:${e.op}` : e.effect))).toEqual([
        'storage:getMany',
        'storage:putIfRev',
        'render',
        'sync:pushSoon',
      ]);
      const dirty = await storage.dirty();
      expect(dirty.map((r) => [r.id, r.rev])).toEqual([['b', 2]]);
      expect((dirty[0]!.payload as { fields: { completedAt: string } }).fields.completedAt).toBe(
        now,
      );
      expect(JSON.parse(core.view()).items[1]).toEqual({ id: 'b', title: 'Second', done: true });
      core.free();
    });

    it('reads again when another writer moved the rev in between', async () => {
      const storage = await seeded();
      let meddled = false;
      const meddling: StorageAdapter = Object.create(storage, {
        modify: {
          value: async (ids: string[], fn: Parameters<StorageAdapter['modify']>[1]) => {
            if (!meddled) {
              meddled = true;
              await storage.modify(ids, (cur) => cur && { ...cur, rev: cur.rev + 1 });
            }
            return storage.modify(ids, fn);
          },
        },
      });
      const core = make();
      const log: Request['effect'][] = [];
      await run(core, meddling, { event: 'complete', id: 'a', now: 'n', stamp: 's' }, log);
      expect(log.filter((e) => 'op' in e && e.op === 'getMany')).toHaveLength(2);
      expect((await storage.get('a'))!.rev).toBe(3);
      expect(log.at(-1)).toEqual({ effect: 'sync', op: 'pushSoon' });
      core.free();
    });

    it('refuses an answer nobody asked for with a JS error', () => {
      const core = make();
      expect(() => core.resolve(99, '{"output":"put","conflicts":[]}')).toThrow(/no open request/);
      expect(() => core.update('{"event":"nope"}')).toThrow(/bad JSON/);
      core.free();
    });
  });
});

describe('the shell side of putIfRev', () => {
  it("keeps the stored record's pending version, bytes and all", async () => {
    const storage = await seeded();
    const ciphertext = new Uint8Array([1, 2, 255]);
    const pending = { id: 'a', ciphertext } as unknown as LocalRecord['pending'];
    await storage.modify(['a'], (cur) => cur && { ...cur, pending });
    // What a record looks like after a trip through the core: bytes as a JSON object.
    const back = JSON.parse(JSON.stringify({ ...item('a', 'First!', 'a0', 2), pending }));
    expect(await answer(storage, { op: 'putIfRev', rows: [{ baseRev: 1, record: back }] })).toEqual(
      { output: 'put', conflicts: [] },
    );
    const stored = await storage.get('a');
    expect(stored!.rev).toBe(2);
    expect((stored!.pending as unknown as { ciphertext: Uint8Array }).ciphertext).toEqual(
      ciphertext,
    );
  });

  it('writes all rows or, when one rev moved, none', async () => {
    const storage = await seeded();
    const a = { ...item('a', 'First!', 'a0', 2), dirty: true };
    const b = { ...item('b', 'Second!', 'a1', 2), dirty: true };
    const out = await answer(storage, {
      op: 'putIfRev',
      rows: [
        { baseRev: 1, record: a },
        { baseRev: 5, record: b },
      ],
    });
    expect(out).toEqual({ output: 'put', conflicts: ['b'] });
    expect(await storage.dirty()).toEqual([]);

    expect(
      await answer(storage, {
        op: 'putIfRev',
        rows: [
          { baseRev: 1, record: a },
          { baseRev: 1, record: b },
        ],
      }),
    ).toEqual({ output: 'put', conflicts: [] });
    expect((await storage.dirty()).map((r) => r.id).sort()).toEqual(['a', 'b']);
  });
});
