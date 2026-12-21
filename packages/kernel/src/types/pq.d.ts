import type { Sodium } from './sodium';
declare let errors: {
  WrongSenderError: new () => Error;
  WrongDeviceLinkError: new () => Error;
};
/** Called by keys.ts once, before any of the below. */
export declare function init(s: Sodium, e: typeof errors): void;
/** X-Wing's sizes (draft-connolly-cfrg-xwing-kem): public key, ciphertext, seed (= secret key). */
export declare const KEM_PUBLIC_KEY_BYTES = 1216;
export declare const KEM_CIPHERTEXT_BYTES = 1120;
export declare const KEM_SEED_BYTES = 32;
/**
 * The user's post-quantum sharing key pair (X-Wing, pq.ts), derived from the master key next to
 * deriveIdentity's: `seed = crypto_kdf(MK, 4, "ensyiden")`. Apart from deriveIdentity so that
 * unlocking doesn't load the KEM: only sealing, opening and registering it do (oy3ABmLw).
 */
export declare function deriveKemIdentity(masterKey: Uint8Array): Promise<{
  kemPublicKey: string;
  kemSecretKey: Uint8Array;
}>;
/**
 * Adding a device from an unlocked one (device link v2, oy3ABmLw): the new device makes a one-time
 * X-Wing key pair (pq.ts), posts the public key with its link and shows only the key's hash
 * (deviceLinkKeyHash) in a QR code, with the link's ID. The unlocked device fetches the key, checks
 * it against the hash and seals the master key to it. A server that swaps the key fails the hash
 * check, and a recorded exchange stays closed to someone who later breaks X25519.
 */
export declare function newDeviceLinkKey(): Promise<{
  publicKey: string;
  secretKey: Uint8Array;
}>;
/** What the QR code carries of a device link key: BLAKE2b-256 of it, base64url (43 characters). */
export declare function deviceLinkKeyHash(publicKey: string): Promise<string>;
/**
 * A secret for the QR code (base64url, 22 characters): the code carries it in its fragment, so the
 * server never has it, and the master key is sealed under it too. Without it the server, which
 * has the new device's public key, could seal a master key of its own to it.
 */
export declare function deviceLinkSecret(): Promise<string>;
/**
 * The master key for the device whose link key is `publicKey` (base64url, from the server), base64:
 * X-Wing ciphertext ‖ nonce ‖ XChaCha20-Poly1305(master key). With `keyHash` (from the QR code) the
 * key must match it, else WrongDeviceLinkError; with `secret` (the QR code's, deviceLinkSecret)
 * only a device that has it opens it.
 */
export declare function sealForDevice(
  masterKey: Uint8Array,
  linkId: string,
  publicKey: string,
  keyHash?: string,
  secret?: string,
): Promise<string>;
/**
 * Opens sealForDevice's output; throws WrongDeviceLinkError if it isn't for this link, key and
 * secret (sealed with the same one, or both without).
 */
export declare function openFromDevice(
  sealed: string,
  linkId: string,
  key: {
    publicKey: string;
    secretKey: Uint8Array;
  },
  secret?: string,
): Promise<Uint8Array>;
/**
 * Encrypts for another user (share box v2, docs/crypto.md): base64 of
 * `0x02 ‖ X-Wing ciphertext ‖ nonce ‖ XChaCha20-Poly1305(JSON)`, under shareKey.
 */
export declare function sealForUser(
  message: unknown,
  recipient: {
    publicKey: string;
    kemPublicKey?: string | null;
  },
  senderSecretKey: Uint8Array,
): Promise<string>;
/** Opens sealForUser's output; throws WrongSenderError if it wasn't from that key (or isn't v2). */
export declare function openFromUser(
  sealed: string,
  senderPublicKey: string,
  recipient: {
    publicKey: string;
    secretKey: Uint8Array;
    kemPublicKey: string;
    kemSecretKey: Uint8Array;
  },
): Promise<unknown>;
export {};
