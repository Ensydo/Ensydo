/**
 * The post-quantum parts of sharing (oy3ABmLw, docs/crypto.md): the user's X-Wing key pair
 * (ML-KEM-768 + X25519, `@noble/post-quantum`), share box v2 (list and profile keys to another
 * user) and device link v2 (the master key to a new device). Nothing sealed here opens for
 * someone who records it now and breaks X25519 later (harvest now, decrypt later).
 *
 * keys.ts imports this module on first use (its wrappers), as libsodium is (sodium.ts): it and
 * the KEM are never on the app's start path. It imports nothing the start loads (keys.ts hands
 * it libsodium and its error classes, `init`): a module shared with the start would make the
 * bundler split the start's chunks, and the start bigger.
 */
import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';
import type { Sodium } from './sodium';
import { randomBytes } from './host';

let lib: Sodium;
let errors: { WrongSenderError: new () => Error; WrongDeviceLinkError: new () => Error };

/** Called by keys.ts once, before any of the below. */
export function init(s: Sodium, e: typeof errors) {
  lib = s;
  errors = e;
}

const KEY_BYTES = 32;
const sodium = async () => lib;
const utf8 = (text: string) => new TextEncoder().encode(text);
const toBase64 = async (b: Uint8Array) => lib.to_base64(b, lib.base64_variants.ORIGINAL);
const fromBase64 = async (b: string) => lib.from_base64(b, lib.base64_variants.ORIGINAL);
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** X-Wing's sizes (draft-connolly-cfrg-xwing-kem): public key, ciphertext, seed (= secret key). */
export const KEM_PUBLIC_KEY_BYTES = 1216;
export const KEM_CIPHERTEXT_BYTES = 1120;
export const KEM_SEED_BYTES = 32;

const xwing = async () => ml_kem768_x25519;

/**
 * The user's post-quantum sharing key pair (X-Wing, pq.ts), derived from the master key next to
 * deriveIdentity's: `seed = crypto_kdf(MK, 4, "ensyiden")`. Apart from deriveIdentity so that
 * unlocking doesn't load the KEM: only sealing, opening and registering it do (oy3ABmLw).
 */
export async function deriveKemIdentity(
  masterKey: Uint8Array,
): Promise<{ kemPublicKey: string; kemSecretKey: Uint8Array }> {
  const [s, kem] = await Promise.all([sodium(), xwing()]);
  const seed = s.crypto_kdf_derive_from_key(KEM_SEED_BYTES, 4, 'ensyiden', masterKey);
  const kp = kem.keygen(seed);
  return { kemPublicKey: await toBase64(kp.publicKey), kemSecretKey: kp.secretKey };
}

/**
 * Adding a device from an unlocked one (device link v2, oy3ABmLw): the new device makes a one-time
 * X-Wing key pair (pq.ts), posts the public key with its link and shows only the key's hash
 * (deviceLinkKeyHash) in a QR code, with the link's ID. The unlocked device fetches the key, checks
 * it against the hash and seals the master key to it. A server that swaps the key fails the hash
 * check, and a recorded exchange stays closed to someone who later breaks X25519.
 */
export async function newDeviceLinkKey(): Promise<{ publicKey: string; secretKey: Uint8Array }> {
  const [s, kem] = await Promise.all([sodium(), xwing()]);
  const kp = kem.keygen(randomBytes(KEM_SEED_BYTES));
  return { publicKey: s.to_base64(kp.publicKey), secretKey: kp.secretKey };
}

/** What the QR code carries of a device link key: BLAKE2b-256 of it, base64url (43 characters). */
export async function deviceLinkKeyHash(publicKey: string): Promise<string> {
  const s = await sodium();
  let pk: Uint8Array;
  try {
    pk = s.from_base64(publicKey);
  } catch {
    throw new errors.WrongDeviceLinkError();
  }
  return s.to_base64(
    s.crypto_generichash(32, concat(utf8('ensydo device link key v2\0'), pk), null),
  );
}

/** v3: with the QR code's secret (deviceLinkSecret); v2: without (the app's browser sign-in). */
const deviceLinkLabel = (secret: Uint8Array | null) =>
  secret ? 'ensydo device link v3' : 'ensydo device link v2';

/** Bytes of the secret a device link's QR code carries next to the key's hash. */
const DEVICE_LINK_SECRET_BYTES = 16;

/**
 * A secret for the QR code (base64url, 22 characters): the code carries it in its fragment, so the
 * server never has it, and the master key is sealed under it too. Without it the server, which
 * has the new device's public key, could seal a master key of its own to it.
 */
