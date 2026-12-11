import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KDF, kdfFallbacks, LOGIN_KDF, unwrapMasterKey } from './keys';
import { KdfParamsSchema, type KeyBlob } from './protocol';

const GiB = 1024 * 1024 * 1024;

describe('KdfParamsSchema', () => {
  it('takes what this build wraps with: the default, its fallbacks and the login', () => {
    for (const kdf of [DEFAULT_KDF, ...kdfFallbacks(), LOGIN_KDF])
      expect(v.is(KdfParamsSchema, kdf), JSON.stringify(kdf)).toBe(true);
    expect(kdfFallbacks().map((k) => [k.opslimit, k.memlimit / 1024 / 1024])).toEqual([
      [3, 256],
      [6, 128],
      [12, 64],
    ]);
    expect(v.is(KdfParamsSchema, { alg: 'argon2id13', opslimit: 64, memlimit: GiB })).toBe(true);
  });

  it('refuses parameters that would hang or exhaust a device that unlocks with them', () => {
    for (const kdf of [
      { alg: 'argon2id13', opslimit: 3, memlimit: GiB + 1024 },
      { alg: 'argon2id13', opslimit: 3, memlimit: 4 * GiB },
      { alg: 'argon2id13', opslimit: 65, memlimit: 64 * 1024 * 1024 },
      { alg: 'argon2id13', opslimit: 1_000_000, memlimit: 8192 },
    ])
      expect(v.is(KdfParamsSchema, kdf), JSON.stringify(kdf)).toBe(false);
  });

  it('a key blob with such parameters is refused before Argon2 runs', async () => {
    const blob = {
      v: 2,
      passphrase: {
        kdf: { alg: 'argon2id13', opslimit: 3, memlimit: 4 * GiB },
        salt: 'c2FsdHNhbHRzYWx0c2FsdA==',
        nonce: 'bm9uY2U=',
        ciphertext: 'Y2lwaGVydGV4dA==',
      },
      recovery: { nonce: 'bm9uY2U=', ciphertext: 'cmVj' },
    } as KeyBlob;
    await expect(unwrapMasterKey(blob, 'passphrase')).rejects.toThrow(v.ValiError);
  });
});
