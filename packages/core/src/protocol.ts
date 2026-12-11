/** API types shared by the server and every client. No libsodium: the server never touches crypto. */
import * as v from 'valibot';

/**
 * A UUID, lower-cased: Postgres stores every UUID in lower case, so an upper-case one compared as
 * a string with what it returned would pass for another record (past a tombstone, a fixed key,
 * the old-ID refusal). Clients only ever send lower case.
 */
export const UuidSchema = v.pipe(v.string(), v.uuid(), v.toLowerCase());

/**
 * The sync protocol this build speaks, sent with every pull, push and forget (and a handover). A
 * server that needs a newer one answers `426 { error: 'update' }`: the app is too old to sync with
 * it (2: personal record IDs are keyed, and builds that would still write the old, derivable ones
 * can't sync; 3: the identity keys were reset (IDENTITY_EPOCH 2), and builds that would register,
 * seal and vouch with the old ones can't sync or register; 4: derived record IDs and reminder
 * tokens are made with Ensydo's labels (keys.ts), and builds that would still write todo's
 * (isOldKeyedId) or upload their tokens can't sync or upload reminders; 5: keys go to other users
 * and devices in share box v2 and device link v2 (post-quantum, oy3ABmLw), and builds that would
 * still seal v1 boxes can't sync or register).
 */
export const SYNC_PROTOCOL = 5;

/**
 * Which generation of identity keys (keys.ts `deriveIdentity`) this build makes, and the newest a
 * server's word is taken for (PullResponse.identity). 1: `todoiden` keys; 2: `ensyiden` keys, from
 * the identity reset (M51bVT2d: the server forgot every public key, clients registered their
 * new one). A contact or member key pinned in an older generation than the server's gives way to
 * the new one once, without a warning (sharing.ts `checkKey`, members.ts `vouched`); a change
 * within a generation stays a warning. Never above this build's: a server can't void pins again.
 */
export const IDENTITY_EPOCH = 2;
const ProtocolSchema = v.optional(v.pipe(v.number(), v.integer(), v.minValue(0)));

/** "master" (personal space only) or "<space id>:<version>" (a space key). */
export const KeyIdSchema = v.union([
  v.literal('master'),
  v.pipe(v.string(), v.regex(/^[0-9a-f-]{36}:[1-9]\d{0,8}$/)),
]);
/** Upper bound for one encrypted record. */
export const MAX_CIPHERTEXT_BYTES = 768 * 1024;
/** Upper bound for one record's plaintext JSON (UTF-8), checked on write; stays under MAX_CIPHERTEXT_BYTES. */
export const MAX_PAYLOAD_BYTES = 512 * 1024;
export const MAX_PUSH_RECORDS = 500;
/** Upper bound for the summed ciphertexts of one push; clients split larger pushes. */
export const MAX_PUSH_BYTES = 4 * 1024 * 1024;
/** Request body limit for a push: the ciphertexts plus overhead per record. */
export const MAX_PUSH_BODY = MAX_PUSH_BYTES + MAX_PUSH_RECORDS * 1024;
/** Records per pull page at most (fewer round trips for a new device: 100k tasks are 50 pages) */
export const PULL_PAGE_SIZE = 2000;
/** Ciphertext bytes per pull page at most (one record always fits, however big) */
export const MAX_PULL_BYTES = 4 * 1024 * 1024;

/**
 * Argon2id parameters of a slot. Bounded above too: a blob (from the server, or anyone who could
 * write it) asking for more would hang or exhaust every device that unlocks with it. The bounds
 * leave room above DEFAULT_KDF (256 MiB × 3) and its fallbacks (down to 64 MiB × 12).
 */
export const KdfParamsSchema = v.object({
  alg: v.literal('argon2id13'),
  opslimit: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(64)),
  memlimit: v.pipe(v.number(), v.integer(), v.minValue(8192), v.maxValue(1024 * 1024 * 1024)),
});
export type KdfParams = v.InferOutput<typeof KdfParamsSchema>;

const B64 = (max: number) => v.pipe(v.string(), v.maxLength(max), v.base64());
/** A key slot sealed with Ensydo's labels says 2 (keys.ts SLOT_LABELS); none: todo's. */
const Labels = v.optional(v.literal(2));

/** The master key encrypted with a key derived from the passphrase (Argon2id). */
export const PassphraseSlotSchema = v.object({
  kdf: KdfParamsSchema,
  salt: B64(256),
  nonce: B64(256),
  ciphertext: B64(1024),
  labels: Labels,
});
export type PassphraseSlot = v.InferOutput<typeof PassphraseSlotSchema>;

/** The master key encrypted with a key derived from the recovery key. */
export const RecoverySlotSchema = v.object({
  nonce: B64(256),
  ciphertext: B64(1024),
  labels: Labels,
});
export type RecoverySlot = v.InferOutput<typeof RecoverySlotSchema>;

/** Password accounts: the master key encrypted with the login password's wrapKey (deriveLoginKeys). */
export const LoginSlotSchema = v.object({
  login: v.literal(true),
  /**
   * The Argon2id parameters the wrapKey was derived with; none: LOGIN_KDF (64 MiB, every slot from
   * before the parameters were stored). Lets a device open the slot offline; the server keeps it equal to the
   * account's login parameters (POST /api/auth/password/params).
   */
  kdf: v.optional(KdfParamsSchema),
  nonce: B64(256),
  ciphertext: B64(1024),
  labels: Labels,
});
export type LoginSlot = v.InferOutput<typeof LoginSlotSchema>;

/**
 * POST /api/auth/password/params: what a password account's keys are derived with, asked before
 * login (deriveLoginKeys). `labels` 2: the server's hash is from Ensydo's labels only; 1: it may
 * be from todo's (legacy-labels.ts), so the client derives both. An unknown email gets what a new
 * account would (DEFAULT_KDF, 2). A server without this route (404) has every account on
 * LOGIN_KDF.
 */
export const LoginParamsSchema = v.object({
  kdf: KdfParamsSchema,
  labels: v.picklist([1, 2]),
});
export type LoginParams = v.InferOutput<typeof LoginParamsSchema>;

/** The passphrase (or login password) or the recovery key unlocks the master key. */
export const KeyBlobSchema = v.object({
  v: v.literal(2),
  passphrase: v.union([PassphraseSlotSchema, LoginSlotSchema]),
  recovery: RecoverySlotSchema,
});
export type KeyBlob = v.InferOutput<typeof KeyBlobSchema>;

/**
 * A passkey's way to unlock: the master key encrypted with a key from the passkey's PRF output
 * (wrapWithPasskey). Stored with the passkey on the server, not in the key blob.
 */
export const PasskeySlotSchema = v.object({
  nonce: B64(256),
  ciphertext: B64(1024),
  labels: Labels,
});
export type PasskeySlot = v.InferOutput<typeof PasskeySlotSchema>;

/** One of the user's passkeys, GET /api/passkeys. */
export interface PasskeyInfo {
  /** The credential ID, base64url */
  id: string;
  /** The authenticator's kind (AAGUID); all zeros when it doesn't say */
  aaguid: string | null;
  /** Synced between devices (e.g. Google Password Manager, iCloud Keychain) */
  backedUp: boolean;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
  /** Unlocks the data too; null: it only signs in (its authenticator has no PRF) */
  key: PasskeySlot | null;
}

