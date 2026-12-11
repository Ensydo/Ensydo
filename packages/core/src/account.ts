import { fromBase64, toBase64 } from './encoding';
import type { LoginKeys } from './legacy-labels';
import {
  generateKey,
  generateRecoveryKey,
  keyBlob,
  openKey,
  oldSlot,
  openKeyLabelled,
  sealKey,
  unwrapWithLoginKey,
  usesLoginKey,
  wrapWithLoginKey,
  wrapWithRecoveryKey,
  keyRecordId,
  loginSlotKdf,
  sameKdf,
  WrongPassphraseError,
  WrongSenderError,
  type SealedKey,
} from './keys';
import type {
  IncomingShare,
  KeyBlob,
  KeysResponse,
  LoginSlot,
  PassphraseSlot,
  RecoverySlot,
  ShareRequest,
  SharesResponse,
  SpaceInfo,
} from './protocol';
import { expectedDone, expectedInvite } from './share-requests';
import {
  BadShareError,
  checkKey,
  openSpaceKey,
  setContactProfile,
  storeProfileKey,
  storeSpaceKey,
  trustContact,
  type ShareMessage,
} from './sharing';
import { listOwner, namedIn, namedWithKey, setListOwner, vouchForSelf } from './members';
import { parseKeyId, type SyncEngine } from './sync/engine';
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

// Key blob

/** A password account's blob unlocks with a separate passphrase, which the CLI can't ask for. */
export class NotPasswordAccountError extends Error {
  constructor() {
    super('This account unlocks with a separate passphrase');
    this.name = 'NotPasswordAccountError';
  }
}

/** The key blob was set up (or changed) elsewhere while this device was saving its own. */
export class KeysConflictError extends Error {
  constructor() {
    super('The keys were set up elsewhere meanwhile');
    this.name = 'KeysConflictError';
  }
}

/** A new master key with its passphrase (or login password) slot and a recovery key. */
export interface NewKeys {
  masterKey: Uint8Array;
  slot: PassphraseSlot | LoginSlot;
  recoveryKey: string;
}

export async function newAccountKeys(
  wrap: (masterKey: Uint8Array) => Promise<PassphraseSlot | LoginSlot>,
): Promise<NewKeys> {
  const masterKey = await generateKey();
  return { masterKey, slot: await wrap(masterKey), recoveryKey: await generateRecoveryKey() };
}

/** Creates the key blob on the server (rev 0). Null if the account got keys elsewhere meanwhile. */
export async function saveNewKeys(api: AccountApi, keys: NewKeys): Promise<KeysResponse | null> {
  return saveKeyBlob(api, keys.slot, await wrapWithRecoveryKey(keys.masterKey, keys.recoveryKey));
}

/**
 * Creates the key blob on the server (rev 0) from slots made already: a local profile's master key
 * moving into a new account keeps the recovery slot it has, so its recovery key stays the same.
 * Null if the account got keys elsewhere meanwhile.
 */
export async function saveKeyBlob(
  api: AccountApi,
  slot: PassphraseSlot | LoginSlot,
  recovery: RecoverySlot,
): Promise<KeysResponse | null> {
  const blob = keyBlob(slot, recovery);
  const rev = await api.putKeys(blob, 0);
  return rev === null ? null : { blob, rev };
}

/** Replaces the passphrase slot of the stored blob. Null if the blob changed meanwhile. */
export async function replacePassphraseSlot(
  api: AccountApi,
  current: KeysResponse,
  slot: PassphraseSlot | LoginSlot,
): Promise<KeysResponse | null> {
  const blob = { ...current.blob, passphrase: slot };
  const rev = await api.putKeys(blob, current.rev);
  return rev === null ? null : { blob, rev };
}

/**
 * Replaces the recovery slot of the stored blob (a new recovery key): the old key no longer opens
 * it, but backups made before still carry the old slot. Null if the blob changed meanwhile.
 */
