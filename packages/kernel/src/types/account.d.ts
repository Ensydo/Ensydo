import {
  DEVICE_COPY,
  KeyConflictError,
  KeysConflictError,
  NotPasswordAccountError,
  SHARES_RECHECK_MS,
  ShareGoneError,
} from '../data/account';
export {
  DEVICE_COPY,
  KeyConflictError,
  KeysConflictError,
  NotPasswordAccountError,
  SHARES_RECHECK_MS,
  ShareGoneError,
};
import type { LoginKeys } from './legacy-labels';
import type {
  IncomingShare,
  KeyBlob,
  KeysResponse,
  LoginSlot,
  PassphraseSlot,
  RecoverySlot,
  ShareRequest,
  SharesResponse,
} from './protocol';
import { type ShareMessage } from './sharing';
import { type SyncEngine } from './sync/engine';
import type { StorageAdapter } from './sync/storage';
/**
 * The account flows both clients (web app and CLI) share, UI-free: they only need the server calls
 * below (each client implements them on the typed API client) and a storage for the device's meta.
 */
export interface AccountApi {
  getKeys(): Promise<KeysResponse | null>;
  /** `rev` 0 creates the blob, otherwise it must match the stored one. Null if it changed meanwhile. */
  putKeys(blob: KeyBlob, rev: number): Promise<number | null>;
  getSessionKey(): Promise<string | null>;
  putSessionKey(key: string): Promise<void>;
  putIdentity(keys: { publicKey: string; kemPublicKey: string }): Promise<void>;
  getShares(): Promise<IncomingShare[]>;
  /**
   * (yHxA385P) The shares and, from a server without user discovery, the share
   * requests waiting for the user, in one call. Clients without it get no requests.
   */
  getSharesAndRequests?(): Promise<SharesResponse>;
  /** False when the share is gone (404): taken already (another device), or withdrawn. */
  acceptShare(id: string): Promise<boolean>;
  declineShare(id: string): Promise<void>;
}
type Meta = Pick<StorageAdapter, 'getMeta' | 'setMeta'>;
/** A new master key with its passphrase (or login password) slot and a recovery key. */
export interface NewKeys {
  masterKey: Uint8Array;
  slot: PassphraseSlot | LoginSlot;
  recoveryKey: string;
}
export declare function newAccountKeys(
  wrap: (masterKey: Uint8Array) => Promise<PassphraseSlot | LoginSlot>,
): Promise<NewKeys>;
/** Creates the key blob on the server (rev 0). Null if the account got keys elsewhere meanwhile. */
export declare function saveNewKeys(api: AccountApi, keys: NewKeys): Promise<KeysResponse | null>;
/**
 * Creates the key blob on the server (rev 0) from slots made already: a local profile's master key
 * moving into a new account keeps the recovery slot it has, so its recovery key stays the same.
 * Null if the account got keys elsewhere meanwhile.
 */
export declare function saveKeyBlob(
  api: AccountApi,
  slot: PassphraseSlot | LoginSlot,
  recovery: RecoverySlot,
): Promise<KeysResponse | null>;
/** Replaces the passphrase slot of the stored blob. Null if the blob changed meanwhile. */
export declare function replacePassphraseSlot(
  api: AccountApi,
  current: KeysResponse,
  slot: PassphraseSlot | LoginSlot,
): Promise<KeysResponse | null>;
/**
 * Replaces the recovery slot of the stored blob (a new recovery key): the old key no longer opens
 * it, but backups made before still carry the old slot. Null if the blob changed meanwhile.
 */
export declare function replaceRecoverySlot(
  api: AccountApi,
  current: KeysResponse,
  slot: RecoverySlot,
): Promise<KeysResponse | null>;
/**
 * Opens a password account's master key with the login password's keys (deriveAllLoginKeys, with
 * the account's parameters), or sets the account's keys up on first use (then `recoveryKey` is the
 * new recovery key). A login slot sealed with todo's labels opens with `keys.old` and is sealed
 * again with Ensydo's (best effort). Throws NotPasswordAccountError, WrongPassphraseError (e.g.
 * the password was reset, or the slot is on other parameters) or KeysConflictError.
 */
