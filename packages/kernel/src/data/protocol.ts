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
 * still seal v1 boxes can't sync or register; 6: every client runs the Rust kernel (wiHwodtg), and
 * builds on the TS kernel are told to update, so what the two kernels do differently, such as a
 * text merge's hunks, doesn't meet on one record for long). The server says itself which it still
 * takes (MIN_SYNC_PROTOCOL); a newer one alone refuses nobody: 7 only says that the app takes new
 * list keys in its background sync where it has one, so an owner's app waits with a list's new key
 * until everyone's apps send it (FzAguOUx).
 */
export const SYNC_PROTOCOL = 7;

/** The oldest sync protocol the server still takes; it answers 426 to one before. */
export const MIN_SYNC_PROTOCOL = 6;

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

/** The master key encrypted with a key derived from the recovery key. */
export const RecoverySlotSchema = v.object({
  nonce: B64(256),
  ciphertext: B64(1024),
  labels: Labels,
});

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

/**
 * POST /api/auth/password/params: what a password account's keys are derived with, asked before
 * login (deriveLoginKeys). `labels` 2: the server's hash and the login slot are from Ensydo's
 * labels only; 1: either may be from todo's (legacy-labels.ts), so the client derives both. An unknown email gets what a new
 * account would (DEFAULT_KDF, 2). A server without this route (404) has every account on
 * LOGIN_KDF.
 */
export const LoginParamsSchema = v.object({
  kdf: KdfParamsSchema,
  labels: v.picklist([1, 2]),
});

/** The passphrase (or login password) or the recovery key unlocks the master key. */
export const KeyBlobSchema = v.object({
  v: v.literal(2),
  passphrase: v.union([PassphraseSlotSchema, LoginSlotSchema]),
  recovery: RecoverySlotSchema,
});

/**
 * A passkey's way to unlock: the master key encrypted with a key from the passkey's PRF output
 * (wrapWithPasskey). Stored with the passkey on the server, not in the key blob.
 */
export const PasskeySlotSchema = v.object({
  nonce: B64(256),
  ciphertext: B64(1024),
  labels: Labels,
});

/** The master key sealed to a new device's one-time key (sealForDevice, X-Wing), base64. */
export const DeviceLinkSealedSchema = B64(2048);

/** A new device's one-time X-Wing public key (newDeviceLinkKey), base64url without padding. */
export const DeviceLinkKeySchema = v.pipe(v.string(), v.regex(/^[\w-]{1622}$/));

/**
 * POST /api/links: the new device's one-time key. The QR code carries only its hash
 * (deviceLinkKeyHash); the unlocked device fetches the key (GET /api/links/:id/key) and checks it.
 */
export const DeviceLinkCreateSchema = v.object({ publicKey: DeviceLinkKeySchema });

/** PUT /api/keys: `rev` 0 creates the blob, otherwise it must match the stored one. */
export const PutKeysSchema = v.object({
  blob: KeyBlobSchema,
  rev: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

/** The local key for session-bound unlock: 32 bytes, base64. */
export const SessionKeySchema = v.object({
  key: v.pipe(v.string(), v.regex(/^[A-Za-z0-9+/]{43}=$/)),
});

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

/** POST /api/spaces/:id/pending: invite an address nobody uses yet. */
export const PendingInviteSchema = v.object({
  email: v.pipe(v.string(), v.trim(), v.toLowerCase(), v.maxLength(254), v.email()),
  /** The emails' language, when the invitee has no account to take it from */
  locale: v.optional(v.picklist(['en', 'de'])),
});

/**
 * Longest sealed share (base64): an invitation carries every key version of the list (A57iWmtk),
 * about 70 characters each; older servers allowed 4096.
 */
export const MAX_SHARE_SEALED = 32 * 1024;

/** The version of a list's key as an app says it to the server. */
const KeyVersionSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(1));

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
  /** A key share's version, so the server can refuse a handover with an older one (CmUuvtst). */
  version: v.optional(KeyVersionSchema),
});

/**
 * PUT /api/spaces/:id/members/:user (6p0xZrPZ): the owner makes a member (or someone invited) an
 * editor or a viewer.
 */
export const RoleRequestSchema = v.object({ role: v.picklist(['editor', 'viewer']) });

/**
 * POST /api/spaces/:id/owner: the owner hands the list to another member (a person). `protocol`:
 * SYNC_PROTOCOL. Without it (an app that hands a list over without first telling the members
 * whose keys to take) the server answers `426 { error: 'update' }`. `version`: the key version the
 * members were told with; `409 { error: 'newer_key' }` when the owner sent someone a newer one.
 */