/** A WebAuthn ceremony the server started: `flow` names its challenge when answering. */
export interface PasskeyOptions<T> {
  flow: string;
  options: T;
}

/** POST /api/auth/passkey: the session (a cookie, or `token` for the app) and the passkey. */
export interface PasskeyLoginResponse {
  token?: string;
  passkey: PasskeyInfo;
}

/** The master key sealed to a new device's one-time key (sealForDevice, X-Wing), base64. */
export const DeviceLinkSealedSchema = B64(2048);

/** A new device's one-time X-Wing public key (newDeviceLinkKey), base64url without padding. */
export const DeviceLinkKeySchema = v.pipe(v.string(), v.regex(/^[\w-]{1622}$/));

/**
 * POST /api/links: the new device's one-time key. The QR code carries only its hash
 * (deviceLinkKeyHash); the unlocked device fetches the key (GET /api/links/:id/key) and checks it.
 */
export const DeviceLinkCreateSchema = v.object({ publicKey: DeviceLinkKeySchema });

/** GET /api/links/:id/key: the key the new device posted, for the unlocked device to seal to. */
export interface DeviceLinkKey {
  publicKey: string;
}

/** GET /api/links/:id: null until the unlocked device answered; then once, with the identity. */
export type DeviceLinkState =
  | { sealed: null }
  | {
      sealed: string;
      /** The user's sharing public key, to check the master key against; null if none yet */
      identity: string | null;
    };

/** GET /api/keys. `rev` counts updates; pass it back to update the blob. */
export interface KeysResponse {
  blob: KeyBlob;
  rev: number;
}

/**
 * POST /api/auth/password/reset/check: what a reset link's page asks before the new password.
 * `keys` null: the account has no data yet, the password is all there is to set.
 */
export interface ResetCheck {
  /** The key blob's recovery slot and version (never its login slot) */
  keys: { recovery: RecoverySlot; rev: number } | null;
  /** The sharing public key (deriveIdentity): a master key opened by a passkey must match it */
  publicKey?: string | null;
  /** How many of the account's passkeys can unlock */
  passkeys?: number;
  /** Two-step sign-in is on: the reset asks for its code too (nLGOWYoo, decision 1 A) */
  twoStep?: boolean;
}

/** PUT /api/keys: `rev` 0 creates the blob, otherwise it must match the stored one. */
export const PutKeysSchema = v.object({
  blob: KeyBlobSchema,
  rev: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

/** The local key for session-bound unlock: 32 bytes, base64. */
export const SessionKeySchema = v.object({
  key: v.pipe(v.string(), v.regex(/^[A-Za-z0-9+/]{43}=$/)),
});

export interface SessionInfo {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  userAgent: string | null;
  current: boolean;
  /** Made by logging in with this API key (ApiKeyInfo.id), or null */
  apiKeyId?: string | null;
}

/** Settings › Two-step sign-in (GET /api/two-step, nLGOWYoo) */
export interface TwoStepInfo {
  on: boolean;
  /** When it was turned on */
  since: string | null;
  /** Backup codes not used yet */
  backupCodes: number;
}

/** POST /api/two-step/setup: what the authenticator app scans, or types in */
export interface TwoStepSetup {
  /** Base32, for typing in */
  secret: string;
  /** otpauth://totp/…, for the QR code (or opening the app on a phone) */
  uri: string;
}

/** Bytes (the sync bodies are MessagePack: wire.ts) */
const Ciphertext = v.pipe(
  v.custom<Uint8Array>((b) => b instanceof Uint8Array),
  v.check((b) => b.length > 0 && b.length <= MAX_CIPHERTEXT_BYTES),
);

/** A record as the server stores and returns it. */
export const ServerRecordSchema = v.object({
  space_id: UuidSchema,
  id: UuidSchema,
  key_id: KeyIdSchema,
  seq: v.number(),
  ciphertext: Ciphertext,
  /** In the trash, as the server noted it (PushRecord.trashed); older servers don't send it. */
  trashed: v.optional(v.boolean()),
});
export type ServerRecord = v.InferOutput<typeof ServerRecordSchema>;

export type SpaceKind = 'personal' | 'list' | 'profile';
export type SpaceRole = 'owner' | 'editor' | 'viewer';

export interface SpaceInfo {
  id: string;
  kind: SpaceKind;
  role: SpaceRole;
  /** How many users are in it (more than 1: shared) */
  members: number;
  /**
   * Owners only: a former member still holds the list's key (they deleted their account), so the
   * owner's app makes a new key version, then clears the mark with `DELETE /api/spaces/:id/rekey`
   */
  rekey?: string;
  /**
   * Members who deleted their account, until the owner made a new key (the server forgets them
   * then, HS7FANsw): their comments and history show "Deleted user", later "Former member"
   */
  deleted?: string[];
  /**
   * Shared lists: who owns it now, so members' devices notice a list the server handed on after
   * its owner deleted their account (core `ensureOwners`)
   */
  owner?: string;
  /**
   * Changes whenever its members do (who, their roles, emails and keys; not invitations), so
   * clients fetch `GET /api/spaces/:id/members` only then.
   */
  membersTag?: string;
  /**
   * Someone this user invited by email (a pending share) has a confirmed email
   * and a key now, so this user's app sends them the invitation (`MembersResponse.pending[].user`).
   */
  pendingReady?: true;
  /**
   * (M51bVT2d) An invitation this user sent here is sealed to keys the server no
   * longer holds (made before the invitee's or this user's key was registered: the identity
   * reset), and both have a key again, so this user's app sends it again (core `resendInvites`).
   */
  resend?: true;
  /**
   * (1i6f9mqd) The list has a live read-only link (`/s/<token>`) that hasn't
   * expired: the header shows a mark, the share dialog says so.
   */
  link?: true;
}

/** A base64 X25519 public key (32 bytes). */
export const PublicKeySchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9+/]{43}=$/));

/** A base64 X-Wing public key (1216 bytes, keys.ts deriveKemIdentity; oy3ABmLw). */
export const KemPublicKeySchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9+/]{1622}==$/));

/**
 * PUT /api/identity: the user's public key, derived from the master key on every device. Sent
 * with `protocol`, SYNC_PROTOCOL (M51bVT2d); a build from before the identity reset would
 * register its old key, so the server answers 426 without it.
 */
export const IdentitySchema = v.object({
  publicKey: PublicKeySchema,
  kemPublicKey: KemPublicKeySchema,
  protocol: ProtocolSchema,
});

/** Another user, as found by email (GET /api/users?email=) or as a member. */
export interface UserInfo {
  id: string;
  email: string | null;
  publicKey: string;
  /**
   * The post-quantum key (deriveKemIdentity) keys are sealed to besides `publicKey`; null or
   * missing until the user's app registered one: nothing can be sent to them until then.
   */
  kemPublicKey?: string | null;
  /** An agent, and the person it belongs to (docs/decisions.md, "Agents") */
  agentOf?: string | null;
}