export declare function openPasswordKeys(
  api: AccountApi,
  keys: LoginKeys,
): Promise<{
  masterKey: Uint8Array;
  recoveryKey: string | null;
}>;
/** Binds the unlocked master key to this device and session. Needs the network. */
export declare function bindDevice(
  storage: Meta,
  api: AccountApi,
  userId: string,
  masterKey: Uint8Array,
): Promise<void>;
export declare function isBound(storage: Meta): Promise<boolean>;
/**
 * The master key, if this device is bound to the current session. Undefined if it isn't (or no
 * longer is: the session changed or was revoked); then the binding is dropped. Network failures
 * propagate, so the caller can start locked and retry later.
 */
export declare function unlockFromSession(
  storage: Meta,
  api: AccountApi,
  userId: string,
  /** The session's key, if it was asked for already (the web app asks while it waits for /me). */
  sessionKey?: Promise<string | null>,
): Promise<Uint8Array | undefined>;
/**
 * The master key from what the device keeps (the sealed key and the device copy of the session's
 * local key), without the server. Undefined if it has no copy (bound before the copy was kept, or
 * dropped) or the copy doesn't open the sealed key. The caller checks the session with the server
 * meanwhile (`unlockFromSession` drops both when the session ended).
 */
export declare function unlockOnDevice(
  storage: Meta,
  userId: string,
): Promise<Uint8Array | undefined>;
/** Forgets this device's binding (sealed key and device copy): the next unlock asks. */
export declare function unbindDevice(storage: Meta): Promise<void>;
/**
 * Registers the user's public keys, X25519 and post-quantum (derived from the master key, so always
 * the same). Loads the KEM: runs after the first sync, not on the start path.
 */
export declare function registerIdentity(api: AccountApi, engine: SyncEngine): Promise<void>;
/** An invitation to a list, with what the user needs to answer it. */
export type Invitation = IncomingShare & {
  name: string | null;
  /** To a list made for one routine (List.forRoutine): `name` is the routine's */
  routine: boolean;
  keyStatus: 'new' | 'known' | 'changed';
};
/**
 * Saves a shared list's keys, remembers the sender's key and the list's owner (the one the
 * invitation names; from older clients none: ensureOwners notes it after joining),
 * tells the server to add us, and notes us in the list itself (members.ts).
 */
export declare function joinList(
  api: AccountApi,
  engine: SyncEngine,
  share: IncomingShare,
  verified: boolean,
): Promise<ShareMessage>;
/**
 * What joining a list takes on this device before the server makes the user a member: the
 * invitation's keys, the sender as a contact, the owner it names (joinList; a group invitation
 * takes each list it carries this way, groups.ts).
 */
export declare function takeInvitation(
  engine: SyncEngine,
  share: IncomingShare,
  verified: boolean,
): Promise<ShareMessage>;
/** The shares as last fetched (`receiveChangedShares`): the pull's tag and spaces then, and when. */
export interface SharesSeen {
  key: string;
  at: number;
}
/**
 * `receiveShares`, only when the last pull says the shares changed since `seen` (its `shares`
 * tag), or the user's spaces did (a key waits for its list), or the recheck is due; never when
 * there are none. `received` is null when skipped: nothing changed. Older servers
 * send no tag: fetched every time. `seen` goes with the next call; none after taking something
 * (the shares changed since that pull).
 */
export declare function receiveChangedShares(
  api: AccountApi,
  engine: SyncEngine,
  options: Parameters<typeof receiveShares>[2],
  seen: SharesSeen | undefined,
  now?: number,
): Promise<{
  received: ReceivedShares | null;
  seen: SharesSeen | undefined;
}>;
export interface ReceivedShares {
  /** Keys were stored (the next sync brings the lists' new versions). */
  gotKeys: boolean;
  /** Lists joined without asking (inside a shared list we're in): lists inside those may follow. */
  joined: number;
  /** Invitations waiting for the user's answer. */
  invitations: Invitation[];
  /**
   * Share requests (servers without user discovery), waiting for an answer or
   * (`accepted`) for the inviter's invitation.
   */
  requests: ShareRequest[];
}
/**
 * What to do with the shares waiting on the server, after a sync: new key versions from the owner
 * of a list we're in, and profiles of people we share a list with (`profiles`; read only, no
 * question), are stored when the sender's key is the one we know (or first seen now); lists inside
 * a shared list we're in come along without asking when that list names the sender with their key;
 * the other invitations are returned.
 */
export declare function receiveShares(
  api: AccountApi,
  engine: SyncEngine,
  {
    profiles,
    joinFrom,
  }: {
    profiles: boolean;
    /** An agent's owner (docs/decisions.md, "Agents"): their invitations are joined without asking, from their known key. */
    joinFrom?: string;
  },
): Promise<ReceivedShares>;
export {};
