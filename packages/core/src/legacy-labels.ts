/**
 * The crypto labels from before the rename to Ensydo (todo's), read but never written: key slots
 * sealed with them, record IDs derived with them, reminder tokens made with them, until each moved
 * (d5xdrCQS; the server's `cli.js old-labels` counts what's left per account). Delete this file
 * once that count is 0 (the recovery slot's labels stay: backups made before carry it).
 */
import { utf8 } from './encoding';
import {
  deriveLoginKeys,
  derivedId,
  LOGIN_KDF,
  loginSlotKdf,
  hashId,
  loginKeysWith,
  open,
  passkeyWrappingKey,
  WrongPasskeyError,
} from './keys';
import type { KdfParams, LoginParams, LoginSlot, PasskeySlot } from './protocol';
import { sodium } from './sodium';

/** The strings, for keys.ts's readers of what they sealed. */
export const OLD_LABELS = {
  recoveryKey: 'todo recovery key v1',
  sealedKey: 'todo sealed key v1',
  viewLink: 'todo view link v1',
} as const;

/** The AADs of key slots sealed with todo's labels (no `labels` tag on the slot). */
export const OLD_AAD = {
  passphrase: utf8('todo key blob v2 passphrase'),
  recovery: utf8('todo key blob v2 recovery'),
  login: utf8('todo key blob v2 login'),
};

/**
 * The login keys of a password with todo's labels: the server may still have this authKey's
 * hash (it takes it once and keeps the new one's, routes/auth.ts), the login slot be sealed with
 * this wrapKey. Only accounts on LOGIN_KDF have them (moving to other parameters drops them).
 */
export function deriveOldLoginKeys(
  email: string,
  password: string,
  kdf: KdfParams = LOGIN_KDF,
): Promise<{ authKey: string; wrapKey: Uint8Array }> {
  return loginKeysWith(
    email,
    password,
    { salt: 'todo login salt', auth: 'todoauth', wrap: 'todowrap' },
    kdf,
  );
}

/**
 * What clients derive from a login password with the account's parameters (LoginParams): the
 * keys from Ensydo's labels, and in `old` todo's, which the server and the login slot of an
 * account from before may still go by (server passwords.ts verifyLogin, keys.ts
 * unwrapWithLoginKey): only for `labels` 1, a second Argon2id run. `kdf` is what both ran with.
 */
export interface LoginKeys {
  authKey: string;
  wrapKey: Uint8Array;
  kdf: KdfParams;
  old?: { authKey: string; wrapKey: Uint8Array };
}

export async function deriveAllLoginKeys(
  email: string,
  password: string,
  params: LoginParams,
): Promise<LoginKeys> {
  const now = await deriveLoginKeys(email, password, params.kdf);
  if (params.labels === 2) return { ...now, kdf: params.kdf };
  return { ...now, kdf: params.kdf, old: await deriveOldLoginKeys(email, password, params.kdf) };
}

/**
 * What a login slot the client holds opens with (offline too): its parameters, and todo's labels
 * as well unless the slot says Ensydo's.
 */
export const loginSlotParams = (slot: LoginSlot): LoginParams => ({
  kdf: loginSlotKdf(slot),
  labels: slot.labels === 2 ? 2 : 1,
});

/** The PRF input passkey slots were sealed for before (asked for as `eval.second`). */
export const OLD_PASSKEY_PRF_INPUT = utf8('todo unlock v1');

/** Opens a passkey slot sealed with todo's labels, with the PRF output for OLD_PASSKEY_PRF_INPUT. */
export async function openOldPasskeySlot(
  slot: PasskeySlot,
  prfOutput: Uint8Array,
  credentialId: string,
): Promise<Uint8Array> {
  const key = await passkeyWrappingKey(prfOutput, 'todopkey');
  try {
    const mk = await open(key, slot, utf8(`todo key blob v2 passkey\0${credentialId}`));
    if (!mk) throw new WrongPasskeyError();
    return mk;
  } finally {
    (await sodium()).memzero(key);
  }
}