/** GET /api/spaces/:id/members */
export interface MembersResponse {
  members: (UserInfo & {
    role: SpaceRole;
    /** (gpdH6hma) Added directly; false: only through `groups` */
    direct?: boolean;
    /** The groups (of the list's `groups`) they're in it through */
    groups?: string[];
  })[];
  /** (gpdH6hma) The groups the list is shared with */
  groups?: string[];
  /**
   * Invited, not accepted yet; `invitedBy`: who sent it (editors invite too); `role`: to read only
   * (6p0xZrPZ), else as an editor
   */
  invited: (UserInfo & { invitedBy?: string; role?: 'viewer' })[];
  /** Invited by email, no account to send the invitation to yet */
  pending?: PendingInvite[];
}

/**
 * A pending share (docs/architecture.md, "Pending shares"): a list invitation for an email address
 * that has no account with a confirmed email and a key yet. `via`: `email` (the invitee got a
 * sign-up link) or `admin` (invite-only servers: the admins were asked to invite them).
 */
export interface PendingInvite {
  id: string;
  email: string;
  via: 'email' | 'admin';
  invitedBy: string;
  expiresAt: string;
  /** The account to send the invitation to, once it has a confirmed email and a key */
  user?: UserInfo;
}

/** POST /api/spaces/:id/pending: invite an address nobody uses yet. */
export const PendingInviteSchema = v.object({
  email: v.pipe(v.string(), v.trim(), v.toLowerCase(), v.maxLength(254), v.email()),
  /** The emails' language, when the invitee has no account to take it from */
  locale: v.optional(v.picklist(['en', 'de'])),
});

/** POST /api/spaces/:id/pending: how it went out (the same whether an account exists or not). */
export interface PendingInviteResult {
  via: 'email' | 'admin';
}

/**
 * Longest sealed share (base64): an invitation carries every key version of the list (A57iWmtk),
 * about 70 characters each; older servers allowed 4096.
 */
export const MAX_SHARE_SEALED = 32 * 1024;

/** A list key on its way to another user (crypto_box, sender to recipient): an invitation or a new key version. */
export const ShareRequestSchema = v.object({
  to: UuidSchema,
  /** `profile`: the key of the sender's profile space (accepted: a viewer of it) */
  kind: v.picklist(['invite', 'key', 'profile']),
  sealed: v.pipe(v.string(), v.maxLength(MAX_SHARE_SEALED), v.base64()),
  /**
   * (gpdH6hma) An invitation sent because the list is shared with this group (the
   * invitee is in it): they join with that reason, and go when they leave the group.
   */
  group: v.optional(UuidSchema),
  /**
   * (6p0xZrPZ) An invitation's role: `viewer` joins to read only (watching a routine); left out,
   * an editor.
   */
  role: v.optional(v.picklist(['editor', 'viewer'])),
});

/**
 * PUT /api/spaces/:id/members/:user (6p0xZrPZ): the owner makes a member (or someone invited) an
 * editor or a viewer.
 */
export const RoleRequestSchema = v.object({ role: v.picklist(['editor', 'viewer']) });

/** A member's role the owner can give: everything but owner (that's a hand-over) */
export type MemberRole = v.InferOutput<typeof RoleRequestSchema>['role'];

/**
 * POST /api/spaces/:id/owner: the owner hands the list to another member (a person). `protocol`:
 * SYNC_PROTOCOL. Without it (an app that hands a list over without first telling the members
 * whose keys to take) the server answers `426 { error: 'update' }`.
 */
export const OwnerRequestSchema = v.object({ protocol: ProtocolSchema, to: UuidSchema });

/** GET /api/shares: what other users sent this user. */
export interface IncomingShare {
  id: string;
  spaceId: string;
  kind: 'invite' | 'key' | 'profile';
  from: UserInfo;
  sealed: string;
  /** (6p0xZrPZ) An invitation to read only (to watch a routine) */
  role?: 'viewer';
}

/**
 * (yHxA385P) Someone invited the user's confirmed address to a list on a server
 * without user discovery, and waits for the user's yes before they learn the account and send the
 * list's keys. Never the list's name (the server doesn't have it). `accepted`: the user said yes,
 * the invitation comes once one of the inviter's devices is online.
 */
export interface ShareRequest {
  id: string;
  spaceId: string;
  from: UserInfo;
  expiresAt: string;
  accepted?: true;
}

/** GET /api/shares */
export interface SharesResponse {
  shares: IncomingShare[];
  /** Only from servers without user discovery */
  requests?: ShareRequest[];
}

/**
 * A record ID derived the way it was before personal IDs were keyed (legacy-labels.ts
 * `legacyRecordIds`): a UUIDv8 with the RFC variant, an unkeyed hash of public values the server
 * could work out. Keyed IDs have the variant bits 110 (the fourth group starts with c or d), those
 * keyed with todo's labels 111 (e or f, isOldKeyedId), random IDs are v4. (Moved copies' and
 * occurrences' IDs in lists are unkeyed on purpose and look the same.)
 */
export const isLegacyDerivedId = (id: string) => id[14] === '8' && '89ab'.includes(id[19] ?? '');

/** A record ID keyed with todo's labels (legacy-labels.ts): UUIDv8, variant bits 111. */
export const isOldKeyedId = (id: string) => id[14] === '8' && 'ef'.includes(id[19] ?? '');

/**
 * A derived record ID of an earlier generation, unkeyed or keyed with todo's labels: where it's a
 * derived record's, it moves to the current one (rekey.ts) and the old copy is forgotten.
 */
export const isOldDerivedId = (id: string) => isLegacyDerivedId(id) || isOldKeyedId(id);

export const PullRequestSchema = v.object({
  /** SYNC_PROTOCOL; older builds don't send it */
  protocol: ProtocolSchema,
  /** Last seen seq per space; spaces missing here start at 0. */
  cursors: v.pipe(
    v.record(UuidSchema, v.pipe(v.number(), v.integer(), v.minValue(0))),
    v.check((c) => Object.keys(c).length <= 10_000),
  ),
  /** The sync epoch the cursors belong to (PullResponse.epoch); clients from before don't send it. */
  epoch: v.optional(UuidSchema),
});
export type PullRequest = v.InferOutput<typeof PullRequestSchema>;

/** A record that was deleted for good (purged); only this tombstone stays on the server. */
export interface PurgedRecord {
  space_id: string;
  id: string;
  seq: number;
}

export interface PullResponse {
  /** Every space the user belongs to; one the client knew that's missing is gone (it drops its records). */
  spaces: SpaceInfo[];
  records: ServerRecord[];
  /** Tombstones of purged records, in the same seq order as records. */
  purged: PurgedRecord[];
  /** Pass as `cursors` in the next pull. */
  cursors: Record<string, number>;
  /** More records are waiting: pull again right away. */
  more: boolean;
  /**
   * The database's sync epoch. It changes when the database went back in time
   * (a restored dump): then cursors and seqs from before mean nothing, and the client pulls
   * everything again, merges it and pushes what the server lost (docs/architecture.md).
   */
  epoch?: string;
  /**
   * This client's cursors are above every seq the database handed out: it
   * went back in time, but the epoch didn't change (a restored dump without `new-epoch`). The
   * client starts over on its own, like after a new epoch; the page is empty. Only that client:
   * cursors are the client's word, so they can't start a new epoch for everyone.
   */
  restart?: true;
  /**
   * This server's database is replaced by a copy of another one now and then (ENSYDO_MIRROR, ensydo-dev): when the epoch changes, the client drops what it has (unsynced changes
   * too) and pulls the copy, instead of pushing its own records back into it.
   */
  mirror?: true;
  /**
   * Changes whenever what `GET /api/shares` returns does: clients fetch the
   * shares only then. Missing from older servers: fetch on every sync.
   */
  shares?: string;
  /**
   * The generation of identity keys this server holds (IDENTITY_EPOCH;
   * M51bVT2d). Missing: 1.
   */
  identity?: number;
  /**
   * This server notes which records are in the trash (records.trashed_at, 5iguuKMi) and says so
   * on each record (ServerRecord.trashed). Missing: an older server.
   */
  trash?: boolean;
}