export async function deviceLinkSecret(): Promise<string> {
  const s = await sodium();
  return s.to_base64(randomBytes(DEVICE_LINK_SECRET_BYTES));
}

function linkSecretBytes(s: Sodium, secret: string | undefined): Uint8Array | null {
  if (secret === undefined) return null;
  let bytes: Uint8Array;
  try {
    bytes = s.from_base64(secret);
  } catch {
    throw new errors.WrongDeviceLinkError();
  }
  if (bytes.length !== DEVICE_LINK_SECRET_BYTES) throw new errors.WrongDeviceLinkError();
  return bytes;
}

/**
 * The key the master key is sealed under: the KEM's secret, bound to the link and the exchange,
 * and the QR code's secret when there is one.
 */
const deviceLinkKey = (
  s: Sodium,
  linkId: string,
  shared: Uint8Array,
  cipherText: Uint8Array,
  publicKey: Uint8Array,
  secret: Uint8Array | null,
) =>
  s.crypto_generichash(
    KEY_BYTES,
    concat(
      utf8(`${deviceLinkLabel(secret)}\0${linkId}\0`),
      shared,
      cipherText,
      publicKey,
      secret ?? new Uint8Array(),
    ),
    null,
  );

/**
 * The master key for the device whose link key is `publicKey` (base64url, from the server), base64:
 * X-Wing ciphertext ‖ nonce ‖ XChaCha20-Poly1305(master key). With `keyHash` (from the QR code) the
 * key must match it, else WrongDeviceLinkError; with `secret` (the QR code's, deviceLinkSecret)
 * only a device that has it opens it.
 */
export async function sealForDevice(
  masterKey: Uint8Array,
  linkId: string,
  publicKey: string,
  keyHash?: string,
  secret?: string,
): Promise<string> {
  const [s, kem] = await Promise.all([sodium(), xwing()]);
  let pk: Uint8Array;
  try {
    pk = s.from_base64(publicKey);
  } catch {
    throw new errors.WrongDeviceLinkError();
  }
  if (pk.length !== KEM_PUBLIC_KEY_BYTES) throw new errors.WrongDeviceLinkError();
  if (keyHash !== undefined && (await deviceLinkKeyHash(publicKey)) !== keyHash)
    throw new errors.WrongDeviceLinkError();
  const linkSecret = linkSecretBytes(s, secret);
  const { cipherText, sharedSecret } = kem.encapsulate(pk);
  const key = deviceLinkKey(s, linkId, sharedSecret, cipherText, pk, linkSecret);
  try {
    const nonce = randomBytes(s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    const aad = utf8(`${deviceLinkLabel(linkSecret)}\0${linkId}`);
    const box = s.crypto_aead_xchacha20poly1305_ietf_encrypt(masterKey, aad, null, nonce, key);
    return await toBase64(concat(cipherText, nonce, box));
  } finally {
    s.memzero(key);
    s.memzero(sharedSecret);
  }
}

/**
 * Opens sealForDevice's output; throws WrongDeviceLinkError if it isn't for this link, key and
 * secret (sealed with the same one, or both without).
 */
export async function openFromDevice(
  sealed: string,
  linkId: string,
  key: { publicKey: string; secretKey: Uint8Array },
  secret?: string,
): Promise<Uint8Array> {
  const [s, kem] = await Promise.all([sodium(), xwing()]);
  const n = s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
  let shared: Uint8Array | undefined;
  let boxKey: Uint8Array | undefined;
  try {
    const bytes = await fromBase64(sealed);
    if (bytes.length !== KEM_CIPHERTEXT_BYTES + n + KEY_BYTES + 16)
      throw new errors.WrongDeviceLinkError();
    const linkSecret = linkSecretBytes(s, secret);
    const cipherText = bytes.slice(0, KEM_CIPHERTEXT_BYTES);
    shared = kem.decapsulate(cipherText, key.secretKey);
    boxKey = deviceLinkKey(s, linkId, shared, cipherText, s.from_base64(key.publicKey), linkSecret);
    return s.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      bytes.slice(KEM_CIPHERTEXT_BYTES + n),
      utf8(`${deviceLinkLabel(linkSecret)}\0${linkId}`),
      bytes.slice(KEM_CIPHERTEXT_BYTES, KEM_CIPHERTEXT_BYTES + n),
      boxKey,
    );
  } catch {
    throw new errors.WrongDeviceLinkError();
  } finally {
    if (shared) s.memzero(shared);
    if (boxKey) s.memzero(boxKey);
  }
}

