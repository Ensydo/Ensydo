import { describe, expect, it } from 'vitest';
import { concat, fromBase64, toBase64 } from '@ensydo/kernel';
import {
  deriveIdentity,
  deriveKemIdentity,
  fingerprint,
  generateKey,
  openFromUser,
  sealForUser,
  WrongSenderError,
} from '@ensydo/kernel';
import { sodium } from '@ensydo/kernel/sodium';

/** Someone's both key pairs, as openFromUser takes them */
async function person() {
  const mk = await generateKey();
  return { ...(await deriveIdentity(mk)), ...(await deriveKemIdentity(mk)) };
}

describe('sharing keys', () => {
  it('derives the same identity from the same master key, another from another', async () => {
    const mk = await generateKey();
    const a = await deriveIdentity(mk);
    const b = await deriveIdentity(mk);
    expect(a.publicKey).toBe(b.publicKey);
    expect((await deriveIdentity(await generateKey())).publicKey).not.toBe(a.publicKey);
    expect(await fingerprint(a)).toMatch(/^([0-9a-f]{4} ){7}[0-9a-f]{4}$/);
  });

  it('derives the post-quantum key pair from the master key too, apart from the X25519 one', async () => {
    const mk = await generateKey();
    const a = await deriveKemIdentity(mk);
    expect((await deriveKemIdentity(mk)).kemPublicKey).toBe(a.kemPublicKey);
    expect((await fromBase64(a.kemPublicKey)).length).toBe(1216);
    expect((await deriveKemIdentity(await generateKey())).kemPublicKey).not.toBe(a.kemPublicKey);
    // Its own label id (4): not the X25519 seed's (3).
    const s = await sodium();
    const x25519Seed = s.crypto_kdf_derive_from_key(32, 3, 'ensyiden', mk);
    expect(await toBase64(a.kemSecretKey)).not.toBe(await toBase64(x25519Seed));
  });

  it('fingerprints version 2 over both keys', async () => {
    const a = await person();
    const v2 = await fingerprint(a);
    expect(v2).toMatch(/^([0-9a-f]{4} ){7}[0-9a-f]{4}$/);
    expect(v2).not.toBe(await fingerprint({ publicKey: a.publicKey }));
    const b = await person();
    expect(await fingerprint({ ...a, kemPublicKey: b.kemPublicKey })).not.toBe(v2);
  });

  it('seals for one user (share box v2), checked against the sender', async () => {
    const [ann, bob, eve] = [await person(), await person(), await person()];
    const sealed = await sealForUser({ hello: 'bob' }, bob, ann.secretKey);
    const bytes = await fromBase64(sealed);
    expect(bytes[0]).toBe(2);
    expect(await openFromUser(sealed, ann.publicKey, bob)).toEqual({ hello: 'bob' });
    // Claimed to be from someone else, or opened by someone else: refused.
    await expect(openFromUser(sealed, eve.publicKey, bob)).rejects.toBeInstanceOf(WrongSenderError);
    await expect(openFromUser(sealed, ann.publicKey, eve)).rejects.toBeInstanceOf(WrongSenderError);
    // Bob's X25519 key with another KEM key (or the reverse): refused.
    await expect(
      openFromUser(sealed, ann.publicKey, { ...bob, kemSecretKey: eve.kemSecretKey }),
    ).rejects.toBeInstanceOf(WrongSenderError);
    await expect(
      openFromUser(sealed, ann.publicKey, { ...bob, secretKey: eve.secretKey }),
    ).rejects.toBeInstanceOf(WrongSenderError);
  });

  it('refuses a changed box, and a v1 box', async () => {
    const [ann, bob] = [await person(), await person()];
    const bytes = await fromBase64(await sealForUser({ hello: 'bob' }, bob, ann.secretKey));
    for (const at of [0, 1, 1 + 1120, bytes.length - 1]) {
      const changed = bytes.slice();
      changed[at]! ^= 1;
      await expect(
        openFromUser(await toBase64(changed), ann.publicKey, bob),
      ).rejects.toBeInstanceOf(WrongSenderError);
    }
    await expect(
      openFromUser(await toBase64(bytes.slice(0, 40)), ann.publicKey, bob),
    ).rejects.toBeInstanceOf(WrongSenderError);
    // v1: a bare crypto_box (nonce ‖ box), as builds before share box v2 sealed.
    const s = await sodium();
    const nonce = s.randombytes_buf(24);
    nonce[0] = 2; // even with v2's first byte
    const v1 = concat(
      nonce,
      s.crypto_box_easy(
        new TextEncoder().encode('{"hello":"bob"}'),
        nonce,
        await fromBase64(bob.publicKey),
        ann.secretKey,
      ),
    );
    await expect(openFromUser(await toBase64(v1), ann.publicKey, bob)).rejects.toBeInstanceOf(
      WrongSenderError,
    );
  });

  it('can’t be opened by a server that swapped the KEM key, nor sealed by one', async () => {
    // A server hands Ann its own KEM key for Bob: it can decapsulate, but lacks the static
    // X25519 secret between Ann and Bob, so neither it nor Bob can open the box.
    const [ann, bob, server] = [await person(), await person(), await person()];
    const sealed = await sealForUser(
      { hello: 'bob' },
      { publicKey: bob.publicKey, kemPublicKey: server.kemPublicKey },
      ann.secretKey,
    );
    await expect(
      openFromUser(sealed, ann.publicKey, {
        ...server,
        publicKey: bob.publicKey,
        kemPublicKey: server.kemPublicKey,
      }),
    ).rejects.toBeInstanceOf(WrongSenderError);
    await expect(openFromUser(sealed, ann.publicKey, bob)).rejects.toBeInstanceOf(WrongSenderError);
    // Nor can it pass off a box of its own as Ann's: it doesn't have her X25519 secret key.
    const forged = await sealForUser({ hello: 'bob' }, bob, server.secretKey);
    await expect(openFromUser(forged, ann.publicKey, bob)).rejects.toBeInstanceOf(WrongSenderError);
  });
});
