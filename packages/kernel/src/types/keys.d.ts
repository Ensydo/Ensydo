import {
  AGENT_KEY_PREFIX,
  API_KEY_PREFIX,
  DEFAULT_KDF,
  KDF_FLOOR_MEMLIMIT,
  KEY_BYTES,
  KdfMemoryError,
  LOGIN_KDF,
  PARAMS_BEFORE,
  PASSKEY_PRF_INPUT,
  SLOT_LABELS,
  WrongAgentCodeError,
  WrongApiKeyError,
  WrongDeviceLinkError,
  WrongPasskeyError,
  WrongPassphraseError,
  WrongRecoveryKeyError,
  WrongSenderError,
} from '../data/keys';
export {
  AGENT_KEY_PREFIX,
  API_KEY_PREFIX,
  DEFAULT_KDF,
  KDF_FLOOR_MEMLIMIT,
  KEY_BYTES,
  KdfMemoryError,
  LOGIN_KDF,
  PARAMS_BEFORE,
  PASSKEY_PRF_INPUT,
  SLOT_LABELS,
  WrongAgentCodeError,
  WrongApiKeyError,
  WrongDeviceLinkError,
  WrongPasskeyError,
  WrongPassphraseError,
  WrongRecoveryKeyError,
  WrongSenderError,
};
import { reminderTokenWith } from '../shell/keys';
export { reminderTokenWith };
import * as v from 'valibot';
import {
  type KdfParams,
  type KeyBlob,
  type LoginParams,
  type LoginSlot,
  type PasskeySlot,
  type PassphraseSlot,
  type RecoverySlot,
} from './protocol';
import { sodium } from './sodium';
import type * as Pq from './pq';
/**
 * The parameters to try, strongest first: DEFAULT_KDF, then half the memory and twice the passes
 * (the same work), down to KDF_FLOOR_MEMLIMIT.
 */
export declare function kdfFallbacks(target?: KdfParams): KdfParams[];
/**
 * Whether a passphrase slot's parameters are as strong as DEFAULT_KDF's: as much work (passes ×
 * memory) with at least the floor's memory. A slot from a device that had to step down counts,
 * so a stronger device never wraps it again with more memory than that device has.
 */
export declare const strongEnough: (kdf: KdfParams, target?: KdfParams) => boolean;
/** Whether a key slot was sealed with todo's labels (legacy-labels.ts) and wants sealing again. */
export declare const oldSlot: (slot: { labels?: number }) => boolean;
/** A random 32-byte key: the master key or a space key. */
export declare function generateKey(): Promise<Uint8Array>;
export declare function deriveKek(
  passphrase: string,
  salt: Uint8Array,
  params: KdfParams,
): Promise<Uint8Array>;
/** XChaCha20-Poly1305 with a random nonce (also legacy-labels.ts's). */
export declare function seal(
  key: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
): Promise<{
  nonce: string;
  ciphertext: string;
}>;
/** Returns undefined if the key or the AAD don't match. */
export declare function open(
  key: Uint8Array,
  sealed: {
    nonce: string;
    ciphertext: string;
  },
  aad: Uint8Array,
): Promise<Uint8Array | undefined>;
/**
 * Encrypts the master key with a key derived from the passphrase (slow: Argon2id). A device that
 * can't allocate `params`' memory steps down (kdfFallbacks); the slot says what ran. Throws
 * KdfMemoryError when not even the floor fits.
 */
export declare function wrapMasterKey(
  masterKey: Uint8Array,
  passphrase: string,
  params?: KdfParams,
): Promise<PassphraseSlot>;
export declare const sameKdf: (a: KdfParams, b: KdfParams) => boolean;
/**
 * Whether login parameters are fit to derive with or to store: at least LOGIN_KDF's work with at
 * least the floor's memory, and within KdfParamsSchema's bounds. A server can't talk a client
 * into a cheaper hash of the password than everyone had before (clients check what /params says),
 * and a client can't give an account parameters other devices would refuse (the server checks).
 */