export async function replaceRecoverySlot(
  api: AccountApi,
  current: KeysResponse,
  slot: RecoverySlot,
): Promise<KeysResponse | null> {
  const blob = { ...current.blob, recovery: slot };
  const rev = await api.putKeys(blob, current.rev);
  return rev === null ? null : { blob, rev };
}

/**
 * Opens a password account's master key with the login password's keys (deriveAllLoginKeys, with
 * the account's parameters), or sets the account's keys up on first use (then `recoveryKey` is the
 * new recovery key). A login slot sealed with todo's labels opens with `keys.old` and is sealed
 * again with Ensydo's (best effort). Throws NotPasswordAccountError, WrongPassphraseError (e.g.
 * the password was reset, or the slot is on other parameters) or KeysConflictError.
 */
export async function openPasswordKeys(
  api: AccountApi,
  keys: LoginKeys,
): Promise<{ masterKey: Uint8Array; recoveryKey: string | null }> {
  const existing = await api.getKeys();
  if (existing) {
    if (!usesLoginKey(existing.blob)) throw new NotPasswordAccountError();
    const slot = existing.blob.passphrase as LoginSlot;
    if (!sameKdf(loginSlotKdf(slot), keys.kdf)) throw new WrongPassphraseError();
    const masterKey = await unwrapWithLoginKey(existing.blob, keys.wrapKey, keys.old?.wrapKey);
    if (oldSlot(slot))
      await replacePassphraseSlot(
        api,
        existing,
        await wrapWithLoginKey(masterKey, keys.wrapKey, keys.kdf),
      ).catch((err: unknown) => console.warn('sealing the login slot anew failed:', String(err)));
    return { masterKey, recoveryKey: null };
  }
  const fresh = await newAccountKeys((mk) => wrapWithLoginKey(mk, keys.wrapKey, keys.kdf));
  if (!(await saveNewKeys(api, fresh))) throw new KeysConflictError();
  return { masterKey: fresh.masterKey, recoveryKey: fresh.recoveryKey };
}

// Session-bound unlock (docs/crypto.md): the master key is kept on the device sealed with a random
// local key, and the local key is kept on the server with the session. The device also keeps a copy
// of the local key (the device copy), so it starts unlocked without asking the server, offline too
// (the app always works offline). Logging out deletes the device's data; a revoked or
// ended session drops the copy and the sealed key at the device's next online check.

const SEALED_MK = 'sealedMasterKey';
/** The device copy of the session's local key (Base64), next to the sealed master key */
export const DEVICE_COPY = 'sessionKeyCopy';
const deviceContext = (userId: string) => `device:${userId}`;

/** Binds the unlocked master key to this device and session. Needs the network. */
export async function bindDevice(
  storage: Meta,
  api: AccountApi,
  userId: string,
  masterKey: Uint8Array,
): Promise<void> {
  const local = await generateKey();
  const sealed = await sealKey(local, masterKey, deviceContext(userId));
  // Server first: if storing it locally fails, the next start simply asks for the passphrase.
  const key = await toBase64(local);
  await api.putSessionKey(key);
  await storage.setMeta(SEALED_MK, JSON.stringify(sealed));
  await storage.setMeta(DEVICE_COPY, key);
}

export async function isBound(storage: Meta): Promise<boolean> {
  return !!(await storage.getMeta(SEALED_MK));
}

/**
 * The master key, if this device is bound to the current session. Undefined if it isn't (or no
 * longer is: the session changed or was revoked); then the binding is dropped. Network failures
 * propagate, so the caller can start locked and retry later.
 */
export async function unlockFromSession(
  storage: Meta,
  api: AccountApi,
  userId: string,
  /** The session's key, if it was asked for already (the web app asks while it waits for /me). */
  sessionKey?: Promise<string | null>,
): Promise<Uint8Array | undefined> {
  const raw = await storage.getMeta(SEALED_MK);
  if (!raw) return undefined;
  const local = await (sessionKey ?? api.getSessionKey());
  const mk = local ? await openSealed(storage, raw, local, userId) : undefined;
  if (!mk) {
    await storage.setMeta(SEALED_MK, '');
    await storage.setMeta(DEVICE_COPY, '');
  } else if ((await storage.getMeta(DEVICE_COPY)) !== local) {
    await storage.setMeta(DEVICE_COPY, local!);
  }
  return mk;
}

