import { DecryptionError, RECORD_FORMAT_VERSION } from '../data/record-crypto';
export { DecryptionError, RECORD_FORMAT_VERSION };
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
export declare function recordAad(
  { spaceId, id, keyId }: RecordAddress,
  format?: number,
): Uint8Array;
/** version (1 byte) ‖ nonce (24 bytes) ‖ XChaCha20-Poly1305 ciphertext. */
export declare function encryptBytes(
  address: RecordAddress,
  key: Uint8Array,
  plaintext: Uint8Array,
): Promise<Uint8Array>;
export declare function decryptBytes(
  address: RecordAddress,
  key: Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array>;
export declare function encryptJson(
  address: RecordAddress,
  key: Uint8Array,
  value: unknown,
): Promise<Uint8Array>;
export declare function decryptJson(
  address: RecordAddress,
  key: Uint8Array,
  data: Uint8Array,
): Promise<unknown>;