export const PushRecordSchema = v.object({
  space_id: UuidSchema,
  id: UuidSchema,
  key_id: KeyIdSchema,
  ciphertext: Ciphertext,
  /** seq of the version this one was merged on top of; 0 for a new record. */
  base_seq: v.pipe(v.number(), v.integer(), v.minValue(0)),
  /**
   * A record that must never be overwritten (key records). Refused as a
   * conflict if the record exists, whatever base_seq; once written, any later write over it is a
   * conflict too (docs/decisions.md, "A key on the server never changes"). Only in the personal
   * space, where key records live; elsewhere a plain write (crypto review V-B).
   */
  create_only: v.optional(v.boolean()),
  /**
   * The record is in the trash: its own `deletedAt`, or its task's or habit's for comments and
   * habit logs and prefs (trashMark in sync/trash-mark.ts). The server notes since when (its
   * own clock) and empties the trash past TRASH_DAYS plus a margin (5iguuKMi). Missing (an older
   * app) counts as not trashed: the mark goes and the record waits for a client's purge.
   */
  trashed: v.optional(v.boolean()),
});
export type PushRecord = v.InferOutput<typeof PushRecordSchema>;

export const PurgeSchema = v.object({
  space_id: UuidSchema,
  id: UuidSchema,
  /**
   * A move's purge of what it copied: only while the record is still at this version (seq). If
   * another device wrote it since, it isn't purged and comes back in `conflicts`, so the device
   * can take that change along to the copy and purge again. Older servers ignore it.
   */
  base_seq: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
});
export type Purge = v.InferOutput<typeof PurgeSchema>;
export const MAX_PUSH_SPACE_DELETES = 100;

export const PushRequestSchema = v.object({
  /** SYNC_PROTOCOL; older builds don't send it */
  protocol: ProtocolSchema,
  records: v.pipe(v.array(PushRecordSchema), v.maxLength(MAX_PUSH_RECORDS)),
  /** Records to delete for good. Purging wins over any concurrent edit, unless it has a base_seq. */
  purges: v.optional(v.pipe(v.array(PurgeSchema), v.maxLength(MAX_PUSH_RECORDS)), []),
  /** List spaces to delete with all their records (owner only). */
  delete_spaces: v.optional(v.pipe(v.array(UuidSchema), v.maxLength(MAX_PUSH_SPACE_DELETES)), []),
});
export type PushRequest = v.InferInput<typeof PushRequestSchema>;

export interface PushResponse {
  accepted: { space_id: string; id: string; seq: number }[];
  /** Records and purges whose base_seq was stale, with their current server version. */
  conflicts: ServerRecord[];
  /** Purged records: the ones this push purged, and pushed records that were already purged. */
  purged: PurgedRecord[];
  /** Spaces this push deleted, and spaces of pushed records that were already deleted. */
  deleted_spaces: string[];
  /**
   * Spaces whose deletion or purges this push skipped: the user isn't the owner (deletion) or
   * can't write there (purges). The client drops them from its queue. Older servers don't
   * send it: they refused the whole push with 403 instead.
   */
  refused?: string[];
  /**
   * Lists whose records this push left out because their owner's plan doesn't
   * sync (billing.ts on the server). The client keeps those records and tries again later.
   */
  paused?: string[];
  /**
   * Spaces whose records this push left out because they'd take their owner
   * past the server's record quota (quotas.ts on the server; shared lists count for their owner).
   * The rest of the push went through. The client keeps those records and tries again later.
   */
  full?: string[];
}

/** A record under a legacy derived ID (isLegacyDerivedId) to delete for good: at the seq seen. */
export const ForgetRecordSchema = v.object({
  space_id: UuidSchema,
  id: UuidSchema,
  seq: v.pipe(v.number(), v.integer(), v.minValue(1)),
});
export type ForgetRecord = v.InferOutput<typeof ForgetRecordSchema>;

/**
 * POST /api/sync/forget: deletes records whose copies moved to keyed IDs (rekey.ts) without a
 * tombstone, which would keep the old ID on the server. Only legacy derived IDs, only in spaces
 * the user may write, only at the seq given: a row written since stays and comes back in
 * `conflicts`. In a list an unkeyed one is purged instead (moved copies look the same).
 * `tombstones`: also delete the personal space's tombstones under legacy IDs up to this seq (the
 * device's cursor there: it has pulled them and dropped its copies).
 */
export const ForgetRequestSchema = v.object({
  protocol: ProtocolSchema,
  records: v.pipe(v.array(ForgetRecordSchema), v.maxLength(MAX_PUSH_RECORDS)),
  tombstones: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
});
export type ForgetRequest = v.InferInput<typeof ForgetRequestSchema>;

export interface ForgetResponse {
  /** Gone now: deleted by this request, or not there (any more) */
  forgotten: { space_id: string; id: string }[];
  /** Written since the seq given: their current version, to move again */
  conflicts: ServerRecord[];
}

/** An account's plan for hosted sync (GET /api/me, only on servers with billing). */
export interface PlanInfo {
  /** `free`: given by an admin */
  plan: 'month' | 'year' | 'free';
  /** `past_due`: a payment failed and the provider retries; sync still runs for a while */
  status: 'active' | 'past_due' | 'paused';
  /** Paid through, or free until (ISO); null: a free plan for good */
  until: string | null;
  /** The lists this account owns sync now */
  syncs: boolean;
  /** Given by an admin, not bought */
  given: boolean;
  /** Cancelled: ends at `until` instead of renewing */
  ends?: boolean;
  /**
   * Where a bought plan is billed and managed: `web` (the browser checkout:
   * Creem, the sandbox) or `google_play`. Missing for free plans.
   */
  store?: 'web' | 'google_play';
  /**
   * The free days of a new account (`plan` free, not `given`; ). `until` is the
   * trial's end: a store purchase during it buys the store's free trial for the days left.
   */
  trial?: boolean;
  /**
   * A trial that ended without a plan: when the server copy of this
   * account's own lists is deleted (ISO). The tasks stay on the devices; a plan later uploads
   * them again.
   */
  deletes?: string;
  /**
   * Paid during the trial: the trial's end, when the paid time starts. `until`
   * is then the paid period's end.
   */
  trialUntil?: string;
  /** Free because this account runs the server: its admins sync free */
  admin?: boolean;
}

