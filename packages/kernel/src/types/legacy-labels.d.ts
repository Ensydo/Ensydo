import { OLD_AAD, OLD_LABELS, OLD_PASSKEY_PRF_INPUT } from '../data/legacy-labels';
export { OLD_AAD, OLD_LABELS, OLD_PASSKEY_PRF_INPUT };
import type { KdfParams, LoginParams, LoginSlot, PasskeySlot } from './protocol';
import { sodium } from './sodium';
/**
 * The login keys of a password with todo's labels: the server may still have this authKey's
 * hash (it takes it once and keeps the new one's, routes/auth.ts), the login slot be sealed with
 * this wrapKey. Only accounts on LOGIN_KDF have them (moving to other parameters drops them).
 */
export declare function deriveOldLoginKeys(
  email: string,
  password: string,
  kdf?: KdfParams,
): Promise<{
  authKey: string;
  wrapKey: Uint8Array;
}>;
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
  old?: {
    authKey: string;
    wrapKey: Uint8Array;
  };
}
export declare function deriveAllLoginKeys(
  email: string,
  password: string,
  params: LoginParams,
): Promise<LoginKeys>;
/**
 * What a login slot the client holds opens with (offline too): its parameters, and todo's labels
 * as well unless the slot says Ensydo's.
 */
export declare const loginSlotParams: (slot: LoginSlot) => LoginParams;
/** Opens a passkey slot sealed with todo's labels, with the PRF output for OLD_PASSKEY_PRF_INPUT. */
export declare function openOldPasskeySlot(
  slot: PasskeySlot,
  prfOutput: Uint8Array,
  credentialId: string,
): Promise<Uint8Array>;
/** The reminder key tokens were made with before: `crypto_kdf(MK, 1, "todormnd")`. */
export declare function deriveOldReminderKey(masterKey: Uint8Array): Promise<Uint8Array>;
/** A reminder's token made with the old key (oldReminderKey) and todo's label. */
export declare function oldReminderToken(
  s: Awaited<ReturnType<typeof sodium>>,
  key: Uint8Array,
  itemId: string,
  at: number,
): string;
/** The ID key personal records were derived with before: `crypto_kdf(MK, 1, "todorcid")`. */
export declare function deriveOldIdKey(masterKey: Uint8Array): Promise<Uint8Array>;
/**
 * The record IDs derived with todo's labels that something still looks up by ID (the rest move by
 * what's in them, rekey.ts): keyed with the old ID key (deriveOldIdKey) or a list's ID key.
 */
export declare const oldKeyedRecordIds: {
  seen: (oldIdKey: Uint8Array, spaceId: string, epoch?: string) => Promise<string>;
  looked: (oldIdKey: Uint8Array, spaceId: string, epoch?: string) => Promise<string>;
  member: (listIdKey: Uint8Array, userId: string) => Promise<string>;
  foldedArea: (oldIdKey: Uint8Array, listId: string) => Promise<string>;
};
/**
 * The IDs a user's "Personal" area may have from before (nesting.ts ensurePersonalArea): with
 * todo's labels, with and (made before the personal space) without the personal space in it. Areas are
 * spaces, so their IDs never move.
 */
export declare function oldPersonalAreaIds(
  oldIdKey: Uint8Array,
  personalSpace: string,
): Promise<string[]>;
/** Moved copies' and completed occurrences' IDs from before: unkeyed, todo's labels. */
export declare const oldDerivedIds: {
  moved: (recordId: string, underId: string) => Promise<string>;
  occurrence: (itemId: string, date: string, dueTime: string) => Promise<string>;
};
/**
 * How derived record IDs were made before they were keyed: unkeyed hashes of
 * public values, which the server could work out (and match between people). Only to find and
 * move such records (rekey.ts) while their copies are still around.
 */
export declare const legacyRecordIds: {
  seen: (personalSpace: string, spaceId: string, epoch?: string) => Promise<string>;
  looked: (personalSpace: string, spaceId: string, epoch?: string) => Promise<string>;
  member: (listId: string, userId: string) => Promise<string>;
};
