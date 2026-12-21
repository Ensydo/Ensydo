import { describe, expect, it } from 'vitest';
import { fromBase64, toBase64 } from '@ensydo/kernel';
import {
  agentRecordId,
  contactRecordId,
  deriveIdKey,
  deriveLoginKeys,
  deriveReminderKey,
  deviceRecordId,
  fingerprint,
  hashId,
  followRecordId,
  foldedAreaId,
  habitLogRecordId,
  habitPrefsRecordId,
  invitedRecordId,
  keyBlob,
  keyRecordId,
  listIdKeyFor,
  lookedRecordId,
  memberRecordId,
  movedRecordId,
  notifyRecordId,
  occurrenceRecordId,
  oldSlot,
  openKey,
  openKeyLabelled,
  openPassphraseSlot,
  ownerRecordId,
  personalAreaId,
  placementRecordId,
  readRecordId,
  reminderSeenRecordId,
  reminderToken,
  seenRecordId,
  settingsRecordId,
  SLOT_LABELS,
  unwrapRecoverySlot,
  unwrapWithLoginKey,
  unwrapWithPasskey,
  viewLinkRecordId,
  wrapMasterKey,
  wrapWithLoginKey,
  wrapWithPasskey,
  wrapWithRecoveryKey,
  WrongPasskeyError,
  WrongPassphraseError,
  WrongRecoveryKeyError,
  LOGIN_KDF,
  PARAMS_BEFORE,
} from '@ensydo/kernel';
import {
  deriveAllLoginKeys,
  deriveOldIdKey,
  deriveOldLoginKeys,
  deriveOldReminderKey,
  loginSlotParams,
  oldDerivedIds,
  oldKeyedRecordIds,
  oldPersonalAreaIds,
} from '@ensydo/kernel';
import { isLegacyDerivedId, isOldDerivedId, isOldKeyedId } from '@ensydo/kernel';
import type {
  KdfParams,
  LoginSlot,
  PasskeySlot,
  PassphraseSlot,
  RecoverySlot,
} from '../src/types/protocol';
import type { SealedKey } from '../src/types/keys';
import { findReminder } from '@ensydo/kernel';
import { canonicalId, mayNeedRekey } from './internal';
import { PAYLOAD_SCHEMA } from '@ensydo/kernel';
import type { Payload } from '../src/types/schema';
import type { LocalRecord } from '../src/types/sync/storage';
// What origin/main's keys.ts (todo's labels, before d5xdrCQS) made from the inputs below: IDs,
// keys and slots as prod has them. Never regenerate it with the current code.
import old from './legacy-labels.fixture.json';

const bytes = (from: number) => Uint8Array.from({ length: 32 }, (_, i) => from + i);
const mk = bytes(1);
const listIdKey = bytes(101);
const prf = bytes(201);
const local = bytes(51);
const U = '00000000-0000-4000-8000-0000000000a1';
const L = '00000000-0000-4000-8000-0000000000b1';
const T = '00000000-0000-4000-8000-0000000000c1';
const email = 'ann@example.com';
const password = 'correct horse';
const recoveryKey = 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789';
const FAST: KdfParams = { alg: 'argon2id13', opslimit: 1, memlimit: 1024 * 1024 };
/** The fixture's slots, typed (JSON reads `alg` as a string). */
const slots = old.slots as unknown as {
  passphrase: PassphraseSlot;
  login: LoginSlot;
  recovery: RecoverySlot;
  passkey: PasskeySlot;
  sealed: SealedKey;
};
const blob = { v: 2 as const, passphrase: slots.passphrase, recovery: slots.recovery };

