import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '@ensydo/kernel';
import type { LocalRecord, StorageAdapter } from '../src/types/sync/storage';

/**
 * The Rust core's web shell (crates/docs/core-pattern.md): `ensydo-core-wasm`, built for Node by
 * `crates/dev/core-wasm.sh`, driven from TS. Its storage effects are answered by a real
 * `StorageAdapter` (`MemoryStorage`; Dexie implements the same interface). It tests the binding
 * and the shell's half of the boundary: the encoding (JSON plus one byte buffer) and the storage
 * ops. The core's logic is tested in Rust (`crates/ensydo-core/tests`).
 *
 * Skipped unless the binding is built; rust.yml builds it and sets RUST_CORE=1, which makes a
 * missing build fail instead.
 */
const built = `${cwd()}/../../crates/target/core-wasm/ensydo_core_wasm.js`;
const required = !!env.RUST_CORE;

interface Message {
  readonly json: string;
  readonly bytes: Uint8Array;
  free(): void;
}
interface Core {
  update(json: string, bytes: Uint8Array): Message;
  resolve(id: number, json: string, bytes: Uint8Array): Message;
  view(): string;
  free(): void;
}
interface Binding {
  Core: new () => Core;
}

type Op =
  | { op: 'bySpace'; spaceId: string }
  | { op: 'getMany'; ids: string[] }
  | {
      op: 'putIfUnchanged';
      rows: {
        baseRev: number;
        baseSeq: number;
        basePendingSeq?: number;
        baseSent?: string[];
        record: LocalRecord;
      }[];
    };
type Effect =
  ({ effect: 'storage' } & Op) | { effect: 'render' } | { effect: 'sync'; op: 'pushSoon' };
type Request = { id: number | null; effect: Effect };
type Answer =
  | { answer: 'records'; records: LocalRecord[] }
  | { answer: 'many'; records: (LocalRecord | null)[] }
  | { answer: 'put'; conflicts: string[] }
  | { answer: 'failed'; message: string };
interface View {
  spaceId: string | null;
  items: { id: string; title: string; done: boolean }[];
  loading: boolean;
  error: { code: string; id?: string; message?: string } | null;
}

/** The byte fields: revived by name, never by shape, and never inside decrypted content. */
const BYTE_FIELDS = new Set(['ciphertext']);
/** Decrypted content: a payload may hold a `ciphertext` or `$bytes` key of its own. */
const PLAINTEXT = new Set(['payload', 'synced']);

/** A value as JSON plus one buffer: every byte field becomes `{"$bytes":[offset,length]}`. */
function toParts(value: unknown): [string, Uint8Array] {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const json = JSON.stringify(value, (key, v: unknown) => {
    if (!BYTE_FIELDS.has(key) || !(v instanceof Uint8Array)) return v;
    chunks.push(v);
    length += v.length;
    return { $bytes: [length - v.length, v.length] };
  });
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.length;
  }
  return [json, bytes];
}

/** The other way: markers in byte fields become views into `bytes` (no copy). */
function fromParts<T>(json: string, bytes: Uint8Array): T {
  const walk = (v: unknown): void => {
    if (typeof v !== 'object' || v === null) return;
    const o = v as Record<string, unknown>;
    for (const [key, x] of Object.entries(o)) {
      if (PLAINTEXT.has(key)) continue;
      if (BYTE_FIELDS.has(key) && typeof x === 'object' && x !== null && '$bytes' in x) {
        const [offset, len] = (x as { $bytes: [number, number] }).$bytes;
        o[key] = bytes.subarray(offset, offset + len);
      } else walk(x);
    }
  };
  const value: unknown = JSON.parse(json);
  walk(value);
  return value as T;
}

function read<T>(message: Message): T {
  try {
    return fromParts<T>(message.json, message.bytes);
  } finally {
    message.free();
  }
}

class Conflict extends Error {}

/**
 * The shell's half of the storage boundary: each op against a `StorageAdapter`. `putIfUnchanged` is a
 * compare-and-set on `rev` and `seq` inside one `modify` (one transaction): every row is checked, and a
 * throw from the last `fn` call aborts it when one had moved, so nothing is written (`modify`
 * calls `fn` once per ID, in order, before writing: MemoryStorage and DexieStorage). Anything
 * the store throws is answered as `failed`.
 */
