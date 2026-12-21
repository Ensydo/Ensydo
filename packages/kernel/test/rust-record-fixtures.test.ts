import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { deflateSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { concat, fromBase64, fromUtf8, toBase64, utf8 } from '@ensydo/kernel';
import { MAX_PAYLOAD_BYTES } from '@ensydo/kernel';
import { decryptJson, encryptBytes, encryptJson, recordAad } from '@ensydo/kernel';
import type { RecordAddress } from '../src/types/record-crypto';
import { RECORD_DICTIONARY } from '../../test-support/src/record-dictionary';

/**
 * The Rust kernel's record fixtures (crates/ensydo-kernel, `tests/record_crypto.rs`): records
 * record-crypto.ts encrypted (random nonces, so they're checked by decrypting them here and
 * there), with what each decrypts to: the JSON, or the DecryptionError's message.
 * After changing record-crypto.ts: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-record`.
 */
const file = `${cwd()}/../../crates/ensydo-kernel/fixtures/records.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const KEY = Uint8Array.from({ length: 32 }, (_, i) => (i * 13 + 5) & 0xff);
const ADDRESS: RecordAddress = { spaceId: 'space-1', id: 'rec-1', keyId: 'space-1:2' };
const ADDRESSES: RecordAddress[] = [
  ADDRESS,
  { spaceId: '', id: '', keyId: 'master' },
  { spaceId: 'späce😀', id: 'a\u0000b', keyId: 'master' },
];

/** Text that doesn't compress much: the large-record cases. */
function noise(n: number) {
  let x = 7;
  return Array.from({ length: n }, () => {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    return String.fromCharCode(32 + (x % 90));
  }).join('');
}

const VALUES: unknown[] = [
  { type: 'item', schema: 4, t: '0lzk2a8w0000-000-dev1', fields: { title: 'Buy milk' } },
  { b: 1, a: [1e21, 0.1, -0, 5e-324, 'é😀 ', null, true], __proto__x: {} },
  'just a string',
  [],
  { big: noise(20_000) },
];

const sealed = (bytes: Uint8Array, address = ADDRESS) => encryptBytes(address, KEY, bytes);
const packed = (bytes: Uint8Array) =>
  deflateSync(bytes, { level: 6, dictionary: RECORD_DICTIONARY });

async function cases() {
  const records: { address: RecordAddress; data: string; open?: RecordAddress }[] = [];
  for (const value of VALUES)
    records.push({
      address: ADDRESS,
      data: await toBase64(await encryptJson(ADDRESS, KEY, value)),
    });
  for (const address of ADDRESSES.slice(1))
    records.push({ address, data: await toBase64(await encryptJson(address, KEY, VALUES[0])) });
  const odd: Uint8Array[] = [
    // A BOM and invalid UTF-8: TextDecoder drops the one and replaces the other.
    packed(concat(new Uint8Array([0xef, 0xbb, 0xbf]), utf8('{"a":1}'))),
    packed(concat(utf8('["'), new Uint8Array([0xff, 0xc3]), utf8('"]'))),
    // Not JSON; not deflate; a bomb; nothing at all.
    packed(utf8('{"a":')),
    utf8('plain'),
    packed(new Uint8Array(MAX_PAYLOAD_BYTES + 10).fill(32)),
    packed(new Uint8Array(0)),
    // Exactly the largest record, and one byte more.
    packed(utf8(`"${'x'.repeat(MAX_PAYLOAD_BYTES - 2)}"`)),
    packed(utf8(`"${'x'.repeat(MAX_PAYLOAD_BYTES - 1)}"`)),
  ];
  for (const bytes of odd)
    records.push({ address: ADDRESS, data: await toBase64(await sealed(bytes)) });
  const good = await encryptJson(ADDRESS, KEY, VALUES[0]);
  const tampered = good.slice();
  tampered[30] = tampered[30]! ^ 1;
  const format2 = good.slice();
  format2[0] = 2;
  for (const data of [tampered, format2, good.subarray(0, 24)])
    records.push({ address: ADDRESS, data: await toBase64(data) });
  // Opened at another address.
  records.push({ address: ADDRESS, data: await toBase64(good), open: ADDRESSES[1] });
  return records;
}

/** What a record decrypts to: its JSON (long ones by length, head and tail), or the error. */
async function decrypted(c: { address: RecordAddress; data: string; open?: RecordAddress }) {
  let json: string;
  try {
    json = JSON.stringify(await decryptJson(c.open ?? c.address, KEY, await fromBase64(c.data)));
  } catch (e) {
    return { error: (e as Error).message };
  }
  return json.length <= 200
    ? { json }
    : { length: json.length, head: json.slice(0, 100), tail: json.slice(-100) };
}

describe('the Rust kernel’s record fixtures', () => {
  it('records.fixture.json holds records TS decrypts to what it says', async () => {
    if (update) {
      const records = [];
      for (const c of await cases()) records.push({ ...c, ...(await decrypted(c)) });
      const aad = ADDRESSES.map((a) => ({
        address: a,
        hex: Array.from(recordAad(a), (b) => b.toString(16).padStart(2, '0')).join(''),
      }));
      writeFileSync(
        file,
        utf8(
          `${JSON.stringify({ key: await toBase64(KEY), dictionary: fromUtf8(RECORD_DICTIONARY), aad, records }, null, 2)}\n`,
        ),
      );
    }
    const saved = JSON.parse(new TextDecoder().decode(readFileSync(file)));
    expect(saved.dictionary).toBe(fromUtf8(RECORD_DICTIONARY));
    for (const c of saved.records) {
      const { address, data, open, ...want } = c;
      expect(await decrypted({ address, data, open })).toEqual(want);
    }
  });
});
