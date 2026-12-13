import { sodium, sodiumLoaded, type Sodium } from './sodium';
import { formatUuid } from './uuid';
import { randomBytes } from './host';

export { formatUuid, randomUuid } from './uuid';

/** Random UUIDv4 (not crypto.randomUUID, which needs HTTPS; not v7, which shows creation times). */
export async function newId(): Promise<string> {
  return uuidWith(await sodium());
}

/**
 * `newId` now, for an ID wanted in the same frame (an edit shown before it's stored): null while
 * libsodium isn't loaded yet (it is once there's an engine).
 */
export function newIdNow(): string | null {
  const s = sodiumLoaded();
  return s ? uuidWith(s) : null;
}

function uuidWith(s: Sodium): string {
  const b = randomBytes(16);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  return formatUuid(s.to_hex(b));
}

/** Length of a device ID: 10 base-36 digits, about 52 random bits. */
export const DEVICE_ID_LENGTH = 10;

/**
 * Random device ID used in HLC timestamps. It only breaks ties between timestamps of the same
 * millisecond and counter, but must not repeat among the devices of everyone sharing a list.
 */
export async function newDeviceId(): Promise<string> {
  const s = await sodium();
  const n = BigInt(`0x${s.to_hex(randomBytes(8))}`) % 36n ** BigInt(DEVICE_ID_LENGTH);
  return n.toString(36).padStart(DEVICE_ID_LENGTH, '0');
}

/**
 * A secret for the Android app's login and the hash it sends first (base64url, like PKCE's
 * S256): the server hands the session only to whoever shows the secret later.
 */
export async function appLoginSecret(): Promise<{ verifier: string; challenge: string }> {
  const s = await sodium();
  const b64 = (b: Uint8Array) => s.to_base64(b, s.base64_variants.URLSAFE_NO_PADDING);
  const verifier = b64(randomBytes(32));
  return { verifier, challenge: b64(s.crypto_hash_sha256(verifier)) };
}

const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A UUID in Base62, always 22 characters (how IDs show in URLs and the CLI); other input stays. */
export function shortId(id: string): string {
  if (!UUID.test(id)) return id;
  let n = BigInt(`0x${id.replace(/-/g, '')}`);
  let s = '';
  for (let i = 0; i < 22; i++) {
    s = B62[Number(n % 62n)]! + s;
    n /= 62n;
  }
  return s;
}

/** The UUID a Base62 ID stands for, or null if it isn't one. */
export function fromShortId(s: string): string | null {
  if (!/^[0-9A-Za-z]{22}$/.test(s)) return null;
  let n = 0n;
  for (const c of s) n = n * 62n + BigInt(B62.indexOf(c));
  if (n >= 1n << 128n) return null;
  const hex = n.toString(16).padStart(32, '0');
  return formatUuid(hex);
}
