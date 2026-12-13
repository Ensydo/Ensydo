import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  generateKey,
  generateRecoveryKey,
  keyBlob,
  keyRecordId,
  openKey,
  parseRecoveryKey,
  sameRecoveryKey,
  sealKey,
  unwrapMasterKey,
  unwrapWithRecoveryKey,
  wrapMasterKey,
  wrapWithRecoveryKey,
  WrongPassphraseError,
  WrongRecoveryKeyError,
  deriveLoginKeys,
  wrapWithLoginKey,
  unwrapWithLoginKey,
  usesLoginKey,
  wrapWithPasskey,
  unwrapWithPasskey,
  WrongPasskeyError,
  newDeviceLinkKey,
  deviceLinkKeyHash,
  deviceLinkSecret,
  sealForDevice,
  openFromDevice,
  WrongDeviceLinkError,
  deriveIdKey,
  deriveReminderKey,
  listIdKeyFor,
  memberRecordId,
  movedRecordId,
  DEFAULT_KDF,
  KdfMemoryError,
  kdfFallbacks,
  LOGIN_KDF,
  strongEnough,
  acceptableLoginKdf,
  loginSlotKdf,
  newLoginKeys,
  PARAMS_BEFORE,
} from './keys';
import { sodium } from './sodium';
import { newId } from './ids';
import { legacyRecordIds } from './legacy-labels';
import * as v from 'valibot';
import { isLegacyDerivedId, KeyBlobSchema, type KdfParams } from './protocol';
import { fromBase64, toBase64 } from './encoding';

const MiB = 1024 * 1024;
const FAST_KDF: KdfParams = { alg: 'argon2id13', opslimit: 1, memlimit: 1024 * 1024 };

async function blobFor(mk: Uint8Array, passphrase: string, recoveryKey: string) {
  return keyBlob(
    await wrapMasterKey(mk, passphrase, FAST_KDF),
    await wrapWithRecoveryKey(mk, recoveryKey),
  );
}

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

describe('key blob', () => {
  it('unwraps with the right passphrase or the recovery key', async () => {
    const mk = await generateKey();
    const rk = await generateRecoveryKey();
    const blob = await blobFor(mk, 'correct horse', rk);
    expect(await unwrapMasterKey(blob, 'correct horse')).toEqual(mk);
    expect(await unwrapWithRecoveryKey(blob, rk)).toEqual(mk);
  });

  it('fails with a wrong passphrase or recovery key', async () => {
    const blob = await blobFor(await generateKey(), 'correct horse', await generateRecoveryKey());
    await expect(unwrapMasterKey(blob, 'wrong horse')).rejects.toBeInstanceOf(WrongPassphraseError);
    await expect(unwrapWithRecoveryKey(blob, await generateRecoveryKey())).rejects.toBeInstanceOf(
      WrongRecoveryKeyError,
    );
  });

  it('works with the default (slow) parameters: 256 MiB, 3 passes', async () => {
    const mk = await generateKey();
    const slot = await wrapMasterKey(mk, 'pässwörd');
    expect(slot.kdf).toEqual({ alg: 'argon2id13', opslimit: 3, memlimit: 256 * MiB });
    expect(strongEnough(slot.kdf)).toBe(true);
    const blob = keyBlob(slot, await wrapWithRecoveryKey(mk, await generateRecoveryKey()));
    expect(await unwrapMasterKey(blob, 'pässwörd')).toEqual(mk);
  });

  it('still opens a slot wrapped with the parameters from before (64 MiB), which wants wrapping again', async () => {
    const mk = await generateKey();
    const before = { alg: 'argon2id13', opslimit: 3, memlimit: 64 * MiB } as const;
    const slot = await wrapMasterKey(mk, 'pässwörd', before);
    expect(slot.kdf).toEqual(before);
    const blob = keyBlob(slot, await wrapWithRecoveryKey(mk, await generateRecoveryKey()));
    expect(await unwrapMasterKey(blob, 'pässwörd')).toEqual(mk);
    expect(strongEnough(slot.kdf)).toBe(false);
  });

  it('generates distinct 32-byte keys', async () => {
    const a = await generateKey();
    const b = await generateKey();
    expect(a).toHaveLength(32);
    expect(a).not.toEqual(b);
  });
});

