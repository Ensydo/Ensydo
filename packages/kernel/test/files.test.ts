import { describe, expect, it } from 'vitest';
import { decryptFile, encryptedSize, encryptFile, FILE_CHUNK } from '@ensydo/kernel';

const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) % 256);

describe('file encryption', () => {
  it('round-trips files of any size, chunk edges included', async () => {
    for (const n of [0, 1, FILE_CHUNK - 1, FILE_CHUNK, FILE_CHUNK + 1, 3 * FILE_CHUNK + 5]) {
      const data = bytes(n);
      const enc = await encryptFile(data);
      expect(enc.data.length).toBe(await encryptedSize(n));
      expect(await decryptFile(enc.data, enc.key)).toEqual(data);
    }
  });

  it('refuses changed, cut-off or wrongly keyed files', async () => {
    const enc = await encryptFile(bytes(2 * FILE_CHUNK + 10));
    const changed = enc.data.slice();
    changed[100] = changed[100]! ^ 1;
    await expect(decryptFile(changed, enc.key)).rejects.toThrow();
    // Without the last chunk the final tag is missing.
    await expect(
      decryptFile(enc.data.subarray(0, 24 + 2 * (FILE_CHUNK + 17)), enc.key),
    ).rejects.toThrow('incomplete');
    const other = await encryptFile(bytes(10));
    await expect(decryptFile(enc.data, other.key)).rejects.toThrow();
  });
});