/**
 * The master key from what the device keeps (the sealed key and the device copy of the session's
 * local key), without the server. Undefined if it has no copy (bound before the copy was kept, or
 * dropped) or the copy doesn't open the sealed key. The caller checks the session with the server
 * meanwhile (`unlockFromSession` drops both when the session ended).
 */
export async function unlockOnDevice(
  storage: Meta,
  userId: string,
): Promise<Uint8Array | undefined> {
  // Both at once: in the Android app each is a Keystore call (ZZTLDSVA).
  const [raw, local] = await Promise.all([
    storage.getMeta(SEALED_MK),
    storage.getMeta(DEVICE_COPY),
  ]);
  if (!raw || !local) return undefined;
  return openSealed(storage, raw, local, userId);
}

/** Forgets this device's binding (sealed key and device copy): the next unlock asks. */
export async function unbindDevice(storage: Meta): Promise<void> {
  await storage.setMeta(SEALED_MK, '');
  await storage.setMeta(DEVICE_COPY, '');
}

/** Opens the sealed master key; one sealed with todo's label from before the rename to Ensydo is sealed anew. */
async function openSealed(storage: Meta, raw: string, local: string, userId: string) {
  let opened;
  try {
    const key = await fromBase64(local);
    opened = await openKeyLabelled(key, JSON.parse(raw) as SealedKey, deviceContext(userId));
    if (opened?.old) {
      const sealed = await sealKey(key, opened.key, deviceContext(userId));
      // Only once the new one opens: else the old one stays, which still opens.
      if (await openKey(key, sealed, deviceContext(userId)))
        await storage.setMeta(SEALED_MK, JSON.stringify(sealed));
    }
  } catch {
    return opened?.key;
  }
  return opened?.key;
}

// Identity and shares

/**
 * Registers the user's public keys, X25519 and post-quantum (derived from the master key, so always
 * the same). Loads the KEM: runs after the first sync, not on the start path.
 */
export async function registerIdentity(api: AccountApi, engine: SyncEngine): Promise<void> {
  const [{ publicKey }, { kemPublicKey }] = await Promise.all([
    engine.identity(),
    engine.kemIdentity(),
  ]);
  await api.putIdentity({ publicKey, kemPublicKey });
}

/** An invitation to a list, with what the user needs to answer it. */
export type Invitation = IncomingShare & {
  name: string | null;
  /** To a list made for one routine (List.forRoutine): `name` is the routine's */
  routine: boolean;
  keyStatus: 'new' | 'known' | 'changed';
};

/** The invitation was withdrawn (or answered on another device) meanwhile. */
export class ShareGoneError extends Error {
  constructor() {
    super('accept: 404');
    this.name = 'ShareGoneError';
  }
}

/**
 * This device is in the list already, holds another key for a version of the list the invitation
 * names, its key records for the list may hold one a profile share brought
 * (SyncEngine.profileSourced: from before such keys were stored apart), it holds keys
 * of the list none of which the invitation names, or it holds an old version 1 the invitation's
 * versions don't reach. Joining would write under a key the server, or a former member, may
 * know: refused, nothing stored.
 */
export class KeyConflictError extends Error {
  constructor() {
    super('This device holds another key for this list');
    this.name = 'KeyConflictError';
  }
}

/** The key record this device holds for a space's version, if any. */
async function heldKey(
  engine: SyncEngine,
  spaceId: string,
  version: number,
): Promise<string | undefined> {
  const r = await engine.personalRecord(await keyRecordId(engine, spaceId, version));
  return r?.payload?.type === 'key' ? r.payload.key : undefined;
}

/** How many list key records this device holds for a space (profile keys aside). */
async function heldVersions(engine: SyncEngine, spaceId: string): Promise<number> {
  return (await engine.storage.bySpace(engine.personalSpace)).filter(
    (r) =>
      r.payload?.type === 'key' && r.payload.spaceId === spaceId && r.payload.from !== 'profile',
  ).length;
}