describe('recovery key', () => {
  it('looks like XXXX-XXXX-… and parses however it is typed', async () => {
    const rk = await generateRecoveryKey();
    expect(rk).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(parseRecoveryKey(rk)).toHaveLength(20);
    const sloppy = ` ${rk.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/1/g, 'l')} `;
    expect(sameRecoveryKey(rk, sloppy)).toBe(true);
    expect(sameRecoveryKey(rk, await generateRecoveryKey())).toBe(false);
  });

  it('still parses a key made by the hand-written encoder to the same bytes', () => {
    const bytes = new Uint8Array([
      153, 232, 36, 246, 239, 2, 150, 198, 185, 240, 140, 167, 74, 218, 248, 206, 183, 206, 251,
      224,
    ]);
    const key = 'K7M2-9XQF-0ABC-DEFG-HJKM-NPQR-STVW-XYZ0';
    expect(parseRecoveryKey(key)).toEqual(bytes);
    expect(parseRecoveryKey(' k7m2 9xqf oabc-defg hjkm npqr stvw xyzo ')).toEqual(bytes);
    expect(sameRecoveryKey(key, 'K7M29XQFOABCDEFGHJKMNPQRSTVWXYZO')).toBe(true);
  });

  it('rejects input that cannot be a recovery key', () => {
    for (const bad of ['', 'ABCD', 'U'.repeat(32), '0'.repeat(31)]) {
      expect(() => parseRecoveryKey(bad)).toThrow(WrongRecoveryKeyError);
    }
  });
});

describe('sealed keys', () => {
  it('open only with the same wrapping key and context', async () => {
    const wrapping = await generateKey();
    const key = await generateKey();
    const sealed = await sealKey(wrapping, key, 'device:u1');
    expect(await openKey(wrapping, sealed, 'device:u1')).toEqual(key);
    expect(await openKey(wrapping, sealed, 'device:u2')).toBeUndefined();
    expect(await openKey(await generateKey(), sealed, 'device:u1')).toBeUndefined();
  });
});

describe('keyed record IDs', () => {
  const list = '00000000-0000-4000-8000-000000000001';

  it('are deterministic per ID key, space and version', async () => {
    const key = await deriveIdKey(await generateKey());
    const a = await keyRecordId(key, list, 1);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[cd][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await keyRecordId(key, list, 1)).toBe(a);
    expect(await keyRecordId(key, list, 2)).not.toBe(a);
    // Another user's key record of the same list version: not the same ID (the server could
    // match people by it), nor one anybody without the key can work out.
    expect(await keyRecordId(await deriveIdKey(await generateKey()), list, 1)).not.toBe(a);
    expect(isLegacyDerivedId(a)).toBe(false);
  });

  it('tell legacy derived IDs from keyed and random ones', async () => {
    const me = '00000000-0000-4000-8000-000000000002';
    const legacy = await legacyRecordIds.member(list, me);
    expect(legacy).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(isLegacyDerivedId(legacy)).toBe(true);
    expect(isLegacyDerivedId(await legacyRecordIds.seen(me, list, 'e'))).toBe(true);
    expect(isLegacyDerivedId(await memberRecordId(await generateKey(), me))).toBe(false);
    expect(isLegacyDerivedId(await newId())).toBe(false);
    // Not keyed (they name nobody): still the unkeyed form.
    expect(isLegacyDerivedId(await movedRecordId(list, me))).toBe(true);
  });

  it("derive the ID key from the master key, and a list's from the ID key", async () => {
    const mk = await generateKey();
    const idKey = await deriveIdKey(mk);
    expect(idKey).toEqual(await deriveIdKey(mk));
    expect(idKey).not.toEqual(await deriveIdKey(await generateKey()));
    // Not one of the master key's other subkeys.
    expect(idKey).not.toEqual(await deriveReminderKey(mk));
    const a = await listIdKeyFor(idKey, list);
    expect(a).toHaveLength(32);
    expect(a).toEqual(await listIdKeyFor(idKey, list));
    expect(a).not.toEqual(await listIdKeyFor(idKey, '00000000-0000-4000-8000-000000000003'));
    expect(a).not.toEqual(await listIdKeyFor(await deriveIdKey(await generateKey()), list));
  });
});

