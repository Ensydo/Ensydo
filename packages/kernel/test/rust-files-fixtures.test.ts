import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { fromBase64, fromUtf8, toBase64, utf8 } from '@ensydo/kernel';
import { decryptFile, encryptedSize, encryptFile, FILE_CHUNK } from '@ensydo/kernel';
import { sodium } from '@ensydo/kernel/sodium';

/**
 * The Rust kernel's attachment fixtures (crates/ensydo-kernel, `tests/files.rs`): libsodium's
 * crypto_secretstream_xchacha20poly1305 as files.ts uses it, written by libsodium here.
 * - `streams`: keys, headers and the messages pushed (every tag, with and without AD); Rust must
 *   push the same bytes from the same key and header, and pull them back.
 * - `files`: what encryptFile made of `bytes(size)`; Rust must make the same from the same key
 *   and header (its first 24 bytes). Large ones keep only the SHA-256 of the ciphertext.
 * - `broken`: a file changed (`flip`, `cut`, `append`, another `key`), and decryptFile's error.
 * The header is libsodium's own random draw, so they're checked here by pulling them again.
 * After changing files.ts or upgrading libsodium: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-files`,
 * then `pnpm format`.
 */
const file = `${cwd()}/../../crates/ensydo-kernel/fixtures/files.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const bytes = (n: number, seed = 7) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) % 256);
const sha256 = async (b: Uint8Array) => {
  const s = await sodium();
  return s.to_hex(s.crypto_hash_sha256(b));
};
/** Files up to this size keep their whole ciphertext. */
const WHOLE = 4096;

const KEYS = [
  Uint8Array.from({ length: 32 }, (_, i) => (i * 13 + 5) & 0xff),
  Uint8Array.from({ length: 32 }, (_, i) => 255 - i),
];
const SIZES = [0, 1, 15, 16, 17, 1000, FILE_CHUNK - 1, FILE_CHUNK, FILE_CHUNK + 1];
SIZES.push(2 * FILE_CHUNK + 10, 3 * FILE_CHUNK + 5);

type Message = { m: string; ad: string | null; tag: number; c: string };
type Stream = { key: string; header: string; messages: Message[] };
type FileCase = { size: number; key: string; header: string; data?: string; sha256?: string };
type Change =
  { flip: number } | { cut: number } | { append: number } | { key: string } | { keyBase64: string };
type Broken = { file: number; change: Change; error: string };

/** Messages of every tag, length (around a ChaCha block and Poly1305's 16 bytes) and AD. */
function messages(): { m: Uint8Array; ad: Uint8Array | null; tag: number }[] {
  const out: { m: Uint8Array; ad: Uint8Array | null; tag: number }[] = [
    { m: new Uint8Array(0), ad: null, tag: 0 },
    { m: bytes(1), ad: null, tag: 0 },
    { m: bytes(63), ad: utf8('ad'), tag: 1 },
    { m: bytes(64, 3), ad: null, tag: 2 },
    { m: bytes(65), ad: bytes(17, 9), tag: 0 },
    { m: bytes(16), ad: bytes(16), tag: 0 },
    { m: bytes(200), ad: new Uint8Array(0), tag: 3 },
    // After FINAL (which rekeys too): libsodium goes on.
    { m: bytes(33), ad: null, tag: 0 },
  ];
  for (let i = 0; i < 24; i++) out.push({ m: bytes(i * 5, i), ad: null, tag: i % 7 === 6 ? 2 : 0 });
  return out;
}

async function streams(): Promise<Stream[]> {
  const s = await sodium();
  const out: Stream[] = [];
  for (const key of KEYS) {
    const { state, header } = s.crypto_secretstream_xchacha20poly1305_init_push(key);
    const pushed: Message[] = [];
    for (const { m, ad, tag } of messages()) {
      const c = s.crypto_secretstream_xchacha20poly1305_push(state, m, ad, tag);
      pushed.push({
        m: await toBase64(m),
        ad: ad && (await toBase64(ad)),
        tag,
        c: await toBase64(c),
      });
    }
    out.push({ key: await toBase64(key), header: await toBase64(header), messages: pushed });
  }
  return out;
}

async function files(): Promise<{ files: FileCase[]; whole: Uint8Array[] }> {
  const out: FileCase[] = [];
  const whole: Uint8Array[] = [];
  for (const size of SIZES) {
    const enc = await encryptFile(bytes(size));
    whole.push(enc.data);
    out.push({
      size,
      key: enc.key,
      header: await toBase64(enc.data.subarray(0, 24)),
      ...(enc.data.length <= WHOLE
        ? { data: await toBase64(enc.data) }
        : { sha256: await sha256(enc.data) }),
    });
  }
  return { files: out, whole };
}

const at = (size: number) => SIZES.indexOf(size);
/** Changes to files and what decryptFile says to them. */
const CHANGES: { file: number; change: Change }[] = [
  { file: at(2 * FILE_CHUNK + 10), change: { flip: 100 } },
  { file: at(0), change: { flip: 24 } },
  { file: at(1000), change: { flip: 1040 } },
  // Without its last chunk (the final tag): incomplete.
  { file: at(2 * FILE_CHUNK + 10), change: { cut: 24 + 2 * (FILE_CHUNK + 17) } },
  { file: at(FILE_CHUNK + 1), change: { cut: 24 + FILE_CHUNK + 17 } },
  // Shorter than a header and one tag.
  { file: at(0), change: { cut: 40 } },
  { file: at(0), change: { cut: 0 } },
  // A few bytes after a full chunk: its plaintext overruns what decryptFile set aside for it.
  { file: at(FILE_CHUNK + 1), change: { cut: 24 + FILE_CHUNK + 17 + 5 } },
  // Bytes after the final chunk.
  { file: at(1), change: { append: 1 } },
  { file: at(FILE_CHUNK), change: { append: 40 } },
  // Another file's key, a key of the wrong length (a key that isn't base64 is encoding.ts's).
  { file: at(1000), change: { key: '' } },
  { file: at(1000), change: { keyBase64: 'AAECAwQFBgcICQoLDA0ODw==' } },
];

async function changed(data: Uint8Array, key: string, change: Change, other: string) {
  if ('flip' in change) {
    const out = data.slice();
    out[change.flip] = out[change.flip]! ^ 1;
    return { data: out, key };
  }
  if ('cut' in change) return { data: data.subarray(0, change.cut), key };
  if ('append' in change) {
    const out = new Uint8Array(data.length + change.append);
    out.set(data);
    out.fill(0xaa, data.length);
    return { data: out, key };
  }
  if ('key' in change) return { data, key: other };
  return { data, key: change.keyBase64 };
}

async function errorOf(data: Uint8Array, key: string) {
  try {
    await decryptFile(data, key);
    return 'no error';
  } catch (e) {
    return (e as Error).message;
  }
}

describe('the Rust kernel’s attachment fixtures', () => {
  it('files.fixture.json holds what libsodium pushes and files.ts makes and refuses', async () => {
    if (update) {
      const made = await files();
      const broken: Broken[] = [];
      for (const c of CHANGES) {
        const f = made.files[c.file]!;
        const other = made.files[at(1)]!.key;
        const { data, key } = await changed(made.whole[c.file]!, f.key, c.change, other);
        const change = 'key' in c.change ? { key: other } : c.change;
        broken.push({ file: c.file, change, error: await errorOf(data, key) });
      }
      const saved = { chunk: FILE_CHUNK, streams: await streams(), files: made.files, broken };
      writeFileSync(file, utf8(`${JSON.stringify(saved, null, 2)}\n`));
    }
    const s = await sodium();
    const saved = JSON.parse(fromUtf8(readFileSync(file))) as {
      chunk: number;
      streams: Stream[];
      files: FileCase[];
      broken: Broken[];
    };
    expect(saved.chunk).toBe(FILE_CHUNK);
    for (const stream of saved.streams) {
      const state = s.crypto_secretstream_xchacha20poly1305_init_pull(
        await fromBase64(stream.header),
        await fromBase64(stream.key),
      );
      for (const m of stream.messages) {
        const ad = m.ad === null ? null : await fromBase64(m.ad);
        const res = s.crypto_secretstream_xchacha20poly1305_pull(state, await fromBase64(m.c), ad);
        expect(res && { m: await toBase64(res.message), tag: res.tag }).toEqual({
          m: m.m,
          tag: m.tag,
        });
      }
    }
    for (const f of saved.files) {
      if (!f.data) continue;
      const data = await fromBase64(f.data);
      expect(data.length).toBe(await encryptedSize(f.size));
      expect(await toBase64(data.subarray(0, 24))).toBe(f.header);
      expect(await decryptFile(data, f.key)).toEqual(bytes(f.size));
    }
    // The changes to small files, decrypted here again.
    for (const b of saved.broken) {
      const f = saved.files[b.file]!;
      if (!f.data) continue;
      const other = 'key' in b.change ? b.change.key : f.key;
      const { data, key } = await changed(await fromBase64(f.data), f.key, b.change, other);
      expect(await errorOf(data, key)).toBe(b.error);
    }
  });
});