export declare const acceptableLoginKdf: (kdf: KdfParams) => boolean;
/** A server's answer to POST /api/auth/password/params, if it's one to derive with. */
export declare function checkedLoginParams(answer: unknown): LoginParams | null;
/** The parameters a login slot's wrapKey was derived with. */
export declare const loginSlotKdf: (slot: LoginSlot) => KdfParams;
export declare function deriveLoginKeys(
  email: string,
  password: string,
  kdf: KdfParams,
): Promise<{
  authKey: string;
  wrapKey: Uint8Array;
}>;
/**
 * Keys for a new login password, or the same password's on stronger parameters (the move):
 * `target` (DEFAULT_KDF), or less memory and more passes on a device that can't allocate it
 * (kdfFallbacks, as wrapMasterKey). `kdf` says what ran; the server stores it with the hash.
 * Throws KdfMemoryError when not even the floor fits.
 */
export declare function newLoginKeys(
  email: string,
  password: string,
  target?: KdfParams,
): Promise<{
  authKey: string;
  wrapKey: Uint8Array;
  kdf: KdfParams;
}>;
/**
 * Encrypts the master key with the login password's wrapKey (fast: already derived). `kdf` is
 * what the wrapKey was derived with; a slot on LOGIN_KDF doesn't say it (as before the parameters were stored, so
 * older apps read it the same).
 */
export declare function wrapWithLoginKey(
  masterKey: Uint8Array,
  wrapKey: Uint8Array,
  kdf: KdfParams,
): Promise<LoginSlot>;
/**
 * Throws WrongPassphraseError if the key doesn't match (e.g. the password was reset). A slot
 * sealed with todo's labels opens with `oldWrapKey` (the same password's, legacy-labels.ts
 * deriveOldLoginKeys) only.
 */
export declare function unwrapWithLoginKey(
  blob: KeyBlob,
  wrapKey: Uint8Array,
  oldWrapKey?: Uint8Array,
): Promise<Uint8Array>;
/** Whether the blob is unlocked by the login password rather than a separate passphrase. */
export declare const usesLoginKey: (blob: KeyBlob) => boolean;
/** Throws WrongPassphraseError if the passphrase doesn't match. */
export declare function unwrapMasterKey(blob: KeyBlob, passphrase: string): Promise<Uint8Array>;
/**
 * The master key from the passphrase slot, and for a slot sealed with todo's labels the same
 * slot sealed again with Ensydo's (`relabeled`: same salt, so the same Argon2 run, a new nonce;
 * opened again before it's handed out), for the caller to save. Throws WrongPassphraseError.
 */
export declare function openPassphraseSlot(
  blob: KeyBlob,
  passphrase: string,
): Promise<{
  masterKey: Uint8Array;
  relabeled: PassphraseSlot | null;
}>;
/** A new random recovery key, formatted for display: "ABCD-EFGH-…" (8 groups of 4). */
export declare function generateRecoveryKey(): Promise<string>;
/**
 * Parses a recovery key as typed or pasted: ignores case, spaces and dashes, and reads the
 * look-alikes O, I and L as 0, 1 and 1. Throws WrongRecoveryKeyError if it can't be one.
 */
export declare function parseRecoveryKey(input: string): Uint8Array;
/** True if two inputs are the same recovery key, however they were typed. */
export declare function sameRecoveryKey(a: string, b: string): boolean;
/** The key a recovery key wraps the master key with; `label`: todo's for an old slot. */
export declare function recoveryWrappingKey(
  recoveryKey: string,
  label?: string,
): Promise<Uint8Array>;
export declare function wrapWithRecoveryKey(
  masterKey: Uint8Array,
  recoveryKey: string,
): Promise<RecoverySlot>;
/** Throws WrongRecoveryKeyError if the recovery key doesn't match. */
export declare function unwrapWithRecoveryKey(
  blob: KeyBlob,
  recoveryKey: string,
): Promise<Uint8Array>;
/**
 * The same with the slot alone (a backup holds only this one). A slot sealed with todo's labels
 * (any backup made before the rename to Ensydo) opens with them, for good.
 */
export declare function unwrapRecoverySlot(
  slot: RecoverySlot,
  recoveryKey: string,
): Promise<Uint8Array>;
/**
 * The key that wraps the master key for a passkey, from its PRF output (32 bytes, high-entropy,
 * so a KDF without stretching is enough).
 */
