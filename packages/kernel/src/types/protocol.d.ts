import {
  AgentFeedbackSchema,
  AgentLoginSchema,
  AgentPairingSchema,
  PairingSealedSchema,
  ApiKeyLoginSchema,
  CheckoutSchema,
  CreateAgentSchema,
  PublicKeySchema,
  KemPublicKeySchema,
  CreateApiKeySchema,
  UuidSchema,
  CreateInvitationSchema,
  DeleteAccountSchema,
  DeviceLinkCreateSchema,
  DeviceLinkKeySchema,
  DeviceLinkSealedSchema,
  FEEDBACK_SCREENSHOT_BYTES,
  FEEDBACK_TEXT_MAX,
  FeedbackAnswerSchema,
  FeedbackKeySchema,
  FeedbackDeviceSchema,
  FeedbackDraftSchema,
  FeedbackRepliesSchema,
  FeedbackReplySchema,
  FeedbackStatusSchema,
  ForgetRecordSchema,
  ForgetRequestSchema,
  MAX_PUSH_RECORDS,
  IDENTITY_EPOCH,
  IdentitySchema,
  JoinRequestSchema,
  KdfParamsSchema,
  KeyBlobSchema,
  PassphraseSlotSchema,
  LoginSlotSchema,
  RecoverySlotSchema,
  KeyIdSchema,
  LoginParamsSchema,
  MAX_CIPHERTEXT_BYTES,
  MAX_PAYLOAD_BYTES,
  MAX_PULL_BYTES,
  MAX_PUSH_BODY,
  MAX_PUSH_BYTES,
  MAX_PUSH_SPACE_DELETES,
  MAX_SCHEDULED_REMINDERS,
  MAX_SHARE_SEALED,
  MAX_VIEW_LINK_SEALED,
  NewFeedbackSchema,
  OwnerRequestSchema,
  PULL_PAGE_SIZE,
  PasskeySlotSchema,
  PendingInviteSchema,
  PullRequestSchema,
  PurgeSchema,
  PushRecordSchema,
  PushRequestSchema,
  PushSubscriptionSchema,
  PutKeysSchema,
  PutRemindersSchema,
  ScheduledReminderSchema,
  RoleRequestSchema,
  SIGNUP_REF,
  MIN_SYNC_PROTOCOL,
  SYNC_PROTOCOL,
  SandboxEventSchema,
  SandboxRefSchema,
  ServerRecordSchema,
  SessionKeySchema,
  ShareRequestSchema,
  TRIAL_ENTRIES,
  TRIAL_PLATFORMS,
  TrialStartSchema,
  USAGE_EVENTS,
  UpdateAccountSchema,
  VerifyPurchaseSchema,
  ViewLinkCreateSchema,
  ViewLinkTokenSchema,
  ViewLinkUpdateSchema,
  WakeSubscriptionSchema,
} from '../data/protocol';
export {
  AgentFeedbackSchema,
  AgentLoginSchema,
  AgentPairingSchema,
  PairingSealedSchema,
  ApiKeyLoginSchema,
  CheckoutSchema,
  CreateAgentSchema,
  PublicKeySchema,
  KemPublicKeySchema,
  CreateApiKeySchema,
  UuidSchema,
  CreateInvitationSchema,
  DeleteAccountSchema,
  DeviceLinkCreateSchema,
  DeviceLinkKeySchema,
  DeviceLinkSealedSchema,
  FEEDBACK_SCREENSHOT_BYTES,
  FEEDBACK_TEXT_MAX,
  FeedbackAnswerSchema,
  FeedbackKeySchema,
  FeedbackDeviceSchema,
  FeedbackDraftSchema,
  FeedbackRepliesSchema,
  FeedbackReplySchema,
  FeedbackStatusSchema,
  ForgetRecordSchema,
  ForgetRequestSchema,
  MAX_PUSH_RECORDS,
  IDENTITY_EPOCH,
  IdentitySchema,
  JoinRequestSchema,
  KdfParamsSchema,
  KeyBlobSchema,
  PassphraseSlotSchema,
  LoginSlotSchema,
  RecoverySlotSchema,
  KeyIdSchema,
  LoginParamsSchema,
  MAX_CIPHERTEXT_BYTES,
  MAX_PAYLOAD_BYTES,
  MAX_PULL_BYTES,
  MAX_PUSH_BODY,
  MAX_PUSH_BYTES,
  MAX_PUSH_SPACE_DELETES,
  MAX_SCHEDULED_REMINDERS,
  MAX_SHARE_SEALED,
  MAX_VIEW_LINK_SEALED,
  NewFeedbackSchema,
  OwnerRequestSchema,
  PULL_PAGE_SIZE,
  PasskeySlotSchema,
  PendingInviteSchema,
  PullRequestSchema,
  PurgeSchema,
  PushRecordSchema,
  PushRequestSchema,
  PushSubscriptionSchema,
  PutKeysSchema,
  PutRemindersSchema,
  ScheduledReminderSchema,
  RoleRequestSchema,
  SIGNUP_REF,
  MIN_SYNC_PROTOCOL,
  SYNC_PROTOCOL,
  SandboxEventSchema,
  SandboxRefSchema,
  ServerRecordSchema,
  SessionKeySchema,
  ShareRequestSchema,
  TRIAL_ENTRIES,
  TRIAL_PLATFORMS,
  TrialStartSchema,
  USAGE_EVENTS,
  UpdateAccountSchema,
  VerifyPurchaseSchema,
  ViewLinkCreateSchema,
  ViewLinkTokenSchema,
  ViewLinkUpdateSchema,
  WakeSubscriptionSchema,
};
/** API types shared by the server and every client. No libsodium: the server never touches crypto. */
import * as v from 'valibot';
export type KdfParams = v.InferOutput<typeof KdfParamsSchema>;
export type PassphraseSlot = v.InferOutput<typeof PassphraseSlotSchema>;
export type RecoverySlot = v.InferOutput<typeof RecoverySlotSchema>;
export type LoginSlot = v.InferOutput<typeof LoginSlotSchema>;
export type LoginParams = v.InferOutput<typeof LoginParamsSchema>;
export type KeyBlob = v.InferOutput<typeof KeyBlobSchema>;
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
/** GET /api/links/:id/key: the key the new device posted, for the unlocked device to seal to. */
export interface DeviceLinkKey {
  publicKey: string;
}
/** GET /api/links/:id: null until the unlocked device answered; then once, with the identity. */
export type DeviceLinkState =
  | {
      sealed: null;
    }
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
  keys: {
    recovery: RecoverySlot;
    rev: number;
  } | null;
  /** The sharing public key (deriveIdentity): a master key opened by a passkey must match it */
  publicKey?: string | null;
  /** How many of the account's passkeys can unlock */
  passkeys?: number;
  /** Two-step sign-in is on: the reset asks for its code too (nLGOWYoo, decision 1 A) */
  twoStep?: boolean;
}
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
   * Owners only: the list waits for one new key (1: whoever is in it, 2: only if someone else was
   * ever in it, which its member records say). The owner's app makes it once `oldKeyReady`, and
   * clears the mark with `DELETE /api/spaces/:id/old-key` when nothing is left under older ones
   */
  oldKey?: number;
  /** With `oldKey`: the apps of everyone in the list are ready for it (SYNC_PROTOCOL 7) */
  oldKeyReady?: true;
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
  /**
   * Only in what a device stores, never on the wire, and only on the personal space: the ID of the
   * list that is the user's Inbox (named by their settings, or made here and named soon); '': none
   * is; '?': not known until the first sync is through. Not there: no sync by a version that names
   * it yet.
   */
  inbox?: string;
}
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
   * (6p0xZrPZ), else as an editor; `groups`: the group it was sent for, if any;
   * `bundled`: it came with an invitation to a group and is accepted with that one
   */
  invited: (UserInfo & {
    invitedBy?: string;
    role?: 'viewer';
    groups?: string[];
    bundled?: boolean;
  })[];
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
/** POST /api/spaces/:id/pending: how it went out (the same whether an account exists or not). */
export interface PendingInviteResult {
  via: 'email' | 'admin';
}
/** A member's role the owner can give: everything but owner (that's a hand-over) */
export type MemberRole = v.InferOutput<typeof RoleRequestSchema>['role'];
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
export declare const isLegacyDerivedId: (id: string) => boolean;
/** A record ID keyed with todo's labels (legacy-labels.ts): UUIDv8, variant bits 111. */
export declare const isOldKeyedId: (id: string) => boolean;
/**
 * A derived record ID of an earlier generation, unkeyed or keyed with todo's labels: where it's a
 * derived record's, it moves to the current one (rekey.ts) and the old copy is forgotten.
 */