/** The reminder key tokens were made with before: `crypto_kdf(MK, 1, "todormnd")`. */
export async function deriveOldReminderKey(masterKey: Uint8Array): Promise<Uint8Array> {
  const s = await sodium();
  return s.crypto_kdf_derive_from_key(32, 1, 'todormnd', masterKey);
}

/** A reminder's token made with the old key (oldReminderKey) and todo's label. */
export function oldReminderToken(
  s: Awaited<ReturnType<typeof sodium>>,
  key: Uint8Array,
  itemId: string,
  at: number,
): string {
  return s.to_hex(s.crypto_generichash(16, utf8(`todo reminder\0${itemId}\0${at}`), key));
}

/** The ID key personal records were derived with before: `crypto_kdf(MK, 1, "todorcid")`. */
export async function deriveOldIdKey(masterKey: Uint8Array): Promise<Uint8Array> {
  const s = await sodium();
  return s.crypto_kdf_derive_from_key(32, 1, 'todorcid', masterKey);
}

/** A record ID keyed with todo's labels: variant bits 111 (the fourth group starts with e or f). */
const oldKeyedId = (key: Uint8Array, label: string, input: string) =>
  hashId(key, `todo ${label} record`, input, 0xe0, 0x1f);

/**
 * The record IDs derived with todo's labels that something still looks up by ID (the rest move by
 * what's in them, rekey.ts): keyed with the old ID key (deriveOldIdKey) or a list's ID key.
 */
export const oldKeyedRecordIds = {
  seen: (oldIdKey: Uint8Array, spaceId: string, epoch?: string) =>
    oldKeyedId(oldIdKey, 'seen', epoch ? `${spaceId}:${epoch}` : spaceId),
  looked: (oldIdKey: Uint8Array, spaceId: string, epoch?: string) =>
    oldKeyedId(oldIdKey, 'looked', epoch ? `${spaceId}:${epoch}` : spaceId),
  member: (listIdKey: Uint8Array, userId: string) => oldKeyedId(listIdKey, 'member', userId),
  foldedArea: (oldIdKey: Uint8Array, listId: string) => oldKeyedId(oldIdKey, 'folded area', listId),
};

/**
 * The IDs a user's "Personal" area may have from before (nesting.ts ensurePersonalArea): with
 * todo's labels, with and (made before the personal space) without the personal space in it. Areas are
 * spaces, so their IDs never move.
 */
export async function oldPersonalAreaIds(
  oldIdKey: Uint8Array,
  personalSpace: string,
): Promise<string[]> {
  return [
    await oldKeyedId(oldIdKey, 'personal area', personalSpace),
    await oldKeyedId(oldIdKey, 'personal area', ''),
  ];
}

/** Moved copies' and completed occurrences' IDs from before: unkeyed, todo's labels. */
export const oldDerivedIds = {
  moved: (recordId: string, underId: string) =>
    derivedId('todo moved record', `${recordId}:${underId}`),
  occurrence: (itemId: string, date: string, dueTime: string) =>
    derivedId('todo occurrence record', `${itemId}:${date}:${dueTime}`),
};

/**
 * How derived record IDs were made before they were keyed: unkeyed hashes of
 * public values, which the server could work out (and match between people). Only to find and
 * move such records (rekey.ts) while their copies are still around.
 */
export const legacyRecordIds = {
  seen: (personalSpace: string, spaceId: string, epoch?: string) =>
    derivedId(
      'todo seen record',
      epoch ? `${personalSpace}:${spaceId}:${epoch}` : `${personalSpace}:${spaceId}`,
    ),
  looked: (personalSpace: string, spaceId: string, epoch?: string) =>
    derivedId(
      'todo looked record',
      epoch ? `${personalSpace}:${spaceId}:${epoch}` : `${personalSpace}:${spaceId}`,
    ),
  member: (listId: string, userId: string) =>
    derivedId('todo member record', `${listId}:${userId}`),
};
