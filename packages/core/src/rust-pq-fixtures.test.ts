import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { utf8 } from './encoding';
import { setHost } from './host';
import {
  deriveIdentity,
  deriveKemIdentity,
  deviceLinkKeyHash,
  fingerprint,
  openFromDevice,
  openFromUser,
  sealForDevice,
  sealForUser,
} from './keys';
import { sodium } from './sodium';

/**
 * The Rust kernel's post-quantum fixtures (crates/ensydo-kernel `tests/pq.rs`): X-Wing as
 * @noble/post-quantum computes it (keygen, encapsulation with given randomness, decapsulation),
 * the libsodium calls share box v2 adds (crypto_box_beforenm, crypto_scalarmult_base), and pq.ts's
 * device links and share boxes sealed with fixed random bytes: the Rust port, given the same
 * bytes, must seal them byte for byte, and open them.
 * After changing pq.ts or upgrading @noble/post-quantum: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-pq`.
 */
const file = `${cwd()}/../../crates/ensydo-kernel/fixtures/pq.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const hex = async (b: Uint8Array) => (await sodium()).to_hex(b);
const bytes = (n: number, from = 0) =>
  Uint8Array.from({ length: n }, (_, i) => (from + i * 7) & 0xff);

const MK = bytes(32, 1);
const SENDER_MK = bytes(32, 2);

/**
 * Runs `f` with every random byte fixed: pq.ts's own (the host's, `setHost`) and the KEM's
 * (noble draws from `crypto.getRandomValues`), each from its list in the order they're drawn.
 */
async function withRandom<T>(
  host: Uint8Array[],
  kem: Uint8Array[],
  f: () => Promise<T>,
): Promise<T> {
  const restore = setHost({
    randomBytes: (n) => {
      const next = host.shift();
      if (next?.length !== n) throw new Error(`unexpected host draw of ${n}`);
      return next.slice();
    },
  });
  const real = crypto.getRandomValues.bind(crypto);
  // The encapsulation's 64 bytes; noble's curves also draw blinding bytes, which don't change
  // the result, so those stay random.
  const fill = <T extends Uint8Array>(out: T): T => {
    if (out.length !== 64) return real(out);
    const next = kem.shift();
    if (!next) throw new Error('unexpected KEM draw');
    out.set(next);
    return out;
  };
  const spy = vi.spyOn(crypto, 'getRandomValues').mockImplementation(fill);
  try {
    const out = await f();
    expect([host.length, kem.length]).toEqual([0, 0]);
    return out;
  } finally {
    spy.mockRestore();
    restore();
  }
}

afterEach(() => vi.restoreAllMocks());

async function fixtures() {
  const s = await sodium();
  const kem = ml_kem768_x25519;
  const keygen = await Promise.all(
    [bytes(32), bytes(32, 100), new Uint8Array(32).fill(0xff)].map(async (seed) => ({
      seed: await hex(seed),
      publicKey: await hex(kem.keygen(seed).publicKey),
    })),
  );
  const encapsulate = await Promise.all(
    [
      { seed: bytes(32), rand: bytes(64, 5) },
      { seed: bytes(32, 100), rand: bytes(64, 200) },
    ].map(async ({ seed, rand }) => {
      const { publicKey, secretKey } = kem.keygen(seed);
      const { cipherText, sharedSecret } = kem.encapsulate(publicKey, rand);
      expect(await hex(kem.decapsulate(cipherText, secretKey))).toBe(await hex(sharedSecret));
      return {
        seed: await hex(seed),
        rand: await hex(rand),
        cipherText: await hex(cipherText),
        sharedSecret: await hex(sharedSecret),
      };
    }),
  );
  // Decapsulating a ciphertext that wasn't made for the key: ML-KEM's implicit rejection.
  const other = kem.keygen(bytes(32, 100));
  const rejected = kem.encapsulate(other.publicKey, bytes(64, 9)).cipherText;
  const decapsulateRejected = {
    seed: await hex(bytes(32)),
    cipherText: await hex(rejected),
    sharedSecret: await hex(kem.decapsulate(rejected, kem.keygen(bytes(32)).secretKey)),
  };

  // What noble refuses: an X25519 part of low order (all zeros, 1) or a ciphertext's, and an
  // ML-KEM key with a coefficient out of range.
  const refuse = (f: () => unknown) => {
    try {
      f();
    } catch (e) {
      return (e as Error).message;
    }
    throw new Error('noble took it');
  };
  const good = kem.keygen(bytes(32));
  const withX = (x: number[]) =>
    Uint8Array.from([...good.publicKey.slice(0, 1184), ...x, ...new Uint8Array(32 - x.length)]);
  const outOfRange = good.publicKey.slice();
  outOfRange.set([0xff, 0xff]);
  const refusedEncapsulate = await Promise.all(
    [withX([]), withX([1]), outOfRange].map(async (pk) => ({
      publicKey: await hex(pk),
      error: refuse(() => kem.encapsulate(pk, bytes(64, 5))),
    })),
  );
  const lowCt = kem.encapsulate(good.publicKey, bytes(64, 5)).cipherText.slice();
  lowCt.fill(0, 1088);
  const refusedDecapsulate = {
    seed: await hex(bytes(32)),
    cipherText: await hex(lowCt),
    error: refuse(() => kem.decapsulate(lowCt, good.secretKey)),
  };

  // A small-order point (all zeros): libsodium refuses it.
  const beforenm = await Promise.all(
    [
      { pk: s.crypto_scalarmult_base(bytes(32, 3)), sk: bytes(32, 4) },
      { pk: s.crypto_scalarmult_base(bytes(32, 50)), sk: bytes(32, 60) },
      { pk: new Uint8Array(32), sk: bytes(32, 4) },
      { pk: new Uint8Array(32).fill(0xff), sk: bytes(32, 4) },
    ].map(async ({ pk, sk }) => {
      let key: string | null;
      try {
        key = await hex(s.crypto_box_beforenm(pk, sk));
      } catch {
        key = null;
      }
      return { publicKey: await hex(pk), secretKey: await hex(sk), key };
    }),
  );
  const scalarmultBase = await Promise.all(
    [bytes(32), bytes(32, 77), new Uint8Array(32).fill(0xff)].map(async (sk) => ({
      secretKey: await hex(sk),
      publicKey: await hex(s.crypto_scalarmult_base(sk)),
    })),
  );

  const identity = await deriveKemIdentity(MK);
  const device = kem.keygen(bytes(32, 40));
  const devicePublicKey = s.to_base64(device.publicKey);
  const linkSecret = s.to_base64(bytes(16, 11));
  const deviceLinks = [];
  for (const [i, secret] of [undefined, linkSecret].entries()) {
    const kemRand = bytes(64, 20 + i);
    const nonce = bytes(24, 30 + i);
    const sealed = await withRandom([nonce], [kemRand], () =>
      sealForDevice(MK, 'link-1', devicePublicKey, undefined, secret),
    );
    expect(
      await hex(
        await openFromDevice(
          sealed,
          'link-1',
          { publicKey: devicePublicKey, secretKey: device.secretKey },
          secret,
        ),
      ),
    ).toBe(await hex(MK));
    deviceLinks.push({
      linkId: 'link-1',
      secret: secret ?? null,
      kemRand: await hex(kemRand),
      nonce: await hex(nonce),
      sealed,
    });
  }

  const sender = await deriveIdentity(SENDER_MK);
  const recipient = await deriveIdentity(MK);
  const message = { spaceId: 'space-1', version: 3, key: 'a2V5', note: 'Grüße 👋' };
  const kemRand = bytes(64, 60);
  const nonce = bytes(24, 61);
  const shareBox = await withRandom([nonce], [kemRand], () =>
    sealForUser(
      message,
      { publicKey: recipient.publicKey, kemPublicKey: identity.kemPublicKey },
      sender.secretKey,
    ),
  );
  expect(
    await openFromUser(shareBox, sender.publicKey, {
      ...recipient,
      kemPublicKey: identity.kemPublicKey,
      kemSecretKey: identity.kemSecretKey,
    }),
  ).toEqual(message);

  return {
    xwing: { keygen, encapsulate, decapsulateRejected, refusedEncapsulate, refusedDecapsulate },
    sodium: { beforenm, scalarmultBase },
    masterKey: await hex(MK),
    kemIdentity: {
      kemPublicKey: identity.kemPublicKey,
      kemSecretKey: await hex(identity.kemSecretKey),
    },
    // The user's own safety code (ProfilePage's `fingerprint(await engine.shareIdentity())`),
    // for the Rust core's `account::safety_code`.
    safetyCode: await fingerprint({
      publicKey: recipient.publicKey,
      kemPublicKey: identity.kemPublicKey,
    }),
    deviceLink: {
      seed: await hex(bytes(32, 40)),
      publicKey: devicePublicKey,
      keyHash: await deviceLinkKeyHash(devicePublicKey),
      sealed: deviceLinks,
    },
    shareBox: {
      senderMasterKey: await hex(SENDER_MK),
      senderPublicKey: sender.publicKey,
      recipientPublicKey: recipient.publicKey,
      message,
      kemRand: await hex(kemRand),
      nonce: await hex(nonce),
      sealed: shareBox,
      json: JSON.stringify(message),
    },
  };
}

describe('the Rust kernel’s post-quantum fixtures', () => {
  it('pq.fixture.json holds what TS computes', async () => {
    const now = JSON.parse(JSON.stringify(await fixtures()));
    if (update) writeFileSync(file, utf8(`${JSON.stringify(now, null, 2)}\n`));
    expect(JSON.parse(new TextDecoder().decode(readFileSync(file)))).toEqual(now);
  });
});