describe('one password for login and unlock', () => {
  it('derives the same keys from the same email and password, different ones otherwise', async () => {
    const a = await deriveLoginKeys('Ann@Example.org ', 'correct horse', LOGIN_KDF);
    const b = await deriveLoginKeys('ann@example.org', 'correct horse', LOGIN_KDF);
    expect(a.authKey).toBe(b.authKey);
    expect(a.wrapKey).toEqual(b.wrapKey);
    const other = await deriveLoginKeys('bob@example.org', 'correct horse', LOGIN_KDF);
    expect(other.authKey).not.toBe(a.authKey);
    const wrong = await deriveLoginKeys('ann@example.org', 'correct horse!', LOGIN_KDF);
    expect(wrong.authKey).not.toBe(a.authKey);
    // The login key the server sees says nothing about the wrapping key.
    expect(a.authKey).not.toBe(await toBase64(a.wrapKey));
    // Other parameters, other keys: the server's hash of one says nothing about the other's.
    const strong = await deriveLoginKeys('ann@example.org', 'correct horse', DEFAULT_KDF);
    expect(strong.authKey).not.toBe(a.authKey);
    expect(strong.wrapKey).not.toEqual(a.wrapKey);
  });

  it('wraps the master key with the login password', async () => {
    const mk = await generateKey();
    const { wrapKey } = await deriveLoginKeys('ann@example.org', 'pw-123456', LOGIN_KDF);
    const slot = await wrapWithLoginKey(mk, wrapKey, LOGIN_KDF);
    // On LOGIN_KDF the slot looks as before the parameters were stored, which older apps read.
    expect(slot).not.toHaveProperty('kdf');
    expect(loginSlotKdf(slot)).toEqual(LOGIN_KDF);
    const blob = keyBlob(slot, await wrapWithRecoveryKey(mk, await generateRecoveryKey()));
    expect(usesLoginKey(blob)).toBe(true);
    expect(await unwrapWithLoginKey(blob, wrapKey)).toEqual(mk);
    const { wrapKey: other } = await deriveLoginKeys('ann@example.org', 'pw-654321', LOGIN_KDF);
    await expect(unwrapWithLoginKey(blob, other)).rejects.toBeInstanceOf(WrongPassphraseError);
    // Not a passphrase blob.
    await expect(unwrapMasterKey(blob, 'pw-123456')).rejects.toBeInstanceOf(WrongPassphraseError);
  });

  it('records stronger parameters in the login slot, so a device can open it offline', async () => {
    const mk = await generateKey();
    const keys = await newLoginKeys('ann@example.org', 'pw-123456');
    expect(keys.kdf).toEqual(DEFAULT_KDF);
    const slot = await wrapWithLoginKey(mk, keys.wrapKey, keys.kdf);
    expect(slot.kdf).toEqual(DEFAULT_KDF);
    const blob = keyBlob(slot, await wrapWithRecoveryKey(mk, await generateRecoveryKey()));
    expect(v.parse(KeyBlobSchema, blob)).toEqual(blob);
    const again = await deriveLoginKeys('ann@example.org', 'pw-123456', loginSlotKdf(slot));
    expect(again.authKey).toBe(keys.authKey);
    expect(await unwrapWithLoginKey(blob, again.wrapKey)).toEqual(mk);
  });
});