export declare function passkeyWrappingKey(
  prfOutput: Uint8Array,
  context?: string,
): Promise<Uint8Array>;
/** Encrypts the master key for a passkey, with the PRF output it gave for PASSKEY_PRF_INPUT. */
export declare function wrapWithPasskey(
  masterKey: Uint8Array,
  prfOutput: Uint8Array,
  credentialId: string,
): Promise<PasskeySlot>;
/**
 * Throws WrongPasskeyError if the PRF output doesn't open the slot. A slot sealed with todo's
 * labels opens with the output for todo's input only (`oldPrfOutput`, the request's `second`).
 */
export declare function unwrapWithPasskey(
  slot: PasskeySlot,
  prfOutput: Uint8Array,
  credentialId: string,
  oldPrfOutput?: Uint8Array | null,
): Promise<Uint8Array>;
/**
 * Adding a device from an unlocked one (device link v2, oy3ABmLw; pq.ts has how): the new device
 * makes a one-time X-Wing key pair, posts the public key with its link and shows only the key's
 * hash (deviceLinkKeyHash) in a QR code; the unlocked device fetches the key, checks it against
 * the hash and seals the master key to it. The KEM loads on first use (pq.ts).
 */
export declare const newDeviceLinkKey: typeof Pq.newDeviceLinkKey;
export declare const deviceLinkKeyHash: typeof Pq.deviceLinkKeyHash;
export declare const deviceLinkSecret: typeof Pq.deviceLinkSecret;
export declare const sealForDevice: typeof Pq.sealForDevice;
export declare const openFromDevice: typeof Pq.openFromDevice;
/** What a pairing hands an agent, encrypted with the code's key (docs/decisions.md). */
declare const AgentPairingPayloadSchema: v.ObjectSchema<
  {
    readonly v: v.LiteralSchema<1, undefined>;
    readonly agentId: v.StringSchema<undefined>;
    /** The agent's master key, base64 */
    readonly masterKey: v.SchemaWithPipe<
      readonly [v.StringSchema<undefined>, v.Base64Action<string, undefined>]
    >;
    /** What its owner called it */
    readonly name: v.SchemaWithPipe<
      readonly [v.StringSchema<undefined>, v.MaxLengthAction<string, 200, undefined>]
    >;
    /** Its owner, whose keys the agent pins (the post-quantum one since oy3ABmLw) */
    readonly owner: v.ObjectSchema<
      {
        readonly id: v.StringSchema<undefined>;
        readonly email: v.NullableSchema<v.StringSchema<undefined>, undefined>;
        readonly publicKey: v.StringSchema<undefined>;
        readonly kemPublicKey: v.OptionalSchema<v.StringSchema<undefined>, undefined>;
      },
      undefined
    >;
  },
  undefined
>;
export type AgentPairingPayload = v.InferOutput<typeof AgentPairingPayloadSchema>;
/**
 * A one-time code that pairs an agent: the code (base64url, 32 random bytes) for the agent's
 * machine, `auth` for the server and the payload sealed with the code's other key.
 */
export declare function newAgentPairing(payload: AgentPairingPayload): Promise<{
  code: string;
  auth: string;
  sealed: SealedKey;
}>;
/** What the agent shows the server for its code; throws WrongAgentCodeError for a malformed one. */
export declare function agentPairingAuth(code: string): Promise<string>;
/**
 * Opens a pairing with its code. Throws WrongAgentCodeError unless it was sealed with this code
 * for `agentId` (the agent the server gave the session for).
 */
export declare function openAgentPairing(
  code: string,
  agentId: string,
  sealed: SealedKey,
): Promise<AgentPairingPayload>;
/**
 * A new API key for `userId`: `apiKey` to show once, and for POST /api/api-keys its `id`, `auth`,
 * the master key sealed with the key's other half, and the name sealed with the master key.
 */