/** Whether this device is in a space, as of its last sync (an invitation for it is no use). */
async function inSpace(engine: SyncEngine, spaceId: string): Promise<boolean> {
  return (await engine.spaces()).some((s) => s.id === spaceId);
}

/**
 * Whether joining would write under a key the invitation doesn't confirm. The list's key records
 * hold only keys of the list itself (an earlier invitation, the owner's new versions, this
 * user's own lists): a profile share's key is stored apart (tD53bfvE). So versions it doesn't
 * name are fine (kept from having been in the list: one newer than the inviter's device has),
 * but another key for one it names is refused (a key record never changes: the first one
 * stored stays), and so is a gap after a version 1 kept from before.
 */
async function keysDisagree(
  engine: SyncEngine,
  message: Pick<ShareMessage, 'spaceId' | 'version' | 'key' | 'keys'>,
): Promise<boolean> {
  if (await engine.profileSourced(message.spaceId)) return true;
  const named = [...(message.keys ?? []), message];
  let confirmed = false;
  for (const k of named) {
    const held = await heldKey(engine, message.spaceId, k.version);
    if (held !== undefined && held !== k.key) return true;
    if (held !== undefined) confirmed = true;
  }
  // Keys kept from having been in the list (left, removed): a real invitation sends the versions
  // before its newest, so it names one of them. One naming none (only versions after them) would
  // have this device write under a key someone made up (crypto review S-B).
  if (!confirmed && (await heldVersions(engine, message.spaceId)) > 0) return true;
  // Writes go under the newest of the unbroken run from version 1 (currentKeyId): a version 1
  // kept from before, with a gap up to the oldest the invitation names (a list rotated past what
  // fits in one), would have this device write under that old key, which everyone who was ever
  // in the list holds.
  const versions = new Set(named.map((k) => k.version));
  if (versions.has(1) || (await heldKey(engine, message.spaceId, 1)) === undefined) return false;
  for (let v = 2; v < Math.min(...versions); v++)
    if ((await heldKey(engine, message.spaceId, v)) === undefined) return true;
  return false;
}

/**
 * Saves a shared list's keys, remembers the sender's key and the list's owner (the one the
 * invitation names; from older clients none: ensureOwners notes it after joining),
 * tells the server to add us, and notes us in the list itself (members.ts).
 */
export async function joinList(
  api: AccountApi,
  engine: SyncEngine,
  share: IncomingShare,
  verified: boolean,
): Promise<ShareMessage> {
  const message = await takeInvitation(engine, share, verified);
  // The list's records must be here before the server counts us as a member.
  await engine.sync();
  if (!(await api.acceptShare(share.id))) throw new ShareGoneError();
  // A viewer can't write in the list (6p0xZrPZ): their inviter's record names them.
  if (share.role !== 'viewer') await vouchForSelf(engine, message.spaceId);
  return message;
}

/**
 * What joining a list takes on this device before the server makes the user a member: the
 * invitation's keys, the sender as a contact, the owner it names (joinList; a group invitation
 * takes each list it carries this way, groups.ts).
 */
export async function takeInvitation(
  engine: SyncEngine,
  share: IncomingShare,
  verified: boolean,
): Promise<ShareMessage> {
  const message = await openSpaceKey(engine, share);
  // Already in it: an invitation can only bring keys someone made up, or an owner from before
  // (a replayed one), crypto review S-B.
  if (await inSpace(engine, message.spaceId)) throw new KeyConflictError();
  if (await keysDisagree(engine, message)) throw new KeyConflictError();
  await storeSpaceKey(engine, message);
  // The key known already keeps its mark: security codes compared stay compared (audit 02-09).
  const known = await checkKey(engine, share.from);
  await trustContact(engine, share.from, verified || (known.status === 'known' && known.verified));
  const { owner } = message;
  if (owner) {
    await pinKey(engine, owner);
    // An owner kept from having been in the list stays (the invitation may be an old one
    // replayed); the one it names is only whom the list may be going to (takeOwner).
    const kept = await listOwner(engine, message.spaceId);
    if (!kept) await setListOwner(engine, message.spaceId, owner.id);
    else if (kept.user !== owner.id)
      await setListOwner(engine, message.spaceId, kept.user, owner.id);
  }
  return message;
}