/** Share box v2's first byte (v1, a bare crypto_box, is gone: oy3ABmLw). */
const SHARE_V2 = 2;

/**
 * Share box v2's key: X-Wing's secret and the X25519 static-static one (crypto_box_beforenm, so
 * only the sender's key makes it, as v1's crypto_box did), bound to the ciphertext and all three
 * public keys. Someone who breaks X25519 still lacks the ML-KEM part; a server that swaps the KEM
 * key still lacks the static part.
 */
function shareKey(
  s: Awaited<ReturnType<typeof sodium>>,
  kemShared: Uint8Array,
  staticShared: Uint8Array,
  cipherText: Uint8Array,
  senderPk: Uint8Array,
  recipientPk: Uint8Array,
  recipientKemPk: Uint8Array,
) {
  return s.crypto_generichash(
    KEY_BYTES,
    concat(
      utf8('ensydo share v2\0'),
      kemShared,
      staticShared,
      cipherText,
      senderPk,
      recipientPk,
      recipientKemPk,
    ),
    null,
  );
}

/**
 * Encrypts for another user (share box v2, docs/crypto.md): base64 of
 * `0x02 ‖ X-Wing ciphertext ‖ nonce ‖ XChaCha20-Poly1305(JSON)`, under shareKey.
 */
export async function sealForUser(
  message: unknown,
  recipient: { publicKey: string; kemPublicKey?: string | null },
  senderSecretKey: Uint8Array,
): Promise<string> {
  const [s, kem] = await Promise.all([sodium(), xwing()]);
  if (!recipient.kemPublicKey) throw new Error('No KEM public key to seal to');
  const recipientPk = await fromBase64(recipient.publicKey);
  const recipientKemPk = await fromBase64(recipient.kemPublicKey);
  if (recipientKemPk.length !== KEM_PUBLIC_KEY_BYTES) throw new Error('Not a KEM public key');
  const { cipherText, sharedSecret } = kem.encapsulate(recipientKemPk);
  const staticShared = s.crypto_box_beforenm(recipientPk, senderSecretKey);
  const key = shareKey(
    s,
    sharedSecret,
    staticShared,
    cipherText,
    s.crypto_scalarmult_base(senderSecretKey),
    recipientPk,
    recipientKemPk,
  );
  try {
    const header = Uint8Array.of(SHARE_V2);
    const nonce = randomBytes(s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    const box = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
      utf8(JSON.stringify(message)),
      header,
      null,
      nonce,
      key,
    );
    return await toBase64(concat(header, cipherText, nonce, box));
  } finally {
    s.memzero(key);
    s.memzero(staticShared);
    s.memzero(sharedSecret);
  }
}

/** Opens sealForUser's output; throws WrongSenderError if it wasn't from that key (or isn't v2). */
export async function openFromUser(
  sealed: string,
  senderPublicKey: string,
  recipient: {
    publicKey: string;
    secretKey: Uint8Array;
    kemPublicKey: string;
    kemSecretKey: Uint8Array;
  },
): Promise<unknown> {
  const [s, kem] = await Promise.all([sodium(), xwing()]);
  const n = s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
  let kemShared: Uint8Array | undefined;
  let staticShared: Uint8Array | undefined;
  let key: Uint8Array | undefined;
  try {
    // Inside: a server can hand out anything as `sealed` (tD53bfvE).
    const bytes = await fromBase64(sealed);
    if (bytes[0] !== SHARE_V2 || bytes.length < 1 + KEM_CIPHERTEXT_BYTES + n + 16)
      throw new errors.WrongSenderError();
    const cipherText = bytes.slice(1, 1 + KEM_CIPHERTEXT_BYTES);
    const senderPk = await fromBase64(senderPublicKey);
    kemShared = kem.decapsulate(cipherText, recipient.kemSecretKey);
    staticShared = s.crypto_box_beforenm(senderPk, recipient.secretKey);
    key = shareKey(
      s,
      kemShared,
      staticShared,
      cipherText,
      senderPk,
      await fromBase64(recipient.publicKey),
      await fromBase64(recipient.kemPublicKey),
    );
    const plain = s.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      bytes.slice(1 + KEM_CIPHERTEXT_BYTES + n),
      bytes.slice(0, 1),
      bytes.slice(1 + KEM_CIPHERTEXT_BYTES, 1 + KEM_CIPHERTEXT_BYTES + n),
      key,
    );
    return JSON.parse(new TextDecoder().decode(plain)) as unknown;
  } catch {
    throw new errors.WrongSenderError();
  } finally {
    for (const k of [kemShared, staticShared, key]) if (k) s.memzero(k);
  }
}