export declare function newApiKey(
  userId: string,
  masterKey: Uint8Array,
  name: string,
): Promise<{
  apiKey: string;
  id: string;
  auth: string;
  sealed: SealedKey;
  name: SealedKey;
}>;
/** What a script shows the server for its key; throws WrongApiKeyError for a malformed one. */
export declare function apiKeyAuth(apiKey: string): Promise<string>;
/**
 * Opens the master key the server handed out for an API key. Throws WrongApiKeyError unless it
 * was sealed with this key for `userId` and `keyId` (what the server gave the session for).
 */
export declare function openApiKey(
  apiKey: string,
  userId: string,
  keyId: string,
  sealed: SealedKey,
): Promise<Uint8Array>;
/** An API key's name, sealed with a key derived from the master key (the server can't read it). */
export declare function sealApiKeyName(
  masterKey: Uint8Array,
  keyId: string,
  name: string,
): Promise<SealedKey>;
/** The name of an API key, or null if it doesn't open (not this account's). */
export declare function openApiKeyName(
  masterKey: Uint8Array,
  keyId: string,
  sealed: SealedKey,
): Promise<string | null>;
/**
 * A new agent key: `agentKey` to show once, and for POST /api/agents/:id/keys its `id`, `auth`,
 * the pairing payload sealed with the key's other half (bound to the agent and the key's ID), and
 * the name sealed with the agent's master key (as an API key's name).
 */
export declare function newAgentKey(
  payload: AgentPairingPayload,
  name: string,
): Promise<{
  agentKey: string;
  id: string;
  auth: string;
  sealed: SealedKey;
  name: SealedKey;
}>;
/** What an agent's machine shows the server for its key; throws WrongApiKeyError for a malformed one. */
export declare function agentKeyAuth(agentKey: string): Promise<string>;
/**
 * Opens the pairing payload the server handed out for an agent key. Throws WrongApiKeyError unless
 * it was sealed with this key for `agentId` and `keyId` (what the server gave the session for).
 */
export declare function openAgentKey(
  agentKey: string,
  agentId: string,
  keyId: string,
  sealed: SealedKey,
): Promise<AgentPairingPayload>;
/** The record where a person keeps one of their agents (name and master key), one per agent. */
export declare function agentRecordId(key: IdKeySource, agentId: string): Promise<string>;
/** A stored, encrypted key: { nonce, ciphertext }, both base64. */
export interface SealedKey {
  nonce: string;
  ciphertext: string;
}
/** Encrypts a key with another one, bound to a context string (e.g. "device:<user id>"). */
export declare function sealKey(
  wrappingKey: Uint8Array,
  key: Uint8Array,
  context: string,
): Promise<SealedKey>;
/** Returns undefined if the wrapping key or the context don't match. */
export declare function openKey(
  wrappingKey: Uint8Array,
  sealed: SealedKey,
  context: string,
): Promise<Uint8Array | undefined>;
/**
 * openKey, saying whether it was sealed with todo's label (a device's copy from before
 * the rename to Ensydo), so the caller seals it again (sealKey).
 */
export declare function openKeyLabelled(
  wrappingKey: Uint8Array,
  sealed: SealedKey,
  context: string,
): Promise<
  | {
      key: Uint8Array;
      old: boolean;
    }
  | undefined
>;
/**
 * What the personal space's derived record IDs are keyed with: the user's ID key (deriveIdKey), or
 * an engine that has it (SyncEngine.idKey).
 */
export type IdKeySource =
  | Uint8Array
  | {
      idKey(): Promise<Uint8Array>;
    };
/** The ID of the record holding a space's key `version`; deterministic, so devices converge on it. */
export declare function keyRecordId(
  key: IdKeySource,
  spaceId: string,
  version: number,
): Promise<string>;
/**
 * The ID of the record holding the key a profile share brought for a space (its only version, 1):
 * apart from the list keys' (keyRecordId), so such a key never takes a list's place, and a list's
 * own key can still be stored for that space (tD53bfvE).
 */