/**
 * Remembers the key of a list's owner that someone who knows it named (the inviter, or the owner
 * handing the list over), if this user knew none for them; a different one stays (warns).
 */
async function pinKey(engine: SyncEngine, user: NonNullable<ShareMessage['owner']>) {
  if (user.id === engine.personalSpace) return;
  const info = { id: user.id, email: null, publicKey: user.publicKey };
  if ((await checkKey(engine, info)).status === 'new') await trustContact(engine, info, false);
}

/**
 * Whether a new key version for a list comes from the one this user takes for its owner (or the
 * one the owner is handing it to), from the key this user knows for them: no one else's are
 * taken, and none for a list this user owns (A57iWmtk). The owner noted before this user's
 * devices took the server's word that they left (`prior`) still counts, also when this user is
 * the owner since, while the list names them (crypto review M-C).
 */
async function fromListOwner(engine: SyncEngine, share: IncomingShare): Promise<boolean> {
  const owner = await listOwner(engine, share.spaceId);
  if (!owner) return false;
  if (
    owner.prior === share.from.id &&
    share.from.id !== engine.personalSpace &&
    (await namedIn(engine, share.spaceId, share.from.id))
  )
    return (await checkKey(engine, share.from)).status === 'known';
  if (owner.user === engine.personalSpace) return false;
  if (share.from.id !== owner.user && share.from.id !== owner.next) return false;
  // Whom it was going to, only while the list itself still names them (crypto review S-C).
  if (share.from.id !== owner.user && !(await namedIn(engine, share.spaceId, share.from.id)))
    return false;
  return (await checkKey(engine, share.from)).status === 'known';
}

/**
 * Whether a profile share's space may be someone's profile: not this user's personal space, nor
 * a space they know as anything else (a list or area they're in or own, one with a second key
 * version, or one an invitation now names). The server picks the space a share names; its key
 * is stored apart and opens only a profile (storeProfileKey, tD53bfvE), so this keeps the
 * contact from pointing at a list (audit 02-01, A57iWmtk).
 */
async function mayBeProfile(
  engine: SyncEngine,
  spaces: SpaceInfo[],
  shares: IncomingShare[],
  spaceId: string,
): Promise<boolean> {
  if (spaceId === engine.personalSpace) return false;
  // The server's word that a space is a profile isn't enough (it could say so of a list for one
  // pull): what this user's own records say of it counts too.
  const known = spaces.find((s) => s.id === spaceId);
  if (known && known.kind !== 'profile') return false;
  if (shares.some((x) => x.kind !== 'profile' && x.spaceId === spaceId)) return false;
  if (await listOwner(engine, spaceId)) return false;
  if ((await engine.storage.get(spaceId))?.payload?.type === 'list') return false;
  // A profile's key never rotates: a second version is a list's.
  if ((await heldKey(engine, spaceId, 2)) !== undefined) return false;
  // A list key held for it: a list's, unless it's a profile key stored the old way (tD53bfvE).
  return (
    (await heldKey(engine, spaceId, 1)) === undefined || (await engine.profileSourced(spaceId))
  );
}

/**
 * Whether a profile's key may be stored: its only version, 1, and none stored for it apart, or
 * the same one (shared again after the two shared no list for a while, or a share accepted only
 * halfway: the space was dropped, its key kept).
 */
async function profileKeyFits(
  engine: SyncEngine,
  message: Pick<ShareMessage, 'spaceId' | 'version' | 'key'>,
): Promise<boolean> {
  if (message.version !== 1) return false;
  const held = await engine.profileKey(message.spaceId);
  return held === undefined || (await toBase64(held)) === message.key;
}