describe("todo's labels are still read as they were made", () => {
  it('derives the old ID key, reminder key and login keys exactly', async () => {
    expect(await toBase64(await deriveOldIdKey(mk))).toBe(old.idKey);
    expect(await toBase64(await deriveOldReminderKey(mk))).toBe(old.reminderKey);
    const login = await deriveOldLoginKeys(email, password);
    expect(login.authKey).toBe(old.loginAuth);
    expect(await toBase64(login.wrapKey)).toBe(old.loginWrap);
  });

  it('works out the old IDs it looks up by', async () => {
    const oldIdKey = await deriveOldIdKey(mk);
    expect(await oldKeyedRecordIds.seen(oldIdKey, L, 'ep1')).toBe(old.ids.seen);
    expect(await oldKeyedRecordIds.seen(oldIdKey, L)).toBe(old.ids.seenNoEpoch);
    expect(await oldKeyedRecordIds.looked(oldIdKey, L, 'ep1')).toBe(old.ids.looked);
    expect(await oldKeyedRecordIds.member(listIdKey, U)).toBe(old.ids.member);
    expect(await oldKeyedRecordIds.foldedArea(oldIdKey, L)).toBe(old.ids.foldedArea);
    expect(await oldPersonalAreaIds(oldIdKey, U)).toEqual([
      old.ids.personalArea,
      old.ids.personalAreaNoSpace,
    ]);
    expect(await oldDerivedIds.moved(T, L)).toBe(old.ids.moved);
    expect(await oldDerivedIds.occurrence(T, '2026-11-14', 'h1')).toBe(old.ids.occurrence);
  });

  it('opens slots sealed with them, and nothing else does', async () => {
    // Passphrase: and the relabeled copy opens with the same passphrase under the new labels.
    const opened = await openPassphraseSlot(blob, 'pass phrase');
    expect(opened.masterKey).toEqual(mk);
    expect(opened.relabeled?.labels).toBe(SLOT_LABELS);
    expect(opened.relabeled?.salt).toBe(slots.passphrase.salt);
    const again = await openPassphraseSlot(
      keyBlob(opened.relabeled!, blob.recovery),
      'pass phrase',
    );
    expect(again).toEqual({ masterKey: mk, relabeled: null });
    await expect(openPassphraseSlot(blob, 'wrong')).rejects.toThrow(WrongPassphraseError);
    // A tag doesn't make an old slot open with the new AAD.
    await expect(
      openPassphraseSlot(
        keyBlob({ ...slots.passphrase, labels: SLOT_LABELS }, blob.recovery),
        'pass phrase',
      ),
    ).rejects.toThrow(WrongPassphraseError);

    // Login slot: the old wrapKey only.
    const loginBlob = keyBlob(slots.login, blob.recovery);
    const keys = await deriveAllLoginKeys(email, password, PARAMS_BEFORE);
    expect(await unwrapWithLoginKey(loginBlob, keys.wrapKey, keys.old!.wrapKey)).toEqual(mk);
    // An account on Ensydo's labels (the server says 2) runs Argon2id once: no old keys.
    expect(await deriveAllLoginKeys(email, password, { kdf: LOGIN_KDF, labels: 2 })).toEqual({
      authKey: keys.authKey,
      wrapKey: keys.wrapKey,
      kdf: LOGIN_KDF,
    });
    expect(loginSlotParams(slots.login)).toEqual(PARAMS_BEFORE);
    await expect(unwrapWithLoginKey(loginBlob, keys.wrapKey)).rejects.toThrow(WrongPassphraseError);

    // Recovery slot (every backup made before): readable for good.
    expect(await unwrapRecoverySlot(slots.recovery, recoveryKey)).toEqual(mk);
    await expect(
      unwrapRecoverySlot(slots.recovery, 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6780'),
    ).rejects.toThrow(WrongRecoveryKeyError);

    // Passkey slot: the output for todo's PRF input (`second`), never the new one's.
    const newPrf = bytes(150);
    expect(await unwrapWithPasskey(slots.passkey, newPrf, 'cred1', prf)).toEqual(mk);
    await expect(unwrapWithPasskey(slots.passkey, prf, 'cred1')).rejects.toThrow(WrongPasskeyError);
    await expect(unwrapWithPasskey(slots.passkey, newPrf, 'cred2', prf)).rejects.toThrow(
      WrongPasskeyError,
    );

    // A device's sealed master key: opens, says it's old.
    expect(await openKeyLabelled(local, slots.sealed, `device:${U}`)).toEqual({
      key: mk,
      old: true,
    });
    expect(await openKey(local, slots.sealed, `device:${U}`)).toEqual(mk);
    expect(await openKey(local, slots.sealed, 'device:other')).toBeUndefined();
  });

  it('finds a reminder by a token made with the old key (a push or email sent before)', async () => {
    const records = [{ spaceId: L, id: T, payload: { type: 'item' } }] as unknown as LocalRecord[];
    const key = await deriveReminderKey(mk);
    const oldKey = await deriveOldReminderKey(mk);
    const at = 1794700000000;
    expect(await findReminder(records, key, old.reminderToken, at)).toBeNull();
    expect(await findReminder(records, key, old.reminderToken, at, oldKey)).toEqual({
      spaceId: L,
      itemId: T,
    });
    expect(await findReminder(records, key, await reminderToken(key, T, at), at, oldKey)).toEqual({
      spaceId: L,
      itemId: T,
    });
  });

  it('tells the three ID generations apart by their bits', async () => {
    const idKey = await deriveIdKey(mk);
    const current = await settingsRecordId(idKey);
    for (const id of [old.ids.settings, old.ids.key, old.ids.member, old.ids.habitLogList]) {
      expect(isOldKeyedId(id)).toBe(true);
      expect(isOldDerivedId(id)).toBe(true);
      expect(isLegacyDerivedId(id)).toBe(false);
    }
    expect(isOldDerivedId(current)).toBe(false);
    expect(current[19]).toMatch(/[cd]/);
    expect(isLegacyDerivedId(old.ids.moved)).toBe(true);
    // Random IDs are v4: none of them.
    expect(isOldDerivedId('3f2c1a9e-5b7d-4c1e-9a2b-0c4d5e6f7a8b')).toBe(false);
  });
});

describe("Ensydo's labels", () => {
  it('make a different value from every old one', async () => {
    const idKey = await deriveIdKey(mk);
    expect(await toBase64(idKey)).not.toBe(old.idKey);
    expect(await toBase64(await deriveReminderKey(mk))).not.toBe(old.reminderKey);
    const login = await deriveLoginKeys(email, password, LOGIN_KDF);
    expect(login.authKey).not.toBe(old.loginAuth);
    expect(await toBase64(await listIdKeyFor(idKey, L))).not.toBe(old.ids.listIdKey);
    const now: Record<string, string> = {
      key: await keyRecordId(idKey, L, 3),
      settings: await settingsRecordId(idKey),
      contact: await contactRecordId(idKey, U),
      read: await readRecordId(idKey, T),
      follow: await followRecordId(idKey, T),
      notify: await notifyRecordId(idKey, L),
      seen: await seenRecordId(idKey, L, 'ep1'),
      looked: await lookedRecordId(idKey, L, 'ep1'),
      reminderSeen: await reminderSeenRecordId(idKey, T),
      device: await deviceRecordId(idKey, 'dev1'),
      habitLogPersonal: await habitLogRecordId(idKey, T, U, 2026),
      habitLogList: await habitLogRecordId(listIdKey, T, U, 2026),
      habitPrefs: await habitPrefsRecordId(idKey, T),
      owner: await ownerRecordId(idKey, L),
      invited: await invitedRecordId(idKey, L, 'bob@example.com'),
      member: await memberRecordId(listIdKey, U),
      foldedArea: await foldedAreaId(idKey, L),
      personalArea: await personalAreaId(idKey, U),
      placement: await placementRecordId(idKey, L),
      agent: await agentRecordId(idKey, U),
      moved: await movedRecordId(T, L),
      occurrence: await occurrenceRecordId(T, '2026-11-14', 'h1'),
    };
    for (const [name, id] of Object.entries(now)) {
      expect(id, name).not.toBe((old.ids as Record<string, string>)[name]);
      expect(isOldKeyedId(id), name).toBe(false);
    }
    // Golden values: an accidental change of a label or the bits goes red here.
    expect(now).toMatchSnapshot();
    expect({
      idKey: await toBase64(idKey),
      reminderKey: await toBase64(await deriveReminderKey(mk)),
      token: await reminderToken(await deriveReminderKey(mk), T, 1794700000000),
      login: login.authKey,
      fingerprint: await fingerprint({ publicKey: await toBase64(bytes(7)) }),
    }).toMatchSnapshot();
  });

  it('seal slots with the tag, which open with the new labels only', async () => {
    const passphrase = await wrapMasterKey(mk, 'pass phrase', FAST);
    const keys = await deriveAllLoginKeys(email, password, PARAMS_BEFORE);
    const login = await wrapWithLoginKey(mk, keys.wrapKey, keys.kdf);
    expect(loginSlotParams(login)).toEqual({ kdf: LOGIN_KDF, labels: 2 });
    const recovery = await wrapWithRecoveryKey(mk, recoveryKey);
    const passkey = await wrapWithPasskey(mk, prf, 'cred1');
    for (const slot of [passphrase, login, recovery, passkey]) {
      expect(slot.labels).toBe(SLOT_LABELS);
      expect(oldSlot(slot)).toBe(false);
    }
    expect(oldSlot(slots.passphrase)).toBe(true);
    expect(await unwrapWithLoginKey(keyBlob(login, recovery), keys.wrapKey)).toEqual(mk);
    // Tagged, the old key doesn't open it.
    await expect(
      unwrapWithLoginKey(keyBlob(login, recovery), keys.old!.wrapKey, keys.old!.wrapKey),
    ).rejects.toThrow(WrongPassphraseError);
    expect(await unwrapRecoverySlot(recovery, recoveryKey)).toEqual(mk);
    // Without its tag (a server dropping it) it doesn't open: nothing reads it with todo's.
    const { labels: _, ...stripped } = recovery;
    await expect(unwrapRecoverySlot(stripped, recoveryKey)).rejects.toThrow(WrongRecoveryKeyError);
    expect(await unwrapWithPasskey(passkey, prf, 'cred1', bytes(150))).toEqual(mk);
    expect(await fromBase64(old.loginWrap)).toEqual(keys.old!.wrapKey);
  });
});

describe('moving what main had under todo’s labels before it was released', () => {
  it("a list's view link record (todo-dev's) moves to its new ID", async () => {
    const idKey = await deriveIdKey(mk);
    const oldIdKey = await deriveOldIdKey(mk);
    const was = await hashId(oldIdKey, 'todo view link record', L, 0xe0, 0x1f);
    const payload = {
      type: 'viewLink',
      schema: PAYLOAD_SCHEMA,
      t: '',
      fields: { list: L, link: 'k', token: 't', secret: 's' },
    } as Payload;
    const ctx = {
      personalSpace: U,
      idKey,
      oldIdKey,
      epoch: undefined,
      listIdKey: () => Promise.resolve(null),
    };
    expect(mayNeedRekey({ id: was, payload })).toBe(true);
    expect(await canonicalId(ctx, { spaceId: U, id: was, payload })).toBe(
      await viewLinkRecordId(idKey, L),
    );
  });
});