export declare function profileKeyRecordId(key: IdKeySource, spaceId: string): Promise<string>;
/** The ID of the user's settings record in their personal space: one per user, on every device. */
export declare function settingsRecordId(key: IdKeySource): Promise<string>;
/** The record of what the user knows about another user (contact), one per other user. */
export declare function contactRecordId(key: IdKeySource, userId: string): Promise<string>;
/** The record of up to when the user read a task's comments, one per task. */
export declare function readRecordId(key: IdKeySource, itemId: string): Promise<string>;
/** The record of whether the user follows a task (activity notifications), one per task. */
export declare function followRecordId(key: IdKeySource, itemId: string): Promise<string>;
/** The record of how much of a list's activity the user is notified of, one per list. */
export declare function notifyRecordId(key: IdKeySource, listId: string): Promise<string>;
/** The record of the view type the user picked for a list (synced between their devices), one per list. */
export declare function listLayoutRecordId(key: IdKeySource, listId: string): Promise<string>;
/**
 * The record of up to where the user has seen a space's activity, one per space and sync epoch
 * (its seqs belong to one; zDck8KMp). Without an epoch: a server that doesn't say one.
 */
export declare function seenRecordId(
  key: IdKeySource,
  spaceId: string,
  epoch?: string,
): Promise<string>;
/** The record of up to where the user has looked at a space's news in For you (as seenRecordId). */
export declare function lookedRecordId(
  key: IdKeySource,
  spaceId: string,
  epoch?: string,
): Promise<string>;
/**
 * The ID of a record's copy under another task (a comment or subtask left behind by a move,
 * repo/moved.ts): the same on every device that brings it over, so their copies are one record.
 * Not keyed: both IDs are the list's own, it says nothing about anyone.
 */
export declare function movedRecordId(recordId: string, underId: string): Promise<string>;
/** The record of the latest reminder of a task the user has seen, one per task. */
export declare function reminderSeenRecordId(key: IdKeySource, itemId: string): Promise<string>;
/** The record of one of the user's devices (own-edits.ts), one per device ID. */
export declare function deviceRecordId(key: IdKeySource, deviceId: string): Promise<string>;
/**
 * One person's check-ins of a habit in one year (habitLog), in the habit's space: keyed with the
 * user's ID key in the personal space, with the list's (ListFields.idKey) in a list.
 */
export declare function habitLogRecordId(
  key: Uint8Array,
  habitId: string,
  userId: string,
  year: number,
): Promise<string>;
/** The user's own parts of a habit (habitPrefs), one per habit. */
export declare function habitPrefsRecordId(key: IdKeySource, habitId: string): Promise<string>;
/** The record of whom the user takes for a list's owner (owner), one per list. */
export declare function ownerRecordId(key: IdKeySource, listId: string): Promise<string>;
/**
 * The record of an address the user invited to a list by email (invited), one per list and
 * address (lower-cased).
 */
export declare function invitedRecordId(
  key: IdKeySource,
  listId: string,
  email: string,
): Promise<string>;
/**
 * The record of a list invitation the user accepted the request for (expected), one per list and
 * inviter.
 */
export declare function expectedRecordId(
  key: IdKeySource,
  listId: string,
  from: string,
): Promise<string>;
/** The record of a list's live read-only link (viewLink), one per list. */
export declare function viewLinkRecordId(key: IdKeySource, listId: string): Promise<string>;
/** The record of someone in a shared list (member), in the list's space, one per person. */
export declare function memberRecordId(listIdKey: Uint8Array, userId: string): Promise<string>;
/**
 * The ID of the area foldAreas makes from a list with lists inside (nesting.ts): the same on all
 * of the user's devices, so two of them folding at once make one area.
 */
export declare function foldedAreaId(key: IdKeySource, listId: string): Promise<string>;
/**
 * The ID of the user's "Personal" area, the one every user has (ensurePersonalArea, nesting.ts):
 * the same on all of their devices, so two of them making it at once make one. It names a space
 * of its own, which is the server's to tell apart across accounts, so the user's personal space
 * goes in too: two accounts with the same master key (an e2e run's) would make the same one else.
 * (Areas made before the rename to Ensydo have IDs from todo's labels: legacy-labels.ts oldPersonalAreaIds.)
 */
export declare function personalAreaId(key: IdKeySource, personalSpace: string): Promise<string>;
/** The record of where the user keeps a list (placement), one per list. */
export declare function placementRecordId(key: IdKeySource, listId: string): Promise<string>;
/**
 * The completed copy of one occurrence of a repeating task (completeItem): devices that complete
 * the same occurrence write the same record. `dueTime`, the HLC of the task's due date, sets apart
 * a completion after an Undo: that purged the earlier copy, and a purged ID can't be written again.
 */