/**
 * Whether this user shares a list with someone, as their own devices know it: a list they're in
 * names them (a member, or someone invited) or has them for its owner, or they invite this user
 * now. Profiles go only to the people one shares lists with; from anyone else they'd be pushed on
 * the user unasked (audit 02-02). Someone in a list this user is only invited to counts once
 * they've joined it (the profile waits on the server until then).
 */
async function sharesListWith(
  engine: SyncEngine,
  spaces: SpaceInfo[],
  shares: IncomingShare[],
  userId: string,
): Promise<boolean> {
  if (shares.some((x) => x.kind === 'invite' && x.from.id === userId)) return true;
  for (const s of spaces) {
    if (s.kind !== 'list') continue;
    if (await namedIn(engine, s.id, userId)) return true;
    if ((await listOwner(engine, s.id))?.user === userId) return true;
  }
  return false;
}

/**
 * Whether one of these lists this user is in names the share's sender with their key now (as the
 * server lists them: a profile names no one).
 */
async function namedInAny(
  engine: SyncEngine,
  spaces: SpaceInfo[],
  lists: (string | undefined)[],
  share: IncomingShare,
): Promise<boolean> {
  for (const id of lists)
    if (
      id &&
      spaces.some((s) => s.id === id && s.kind === 'list') &&
      (await namedWithKey(engine, id, share.from))
    )
      return true;
  return false;
}

/**
 * After a new key version from the owner: the one the list was being handed to sent it, so they
 * own it now; or the owner names whom they're handing it to, or, naming no one, that it's handed
 * to no one. What the message says of the owner counts only if it isn't older than the newest
 * version this device held before it (`held`): a replayed old handover changes nothing (crypto
 * review S-C). From the owner noted before the server said they left (`prior`), such a version
 * makes them the owner again (crypto review M-C); a handover leaves `prior` as it is.
 */
async function takeOwner(
  engine: SyncEngine,
  share: IncomingShare,
  message: ShareMessage,
  held: number,
) {
  const owner = (await listOwner(engine, share.spaceId))!;
  let { user, next } = owner;
  let prior = owner.prior ?? null;
  if (share.from.id === prior && share.from.id !== user) {
    if (message.version < held) return;
    [user, next, prior] = [share.from.id, null, null];
  } else if (share.from.id === next) [user, next] = [next, null];
  if (message.version >= held) {
    if (message.owner && message.owner.id !== share.from.id) {
      next = message.owner.id;
      await pinKey(engine, message.owner);
    } else if (!message.owner && share.from.id === user) next = null;
  }
  await setListOwner(engine, share.spaceId, user, next, prior);
}

/** The shares as last fetched (`receiveChangedShares`): the pull's tag and spaces then, and when. */
export interface SharesSeen {
  key: string;
  at: number;
}

/** Shares are fetched again after this long even with the tag unchanged (a safety net). */
export const SHARES_RECHECK_MS = 60 * 60 * 1000;

/**
 * `receiveShares`, only when the last pull says the shares changed since `seen` (its `shares`
 * tag), or the user's spaces did (a key waits for its list), or the recheck is due; never when
 * there are none. `received` is null when skipped: nothing changed. Older servers
 * send no tag: fetched every time. `seen` goes with the next call; none after taking something
 * (the shares changed since that pull).
 */
