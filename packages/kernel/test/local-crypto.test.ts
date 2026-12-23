import { describe, expect, it } from 'vitest';
import {
  completionDay,
  isSealedRow,
  START_OPEN,
  LocalDecryptionError,
  localCrypto,
} from '@ensydo/kernel';
import type { SealedRow } from '../src/types/local-crypto';
import { fromBase64 } from '@ensydo/kernel';
import type { LocalRecord } from '../src/types/sync/storage';

const item = (fields: Record<string, unknown>): LocalRecord['payload'] =>
  ({ type: 'item', schema: 4, ts: { title: 'x' }, fields }) as unknown as LocalRecord['payload'];

const record = (over: Partial<LocalRecord> = {}): LocalRecord => ({
  id: 'r1',
  spaceId: 's1',
  keyId: 's1:1',
  payload: item({ title: 'Buy milk', completedAt: '2026-10-01T10:00:00.000Z', parent: 'p1' }),
  seq: 7,
  dirty: true,
  rev: 3,
  synced: item({ title: 'Buy mil' }),
  pending: {
    space_id: 's1',
    id: 'r1',
    key_id: 's1:1',
    seq: 9,
    ciphertext: new Uint8Array([1, 2, 3]),
  },
  ...over,
});

const bytes = (row: SealedRow) => new TextDecoder().decode(row.ct);

