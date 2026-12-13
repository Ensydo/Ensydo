import { deflateSync, Inflate, inflateSync } from 'fflate';
import { concat, fromUtf8, utf8 } from './encoding';
import { MAX_PAYLOAD_BYTES } from './protocol';
import { RECORD_DICTIONARY } from './record-dictionary';
import { sodium } from './sodium';
import { randomBytes } from './host';

/**
 * First byte of every record ciphertext, the format the record is written in. 3: the JSON deflated with a preset dictionary (record-dictionary.ts), then encrypted;
 * the format byte is part of the AAD. Older ones (2: the JSON as it is) aren't read any more:
 * every record was written again (docs/decisions.md).
 */
export const RECORD_FORMAT_VERSION = 3;

export class DecryptionError extends Error {
  constructor(message = 'Record could not be decrypted') {
    super(message);
    this.name = 'DecryptionError';
  }
}

export interface RecordAddress {
  /** The space the record belongs to. */
  spaceId: string;
  id: string;
  /** "master", or "<space id>:<version>" for a space key. */
  keyId: string;
}

/**
 * format ‖ space_id ‖ 0 ‖ id ‖ 0 ‖ key_id, the separators keeping the parts unambiguous, the
 * format byte so a record can't be passed off as another format. Exported for the test that
 * proves it (another format's AAD doesn't open a record).
 */
export function recordAad(
  { spaceId, id, keyId }: RecordAddress,
  format = RECORD_FORMAT_VERSION,
): Uint8Array {
  const zero = new Uint8Array([0]);
  return concat(new Uint8Array([format]), utf8(spaceId), zero, utf8(id), zero, utf8(keyId));
}

/** version (1 byte) ‖ nonce (24 bytes) ‖ XChaCha20-Poly1305 ciphertext. */
export async function encryptBytes(
  address: RecordAddress,
  key: Uint8Array,
  plaintext: Uint8Array,
): Promise<Uint8Array> {
  const s = await sodium();
  const nonce = randomBytes(s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ct = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
    plaintext,
    recordAad(address),
    null,
    nonce,
    key,
  );
  return concat(new Uint8Array([RECORD_FORMAT_VERSION]), nonce, ct);
}

export async function decryptBytes(
  address: RecordAddress,
  key: Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array> {
  const s = await sodium();
  const nonceBytes = s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
  if (data.length < 1 + nonceBytes || data[0] !== RECORD_FORMAT_VERSION) {
    throw new DecryptionError('Unknown record format');
  }
  try {
    return s.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      data.subarray(1 + nonceBytes),
      recordAad(address),
      data.subarray(1, 1 + nonceBytes),
      key,
    );
  } catch {
    throw new DecryptionError();
  }
}

export async function encryptJson(
  address: RecordAddress,
  key: Uint8Array,
  value: unknown,
): Promise<Uint8Array> {
  const json = utf8(JSON.stringify(value));
  return encryptBytes(address, key, deflateSync(json, { level: 6, dictionary: RECORD_DICTIONARY }));
}

export async function decryptJson(
  address: RecordAddress,
  key: Uint8Array,
  data: Uint8Array,
): Promise<unknown> {
  const json = fromUtf8(inflateLimited(await decryptBytes(address, key, data)));
  try {
    return JSON.parse(json);
  } catch {
    // Authentic but not JSON: written by a broken or ill-meaning client. Kept pending, like
    // anything that can't be read, rather than failing every sync.
    throw new DecryptionError('Record is not JSON');
  }
}

/**
 * Deflate turns a byte into at most ~1032 (258-byte matches in 2 bits): a record this many times
 * smaller than ONE_SHOT_BYTES can't unpack to more, so it's inflated in one go.
 */
const MAX_RATIO = 1032;
const ONE_SHOT_BYTES = 8 * 1024 * 1024;
/** Compressed bytes inflated per step otherwise: at most ~4 MiB past the limit. */
const INFLATE_STEP = 4096;

/**
 * Inflates at most MAX_PAYLOAD_BYTES (what a record may hold): a small record that would
 * inflate to gigabytes (from a member with bad intent) is refused, not unpacked. The work is
 * bounded too, not only the memory (fflate's one-shot inflate decodes the
 * whole stream even into a full buffer): records that could unpack past ONE_SHOT_BYTES go
 * through the stream in steps, which stops as soon as the output passes the limit.
 */
function inflateLimited(data: Uint8Array): Uint8Array {
  const limit = MAX_PAYLOAD_BYTES + 1;
  if (data.length * MAX_RATIO <= ONE_SHOT_BYTES) {
    // fflate fills the buffer it's given: a full one means "maybe more". Tried with room for a
    // typical record, then with room for the largest.
    for (const size of [Math.min(data.length * 16 + 1024, limit), limit]) {
      let out: Uint8Array;
      try {
        out = inflateSync(data, { out: new Uint8Array(size), dictionary: RECORD_DICTIONARY });
      } catch {
        throw new DecryptionError('Record could not be unpacked');
      }
      if (out.length < size) return out;
    }
    throw new DecryptionError('Record too large');
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  const stream = new Inflate({ dictionary: RECORD_DICTIONARY }, (chunk) => {
    if (chunk.length) parts.push(chunk);
    size += chunk.length;
  });
  try {
    for (let at = 0; at < data.length && size <= MAX_PAYLOAD_BYTES; at += INFLATE_STEP) {
      const next = Math.min(at + INFLATE_STEP, data.length);
      stream.push(data.subarray(at, next), next === data.length);
    }
  } catch {
    throw new DecryptionError('Record could not be unpacked');
  }
  if (size > MAX_PAYLOAD_BYTES) throw new DecryptionError('Record too large');
  return parts.length === 1 ? parts[0]! : concat(...parts);
}
