import { fromBase64, toBase64 } from './encoding';
import { randomBytes } from './host';
import { sodium } from './sodium';

/**
 * Attachments: a random key per file, crypto_secretstream in 64 KiB chunks, the last one marked
 * final so a cut-off file doesn't decrypt. The key stays in the item's attachment entry.
 */
export const FILE_CHUNK = 64 * 1024;

/** How much bigger the ciphertext is than the file (header, and a tag per chunk). */
export async function encryptedSize(size: number): Promise<number> {
  const s = await sodium();
  const chunks = Math.max(1, Math.ceil(size / FILE_CHUNK));
  return (
    s.crypto_secretstream_xchacha20poly1305_HEADERBYTES +
    size +
    chunks * s.crypto_secretstream_xchacha20poly1305_ABYTES
  );
}

/** Encrypts a file with a new key. Returns the ciphertext and the key (base64). */
export async function encryptFile(data: Uint8Array): Promise<{ key: string; data: Uint8Array }> {
  const s = await sodium();
  const key = randomBytes(s.crypto_secretstream_xchacha20poly1305_KEYBYTES);
  const { state, header } = s.crypto_secretstream_xchacha20poly1305_init_push(key);
  const out = new Uint8Array(await encryptedSize(data.length));
  out.set(header);
  let at = header.length;
  let offset = 0;
  do {
    const chunk = data.subarray(offset, offset + FILE_CHUNK);
    offset += chunk.length;
    const tag =
      offset >= data.length
        ? s.crypto_secretstream_xchacha20poly1305_TAG_FINAL
        : s.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE;
    const c = s.crypto_secretstream_xchacha20poly1305_push(state, chunk, null, tag);
    out.set(c, at);
    at += c.length;
  } while (offset < data.length);
  return { key: await toBase64(key), data: out };
}

/** Decrypts what encryptFile made. Throws if it was changed, cut short or the key is wrong. */
export async function decryptFile(data: Uint8Array, key: string): Promise<Uint8Array> {
  const s = await sodium();
  const H = s.crypto_secretstream_xchacha20poly1305_HEADERBYTES;
  const A = s.crypto_secretstream_xchacha20poly1305_ABYTES;
  if (data.length < H + A) throw new Error('Not an encrypted file');
  const state = s.crypto_secretstream_xchacha20poly1305_init_pull(
    data.subarray(0, H),
    await fromBase64(key),
  );
  const out = new Uint8Array(data.length - H - A * Math.ceil((data.length - H) / (FILE_CHUNK + A)));
  let at = 0;
  let offset = H;
  let final = false;
  while (offset < data.length) {
    if (final) throw new Error('Data after the end of the file');
    const chunk = data.subarray(offset, offset + FILE_CHUNK + A);
    offset += chunk.length;
    const res = s.crypto_secretstream_xchacha20poly1305_pull(state, chunk, null);
    if (!res) throw new Error('The file could not be decrypted');
    out.set(res.message, at);
    at += res.message.length;
    final = res.tag === s.crypto_secretstream_xchacha20poly1305_TAG_FINAL;
  }
  if (!final) throw new Error('The file is incomplete');
  return out.subarray(0, at);
}