describe('local records sealed at rest', () => {
  // The web app seals the key's bytes with the master key (apps/web local-key.ts): on the Rust
  // kernel they weren't readable, and signing up failed there (nwRrWGTQ).
  it("gives its key's bytes and its index key's", async () => {
    const c = await localCrypto();
    const stored = c.newKey();
    const k = c.key(stored);
    expect(k.key).toEqual(await fromBase64(stored));
    expect(k.index).toBeInstanceOf(Uint8Array);
    expect(k.index).toHaveLength(32);
    expect(k.index).not.toEqual(k.key);
    expect(c.key(stored).index).toEqual(k.index);
  });

  it('round-trips a record, bytes of a pending version included', async () => {
    const c = await localCrypto();
    const k = c.key(c.newKey());
    const r = record();
    const row = c.sealRecord(k, r);
    expect(isSealedRow(row)).toBe(true);
    expect(c.openRecord(k, row)).toEqual(r);
    // A record not decrypted yet (no payload) too
    const locked = record({ payload: null, synced: null, pending: null, dirty: false });
    expect(c.openRecord(k, c.sealRecord(k, locked))).toEqual(locked);
  });

  it('opens many at once as it opens each, in their order (zQK6zDIE)', async () => {
    const c = await localCrypto();
    const k = c.key(c.newKey());
    const text = 'Käse \u{1F9C0} "quoted" \\ \u2028 line\nend';
    const records = [
      record({ pending: null }),
      record({ id: 'pending' }),
      record({
        id: text,
        spaceId: text,
        keyId: text,
        payload: item({ title: text }),
        pending: null,
      }),
      record({ id: 'locked', payload: null, synced: null, pending: null, dirty: false, seq: 0 }),
      record({
        id: 'numbers',
        payload: item({ order: 1.5e-9, big: 9007199254740991, neg: -0.1, none: null, list: [] }),
        synced: null,
        pending: null,
      }),
      record({ id: 'synced', synced: record().payload, pending: null, dirty: false }),
      record({ id: 'last' }),
    ];
    const rows = records.map((r) => c.sealRecord(k, r));
    expect(c.openRows(k, rows)).toEqual(records);
    // The content down to the order of its keys
    const contents = (rs: LocalRecord[]) => JSON.stringify(rs.map((r) => [r.payload, r.synced]));
    expect(contents(c.openRows(k, rows))).toBe(contents(rows.map((row) => c.openRecord(k, row))));
    // Nothing to push: the content once, not two copies of a large account's text.
    const synced = c.openRows(k, rows).find((r) => r.id === 'synced')!;
    expect(synced.synced).toBe(synced.payload);
    expect(c.openRows(k, [])).toEqual([]);
    expect(() => c.openRows(k, [rows[0]!, { ...rows[1]!, id: 'moved' }])).toThrow(
      LocalDecryptionError,
    );
    expect(() => c.openRows(k, [{ ...rows[0]!, n: new Uint8Array(3) }])).toThrow(
      LocalDecryptionError,
    );
  });

  it('shows only IDs, sync columns, the completion day and a keyed parent hash', async () => {
    const c = await localCrypto();
    const k = c.key(c.newKey());
    const row = c.sealRecord(k, record());
    expect(Object.keys(row).sort()).toEqual(
      [
        'c',
        'ct',
        'd',
        'dirty',
        'h',
        'id',
        'keyId',
        'n',
        'p',
        'pa',
        'rev',
        'seq',
        'spaceId',
        'v',
      ].sort(),
    );
    expect(row.c).toBe('2026-10-01');
    // The start's index: the same day again, nothing new
    expect(row.h).toBe(row.c);
    // A keyed hash, not the parent's ID (a substring check failed when the random hash happened to
    // contain "p1").
    expect(row.pa).not.toBe('p1');
    expect(row.pa).toMatch(/^[\w+/-]{22}$/);
    expect(bytes(row)).not.toContain('Buy');
    expect(JSON.stringify({ ...row, n: [...row.n], ct: [...row.ct] })).not.toMatch(/milk|Buy/);
    // An open task: no day; no parent: no hash; not dirty, nothing pending: no flags
    const open = c.sealRecord(
      k,
      record({ payload: item({ title: 'a' }), dirty: false, pending: null }),
    );
    expect(open).not.toHaveProperty('c');
    expect(open.h).toBe(START_OPEN);
    expect(open).not.toHaveProperty('pa');
    expect(open).not.toHaveProperty('d');
    expect(open).not.toHaveProperty('p');
  });

  it('refuses a record moved to another ID or space, another key, or changed bytes', async () => {
    const c = await localCrypto();
    const k = c.key(c.newKey());
    const row = c.sealRecord(k, record());
    expect(() => c.openRecord(k, { ...row, id: 'r2' })).toThrow(LocalDecryptionError);
    expect(() => c.openRecord(k, { ...row, spaceId: 's2' })).toThrow(LocalDecryptionError);
    expect(() => c.openRecord(c.key(c.newKey()), row)).toThrow(LocalDecryptionError);
    const ct = row.ct.slice();
    ct[0]! ^= 1;
    expect(() => c.openRecord(k, { ...row, ct })).toThrow(LocalDecryptionError);
    // Two records' contents swapped between rows don't open either
    const other = c.sealRecord(k, record({ id: 'r2' }));
    expect(() => c.openRecord(k, { ...row, n: other.n, ct: other.ct })).toThrow(
      LocalDecryptionError,
    );
  });

  it('seals every write with a new nonce', async () => {
    const c = await localCrypto();
    const k = c.key(c.newKey());
    const a = c.sealRecord(k, record());
    const b = c.sealRecord(k, record());
    expect(a.n).not.toEqual(b.n);
    expect(a.ct).not.toEqual(b.ct);
  });

  it('hashes a parent the same way with the same key only', async () => {
    const c = await localCrypto();
    const stored = c.newKey();
    const k = c.key(stored);
    expect(c.parentTag(k, 'p1')).toBe(c.parentTag(c.key(stored), 'p1'));
    expect(c.parentTag(k, 'p1')).not.toBe(c.parentTag(k, 'p2'));
    expect(c.parentTag(k, 'p1')).not.toBe(c.parentTag(c.key(c.newKey()), 'p1'));
  });

  it("gives a parent's tag again for the same key (a start asks for each task's twice)", async () => {
    const c = await localCrypto();
    const k = c.key(c.newKey());
    const first = c.parentTag(k, 'p1');
    expect(c.parentTag(k, 'p1')).toBe(first);
    expect(c.parentTag(k, 'p2')).not.toBe(first);
  });

  // The build changes how text is copied into the WASM (crates/ensydo-wasm/shim/build.sh).
  it('text of any script and length crosses unchanged', async () => {
    const c = await localCrypto();
    const k = c.key(c.newKey());
    const cross = (text: string) =>
      c.openString(k, 'meta', 'x', c.sealString(k, 'meta', 'x', text));
    const parts = [
      '',
      'a',
      'plain text ',
      'ü',
      'Ünicode',
      '日本語',
      '👩‍👩‍👧',
      '\u0000',
      'é'.repeat(300),
    ];
    for (const a of parts)
      for (const b of parts)
        for (const n of [0, 1, 2, 700]) {
          const text = a + 'x'.repeat(n) + b + a;
          expect(cross(text)).toBe(text);
        }
    // Half a surrogate pair isn't text: replaced, as TextEncoder does.
    for (const text of ['\ud83d', 'ab\ud83dcd', 'ü\udc00', 'x'.repeat(50) + '\ud83d'])
      expect(cross(text)).toBe(text.toWellFormed());
  });

  it('seals values for their place', async () => {
    const c = await localCrypto();
    const k = c.key(c.newKey());
    const s = c.sealString(k, 'meta', 'rescued', '[{"title":"Secret"}]');
    expect(c.isSealedString(s)).toBe(true);
    expect(c.isSealedString('[]')).toBe(false);
    expect(s).not.toContain('Secret');
    expect(c.openString(k, 'meta', 'rescued', s)).toBe('[{"title":"Secret"}]');
    expect(() => c.openString(k, 'meta', 'idKey', s)).toThrow(LocalDecryptionError);
    const j = c.sealJson(k, 'previews', 'a1', { lines: ['x'], thumb: new Uint8Array([9]) });
    expect(c.openJson(k, 'previews', 'a1', j)).toEqual({
      lines: ['x'],
      thumb: new Uint8Array([9]),
    });
    expect(() => c.openJson(k, 'previews', 'a2', j)).toThrow(LocalDecryptionError);
  });

  it('takes only 32-byte keys', async () => {
    const c = await localCrypto();
    expect(() => c.key('AAAA')).toThrow();
  });

  it('keeps the completion day of an ISO time', () => {
    expect(completionDay('2026-10-01T23:59:59.999Z')).toBe('2026-10-01');
  });
});
