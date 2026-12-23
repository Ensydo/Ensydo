import { describe, expect, it } from 'vitest';
import { newId } from '@ensydo/kernel';
import { generateKey } from '@ensydo/kernel';
import { deflateSync } from 'fflate';
import { MAX_CIPHERTEXT_BYTES, MAX_PAYLOAD_BYTES } from '@ensydo/kernel';
import {
  recordAad,
  decryptJson,
  DecryptionError,
  encryptBytes,
  encryptJson,
  RECORD_FORMAT_VERSION,
} from '@ensydo/kernel';
import type { RecordAddress } from '../src/types/record-crypto';
import { RECORD_DICTIONARY } from '../../test-support/src/record-dictionary';
import { sodium } from '@ensydo/kernel/sodium';

async function setup() {
  const key = await generateKey();
  const address: RecordAddress = { spaceId: await newId(), id: await newId(), keyId: 'master' };
  const payload = { type: 'item', fields: { title: { v: 'Buy milk', t: 'x' } } };
  return { key, address, payload, data: await encryptJson(address, key, payload) };
}

describe('record encryption', () => {
  it('round-trips', async () => {
    const { key, address, payload, data } = await setup();
    expect(data[0]).toBe(3);
    expect(await decryptJson(address, key, data)).toEqual(payload);
  });

  it('uses a fresh nonce each time', async () => {
    const { key, address, payload, data } = await setup();
    expect(await encryptJson(address, key, payload)).not.toEqual(data);
  });

  it('fails on tampered ciphertext', async () => {
    const { key, address, data } = await setup();
    for (const i of [1, 30, data.length - 1]) {
      const tampered = data.slice();
      tampered[i]! ^= 0x01;
      await expect(decryptJson(address, key, tampered)).rejects.toBeInstanceOf(DecryptionError);
    }
  });

  it('fails on an unknown format version', async () => {
    const { key, address, data } = await setup();
    const tampered = data.slice();
    tampered[0] = 1;
    await expect(decryptJson(address, key, tampered)).rejects.toBeInstanceOf(DecryptionError);
  });

  it('fails with the wrong key', async () => {
    const { address, data } = await setup();
    await expect(decryptJson(address, await generateKey(), data)).rejects.toBeInstanceOf(
      DecryptionError,
    );
  });

  it.each(['spaceId', 'id', 'keyId'] as const)('fails when %s is swapped (AAD)', async (part) => {
    const { key, address, data } = await setup();
    const swapped = { ...address, [part]: await newId() };
    await expect(decryptJson(swapped, key, data)).rejects.toBeInstanceOf(DecryptionError);
  });

  it("can't be passed off as another format: the format byte is authenticated", async () => {
    // decryptBytes refuses any first byte but 3 before the AEAD, so relabelling the byte proves
    // nothing. Once a format 4 is read too, what keeps a format-3 record from opening as one is
    // the AAD: open it with each format's AAD directly.
    const { key, address, data } = await setup();
    const s = await sodium();
    const n = s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
    const open = (format: number) =>
      s.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        data.subarray(1 + n),
        recordAad(address, format),
        data.subarray(1, 1 + n),
        key,
      );
    expect(open(RECORD_FORMAT_VERSION)).toBeInstanceOf(Uint8Array);
    for (const other of [2, 4, 0]) expect(() => open(other)).toThrow();
  });

  it('compresses: a typical task is much smaller than its JSON', async () => {
    const { key, address } = await setup();
    const task = {
      type: 'item',
      schema: 4,
      t: '0mvdqhc5l005i7l8zyamxx',
      fields: {
        title: 'Call the dentist about the invoice',
        order: 'a0V',
        start: { date: '2026-10-20', time: null },
      },
    };
    const json = JSON.stringify(task).length;
    const sealed = (await encryptJson(address, key, task)).length;
    // Format byte, nonce and tag are 41 bytes.
    expect(sealed - 41).toBeLessThan(json / 2);
  });

  it("refuses a record that would unpack past what a record may hold (a 'zip bomb')", async () => {
    const { key, address } = await setup();
    const bomb = deflateSync(new Uint8Array(MAX_PAYLOAD_BYTES + 10).fill(32), {
      dictionary: RECORD_DICTIONARY,
    });
    const data = await encryptBytes(address, key, bomb);
    expect(data.length).toBeLessThan(10_000);
    await expect(decryptJson(address, key, data)).rejects.toBeInstanceOf(DecryptionError);
    // Just under the limit is fine (JSON, unpacked in the second try).
    const big = { s: 'x'.repeat(MAX_PAYLOAD_BYTES - 20) };
    const ok = await encryptJson(address, key, big);
    expect(await decryptJson(address, key, ok)).toEqual(big);
  });

  it('gives up on a big bomb after about as much work as an honest record', async () => {
    const { key, address } = await setup();
    // ~256 MiB of zeros in ~256 KiB: within what a record may hold on the server.
    const packed = zeroBomb(Math.floor((256 << 20) / 258));
    const bomb = await encryptBytes(address, key, packed);
    expect(bomb.length).toBeLessThan(MAX_CIPHERTEXT_BYTES);
    // An honest record as large as a record may be, that doesn't pack well either.
    // Base64 characters from xorshift32 (sodium's randombytes_buf and to_base64 took ~2 s for
    // these): deflate can't pack them below 6 bits a character either.
    const b64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let x = 2463534242;
    const chars = Array.from({ length: MAX_PAYLOAD_BYTES - 100 }, () => {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      return b64[x & 63];
    });
    const big = { s: chars.join('') };
    const honest = await encryptJson(address, key, big);
    const { performance } = globalThis as unknown as { performance: { now(): number } };
    const time = async (f: () => Promise<unknown>) => {
      const runs: number[] = [];
      for (let i = 0; i < 3; i++) {
        const t = performance.now();
        await f().catch(() => {});
        runs.push(performance.now() - t);
      }
      return runs.sort((a, b) => a - b)[1]!;
    };
    const honestMs = await time(() => decryptJson(address, key, honest));
    const bombMs = await time(() => decryptJson(address, key, bomb));
    await expect(decryptJson(address, key, bomb)).rejects.toThrow('Record too large');
    expect(await decryptJson(address, key, honest)).toEqual(big);
    // Unpacked whole it takes ~100× as long (~0.5 s a pass, two passes).
    expect(bombMs).toBeLessThan(10 * honestMs);
  });

  it('authentic but not JSON is a DecryptionError, not a crash', async () => {
    const { key, address } = await setup();
    const data = await encryptBytes(
      address,
      key,
      deflateSync(new TextEncoder().encode('not json'), { dictionary: RECORD_DICTIONARY }),
    );
    await expect(decryptJson(address, key, data)).rejects.toBeInstanceOf(DecryptionError);
  });
});