async function answer(storage: StorageAdapter, op: Op): Promise<Answer> {
  try {
    switch (op.op) {
      case 'bySpace':
        return { answer: 'records', records: await storage.bySpace(op.spaceId) };
      case 'getMany':
        return { answer: 'many', records: (await storage.getMany(op.ids)).map((r) => r ?? null) };
      case 'putIfUnchanged': {
        const rows = new Map(op.rows.map((r) => [r.record.id, r]));
        const ids = [...rows.keys()];
        const conflicts: string[] = [];
        try {
          await storage.modify(ids, (cur, id) => {
            const row = rows.get(id)!;
            if (
              (cur?.rev ?? 0) !== row.baseRev ||
              (cur?.seq ?? 0) !== row.baseSeq ||
              cur?.pending?.seq !== row.basePendingSeq ||
              (cur?.sent ?? []).map((s) => s.push).join() !== (row.baseSent ?? []).join()
            )
              conflicts.push(id);
            if (id === ids.at(-1) && conflicts.length) throw new Conflict();
            return row.record;
          });
        } catch (e) {
          if (!(e instanceof Conflict)) throw e;
        }
        return { answer: 'put', conflicts };
      }
    }
  } catch (e) {
    return { answer: 'failed', message: String(e) };
  }
}

/**
 * The driver loop: sends an event and answers every request with an id until none is left,
 * through a queue (never from inside a call). Logs the effects.
 */
async function run(core: Core, storage: StorageAdapter, event: object, log: Effect[] = []) {
  let queue = read<Request[]>(core.update(...toParts(event)));
  while (queue.length) {
    const next: Request[] = [];
    for (const { id, effect } of queue) {
      log.push(effect);
      if (id !== null && effect.effect === 'storage') {
        const out = await answer(storage, effect);
        next.push(...read<Request[]>(core.resolve(id, ...toParts(out))));
      }
    }
    queue = next;
  }
  return log;
}

const view = (core: Core) => JSON.parse(core.view()) as View;