/** Where a trial was started from, for the funnel's counts (Z2BjxUrE; aggregates only). */
export const TRIAL_PLATFORMS = ['web', 'android', 'desktop', 'extension'] as const;
export type TrialPlatform = (typeof TRIAL_PLATFORMS)[number];
/** Which way into the sync flow (T0GEFYhj, gFiOFrVt) */
export const TRIAL_ENTRIES = [
  'settings',
  'start',
  'get-started',
  'share',
  'calendars',
  'agents',
  'extension',
  'restore',
  'site',
  /** The trial's offer to an account without a plan (TrialOfferScreen) */
  'offer',
  /** The banner of an account without a plan */
  'banner',
  /** The account menu's sync row */
  'menu',
  /** Signed up on the login screen, whose form says it starts the trial */
  'signup',
] as const;
export type TrialEntry = (typeof TRIAL_ENTRIES)[number];

/** POST /api/billing/trial: starts the free trial (the sync flow, after the new account). */
export const TrialStartSchema = v.object({
  // A newer app's way in this server doesn't know yet: counted without it, never refused.
  platform: v.fallback(v.optional(v.picklist(TRIAL_PLATFORMS)), undefined),
  entry: v.fallback(v.optional(v.picklist(TRIAL_ENTRIES)), undefined),
  /** The language of its mails (users.locale) */
  locale: v.optional(v.picklist(['en', 'de'])),
});
export type TrialStart = v.InferOutput<typeof TrialStartSchema>;

/**
 * Its answer: the plan now (a trial, or what was there), or why there's no trial (trial.ts
 * NoTrial): then the flow offers a plan instead.
 */
export type TrialStartResponse =
  | { started: true; plan: PlanInfo }
  | {
      started: false;
      reason: 'off' | 'has_plan' | 'used' | 'unverified' | 'throwaway' | 'cap' | 'no_account';
      plan: PlanInfo | null;
    };

/**
 * POST /api/billing/verify: a purchase in an app store (the Play build; Apple later), right after
 * it, so the plan shows at once. `token`: the store's proof of it (Play's purchase token),
 * `product`: the store's product. The store's own notifications apply it too.
 */
export const VerifyPurchaseSchema = v.object({
  provider: v.picklist(['google_play']),
  token: v.pipe(v.string(), v.minLength(1), v.maxLength(4096)),
  product: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
});
export type VerifyPurchase = v.InferOutput<typeof VerifyPurchaseSchema>;

/**
 * Its answer: the plan now. Refusals (`error`): 400 `unknown_product`, 403 `wrong_account` (bought
 * for another billing account), 409 `claimed` (the purchase counts for another account),
 * 409 `already_subscribed` (a plan is billed already: this one is refunded at once), 404
 * `no_store` (the server doesn't sell through it).
 */
export interface VerifyPurchaseResponse {
  plan: PlanInfo | null;
}

/** POST /api/billing/checkout: the price to pay. */
export const CheckoutSchema = v.object({ price: v.picklist(['month', 'year']) });

/** The placeholder checkout's account reference (from its link): `<user id>.<signature>` */
const SandboxRef = v.pipe(v.string(), v.maxLength(200));

/** POST /api/billing/sandbox/plan: the plan of the account the link names. */
export const SandboxRefSchema = v.object({ ref: SandboxRef });

/** POST /api/billing/sandbox: what the placeholder checkout simulates (BILLING=sandbox only). */
export const SandboxEventSchema = v.object({
  ref: SandboxRef,
  kind: v.picklist(['paid', 'failed', 'cancelled']),
  price: v.optional(v.picklist(['month', 'year'])),
});

export interface Me {
  id: string;
  email: string | null;
  /** Logs in with a password (and can change it). */
  hasPassword: boolean;
  /**
   * The email is confirmed, so people can share lists with this user
   * (sharing.ts findUser). Missing from older servers: treat as confirmed.
   */
  emailVerified?: boolean;
  /** Reminder emails: whether this instance can send them, and whether this user wants them. */
  reminderEmails?: { available: boolean; on: boolean };
  /** Attachments: the largest file (bytes, before encryption); null or missing: none here. */
  files?: { maxFileBytes: number; quotaBytes: number; usedBytes: number } | null;
  /** Telemetry: whether this instance collects it, and whether it does for this user. */
  telemetry?: { available: boolean; on: boolean };
  /**
   * This instance takes anonymous usage statistics (ENSYDO_USAGE_STATS): the app may ask whether to
   * share them, per device. Missing from older servers: it doesn't.
   */
  usageStats?: boolean;
  /** This user is an agent of that person (docs/decisions.md, "Agents") */
  agentOf?: string | null;
  /** Manages the instance (Settings › Server: invitations and accounts) */
  admin?: boolean;
  /** This session was made with that API key (it can't manage keys, agents, sign-in) */
  apiKey?: string | null;
  /**
   * The plan on a server with billing (null: none, so the lists this account
   * owns don't sync). Missing: the server has no billing and everything syncs.
   */
  plan?: PlanInfo | null;
  /**
   * The billing account a store purchase is for (a UUID: Play's
   * `obfuscatedAccountId`, Apple's `appAccountToken`). Only where the server sells through a store,
   * for people (not agents).
   */
  billingAccount?: string;
  /**
   * With no plan, whether the free trial can still start (never had a plan or a
   * trial, its address confirmed). Missing: no billing, or a plan.
   */
  trialOpen?: boolean;
  /**
   * Admin › Feedback is for this user (an admin of a server that
   * takes feedback, or their agent allowed to draft): how many threads are new. Missing: not.
   */
  feedback?: { new: number };
}

// Agents (docs/decisions.md): users owned by a person, paired with a one-time code.

/** POST /api/agents: the agent's identity public key, derived from the master key its owner made. */
export const CreateAgentSchema = v.object({
  publicKey: PublicKeySchema,
  kemPublicKey: KemPublicKeySchema,
});

/** One of the user's agents (GET /api/agents). */
export interface AgentInfo {
  id: string;
  publicKey: string;
  createdAt: string;
  /** Its sessions: where it's paired */
  sessions: { id: string; createdAt: string; lastSeenAt: string; userAgent: string | null }[];
  /** An open pairing code waits until then (ISO), or null */
  pairingExpiresAt: string | null;
  /** May read feedback and write reply drafts (admins' agents) */
  feedbackDrafts?: boolean;
}

/** What the code gives the server: 32 bytes, base64 (agentPairingAuth). */
const PairingAuthSchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9+/]{43}=$/));

/** The pairing, sealed with the code's key. */
export const PairingSealedSchema = v.object({ nonce: B64(64), ciphertext: B64(4096) });

/** POST /api/agents/:id/pairing: opens a code for the agent (replaces an open one). */
export const AgentPairingSchema = v.object({
  auth: PairingAuthSchema,
  sealed: PairingSealedSchema,
});

/** POST /api/auth/agent: the agent's machine redeems a code, once. */
export const AgentLoginSchema = v.object({ auth: PairingAuthSchema });

export interface AgentLoginResponse {
  /** The agent's new session (Bearer) */
  token: string;
  /** The agent's user ID, which the pairing is sealed for */
  userId: string;
  sealed: v.InferOutput<typeof PairingSealedSchema>;
}

// API keys (docs/decisions.md): log in as the person, for scripts. The server keeps
// the hash of `auth`, the master key sealed under the key and the name sealed with the master key.

/** A sealed API key name (core's sealApiKeyName): up to 200 characters. */
const ApiKeyNameSchema = v.object({ nonce: B64(64), ciphertext: B64(1024) });