export async function receiveChangedShares(
  api: AccountApi,
  engine: SyncEngine,
  options: Parameters<typeof receiveShares>[2],
  seen: SharesSeen | undefined,
  now = Date.now(),
): Promise<{ received: ReceivedShares | null; seen: SharesSeen | undefined }> {
  const tag = await engine.sharesTag();
  const key =
    tag === undefined
      ? undefined
      : `${tag}|${(await engine.spaces())
          .map((s) => s.id)
          .sort()
          .join()}`;
  if (key !== undefined && seen?.key === key && now - seen.at < SHARES_RECHECK_MS)
    return { received: null, seen };
  const received: ReceivedShares =
    tag === ''
      ? { gotKeys: false, joined: 0, invitations: [], requests: [] }
      : await receiveShares(api, engine, options);
  const settled = key !== undefined && !received.gotKeys && received.joined === 0;
  return { received, seen: settled ? { key, at: now } : undefined };
}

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
export async function receiveShares(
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
): Promise<ReceivedShares> {
  const spaces = await engine.spaces();
  const { shares, requests = [] } = api.getSharesAndRequests
    ? await api.getSharesAndRequests()
    : { shares: await api.getShares() };
  const invitations: Invitation[] = [];
  let gotKeys = false;
  let joined = 0;
  for (const share of shares) {
    const { status } = await checkKey(engine, share.from);
    if (share.kind === 'profile' || share.kind === 'key') {
      if (share.kind === 'profile' ? !profiles : !spaces.some((s) => s.id === share.spaceId))
        continue;
      if (status === 'changed') continue;
      // Another's new key is left on the server (it might be the owner's after a handover this
      // user's devices weren't told of).
      if (share.kind === 'key' && !(await fromListOwner(engine, share))) continue;
      if (
        share.kind === 'profile' &&
        !(
          (await mayBeProfile(engine, spaces, shares, share.spaceId)) &&
          (await sharesListWith(engine, spaces, shares, share.from.id))
        )
      )
        continue;
      try {
        const message = await openSpaceKey(engine, share);
        const held = parseKeyId((await engine.currentKeyId(share.spaceId)) ?? '')?.version ?? 0;
        // Left on the server, like a profile from someone this user shares no list with.
        if (share.kind === 'profile' && !(await profileKeyFits(engine, message))) continue;
        // A profile has one key, kept apart from list keys (the versions a message says it had
        // before aren't stored).
        if (share.kind === 'profile') await storeProfileKey(engine, message);
        else await storeSpaceKey(engine, message);
        if (share.kind === 'key') await takeOwner(engine, share, message, held);
        if (status === 'new') await trustContact(engine, share.from, false);
        if (share.kind === 'profile') await setContactProfile(engine, share.from.id, share.spaceId);
        // Gone: another device of this user took it first, with the same key stored there.
        await api.acceptShare(share.id);
        gotKeys = true;
      } catch (err) {
        // One that can never be used is declined: kept, it would stop the rest on every sync.
        if (!(err instanceof WrongSenderError || err instanceof BadShareError)) throw err;
        await api.declineShare(share.id);
      }
      continue;
    }
    let name: string | null = null;
    let routine = false;
    let parent: string | undefined;
    let holds: string[] = [];
    try {
      const message = await openSpaceKey(engine, share);
      name = message.name ?? null;
      routine = message.routine ?? false;
      parent = message.parent;
      holds = message.holds ?? [];
    } catch {
      // Shown with a warning; accepting it will fail.
    }
    // Inside a list that's itself waiting for an answer: it comes along once that's accepted.
    if (parent && shares.some((x) => x.kind === 'invite' && x.spaceId === parent)) continue;
    // For a list this user is in: made up or replayed, never offered (joinList refuses it).
    if (spaces.some((s) => s.id === share.spaceId)) continue;
    const fromOwner = joinFrom !== undefined && share.from.id === joinFrom;
    // The user accepted this person's request for this list, from this key (share-requests.ts).
    const expected = await expectedInvite(engine, share);
    // A list inside a list this user is in, or an area made from one (foldAreas), comes along
    // when that list names the sender with this key: a known contact isn't enough, as a profile
    // share from someone the server made up makes one (tD53bfvE).
    if (
      status === 'known' &&
      (fromOwner || expected || (await namedInAny(engine, spaces, [...holds, parent], share)))
    ) {
      try {
        await joinList(api, engine, share, false);
        if (expected) await expectedDone(engine, share.spaceId, share.from.id);
        gotKeys = true;
        joined++;
        continue;
      } catch {
        // Asked like any other invitation instead.
      }
    }
    invitations.push({ ...share, name, routine, keyStatus: status });
  }
  return { gotKeys, joined, invitations, requests };
}
