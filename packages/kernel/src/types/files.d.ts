import { FILE_CHUNK } from '../data/files';
export { FILE_CHUNK };
/** How much bigger the ciphertext is than the file (header, and a tag per chunk). */
export declare function encryptedSize(size: number): Promise<number>;
/** Encrypts a file with a new key. Returns the ciphertext and the key (base64). */
export declare function encryptFile(data: Uint8Array): Promise<{
  key: string;
  data: Uint8Array;
}>;
/** Decrypts what encryptFile made. Throws if it was changed, cut short or the key is wrong. */
export declare function decryptFile(data: Uint8Array, key: string): Promise<Uint8Array>;