/** POST /api/api-keys: a new key, made by the person's unlocked client (core's newApiKey). */
export const CreateApiKeySchema = v.object({
  id: UuidSchema,
  auth: PairingAuthSchema,
  sealed: PairingSealedSchema,
  name: ApiKeyNameSchema,
});

/** One of the user's API keys (GET /api/api-keys). */
export interface ApiKeyInfo {
  id: string;
  /** Sealed with the master key: core's openApiKeyName */
  name: v.InferOutput<typeof ApiKeyNameSchema>;
  createdAt: string;
  /** The last login with it or request of a session made from it (ISO), or null */
  lastUsedAt: string | null;
}

/** POST /api/auth/key: a script logs in with its key. */
export const ApiKeyLoginSchema = v.object({ auth: PairingAuthSchema });

export interface ApiKeyLoginResponse {
  /** A new session (Bearer) for the key's person */
  token: string;
  userId: string;
  keyId: string;
  /** The master key, sealed under the key (core's openApiKey) */
  sealed: v.InferOutput<typeof PairingSealedSchema>;
}

/** What an instance does with people's data, for its privacy note (GET /api/instance). */
export interface InstanceInfo {
  /** Who runs it (ENSYDO_OPERATOR_NAME, ENSYDO_OPERATOR_EMAIL), if they said */
  operator: { name?: string; email?: string };
  /**
   * Telemetry: `none` (not collected), `off` (only from people who turn it on), `on` (from
   * everyone who doesn't turn it off).
   */
  telemetry: 'none' | 'off' | 'on';
  /** It takes anonymous usage statistics from devices whose person says yes (USAGE_STATS). */
  usageStats?: boolean;
  /** It sends emails (SMTP set up). */
  email: boolean;
  /**
   * Inviting someone without an account to a list: `email` sends them a sign-up
   * link, `admin` asks this server's admins to invite them (invite-only), null: neither (open
   * sign-up without SMTP).
   */
  shareInvites?: 'email' | 'admin' | null;
  /**
   * (ENSYDO_USER_DISCOVERY; yHxA385P) Whether sharing finds people by email.
   * False: the lookup finds only people in a list with the user, and anyone else gets an
   * invitation they accept first (`SharesResponse.requests`). Missing (older servers): true.
   */
  discovery?: boolean;
  /** It stores attachments. */
  files: boolean;
  /**
   * Where the app downloads search by meaning's model (n232y15P, wDz2u6d2): a base URL, the
   * files below it named by their hash (apps/web lib/meaning/model.ts). Null or missing: this
   * server offers none, and search finds by words only.
   */
  models?: string | null;
  /** It wakes the Play build of the Android app through Firebase Cloud Messaging. */
  fcm: boolean;
  /**
   * Paid sync. The prices to offer (amount in the currency's main unit);
   * `sandbox`: the placeholder checkout. Null or missing: no billing, everything syncs.
   */
  billing?: {
    prices: { id: 'month' | 'year'; amount: number; currency: string }[];
    sandbox: boolean;
    /** The free days a new account gets (TRIAL_DAYS); 0 or missing: none */
    trialDays?: number;
    /**
     * How long the server copy stays after a trial that ended without a plan
     * (TRIAL_KEEP_DAYS)
     */
    trialKeepDays?: number;
    /**
     * What to buy in an app store for each price (Play: product + base plan),
     * by store; a store missing: the server doesn't sell through it. The purchase carries the
     * billing account (`billingAccount` in /api/me) and goes to POST /api/billing/verify.
     */
    stores?: {
      google_play?: Partial<Record<'month' | 'year', { product: string; plan?: string }>>;
    };
  } | null;
  /** Where the donate prompt goes (servers without billing). Null: none. */
  donate?: { url: string } | null;
  /** It takes in-app feedback (ENSYDO_FEEDBACK); missing: no */
  feedback?: boolean;
}

/** The logins an instance offers (GET /api/auth/methods). */
export interface AuthMethods {
  /** Always true since single sign-on was removed (docs/removed/oidc.md). */
  password: boolean;
  /** Password sign-up is open. */
  signup: boolean;
  /**
   * Password sign-up needs an invitation from an admin (PASSWORD_SIGNUP=invite).
   */
  inviteOnly?: boolean;
  /** A forgotten password can be reset by email (the instance has SMTP). */
  reset?: boolean;
  /**
   * Passkeys (WebAuthn) sign in, for this RP ID (the host name; set when the instance is served
   * over https). Browsers on another host can't use them.
   */
  passkeyRpId?: string;
  /**
   * (vRcXnnYn) This server's Android app is the one on Google Play
   * (ANDROID_PLAY): "Get the app" opens its Play listing instead of the APK page.
   */
  androidPlay?: boolean;
}

/** Upper bound for a user's scheduled reminders; clients send the nearest ones. */
export const MAX_SCHEDULED_REMINDERS = 2000;

/**
 * A reminder the server sends as Web Push (and email): it knows when, and an opaque token (a
 * keyed hash of the task's ID and the time, `reminderToken`), never which task.
 */
export const ScheduledReminderSchema = v.object({
  token: v.pipe(v.string(), v.regex(/^[0-9a-f]{32}$/)),
  fire_at: v.pipe(v.string(), v.isoTimestamp()),
});
export type ScheduledReminder = v.InferOutput<typeof ScheduledReminderSchema>;

/** PUT /api/reminders: replaces all of the user's scheduled reminders. */
export const PutRemindersSchema = v.object({
  reminders: v.pipe(v.array(ScheduledReminderSchema), v.maxLength(MAX_SCHEDULED_REMINDERS)),
  /**
   * External calendars' event reminders (Rv6Ratd8), kept apart: when given, they replace the
   * user's event reminders; left out, those stay (a device that hasn't read the calendars).
   */
  events: v.optional(
    v.pipe(v.array(ScheduledReminderSchema), v.maxLength(MAX_SCHEDULED_REMINDERS)),
  ),
  /** The app's SYNC_PROTOCOL. Builds from before it existed don't send it (read as 0). */
  protocol: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
});

/** PUT /api/push/subscription: this device's Web Push subscription (PushSubscription.toJSON()). */
export const PushSubscriptionSchema = v.object({
  endpoint: v.pipe(v.string(), v.url(), v.startsWith('https://'), v.maxLength(2048)),
  keys: v.object({
    p256dh: v.pipe(v.string(), v.maxLength(200)),
    auth: v.pipe(v.string(), v.maxLength(100)),
  }),
});
export type PushSubscriptionJson = v.InferOutput<typeof PushSubscriptionSchema>;

/**
 * PUT /api/push/wake: how the server wakes this device (the Android app) when its data changed
 * elsewhere. A UnifiedPush endpoint takes Web Push like a browser's; FCM needs the server's key.
 */
export const WakeSubscriptionSchema = v.variant('transport', [
  v.object({
    transport: v.literal('unifiedpush'),
    endpoint: v.pipe(v.string(), v.url(), v.startsWith('https://'), v.maxLength(2048)),
    keys: v.object({
      p256dh: v.pipe(v.string(), v.maxLength(200)),
      auth: v.pipe(v.string(), v.maxLength(100)),
    }),
  }),
  v.object({
    transport: v.literal('fcm'),
    token: v.pipe(v.string(), v.minLength(1), v.maxLength(4096)),
  }),
]);
export type WakeSubscription = v.InferOutput<typeof WakeSubscriptionSchema>;

