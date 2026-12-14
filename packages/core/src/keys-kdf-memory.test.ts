/**
 * Argon2id on a device that can't allocate 256 MiB (keys.ts `kdfFallbacks`): these tests make
 * libsodium refuse by spying on its `crypto_pwhash`, which the Rust kernel doesn't call, so they
 * stay TS (`crates/ensydo-wasm/shim/not-kernel/`). The kernel's step-down loop has its own tests
 * with a fake derive (`ensydo-kernel` `keys.rs`), and Argon2 moves to a throwaway worker there.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_KDF,
  deriveLoginKeys,
  generateKey,
  generateRecoveryKey,
  KdfMemoryError,
  keyBlob,
  newLoginKeys,
  strongEnough,
  unwrapMasterKey,
  wrapMasterKey,
  wrapWithRecoveryKey,
} from './keys';
import { sodium } from './sodium';

const MiB = 1024 * 1024;

/** A device that can allocate at most `max` bytes for Argon2id (libsodium.js's failure). */
async function deviceWith(max: number) {
  const s = await sodium();
  const real = s.crypto_pwhash.bind(s);
  const calls: number[] = [];
  vi.spyOn(s, 'crypto_pwhash').mockImplementation(((...args: Parameters<typeof real>) => {
    calls.push(args[4]);
    if (args[4] > max) throw new Error('invalid usage');
    return real(...args);
  }) as typeof real);
  return calls;
}

afterEach(() => vi.restoreAllMocks());

describe('login parameters', () => {
  it('derives new login keys with less memory and more passes on a device that can’t allocate 256 MiB', async () => {
    const calls = await deviceWith(128 * MiB);
    const keys = await newLoginKeys('ann@example.org', 'pw-123456');
    expect(calls).toEqual([256 * MiB, 128 * MiB]);
    expect(keys.kdf).toEqual({ alg: 'argon2id13', opslimit: 6, memlimit: 128 * MiB });
    vi.restoreAllMocks();
    expect((await deriveLoginKeys('ann@example.org', 'pw-123456', keys.kdf)).authKey).toBe(
      keys.authKey,
    );
    await deviceWith(32 * MiB);
    await expect(newLoginKeys('ann@example.org', 'pw-123456')).rejects.toBeInstanceOf(
      KdfMemoryError,
    );
  });
});

describe('Argon2id parameters', () => {
  it('wraps with less memory and more passes on a device that can’t allocate 256 MiB', async () => {
    const calls = await deviceWith(64 * MiB);
    const mk = await generateKey();
    const slot = await wrapMasterKey(mk, 'correct horse');
    expect(calls).toEqual([256 * MiB, 128 * MiB, 64 * MiB]);
    expect(slot.kdf).toEqual({ alg: 'argon2id13', opslimit: 12, memlimit: 64 * MiB });
    // As much work as the target: a stronger device doesn't wrap it again with more memory.
    expect(strongEnough(slot.kdf)).toBe(true);
    const blob = keyBlob(slot, await wrapWithRecoveryKey(mk, await generateRecoveryKey()));
    expect(await unwrapMasterKey(blob, 'correct horse')).toEqual(mk);
  });

  it('fails with KdfMemoryError when not even 64 MiB fits, and when a slot needs more than the device has', async () => {
    const mk = await generateKey();
    const big = keyBlob(
      await wrapMasterKey(mk, 'correct horse', { ...DEFAULT_KDF, opslimit: 1 }),
      await wrapWithRecoveryKey(mk, await generateRecoveryKey()),
    );
    await deviceWith(32 * MiB);
    await expect(wrapMasterKey(mk, 'correct horse')).rejects.toBeInstanceOf(KdfMemoryError);
    // Opening can't step down: not a wrong passphrase, a device without the memory.
    await expect(unwrapMasterKey(big, 'correct horse')).rejects.toBeInstanceOf(KdfMemoryError);
    await expect(unwrapMasterKey(big, 'wrong horse')).rejects.toBeInstanceOf(KdfMemoryError);
  });

  it('lets other libsodium errors through', async () => {
    const s = await sodium();
    vi.spyOn(s, 'crypto_pwhash').mockImplementation(() => {
      throw new Error('memLimit must be an unsigned integer');
    });
    await expect(wrapMasterKey(await generateKey(), 'x')).rejects.toThrow('unsigned integer');
  });
});