/**
 * A raw deflate stream of 1 + 258·matches zero bytes, written by hand: deflating 256 MiB took
 * ~2.5 s of CPU, and 42 s on a busy runner, past the test's timeout (ubNAW92x). One dynamic
 * Huffman block: literal 0, then `matches` × (length 258, distance 1) at 2 bits each (both
 * codes are a single 0 bit, so that part is zero bytes), then the end of the block.
 */
function zeroBomb(matches: number): Uint8Array {
  const out = new Uint8Array(64 + Math.ceil((2 * matches) / 8));
  let bit = 0;
  /** A number, least significant bit first (header fields, extra bits). */
  const put = (value: number, n: number) => {
    for (let i = 0; i < n; i++, bit++) if ((value >> i) & 1) out[bit >> 3]! |= 1 << (bit & 7);
  };
  /** A Huffman code, most significant bit first. */
  const code = (value: number, n: number) => {
    for (let i = n - 1; i >= 0; i--, bit++) if ((value >> i) & 1) out[bit >> 3]! |= 1 << (bit & 7);
  };
  put(1, 1); // the last block
  put(2, 2); // dynamic Huffman codes
  put(286 - 257, 5); // literal/length codes 0-285
  put(1 - 1, 5); // one distance code
  put(18 - 4, 4); // code length codes, in their order up to 1
  // The code length code: 18 (a run of zeros) '0', 1 '10', 2 '11'.
  const lengths: Record<number, number> = { 18: 1, 1: 2, 2: 2 };
  for (const s of [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1])
    put(lengths[s] ?? 0, 3);
  const one = () => code(2, 2);
  const two = () => code(3, 2);
  const zeros = (n: number) => {
    code(0, 1);
    put(n - 11, 7);
  };
  // Literal 0 and end of block 2 bits, length 258 (285) 1 bit; distance 1 (0) 1 bit.
  two();
  zeros(138);
  zeros(117);
  two();
  zeros(28);
  one();
  one();
  code(2, 2); // literal 0
  bit += 2 * matches; // length 258, distance 1: '0' '0'
  code(3, 2); // end of block
  return out.subarray(0, (bit + 7) >> 3);
}