export declare const isOldDerivedId: (id: string) => boolean;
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
  /**
   * Of the pushes asked about (PullRequest.pushed), those that were the session's last one to
   * write something in a space, with what they wrote there. Missing: none, or an older server.
   */
  pushed?: { push_id: string; accepted: PushResponse['accepted'] }[];
}
export type PushRecord = v.InferOutput<typeof PushRecordSchema>;
export type Purge = v.InferOutput<typeof PurgeSchema>;
export type PushRequest = v.InferInput<typeof PushRequestSchema>;
export interface PushResponse {
  accepted: {
    space_id: string;
    id: string;
    seq: number;
  }[];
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
export type ForgetRecord = v.InferOutput<typeof ForgetRecordSchema>;
export type ForgetRequest = v.InferInput<typeof ForgetRequestSchema>;
export interface ForgetResponse {
  /** Gone now: deleted by this request, or not there (any more) */
  forgotten: {
    space_id: string;
    id: string;
  }[];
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
   * The free days of a new account (`plan` free, not `given`). `until` is the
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
export type TrialPlatform = (typeof TRIAL_PLATFORMS)[number];
export type TrialEntry = (typeof TRIAL_ENTRIES)[number];
export type TrialStart = v.InferOutput<typeof TrialStartSchema>;
/**
 * Its answer: the plan now (a trial, or what was there), or why there's no trial (trial.ts
 * NoTrial): then the flow offers a plan instead.
 */
export type TrialStartResponse =
  | {
      started: true;
      plan: PlanInfo;
    }
  | {
      started: false;
      reason: 'off' | 'has_plan' | 'used' | 'unverified' | 'throwaway' | 'cap' | 'no_account';
      plan: PlanInfo | null;
    };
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
  reminderEmails?: {
    available: boolean;
    on: boolean;
  };
  /** Attachments: the largest file (bytes, before encryption); null or missing: none here. */
  files?: {
    maxFileBytes: number;
    quotaBytes: number;
    usedBytes: number;
  } | null;
  /** Telemetry: whether this instance collects it, and whether it does for this user. */
  telemetry?: {
    available: boolean;
    on: boolean;
  };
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
   * The account's identity public key (PUT /api/identity; null before one is set). A passkey's
   * unlock checks the master key it opens against it. Missing from older servers.
   */
  publicKey?: string | null;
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
  feedback?: {
    new: number;
  };
}
/** One of the user's agents (GET /api/agents). */
export interface AgentInfo {
  id: string;
  publicKey: string;
  createdAt: string;
  /** Its sessions: where it's paired */
  sessions: {
    id: string;
    createdAt: string;
    lastSeenAt: string;
    userAgent: string | null;
  }[];
  /** An open pairing code waits until then (ISO), or null */
  pairingExpiresAt: string | null;
  /** May read feedback and write reply drafts (admins' agents) */
  feedbackDrafts?: boolean;
}
export interface AgentLoginResponse {
  /** The agent's new session (Bearer) */
  token: string;
  /** The agent's user ID, which the pairing is sealed for */
  userId: string;
  sealed: v.InferOutput<typeof PairingSealedSchema>;
}
/** A sealed API key name (core's sealApiKeyName): up to 200 characters. */
declare const ApiKeyNameSchema: v.ObjectSchema<
  {
    readonly nonce: v.SchemaWithPipe<
      readonly [
        v.StringSchema<undefined>,
        v.MaxLengthAction<string, number, undefined>,
        v.Base64Action<string, undefined>,
      ]
    >;
    readonly ciphertext: v.SchemaWithPipe<
      readonly [
        v.StringSchema<undefined>,
        v.MaxLengthAction<string, number, undefined>,
        v.Base64Action<string, undefined>,
      ]
    >;
  },
  undefined
>;
/** One of the user's API keys (GET /api/api-keys). */
export interface ApiKeyInfo {
  id: string;
  /** Sealed with the master key: core's openApiKeyName */
  name: v.InferOutput<typeof ApiKeyNameSchema>;
  createdAt: string;
  /** The last login with it or request of a session made from it (ISO), or null */
  lastUsedAt: string | null;
}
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
  operator: {
    name?: string;
    email?: string;
  };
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
    prices: {
      id: 'month' | 'year';
      amount: number;
      currency: string;
    }[];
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
      google_play?: Partial<
        Record<
          'month' | 'year',
          {
            product: string;
            plan?: string;
          }
        >
      >;
    };
  } | null;
  /** Where the donate prompt goes (servers without billing). Null: none. */
  donate?: {
    url: string;
  } | null;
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
export type ScheduledReminder = v.InferOutput<typeof ScheduledReminderSchema>;
export type PushSubscriptionJson = v.InferOutput<typeof PushSubscriptionSchema>;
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
export interface InvitationPreview {
  /** Who invited: the name their app gave, else their email */
  from: string | null;
  /** Where it was sent (pre-fills the form) */
  email: string;
}
export type ViewLinkCreate = v.InferOutput<typeof ViewLinkCreateSchema>;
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
  records: {
    id: string;
    key_id: string;
    seq: number;
    ciphertext: string;
  }[];
  /** Records purged since `since` */
  purged: string[];
  cursor: number;
  more: boolean;
}
export type FeedbackDevice = v.InferOutput<typeof FeedbackDeviceSchema>;
/** Whether the server takes `email` as a sender's reply address */
export declare const isFeedbackEmail: (email: string) => boolean;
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
  email: {
    address: string;
    account: boolean;
  } | null;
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
  draft: {
    text: string;
    by: string | null;
    at: string;
  } | null;
}
export type UsageEvent = (typeof USAGE_EVENTS)[number];
/** POST /api/usage: one device's days (oldest first), each with the events it used. */
export interface UsageReport {
  /** A random ID of this device, made when its person said yes, dropped when they say no */
  device: string;
  platform: 'android' | 'desktop' | 'web';
  days: {
    day: string;
    events: UsageEvent[];
  }[];
}
export {};