export const OwnerRequestSchema = v.object({
  protocol: ProtocolSchema,
  to: UuidSchema,
  version: v.optional(KeyVersionSchema),
});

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
  /** Pushes of this session whose answer never came (PushRequest.push_id): PullResponse.pushed. */
  pushed: v.optional(v.pipe(v.array(UuidSchema), v.maxLength(8))),
});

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
   * space, where key records live; elsewhere a plain write.
   */
  create_only: v.optional(v.boolean()),
  /**
   * The record is in the trash: its own `deletedAt`, or its task's or habit's for comments and
   * habit logs and prefs (trashMark in sync/trash-mark.ts). The server notes since when (its
   * own clock) and empties the trash past TRASH_DAYS (5iguuKMi). Missing (an older
   * app) counts as not trashed: the mark goes and the record waits for a client's purge.
   */
  trashed: v.optional(v.boolean()),
  /**
   * It went into the trash after the version this one was merged on top of: the server starts its
   * time there anew. Without it, one restored and trashed again between two syncs would keep the
   * time it was first trashed.
   */
  trashed_anew: v.optional(v.boolean()),
});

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
export const MAX_PUSH_SPACE_DELETES = 100;

export const PushRequestSchema = v.object({
  /** SYNC_PROTOCOL; older builds don't send it */
  protocol: ProtocolSchema,
  records: v.pipe(v.array(PushRecordSchema), v.maxLength(MAX_PUSH_RECORDS)),
  /** Records to delete for good. Purging wins over any concurrent edit, unless it has a base_seq. */
  purges: v.optional(v.pipe(v.array(PurgeSchema), v.maxLength(MAX_PUSH_RECORDS)), []),
  /** List spaces to delete with all their records (owner only). */
  delete_spaces: v.optional(v.pipe(v.array(UuidSchema), v.maxLength(MAX_PUSH_SPACE_DELETES)), []),
  /** The app's name for a push it may have to ask about (PullRequest.pushed). */
  push_id: v.optional(UuidSchema),
});

/** A record under a legacy derived ID (isLegacyDerivedId) to delete for good: at the seq seen. */
export const ForgetRecordSchema = v.object({
  space_id: UuidSchema,
  id: UuidSchema,
  seq: v.pipe(v.number(), v.integer(), v.minValue(1)),
});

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

/** Where a trial was started from, for the funnel's counts (Z2BjxUrE; aggregates only). */
export const TRIAL_PLATFORMS = ['web', 'android', 'ios', 'desktop', 'extension'] as const;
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

/** POST /api/billing/trial: starts the free trial (the sync flow, after the new account). */
export const TrialStartSchema = v.object({
  // A newer app's way in this server doesn't know yet: counted without it, never refused.
  platform: v.fallback(v.optional(v.picklist(TRIAL_PLATFORMS)), undefined),
  entry: v.fallback(v.optional(v.picklist(TRIAL_ENTRIES)), undefined),
  /** The language of its mails (users.locale) */
  locale: v.optional(v.picklist(['en', 'de'])),
});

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

// Agents (docs/decisions.md): users owned by a person, paired with a one-time code.

/** POST /api/agents: the agent's identity public key, derived from the master key its owner made. */
export const CreateAgentSchema = v.object({
  publicKey: PublicKeySchema,
  kemPublicKey: KemPublicKeySchema,
});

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

/** POST /api/auth/key: a script logs in with its key. */
export const ApiKeyLoginSchema = v.object({ auth: PairingAuthSchema });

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

/** DELETE /api/admin/join-requests: turns a request down. */
export const JoinRequestSchema = v.object({
  email: v.pipe(v.string(), v.trim(), v.toLowerCase(), v.maxLength(254), v.email()),
});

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

/** PUT /api/spaces/:id/link: a new seal (key rotation, names), a new expiry, or both */
export const ViewLinkUpdateSchema = v.object({
  sealed: v.optional(ViewLinkSealedSchema),
  expiresAt: v.optional(ExpiresSchema),
});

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

/**
 * A sign-up's campaign (Aq2zw1u5): ensydo.com's links say `?ref=<campaign>`, the app keeps it until
 * the account is made and sends it along (users.signup_ref). Lower-case words with dashes only, so
 * nothing else (an address, a referrer) can ride along.
 */
export const SIGNUP_REF = /^[a-z0-9][a-z0-9-]{0,39}$/;
