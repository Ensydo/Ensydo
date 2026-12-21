import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { fromBase64, toBase64, utf8 } from '@ensydo/kernel';
import { localCrypto } from '@ensydo/kernel';
import type { SealedRow } from '../src/types/local-crypto';
import { setHost } from '../src/shell/host';
import type { LocalRecord } from '../src/types/sync/storage';

/**
 * The Rust kernel's fixtures of the device's storage sealing (crates/ensydo-kernel,
 * `tests/local_crypto.rs`): records local-crypto.ts sealed, each row's clear columns and its
 * nonce, so Rust must seal them to the same bytes and open them to the same record; parent tags;
 * sealed strings; and rows that mustn't open. After changing local-crypto.ts:
 * `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-local`, then `pnpm format`.
 */
const file = `${cwd()}/../../crates/ensydo-kernel/fixtures/local.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

// Made up: 32 bytes of a pattern, as base64.
const KEY = 'BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194=';
const PARENTS = ['P', 'task-1', 'späce😀', ''];

const item = (fields: Record<string, unknown>) => ({ type: 'item', schema: 4, ts: {}, fields });

function record(id: string, spaceId: string, payload: unknown, extra: Partial<LocalRecord> = {}) {
  return {
    id,
    spaceId,
    keyId: `${spaceId}:1`,
    payload: payload as LocalRecord['payload'],
    seq: 3,
    dirty: false,
    rev: 2,
    synced: null,
    pending: null,
    ...extra,
  } satisfies LocalRecord;
}

const RECORDS: LocalRecord[] = [
  record('L', 'L', { type: 'list', schema: 4, ts: {}, fields: { name: 'List' } }),
  record('open', 'L', item({ title: 'Buy milk', order: 'a0', completedAt: null }), { dirty: true }),
  record('done', 'L', item({ title: 't', order: 'a1', completedAt: '2026-06-08T11:59:59.000Z' })),
  record('kid', 'L', item({ title: 'k', order: 'a0', parent: 'P', n: [1e21, 0.1, -0, 5e-324] })),
  // A completed subtask: what coldChildren reads by (`c` and `pa`).
  record('kid-done', 'L', item({ title: 'k2', parent: 'P', completedAt: '2026-05-01T00:00:00Z' })),
  record('c1', 'L', {
    type: 'comment',
    schema: 4,
    ts: {},
    fields: { item: 'task-1', body: 'é😀', author: 'u', createdAt: '2026-01-01T00:00:00Z' },
  }),
  record('history', 'L', { type: 'log', schema: 4, by: 'u', t: '0001', entries: [] }),
  // Not decrypted yet, with a server version waiting (dirty without a payload: no `d`).
  record('locked', 'M', null, {
    dirty: true,
    pending: {
      space_id: 'M',
      id: 'locked',
      key_id: 'M:2',
      seq: 9,
      ciphertext: new Uint8Array([0, 1, 2, 254, 255]),
      trashed: true,
    },
  }),
  record('synced', 'späce😀', item({ title: 'new', order: 'b' }), {
    synced: item({ title: 'old', order: 'b' }) as LocalRecord['synced'],
    pending: {
      space_id: 'späce😀',
      id: 'synced',
      key_id: 'späce😀:1',
      seq: 4,
      ciphertext: new Uint8Array(0),
      trashed: false,
    },
  }),
];

/** A record as JSON, its pending ciphertext as an array of numbers (as serde reads bytes). */
const asJson = (r: LocalRecord) => ({
  ...r,
  pending: r.pending && { ...r.pending, ciphertext: Array.from(r.pending.ciphertext) },
});

async function row(r: SealedRow) {
  const { n, ct, ...clear } = r;
  return { ...clear, n: await toBase64(n), ct: await toBase64(ct) };
}

async function cases() {
  const c = await localCrypto();
  const k = c.key(KEY);
  const records = [];
  for (const r of RECORDS) records.push({ record: asJson(r), row: await row(c.sealRecord(k, r)) });
  const tags = PARENTS.map((parent) => ({ parent, tag: c.parentTag(k, parent) }));
  const strings = [
    { table: 'meta', id: 'queue', value: '[{"a":1}]' },
    { table: 'meta', id: 'é', value: '' },
  ].map((s) => ({ ...s, sealed: c.sealString(k, s.table, s.id, s.value) }));
  // Rows that mustn't open: moved to another id or space, or changed.
  const sealed = await row(c.sealRecord(k, RECORDS[1]!));
  const ct = await fromBase64(sealed.ct);
  ct[0] = ct[0]! ^ 1;
  const bad = [
    { ...sealed, id: 'other' },
    { ...sealed, spaceId: 'M' },
    { ...sealed, ct: await toBase64(ct) },
  ];
  return { key: KEY, records, tags, strings, bad };
}

describe('the Rust kernel’s local sealing fixtures', () => {
  it('local.fixture.json holds what local-crypto.ts seals and opens', async () => {
    if (update) writeFileSync(file, utf8(`${JSON.stringify(await cases(), null, 2)}\n`));
    const saved = JSON.parse(new TextDecoder().decode(readFileSync(file)));
    const c = await localCrypto();
    const k = c.key(saved.key);
    for (const { record, row: r } of saved.records) {
      const sealed = { ...r, n: await fromBase64(r.n), ct: await fromBase64(r.ct) } as SealedRow;
      expect(asJson(c.openRecord(k, sealed))).toEqual(record);
      // Sealed again with the same nonce: the same bytes.
      const restore = setHost({ randomBytes: () => sealed.n.slice() });
      try {
        const opened = c.openRecord(k, sealed);
        expect(await row(c.sealRecord(k, opened))).toEqual(r);
      } finally {
        restore();
      }
    }
    for (const { parent, tag } of saved.tags) expect(c.parentTag(k, parent)).toBe(tag);
    for (const s of saved.strings) expect(c.openString(k, s.table, s.id, s.sealed)).toBe(s.value);
    for (const r of saved.bad) {
      const sealed = { ...r, n: await fromBase64(r.n), ct: await fromBase64(r.ct) } as SealedRow;
      expect(() => c.openRecord(k, sealed)).toThrow('The local record could not be decrypted');
    }
  });
});