export declare function occurrenceRecordId(
  itemId: string,
  date: string,
  dueTime: string,
): Promise<string>;
/**
 * The user's sharing key pair (X25519), derived from the master key: the same on every device.
 * `ensyiden` since the identity reset (protocol.ts IDENTITY_EPOCH 2); `todoiden`
 * before, and no longer made anywhere.
 */
export declare function deriveIdentity(masterKey: Uint8Array): Promise<{
  publicKey: string;
  secretKey: Uint8Array;
}>;
/**
 * The user's post-quantum sharing key pair (X-Wing), derived from the master key next to
 * deriveIdentity's (pq.ts). Apart from deriveIdentity so that unlocking doesn't load the KEM.
 */
export declare const deriveKemIdentity: typeof Pq.deriveKemIdentity;
/** Both public keys derived from a master key, as PUT /api/identity takes them. */
export declare function identityKeys(masterKey: Uint8Array): Promise<{
  publicKey: string;
  kemPublicKey: string;
}>;
/**
 * The key reminder tokens are made with: `crypto_kdf(MK, 1, "ensyrmnd")`, the same on every
 * device, so one device's token names the reminder for all of them (docs/crypto.md).
 */
export declare function deriveReminderKey(masterKey: Uint8Array): Promise<Uint8Array>;
/**
 * What the server knows one reminder by: BLAKE2b keyed with the reminder key over the task's
 * (or habit's) ID and the fire time, as 32 hex digits. Without the key the server can't tell
 * which task it is, nor that two reminders belong to the same one.
 */
export declare function reminderToken(
  key: Uint8Array,
  itemId: string,
  fireAt: string | number,
): Promise<string>;
/**
 * What users compare to check a user's keys out of band: 32 hex digits in groups of 4. Version 2
 * covers both keys, the X25519 and the X-Wing one (oy3ABmLw); without a KEM key (a user who hasn't
 * registered one yet) it's version 1's, over the X25519 key alone.
 */
export declare function fingerprint({
  publicKey,
  kemPublicKey,
}: {
  publicKey: string;
  kemPublicKey?: string | null;
}): Promise<string>;
/** Encrypts for another user: share box v2 (pq.ts, docs/crypto.md). */
export declare const sealForUser: typeof Pq.sealForUser;
/** Opens sealForUser's output; throws WrongSenderError if it wasn't from that key (or isn't v2). */
export declare const openFromUser: typeof Pq.openFromUser;
/** A UUID that every device computes the same way, so they write to the same record. */
export declare function derivedId(label: string, input: string): Promise<string>;
/**
 * A derived record ID: BLAKE2b-128 of `label\0input`, keyed with `key` (or not), as a UUIDv8 with
 * `variant` in the top bits of its 9th byte (`keep` the bits left of the hash): 10 unkeyed, 110
 * keyed (keyedId), 111 keyed with todo's labels before the rename to Ensydo (legacy-labels.ts).
 */
export declare function hashId(
  key: Uint8Array | null,
  label: string,
  input: string,
  variant: number,
  keep: number,
): Promise<string>;
/**
 * The key the personal space's derived record IDs are made with: `crypto_kdf(MK, 1, "ensyrcid")`,
 * the same on every device of the user's and unknown to the server, which so can't work out an ID
 * from the public values it's made of (a list's, task's or person's ID) nor match two people's.
 */
export declare function deriveIdKey(masterKey: Uint8Array): Promise<Uint8Array>;
/**
 * A list's ID key (ListFields.idKey: what its member and habit log IDs are keyed with) as one of
 * its members first sets it: from their ID key and the list's ID, so their devices set the same.
 */
export declare function listIdKeyFor(idKey: Uint8Array, listId: string): Promise<Uint8Array>;
/** Builds a key blob from both slots. */
export declare const keyBlob: (
  passphrase: PassphraseSlot | LoginSlot,
  recovery: RecoverySlot,
) => KeyBlob;
export {};
