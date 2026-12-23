import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { toBase64, utf8 } from '@ensydo/kernel';
import {
  agentPairingAuth,
  agentKeyAuth,
  apiKeyAuth,
  deriveIdentity,
  deriveKek,
  deriveIdKey,
  deriveLoginKeys,
  deriveReminderKey,
  derivedId,
  fingerprint,
  keyBlob,
  keyRecordId,
  listIdKeyFor,
  memberRecordId,
  movedRecordId,
  newAgentPairing,
  newAgentKey,
  newApiKey,
  occurrenceRecordId,
  open,
  openAgentPairing,
  openAgentKey,
  openApiKey,
  openApiKeyName,
  openKeyLabelled,
  parseRecoveryKey,
  passkeyWrappingKey,
  recoveryWrappingKey,
  reminderToken,
  seal,
  sealKey,
  seenRecordId,
  settingsRecordId,
  unwrapMasterKey,
  unwrapRecoverySlot,
  unwrapWithLoginKey,
  unwrapWithPasskey,
  wrapMasterKey,
  wrapWithLoginKey,
  wrapWithPasskey,
  wrapWithRecoveryKey,
  habitLogRecordId,
  personalAreaId,
  foldedAreaId,
  invitedRecordId,
  lookedRecordId,
} from '@ensydo/kernel';
import {
  deriveOldIdKey,
  deriveOldLoginKeys,
  OLD_AAD,
  OLD_LABELS,
  oldKeyedRecordIds,
  oldPersonalAreaIds,
} from '@ensydo/kernel';
import type { KdfParams } from '../src/types/protocol';
import { sodium } from '@ensydo/kernel/sodium';

/**
 * The Rust kernel's fixtures (crates/ensydo-kernel, `tests/keys.rs`): what TS computes for fixed
 * inputs, which the Rust port must compute byte for byte. Deterministic values are compared as
 * they are; sealed ones (random nonces) are checked by opening them here and there.
 * After changing keys.ts or legacy-labels.ts: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-kernel`.
 */