describe('login parameters', () => {
  afterEach(() => vi.restoreAllMocks());

  it('moves password logins to DEFAULT_KDF, from 64 MiB (what they had until 2026-11-16)', () => {
    expect(LOGIN_KDF).toEqual({ alg: 'argon2id13', opslimit: 3, memlimit: 64 * MiB });
    expect(strongEnough(LOGIN_KDF)).toBe(false);
    expect(PARAMS_BEFORE).toEqual({ kdf: LOGIN_KDF, labels: 1 });
  });

  it('takes no parameters below 64 MiB × 3 from a server, nor beyond the schema’s bounds', () => {
    const p = (opslimit: number, mib: number) =>
      ({ alg: 'argon2id13', opslimit, memlimit: mib * MiB }) as const;
    expect(acceptableLoginKdf(LOGIN_KDF)).toBe(true);
    expect(acceptableLoginKdf(DEFAULT_KDF)).toBe(true);
    for (const kdf of kdfFallbacks()) expect(acceptableLoginKdf(kdf)).toBe(true);
    expect(acceptableLoginKdf(p(2, 64))).toBe(false);
    expect(acceptableLoginKdf(p(24, 32))).toBe(false);
    expect(acceptableLoginKdf(FAST_KDF)).toBe(false);
    expect(acceptableLoginKdf(p(3, 2048))).toBe(false);
    expect(acceptableLoginKdf(p(65, 64))).toBe(false);
  });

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

describe('passkey slot', () => {
  it('unwraps with the same PRF output and credential only', async () => {
    const mk = await generateKey();
    const prf = await generateKey();
    const slot = await wrapWithPasskey(mk, prf, 'cred-a');
    expect(await unwrapWithPasskey(slot, prf, 'cred-a')).toEqual(mk);
    await expect(unwrapWithPasskey(slot, await generateKey(), 'cred-a')).rejects.toThrow(
      WrongPasskeyError,
    );
    await expect(unwrapWithPasskey(slot, prf, 'cred-b')).rejects.toThrow(WrongPasskeyError);
    await expect(unwrapWithPasskey(slot, prf.slice(0, 16), 'cred-a')).rejects.toThrow(
      WrongPasskeyError,
    );
  });
});

describe('device link', () => {
  it('hands the master key to the device that showed the key, for that link only', async () => {
    const mk = await generateKey();
    const device = await newDeviceLinkKey();
    expect((await sodium()).from_base64(device.publicKey).length).toBe(1216);
    const sealed = await sealForDevice(mk, 'link-1', device.publicKey);
    expect(await openFromDevice(sealed, 'link-1', device)).toEqual(mk);
    await expect(openFromDevice(sealed, 'link-2', device)).rejects.toThrow(WrongDeviceLinkError);
    const other = await newDeviceLinkKey();
    await expect(openFromDevice(sealed, 'link-1', other)).rejects.toThrow(WrongDeviceLinkError);
    await expect(sealForDevice(mk, 'link-1', 'not a key')).rejects.toThrow(WrongDeviceLinkError);
    // A changed byte anywhere (the KEM ciphertext, the nonce, the box) is refused.
    const bytes = await fromBase64(sealed);
    for (const at of [0, 1120, bytes.length - 1]) {
      const changed = bytes.slice();
      changed[at]! ^= 1;
      await expect(openFromDevice(await toBase64(changed), 'link-1', device)).rejects.toThrow(
        WrongDeviceLinkError,
      );
    }
  });

  it('seals only to the key whose hash the QR code shows (v2)', async () => {
    const mk = await generateKey();
    const device = await newDeviceLinkKey();
    const hash = await deviceLinkKeyHash(device.publicKey);
    // The same length as v1's public key in the QR code: 32 bytes, base64url.
    expect(hash).toMatch(/^[\w-]{43}$/);
    const sealed = await sealForDevice(mk, 'link-1', device.publicKey, hash);
    expect(await openFromDevice(sealed, 'link-1', device)).toEqual(mk);
    // A server that hands out a key of its own: its hash isn't the QR code's.
    const server = await newDeviceLinkKey();
    await expect(sealForDevice(mk, 'link-1', server.publicKey, hash)).rejects.toThrow(
      WrongDeviceLinkError,
    );
  });

  it("opens only what was sealed with the QR code's secret, which the server never has (v3)", async () => {
    const mk = await generateKey();
    const device = await newDeviceLinkKey();
    const secret = await deviceLinkSecret();
    expect(secret).toMatch(/^[\w-]{22}$/);
    const hash = await deviceLinkKeyHash(device.publicKey);
    const sealed = await sealForDevice(mk, 'link-1', device.publicKey, hash, secret);
    expect(await openFromDevice(sealed, 'link-1', device, secret)).toEqual(mk);
    // The server has the device's public key, so it can seal a key of its own to it: without the
    // secret (or with another), the device refuses it.
    const own = await generateKey();
    for (const s of [undefined, await deviceLinkSecret()]) {
      const forged = await sealForDevice(own, 'link-1', device.publicKey, undefined, s);
      await expect(openFromDevice(forged, 'link-1', device, secret)).rejects.toThrow(
        WrongDeviceLinkError,
      );
    }
    // Nor does a sealing with the secret open without it.
    await expect(openFromDevice(sealed, 'link-1', device)).rejects.toThrow(WrongDeviceLinkError);
    await expect(sealForDevice(mk, 'link-1', device.publicKey, hash, 'short')).rejects.toThrow(
      WrongDeviceLinkError,
    );
  });
});

describe('Argon2id parameters', () => {
  afterEach(() => vi.restoreAllMocks());

  it('steps down from 256 MiB to half the memory and twice the passes, to the 64 MiB floor', () => {
    expect(kdfFallbacks()).toEqual([
      { alg: 'argon2id13', opslimit: 3, memlimit: 256 * MiB },
      { alg: 'argon2id13', opslimit: 6, memlimit: 128 * MiB },
      { alg: 'argon2id13', opslimit: 12, memlimit: 64 * MiB },
    ]);
    // Parameters below the floor (tests) are tried as they are.
    expect(kdfFallbacks(FAST_KDF)).toEqual([FAST_KDF]);
  });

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

  it('counts a slot strong enough by its work (passes × memory), with at least 64 MiB', () => {
    const p = (opslimit: number, mib: number) =>
      ({ alg: 'argon2id13', opslimit, memlimit: mib * MiB }) as const;
    expect(strongEnough(p(3, 256))).toBe(true);
    expect(strongEnough(p(6, 128))).toBe(true);
    expect(strongEnough(p(12, 64))).toBe(true);
    expect(strongEnough(p(3, 512))).toBe(true);
    expect(strongEnough(p(3, 64))).toBe(false);
    expect(strongEnough(p(2, 256))).toBe(false);
    expect(strongEnough(p(24, 32))).toBe(false);
  });
});