/** GET /api/push/wake: what this server can wake with, and this device's transport. */
export interface WakeInfo {
  /** The server's VAPID public key, for UnifiedPush registrations */
  vapidKey: string;
  /** The Firebase project the server sends FCM through; null: no FCM here */
  fcmProject: string | null;
  /** This session's wake subscription */
  transport: WakeSubscription['transport'] | null;
}

/**
 * The data in a reminder push: the user, the fire time and the reminder's token. The device finds
 * the task by computing the tokens of its local tasks (`findReminder`).
 */
export interface ReminderPushData {
  type: 'reminder';
  userId: string;
  fireAt: string;
  token: string;
}

/** A reminder push the device has matched to its task (or a reminder from the local schedule). */
export interface ReminderPush {
  type: 'reminder';
  userId: string;
  spaceId: string;
  itemId: string;
  fireAt: string;
}

// Admins (docs/decisions.md): they invite people and see the accounts' metadata.

/** POST /api/admin/invitations: invites (or invites again) someone by email. */
export const CreateInvitationSchema = v.object({
  email: v.pipe(v.string(), v.trim(), v.toLowerCase(), v.maxLength(254), v.email()),
  /** The inviter's name as their app shows it (the server can't read profiles) */
  name: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(100))),
  /** The email's language */
  locale: v.optional(v.picklist(['en', 'de'])),
  /** The account comes with a free plan (servers with billing) */
  freePlan: v.optional(v.boolean()),
});

/** A new invitation: its link is only ever shown now (the server keeps the token's hash). */
export interface CreatedInvitation {
  id: string;
  link: string;
  /** Sent by email (the instance has SMTP) */
  emailed: boolean;
}

/** An invitation in Settings › Server (GET /api/admin/invitations): open, used or expired. */
export interface InvitationInfo {
  id: string;
  email: string;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  /** The account that used it: its email */
  usedBy: string | null;
  /** Comes with a free plan */
  freePlan?: boolean;
}

/** An account in Settings › Server (GET /api/admin/users): what the server knows anyway. */
export interface AccountInfo {
  id: string;
  email: string | null;
  admin: boolean;
  blocked: boolean;
  /** How it signs in: 'password', 'passkey' */
  signIn: string[];
  createdAt: string;
  /** Its newest session's last use (any device or agent), or null */
  lastActiveAt: string | null;
  /** Records (tasks, lists, comments …) in what it owns: database bytes, encrypted */
  dataBytes: number;
  /** Attachments in what it owns: file storage bytes, encrypted */
  fileBytes: number;
  /** Signed-in devices (sessions) */
  devices: number;
  agents: number;
  /** Its plan, on a server with billing (null: none) */
  plan?: PlanInfo | null;
}

/**
 * PUT /api/admin/users/:id: make or remove an admin, block or unblock; `freePlan` (servers with billing): give free sync for good (`until` null) or until a date, or
 * take a free plan away (`false`).
 */
export const UpdateAccountSchema = v.object({
  admin: v.optional(v.boolean()),
  blocked: v.optional(v.boolean()),
  freePlan: v.optional(
    v.union([
      v.literal(false),
      v.object({ until: v.nullable(v.pipe(v.string(), v.isoTimestamp())) }),
    ]),
  ),
});

/**
 * POST /api/me/delete: deletes the account (task eZ25CUm9). Password accounts send the key the
 * password derives (`authKey`, checked like a login); the app checks the passphrase of the others.
 * `lists`: what happens to each shared list the person owns, handed to a member (`to`) or deleted
 * (`to: null`); 409 `shared_lists` if one isn't named (the person decides about each).
 */
export const DeleteAccountSchema = v.object({
  password: v.optional(v.pipe(v.string(), v.maxLength(1024))),
  /** `password`'s authKey from todo's labels, for a hash from before the rename to Ensydo */
  oldPassword: v.optional(v.pipe(v.string(), v.maxLength(1024))),
  lists: v.optional(
    v.pipe(v.array(v.object({ list: UuidSchema, to: v.nullable(UuidSchema) })), v.maxLength(1000)),
  ),
});

/** POST /api/me/delete, DELETE /api/admin/users/:id: what became of the shared lists. */
export interface DeletedAccountInfo {
  /** List ID → the member who owns it now */
  handedOver: Record<string, string>;
  /** Shared lists deleted for everyone */
  deletedLists: string[];
}

/** GET /api/auth/invitation?token=: for the join page; 404 when it's used, expired or withdrawn. */
/**
 * Someone asked the admins to invite this address to the server, so they can share a list with
 * it (invite-only servers; GET /api/admin/join-requests).
 */
export interface JoinRequestInfo {
  email: string;
  /** The emails of who asked */
  requestedBy: string[];
  createdAt: string;
  /** An open invitation for this address went out then (null: not yet) */
  invitedAt: string | null;
}

/** DELETE /api/admin/join-requests: turns a request down. */
export const JoinRequestSchema = v.object({
  email: v.pipe(v.string(), v.trim(), v.toLowerCase(), v.maxLength(254), v.email()),
});

export interface InvitationPreview {
  /** Who invited: the name their app gave, else their email */
  from: string | null;
  /** Where it was sent (pre-fills the form) */
  email: string;
}

/**
 * Live read-only links to a list (docs/architecture/sharing.md, "Links"; view-links.ts). The
 * sealed blob is base64 of nonce ‖ XChaCha20-Poly1305 ciphertext, opened with the secret in the
 * link's fragment, which never reaches the server.
 */
export const MAX_VIEW_LINK_SEALED = 256 * 1024;
/** A token or a link secret: 32 random bytes, base64url without padding */
export const ViewLinkTokenSchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/));
const ViewLinkSealedSchema = v.pipe(v.string(), v.maxLength(MAX_VIEW_LINK_SEALED), v.base64());
const ExpiresSchema = v.nullable(v.pipe(v.string(), v.isoTimestamp()));

/** POST /api/spaces/:id/link: the owner makes the list's link */
export const ViewLinkCreateSchema = v.object({
  id: UuidSchema,
  token: ViewLinkTokenSchema,
  sealed: ViewLinkSealedSchema,
  expiresAt: ExpiresSchema,
});
export type ViewLinkCreate = v.InferOutput<typeof ViewLinkCreateSchema>;

/** PUT /api/spaces/:id/link: a new seal (key rotation, names), a new expiry, or both */
export const ViewLinkUpdateSchema = v.object({
  sealed: v.optional(ViewLinkSealedSchema),
  expiresAt: v.optional(ExpiresSchema),
});
export type ViewLinkUpdate = v.InferOutput<typeof ViewLinkUpdateSchema>;

/** GET /api/spaces/:id/link: `opens` and `lastOpenedAt` only for the owner */
export interface ViewLinkInfo {
  id: string;
  expiresAt: string | null;
  createdAt: string;
  opens?: number;
  lastOpenedAt?: string | null;
}

/**
 * GET /api/view/:token (no account): the sealed blob and the list's records after `since` (as
 * JSON, ciphertexts in base64), a page at a time. Any link that doesn't work (unknown, turned
 * off, expired, the list deleted or handed on) gets the same 404 `{ error: 'not_found' }`.
 */