const file = `${cwd()}/../../crates/ensydo-kernel/fixtures/keys.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const hex = async (b: Uint8Array) => (await sodium()).to_hex(b);
const bytes = (n: number, from = 0) =>
  Uint8Array.from({ length: n }, (_, i) => (from + i * 7) & 0xff);

const FAST: KdfParams = { alg: 'argon2id13', opslimit: 2, memlimit: 64 * 1024 };
const MK = bytes(32, 1);
const MK_HEX = Array.from(MK, (x) => x.toString(16).padStart(2, '0')).join('');
const RECOVERY = 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789';
const PRF = bytes(32, 9);
const OLD_PRF = bytes(32, 11);

/** Values that only depend on their inputs: compared as they are. */
async function deterministic() {
  const s = await sodium();
  const idKey = await deriveIdKey(MK);
  const oldIdKey = await deriveOldIdKey(MK);
  const listIdKey = await listIdKeyFor(idKey, 'list-1');
  const identity = await deriveIdentity(MK);
  const reminderKey = await deriveReminderKey(MK);
  const login = await deriveLoginKeys('  Alice@Example.COM\n', 'pässwörd', FAST);
  const oldLogin = await deriveOldLoginKeys('alice@example.com', 'pässwörd', FAST);
  const kem = await toBase64(bytes(1216, 3));
  return {
    sodium: {
      generichash: await Promise.all(
        [
          { len: 16, input: bytes(0), key: null },
          { len: 16, input: bytes(200, 5), key: null },
          { len: 32, input: bytes(3, 1), key: bytes(32, 2) },
          { len: 16, input: bytes(129, 4), key: bytes(64, 3) },
          { len: 32, input: utf8('ensydo'), key: bytes(1, 9) },
        ].map(async ({ len, input, key }) => ({
          len,
          input: await hex(input),
          key: key && (await hex(key)),
          out: await hex(s.crypto_generichash(len, input, key)),
        })),
      ),
      kdf: await Promise.all(
        [
          { id: 7, ctx: 'ensyrcid', key: bytes(32) },
          { id: 1, ctx: 'ensyauth', key: bytes(32, 1) },
          { id: 3, ctx: 'ensyiden', key: bytes(32, 2) },
          { id: 0xfffff, ctx: 'abcdefgh', key: bytes(32, 3) },
        ].map(async ({ id, ctx, key }) => ({
          id,
          ctx,
          key: await hex(key),
          out: await hex(s.crypto_kdf_derive_from_key(32, id, ctx, key)),
        })),
      ),
      aead: await Promise.all(
        [
          { plaintext: bytes(0), aad: bytes(0) },
          { plaintext: bytes(32, 1), aad: utf8('ensydo key blob v2 login') },
          { plaintext: bytes(1000, 2), aad: bytes(77, 3) },
        ].map(async ({ plaintext, aad }, i) => {
          const key = bytes(32, i);
          const nonce = bytes(24, i + 50);
          return {
            key: await hex(key),
            nonce: await hex(nonce),
            aad: await hex(aad),
            plaintext: await hex(plaintext),
            ciphertext: await hex(
              s.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, aad, null, nonce, key),
            ),
          };
        }),
      ),
      pwhash: await Promise.all(
        [
          { password: utf8('password'), opslimit: 1, memlimit: 8192 },
          { password: utf8('pässwörd'), opslimit: 3, memlimit: 64 * 1024 },
          { password: bytes(0), opslimit: 2, memlimit: 1024 * 1024 },
          { password: bytes(100, 1), opslimit: 1, memlimit: 100_000 },
        ].map(async ({ password, opslimit, memlimit }, i) => {
          const salt = bytes(16, i);
          return {
            password: await hex(password),
            salt: await hex(salt),
            opslimit,
            memlimit,
            out: await hex(
              s.crypto_pwhash(
                32,
                password,
                salt,
                opslimit,
                memlimit,
                s.crypto_pwhash_ALG_ARGON2ID13,
              ),
            ),
          };
        }),
      ),
      boxSeedKeypair: await Promise.all(
        [bytes(32), bytes(32, 200)].map(async (seed) => {
          const kp = s.crypto_box_seed_keypair(seed);
          return {
            seed: await hex(seed),
            publicKey: await hex(kp.publicKey),
            secretKey: await hex(kp.privateKey),
          };
        }),
      ),
    },
    keys: {
      masterKey: MK_HEX,
      idKey: await hex(idKey),
      oldIdKey: await hex(oldIdKey),
      listIdKey: await hex(listIdKey),
      identity: { publicKey: identity.publicKey, secretKey: await hex(identity.secretKey) },
      reminderKey: await hex(reminderKey),
      reminderToken: await reminderToken(reminderKey, 'item-1', 1_700_000_000_000),
      reminderTokenIso: await reminderToken(reminderKey, 'item-1', '2026-12-13T10:00:00.000Z'),
      fingerprintV1: await fingerprint({ publicKey: identity.publicKey }),
      fingerprintV2: await fingerprint({ publicKey: identity.publicKey, kemPublicKey: kem }),
      kemPublicKey: kem,
      login: {
        email: '  Alice@Example.COM\n',
        password: 'pässwörd',
        kdf: FAST,
        authKey: login.authKey,
        wrapKey: await hex(login.wrapKey),
        oldAuthKey: oldLogin.authKey,
        oldWrapKey: await hex(oldLogin.wrapKey),
      },
      passkeyWrappingKey: await hex(await passkeyWrappingKey(PRF)),
      oldPasskeyWrappingKey: await hex(await passkeyWrappingKey(OLD_PRF, 'todopkey')),
      recovery: {
        typed: RECOVERY,
        bytes: await hex(parseRecoveryKey(RECOVERY)),
        lookAlikes: 'abcd efgh jkmn pqrs tvwx yzOl 2345 6789',
        wrappingKey: await hex(await recoveryWrappingKey(RECOVERY)),
        oldWrappingKey: await hex(await recoveryWrappingKey(RECOVERY, OLD_LABELS.recoveryKey)),
      },
      agentCode: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8',
      agentPairingAuth: await agentPairingAuth('AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8'),
      apiKey: 'ensydo_key_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8',
      apiKeyAuth: await apiKeyAuth('ensydo_key_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8'),
      agentKey: 'ensydo_agent_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8',
      agentKeyAuth: await agentKeyAuth('ensydo_agent_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8'),
      ids: {
        derived: await derivedId('ensydo test', 'a:b'),
        moved: await movedRecordId('rec-1', 'under-1'),
        occurrence: await occurrenceRecordId('item-1', '2026-12-13', 'hlc-1'),
        key: await keyRecordId(idKey, 'space-1', 3),
        settings: await settingsRecordId(idKey),
        seen: await seenRecordId(idKey, 'space-1'),
        seenEpoch: await seenRecordId(idKey, 'space-1', 'epoch-1'),
        looked: await lookedRecordId(idKey, 'space-1', 'epoch-1'),
        invited: await invitedRecordId(idKey, 'list-1', 'bob@example.com'),
        member: await memberRecordId(listIdKey, 'user-1'),
        habitLog: await habitLogRecordId(listIdKey, 'habit-1', 'user-1', 2026),
        foldedArea: await foldedAreaId(idKey, 'list-1'),
        personalArea: await personalAreaId(idKey, 'space-p'),
        oldSeen: await oldKeyedRecordIds.seen(oldIdKey, 'space-1', 'epoch-1'),
        oldMember: await oldKeyedRecordIds.member(listIdKey, 'user-1'),
        oldPersonalAreas: await oldPersonalAreaIds(oldIdKey, 'space-p'),
      },
    },
  };
}

/** Sealed with random nonces: the Rust tests open them, and so does this one. */
async function sealed() {
  const login = await deriveLoginKeys('alice@example.com', 'pässwörd', FAST);
  const oldLogin = await deriveOldLoginKeys('alice@example.com', 'pässwörd', FAST);
  const oldKek = await deriveKek('pässwörd', bytes(16, 4), FAST);
  const s = await sodium();
  const pairing = await newAgentPairing({
    v: 1,
    agentId: 'agent-1',
    masterKey: await toBase64(MK),
    name: 'Büro',
    owner: { id: 'user-1', email: null, publicKey: 'cHVi' },
  });
  const api = await newApiKey('user-1', MK, 'CI');
  const agentKey = await newAgentKey(
    {
      v: 1,
      agentId: 'agent-1',
      masterKey: await toBase64(MK),
      name: 'Büro',
      owner: { id: 'user-1', email: 'ann@example.com', publicKey: 'cHVi' },
    },
    'cloud',
  );
  return {
    passphrase: {
      passphrase: 'pässwörd',
      blob: keyBlob(
        await wrapMasterKey(MK, 'pässwörd', FAST),
        await wrapWithRecoveryKey(MK, RECOVERY),
      ),
      /** Sealed with todo's labels: no `labels`, todo's AAD. */
      old: keyBlob(
        {
          kdf: FAST,
          salt: s.to_base64(bytes(16, 4), s.base64_variants.ORIGINAL),
          ...(await seal(oldKek, MK, OLD_AAD.passphrase)),
        },
        await seal(
          await recoveryWrappingKey(RECOVERY, OLD_LABELS.recoveryKey),
          MK,
          OLD_AAD.recovery,
        ),
      ),
    },
    login: {
      blob: keyBlob(
        await wrapWithLoginKey(MK, login.wrapKey, FAST),
        await wrapWithRecoveryKey(MK, RECOVERY),
      ),
      old: keyBlob(
        { login: true, ...(await seal(oldLogin.wrapKey, MK, OLD_AAD.login)) },
        await wrapWithRecoveryKey(MK, RECOVERY),
      ),
    },
    passkey: {
      credentialId: 'cred-1',
      slot: await wrapWithPasskey(MK, PRF, 'cred-1'),
      old: await seal(
        await passkeyWrappingKey(OLD_PRF, 'todopkey'),
        MK,
        utf8('todo key blob v2 passkey\0cred-1'),
      ),
    },
    sealedKey: await sealKey(bytes(32, 5), MK, 'device:user-1'),
    oldSealedKey: await seal(bytes(32, 5), MK, utf8(`${OLD_LABELS.sealedKey}\0device:user-1`)),
    agentPairing: pairing,
    apiKey: { ...api, userId: 'user-1' },
    agentKey: { ...agentKey, agentId: 'agent-1' },
  };
}

/** What every sealed value opens to, in TS: the master key (or the payload). */
async function checkSealed(x: Awaited<ReturnType<typeof sealed>>) {
  expect(await hex(await unwrapMasterKey(x.passphrase.blob, 'pässwörd'))).toBe(MK_HEX);
  expect(await hex(await unwrapMasterKey(x.passphrase.old, 'pässwörd'))).toBe(MK_HEX);
  expect(await hex(await unwrapRecoverySlot(x.passphrase.old.recovery, RECOVERY))).toBe(MK_HEX);
  const login = await deriveLoginKeys('alice@example.com', 'pässwörd', FAST);
  const oldLogin = await deriveOldLoginKeys('alice@example.com', 'pässwörd', FAST);
  expect(await hex(await unwrapWithLoginKey(x.login.blob, login.wrapKey))).toBe(MK_HEX);
  expect(await hex(await unwrapWithLoginKey(x.login.old, login.wrapKey, oldLogin.wrapKey))).toBe(
    MK_HEX,
  );
  expect(await hex(await unwrapWithPasskey(x.passkey.slot, PRF, 'cred-1'))).toBe(MK_HEX);
  expect(await hex(await unwrapWithPasskey(x.passkey.old, PRF, 'cred-1', OLD_PRF))).toBe(MK_HEX);
  expect((await openKeyLabelled(bytes(32, 5), x.sealedKey, 'device:user-1'))?.old).toBe(false);
  expect((await openKeyLabelled(bytes(32, 5), x.oldSealedKey, 'device:user-1'))?.old).toBe(true);
  expect((await openAgentPairing(x.agentPairing.code, 'agent-1', x.agentPairing.sealed)).name).toBe(
    'Büro',
  );
  expect(await hex(await openApiKey(x.apiKey.apiKey, 'user-1', x.apiKey.id, x.apiKey.sealed))).toBe(
    MK_HEX,
  );
  expect(await openApiKeyName(MK, x.apiKey.id, x.apiKey.name)).toBe('CI');
  const ak = x.agentKey;
  expect((await openAgentKey(ak.agentKey, 'agent-1', ak.id, ak.sealed)).owner.email).toBe(
    'ann@example.com',
  );
  expect(await openApiKeyName(MK, ak.id, ak.name)).toBe('cloud');
  expect(await open(bytes(32), x.sealedKey, utf8('x'))).toBeUndefined();
}

describe('the Rust kernel’s fixtures', () => {
  it('keys.fixture.json holds what TS computes, and its sealed values open in TS', async () => {
    if (update) {
      const out = { ...(await deterministic()), sealed: await sealed() };
      writeFileSync(file, utf8(`${JSON.stringify(out, null, 2)}\n`));
    }
    const saved = JSON.parse(new TextDecoder().decode(readFileSync(file)));
    const { sealed: savedSealed, ...savedDeterministic } = saved;
    expect(savedDeterministic).toEqual(JSON.parse(JSON.stringify(await deterministic())));
    await checkSealed(savedSealed);
  });
});
