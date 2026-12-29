import { readFileSync } from 'node:fs';
import { cwd } from 'node:process';
import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KDF, kdfFallbacks, LOGIN_KDF, unwrapMasterKey } from '@ensydo/kernel';
import { isFeedbackEmail, KdfParamsSchema, MIN_SYNC_PROTOCOL, SYNC_PROTOCOL } from '@ensydo/kernel';
import type { KeyBlob } from '../src/types/protocol';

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

describe('isFeedbackEmail', () => {
  it('reads an address as valibot does: trimmed, any case, at most 254 characters', () => {
    expect(isFeedbackEmail(' A.B+c@Example.test ')).toBe(true);
    expect(isFeedbackEmail('a@b-c.d.example')).toBe(true);
    expect(isFeedbackEmail(`${'a'.repeat(247)}@x.test`)).toBe(true);
    expect(isFeedbackEmail(`${'a'.repeat(248)}@x.test`)).toBe(false);
    for (const bad of [
      '',
      'a',
      'a@b',
      'a@b.c',
      'a..b@x.test',
      '.a@x.test',
      'a@-x.test',
      'a@x..test',
      'a@b@x.test',
      'ä@x.test',
      'a@x.t3st',
    ])
      expect(isFeedbackEmail(bad), bad).toBe(false);
  });
});

it('speaks the same sync protocol as the Rust kernel and server (ensydo-types)', () => {
  // Some requests send core's number and some the kernel's (the web app's sync transport is the
  // kernel's): a bump in one but not the other would get one kind refused.
  const rust = new TextDecoder().decode(
    readFileSync(`${cwd()}/../../crates/ensydo-types/src/protocol.rs`),
  );
  expect(rust.match(/pub const SYNC_PROTOCOL: u32 = (\d+);/)?.[1]).toBe(String(SYNC_PROTOCOL));
  expect(rust.match(/pub const MIN_SYNC_PROTOCOL: u32 = (\d+);/)?.[1]).toBe(
    String(MIN_SYNC_PROTOCOL),
  );
});