export interface ViewPage {
  link: string;
  space: string;
  sealed: string;
  records: { id: string; key_id: string; seq: number; ciphertext: string }[];
  /** Records purged since `since` */
  purged: string[];
  cursor: number;
  more: boolean;
}

// In-app feedback (ouzTWmji, designed in yXgpLgmS): to the team of the server that takes it
// (ENSYDO_FEEDBACK, app.ensydo.com), from anyone, with a reply key that stays on the device.

/** The reply key: 32 random bytes, base64url without padding (the server keeps its SHA-256). */
export const FeedbackKeySchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/));

/** At most 2 MB of picture, as base64 (4/3 of it) */
export const FEEDBACK_SCREENSHOT_BYTES = 2 * 1024 * 1024;
export const FEEDBACK_TEXT_MAX = 8000;

/** What "Include device info" sends: no task content, list names or keys. */
export const FeedbackDeviceSchema = v.object({
  version: v.pipe(v.string(), v.maxLength(100)),
  platform: v.pipe(v.string(), v.maxLength(200)),
  device: v.optional(v.pipe(v.string(), v.maxLength(200))),
  language: v.pipe(v.string(), v.maxLength(50)),
  /** The last client errors, redacted on the device */
  errors: v.pipe(v.array(v.pipe(v.string(), v.maxLength(600))), v.maxLength(20)),
});
export type FeedbackDevice = v.InferOutput<typeof FeedbackDeviceSchema>;

const FeedbackScreenshotSchema = v.object({
  type: v.picklist(['image/png', 'image/jpeg', 'image/webp']),
  data: v.pipe(v.string(), v.maxLength(Math.ceil(FEEDBACK_SCREENSHOT_BYTES / 3) * 4), v.base64()),
});

/** One message from the sender: a new thread's first, or an answer in one of theirs. */
const FeedbackMessageFields = {
  key: FeedbackKeySchema,
  text: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(FEEDBACK_TEXT_MAX)),
  /** The error a banner's "Tell us" attached */
  error: v.optional(v.pipe(v.string(), v.maxLength(2000))),
  screenshot: v.optional(FeedbackScreenshotSchema),
};

/** POST /api/feedback: a new thread. */
/** A sender's typed email address for replies (the sheet checks it the same way: ouzTWmji) */
const FeedbackEmailSchema = v.pipe(
  v.string(),
  v.trim(),
  v.toLowerCase(),
  v.maxLength(254),
  v.email(),
);
/** Whether the server takes `email` as a sender's reply address */
export const isFeedbackEmail = (email: string) => v.is(FeedbackEmailSchema, email);

export const NewFeedbackSchema = v.object({
  ...FeedbackMessageFields,
  /** Made on the device, so a send that's tried again doesn't make a second thread */
  id: v.pipe(v.string(), v.uuid()),
  locale: v.pipe(v.string(), v.maxLength(20)),
  mode: v.picklist(['local', 'synced']),
  device: v.optional(FeedbackDeviceSchema),
  /** For a reply by email too (no account here) */
  email: v.optional(FeedbackEmailSchema),
});

/** POST /api/feedback/threads/:id: the sender answers in one of their threads. */
export const FeedbackAnswerSchema = v.object({
  ...FeedbackMessageFields,
  /** Made on the device, like a thread's id */
  messageId: v.pipe(v.string(), v.uuid()),
});

/** POST /api/feedback/replies: the sender's threads, by their key. */
export const FeedbackRepliesSchema = v.object({ key: FeedbackKeySchema });

/** A thread as its sender sees it (closed shows as replied or sent). */
export interface FeedbackThreadInfo {
  id: string;
  status: 'sent' | 'replied' | 'fixed';
  fixedIn: string | null;
  createdAt: string;
  messages: {
    id: string;
    team: boolean;
    text: string;
    at: string;
    screenshot: boolean;
    error: boolean;
  }[];
}

/** The inbox's states: new (never answered), waiting (the sender wrote after our reply), ... */
export type FeedbackInboxStatus = 'new' | 'waiting' | 'replied' | 'fixed' | 'closed';

/** A row of Admin › Feedback (GET /api/feedback/admin). */
export interface FeedbackInboxItem {
  id: string;
  status: FeedbackInboxStatus;
  fixedIn: string | null;
  locale: string;
  mode: 'local' | 'synced';
  createdAt: string;
  lastMessageAt: string;
  /** The start of the sender's latest message */
  preview: string;
  draft: boolean;
}

/** One thread as an admin (or an allowed agent) sees it (GET /api/feedback/admin/:id). */
export interface FeedbackAdminThread extends Omit<FeedbackInboxItem, 'preview' | 'draft'> {
  /** The account's email (signed in) or the one typed in */
  email: { address: string; account: boolean } | null;
  device: FeedbackDevice | null;
  messages: {
    id: string;
    team: boolean;
    text: string;
    at: string;
    error: string | null;
    /** GET /api/feedback/admin/:id/screenshot/:message */
    screenshot: boolean;
  }[];
  draft: { text: string; by: string | null; at: string } | null;
}

/** PUT /api/feedback/admin/:id/draft */
export const FeedbackDraftSchema = v.object({
  text: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(FEEDBACK_TEXT_MAX)),
});
/** POST /api/feedback/admin/:id/reply: an admin sends, as "Ensydo team" */
export const FeedbackReplySchema = FeedbackDraftSchema;
/** POST /api/feedback/admin/:id/status */
export const FeedbackStatusSchema = v.variant('status', [
  v.object({
    status: v.literal('fixed'),
    version: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(30)),
  }),
  v.object({ status: v.literal('closed') }),
  v.object({ status: v.literal('open') }),
]);
/** PUT /api/agents/:id/feedback: whether an admin's agent may read feedback and write drafts */
export const AgentFeedbackSchema = v.object({ on: v.boolean() });

/**
 * What anonymous usage statistics count (pYYOGHqD; the web app's lib/usage-stats.svelte.ts, the
 * server's routes/usage.ts): whether a device opened the app and used these features on a day,
 * nothing else. Never content, never an account. A new one is added here, then in the app where
 * it happens, and in the privacy policy's list.
 */
export const USAGE_EVENTS = [
  /** The app was open that day */
  'active',
  /** The calendar was open */
  'calendar',
  /** A routine was made */
  'routine_created',
  /** A search by meaning ran */
  'search_meaning',
  /** A list was shared (an invitation or a link) */
  'list_shared',
] as const;
export type UsageEvent = (typeof USAGE_EVENTS)[number];

/** POST /api/usage: one device's days (oldest first), each with the events it used. */
export interface UsageReport {
  /** A random ID of this device, made when its person said yes, dropped when they say no */
  device: string;
  platform: 'android' | 'desktop' | 'web';
  days: { day: string; events: UsageEvent[] }[];
}

/**
 * A sign-up's campaign (Aq2zw1u5): ensydo.com's links say `?ref=<campaign>`, the app keeps it until
 * the account is made and sends it along (users.signup_ref). Lower-case words with dashes only, so
 * nothing else (an address, a referrer) can ride along.
 */
export const SIGNUP_REF = /^[a-z0-9][a-z0-9-]{0,39}$/;