const item = (id: string, title: string, order: string, rev = 1): LocalRecord => ({
  id,
  spaceId: 's1',
  keyId: 's1:1',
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

const ciphertext = new Uint8Array([0, 1, 2, 254, 255]);

async function seeded() {
  const storage = new MemoryStorage();
  await storage.modify(['a', 'b'], (_, id) =>
    id === 'a'
      ? {
          ...item('a', 'First', 'a0'),
          // A server version waiting to be merged: bytes the core must hand back unchanged.
          pending: { space_id: 's1', id: 'a', key_id: 's1:1', seq: 4, ciphertext },
        }
      : item('b', 'Second', 'a1'),
  );
  return storage;
}

const open = { feature: 'list', event: 'open', spaceId: 's1' };
const complete = (id: string) => ({
  feature: 'complete',
  event: 'complete',
  id,
  now: '2026-12-13T10:00:00.000Z',
  stamp: '0000000080000dev1',
});

let binding: Binding | undefined;
try {
  binding = (await import(built)) as Binding;
} catch (e) {
  if (required) throw e;
}

describe.skipIf(!binding)('the Rust core through its web binding', () => {
  const make = () => new binding!.Core();

  it('opens a list from a StorageAdapter', async () => {
    const core = make();
    const log = await run(core, await seeded(), open);
    expect(log.map((e) => e.effect)).toEqual(['storage', 'render', 'render']);
    expect(view(core)).toEqual({
      spaceId: 's1',
      items: [
        { id: 'a', title: 'First', done: false },
        { id: 'b', title: 'Second', done: false },
      ],
      loading: false,
      error: null,
    });
    core.free();
  });

  it('completes a task with a compare-and-set, keeping its pending bytes, then asks for a push', async () => {
    const core = make();
    const storage = await seeded();
    await run(core, storage, open);
    const log = await run(core, storage, complete('a'));
    expect(log).toEqual([
      { effect: 'storage', op: 'getMany', ids: ['a'] },
      expect.objectContaining({ effect: 'storage', op: 'putIfUnchanged' }),
      { effect: 'sync', op: 'pushSoon' },
      { effect: 'render' },
    ]);
    const stored = await storage.get('a');
    expect(stored?.rev).toBe(2);
    expect(stored?.dirty).toBe(true);
    expect(stored?.payload).toMatchObject({ fields: { completedAt: '2026-12-13T10:00:00.000Z' } });
    expect(stored?.pending?.ciphertext).toEqual(ciphertext);
    expect(view(core).items[0]).toEqual({ id: 'a', title: 'First', done: true });
    core.free();
  });

  it('reads again when another writer moved the record, through modify', async () => {
    const core = make();
    const storage = await seeded();
    await run(core, storage, open);
    // Another writer bumps `a` between the core's read and its write, once.
    const getMany = storage.getMany.bind(storage);
    let meddle = true;
    storage.getMany = async (ids) => {
      const out = await getMany(ids);
      if (meddle) {
        meddle = false;
        await storage.modify(['a'], (cur) => cur && { ...cur, rev: cur.rev + 1 });
      }
      return out;
    };
    const log = await run(core, storage, complete('a'));
    const ops = log.map((e) => ('op' in e ? e.op : e.effect));
    expect(ops).toEqual([
      'getMany',
      'putIfUnchanged',
      'getMany',
      'putIfUnchanged',
      'pushSoon',
      'render',
    ]);
    expect((await storage.get('a'))?.rev).toBe(3);
    core.free();
  });

  it('answers a failing store with failed, which the view shows as a code', async () => {
    const core = make();
    const storage = await seeded();
    storage.bySpace = () => Promise.reject(new Error('QuotaExceededError'));
    await run(core, storage, open);
    expect(view(core)).toMatchObject({
      loading: false,
      error: { code: 'shell', message: 'Error: QuotaExceededError' },
    });
    core.free();
  });

  it('refuses bad input with an Error whose code says what to do, not a crash', () => {
    const core = make();
    const refusal = (call: () => unknown): unknown => {
      try {
        call();
      } catch (e) {
        return JSON.parse((e as Error).message);
      }
      throw new Error('not refused');
    };
    expect(refusal(() => core.update('{"feature":"nope"}', new Uint8Array()))).toMatchObject({
      error: 'decode',
    });
    expect(
      refusal(() => core.resolve(7, '{"answer":"put","conflicts":[]}', new Uint8Array())),
    ).toEqual({ error: 'unknownRequest', id: 7 });
    const marker =
      '{"answer":"many","records":[{"id":"a","spaceId":"s1","keyId":"k","payload":null,"seq":0,"dirty":false,"rev":1,"synced":null,"pending":{"space_id":"s1","id":"a","key_id":"k","seq":1,"ciphertext":{"$bytes":[3,9]}}}]}';
    core.update(...toParts(complete('a')));
    const outside = refusal(() => core.resolve(1, marker, new Uint8Array(4)));
    expect(outside).toMatchObject({
      error: 'decode',
      message: expect.stringMatching(/outside a buffer of 4/),
    });
    // A decode error leaves the request open: answered again with `failed`, the flow ends.
    core.resolve(1, '{"answer":"failed","message":"bad answer"}', new Uint8Array());
    expect(view(core).error).toEqual({ code: 'shell', message: 'bad answer' });
    expect(
      refusal(() => core.resolve(1, '{"answer":"failed","message":"again"}', new Uint8Array())),
    ).toEqual({ error: 'unknownRequest', id: 1 });
    // Still usable afterwards: opening a list clears the error.
    core.update(...toParts(open));
    expect(view(core).error).toBeNull();
    core.free();
  });

  it('carries bytes in both directions without copying them into JSON', () => {
    const record = {
      ...item('a', 'A', 'a0'),
      pending: { space_id: 's1', id: 'a', key_id: 'k', seq: 1, ciphertext },
    };
    const [json, bytes] = toParts({ answer: 'many', records: [record] });
    expect(json).toContain('"ciphertext":{"$bytes":[0,5]}');
    expect(bytes).toEqual(ciphertext);
    // A decrypted payload that holds a `$bytes` key, even under `ciphertext`, stays text.
    const payload = {
      type: 'item',
      fields: { title: 'x', note: { $bytes: [0, 1] }, ciphertext: { $bytes: [0, 1] } },
    };
    const back = fromParts<{ payload: unknown }>(JSON.stringify({ payload }), bytes);
    expect(back.payload).toEqual(payload);
  });
});
