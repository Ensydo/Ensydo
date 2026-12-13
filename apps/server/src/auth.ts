import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { coarseUserAgent, LOGIN_KDF, sameKdf } from '@ensydo/core';
import type { KdfParams, KeyBlob, SessionInfo } from '@ensydo/core/protocol';
import type postgres from 'postgres';
import type { Sql } from './db';
import { emailLookup, openEmail, sealEmail } from './data-key';

/**
 * The session cookie over http (development, tests). Over https it's
 * only removed (sign-in, logout), never read.
 */
export const SESSION_COOKIE = 'ensydo_session';
/**
 * The session cookie over https. The `__Host-` prefix makes the browser refuse it unless it's
 * Secure, Path=/ and without Domain, so a page on a sibling subdomain (previews, other
 * apps on the same domain) can't plant one for the app (login fixation, forced logout).
 */
export const HOST_SESSION_COOKIE = '__Host-ensydo_session';
export const sessionCookieName = (secure: boolean) =>
  secure ? HOST_SESSION_COOKIE : SESSION_COOKIE;
export const SESSION_DAYS = 180;
/** A session ends this long after it was created at the latest, however often it's used. */
export const SESSION_MAX_DAYS = 365;
/**
 * Adding a sign-in method (a passkey) or replacing the key blob needs the session
 * to have proven its user this recently (docs/decisions.md, "Re-authentication").
 */
export const REAUTH_MS = 10 * 60_000;

export interface User {
  id: string;
  email: string | null;
  /** Logs in with a password (and can change it). */
  hasPassword: boolean;
  emailReminders: boolean;
  /** Telemetry about this user: null until they choose (TELEMETRY_DEFAULT applies). */
  telemetry: boolean | null;
  /** An agent: the person it belongs to (docs/decisions.md). Null for people. */
  agentOf: string | null;
  /** Manages the instance: invitations, accounts (routes/admin.ts). Never an agent. */
  admin: boolean;
}

/** Refused login: the account (or the person an agent belongs to) is blocked by an admin. */
export class BlockedError extends Error {
  readonly code = 'blocked';
  readonly status = 403;
}

export interface Session {
  /** The session's public ID (not the token). */
  id: string;
  createdAt: Date;
  user: User;
  /** Made by logging in with this API key (api-keys.ts), or null */
  apiKeyId: string | null;
  /** When the session last proved its user (a sign-in or a re-check), or null */
  authedAt: Date | null;
}

/** The session proved its user within REAUTH_MS. */
export const recentlyAuthed = (session: Pick<Session, 'authedAt'>, now = Date.now()) =>
  !!session.authedAt && now - session.authedAt.getTime() < REAUTH_MS;

/** last_seen_at is updated at most this often, so requests don't all write. */
const TOUCH_INTERVAL = '5 minutes';

export const hashToken = (token: string) => createHash('sha256').update(token).digest();

/** A request from the browser extension's own pages (its origin), which log in like the web app. */
export const fromExtension = (origin: string | undefined) =>
  !!origin && /^(chrome|moz)-extension:\/\//.test(origin);

export async function createSession(
  sql: Sql,
  userId: string,
  userAgent: string | null = null,
  /** The browser extension: listed as "Chrome extension", not as the browser */
  extension = false,
  /** Logged in with this API key: the session goes when the key is revoked */
  apiKeyId: string | null = null,
  /**
   * The user just proved who they are (a password or passkey sign-in). Not for sessions
   * handed on from another one or made with a key: those must re-check before sign-in changes.
   */
  authed = apiKeyId === null,
): Promise<string> {
  // Housekeeping: logins are rare, so this is a cheap place to drop expired sessions.
  await sql`delete from sessions where expires_at <= now()`;
  const token = randomBytes(32).toString('base64url');
  // Only the device's coarse name ("Firefox · Android"), for the device list.
  const rows = await sql`
    insert into sessions (token_hash, user_id, user_agent, expires_at, api_key_id, authed_at)
    select ${hashToken(token)}, ${userId}, ${coarseUserAgent(userAgent, extension)},
      now() + make_interval(days => ${SESSION_DAYS}), ${apiKeyId},
      ${authed ? sql`now()` : null}
    from users u left join users o on o.id = u.owner_id
    where u.id = ${userId} and u.blocked_at is null and o.blocked_at is null
    returning user_id`;
  if (!rows.length) throw new BlockedError();
  return token;
}

export async function findSession(sql: Sql, token: string): Promise<Session | undefined> {
  const tokenHash = hashToken(token);
  // A plain read: every request lands here (and each event stream every few minutes), and an UPDATE would write a new row
  // version (WAL, row lock) each time even when nothing changes.
  const [row] = await sql<
    {
      session_id: string;
      created_at: Date;
      id: string;
      email_enc: Buffer | null;
      has_password: boolean;
      email_reminders: boolean;
      telemetry: boolean | null;
      owner_id: string | null;
      admin: boolean;
      api_key_id: string | null;
      authed_at: Date | null;
      touch: boolean;
    }[]
  >`
    select s.id as session_id, s.created_at, u.id, u.email_enc, u.password_hash is not null as has_password,
      u.email_reminders, u.telemetry, u.owner_id, u.role = 'admin' as admin,
      s.api_key_id, s.authed_at,
      s.last_seen_at < now() - ${TOUCH_INTERVAL}::interval as touch
    from sessions s join users u on u.id = s.user_id left join users o on o.id = u.owner_id
    where s.token_hash = ${tokenHash} and s.expires_at > now()
      and s.created_at > now() - make_interval(days => ${SESSION_MAX_DAYS})
      and u.blocked_at is null and o.blocked_at is null`;
  if (row?.touch) {
    // Sliding: SESSION_DAYS from the last use, so a phone that syncs in the background never
    // gets signed out while it's in use, but never past SESSION_MAX_DAYS after it was created
    // (a stolen token doesn't live forever). The guard keeps parallel requests to one write.
    await sql`
      update sessions set last_seen_at = now(),
        expires_at = least(now() + make_interval(days => ${SESSION_DAYS}),
          created_at + make_interval(days => ${SESSION_MAX_DAYS}))
      where token_hash = ${tokenHash} and last_seen_at < now() - ${TOUCH_INTERVAL}::interval`;
  }
  return (
    row && {
      id: row.session_id,
      createdAt: row.created_at,
      user: {
        id: row.id,
        email: openEmail(row.email_enc),
        hasPassword: row.has_password,
        emailReminders: row.email_reminders,
        telemetry: row.telemetry,
        agentOf: row.owner_id,
        admin: row.admin,
      },
      apiKeyId: row.api_key_id,
      authedAt: row.authed_at,
    }
  );
}

/** The session's user proved who they are again (password or passkey): see REAUTH_MS. */
export async function markAuthed(sql: Sql, sessionId: string): Promise<void> {
  await sql`update sessions set authed_at = now() where id = ${sessionId}`;
}

export async function deleteSession(sql: Sql, token: string): Promise<void> {
  await sql`delete from sessions where token_hash = ${hashToken(token)}`;
}

// Session-bound unlock: the server keeps each session's local key, encrypted with a key
// derived from the session token. The token only reaches the server in the cookie (the
// database has its hash), so a database dump alone doesn't reveal local keys.
const tokenKey = (token: string) =>
  createHash('sha256').update('ensydo session local key\0').update(token).digest();

export async function setLocalKey(sql: Sql, token: string, key: Buffer): Promise<void> {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', tokenKey(token), iv);
  const sealed = Buffer.concat([iv, cipher.update(key), cipher.final(), cipher.getAuthTag()]);
  await sql`update sessions set local_key = ${sealed} where token_hash = ${hashToken(token)}`;
}

export async function getLocalKey(sql: Sql, token: string): Promise<Buffer | undefined> {
  const [row] = await sql<{ local_key: Buffer | null }[]>`
    select local_key from sessions where token_hash = ${hashToken(token)} and expires_at > now()`;
  const sealed = row?.local_key;
  if (!sealed) return undefined;
  try {
    const decipher = createDecipheriv('aes-256-gcm', tokenKey(token), sealed.subarray(0, 12));
    decipher.setAuthTag(sealed.subarray(-16));
    return Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]);
  } catch {
    return undefined;
  }
}

/**
 * A one-time code for a new session's token, handed to the Android app (or the extension) in
 * the login redirect; `challenge` is the SHA-256 of a secret only the app knows. The database
 * keeps the code's hash and the token sealed with a key from the code (like local keys above).
 */
export async function createAppCode(
  sql: Sql,
  token: string,
  challenge: string,
  ttlMs: number,
): Promise<string> {
  const code = randomBytes(32).toString('base64url');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', codeKey(code), iv);
  const sealed = Buffer.concat([iv, cipher.update(token), cipher.final(), cipher.getAuthTag()]);
  await sql`delete from app_codes where expires_at < now()`;
  await sql`
    insert into app_codes (code_hash, token_sealed, challenge, expires_at)
    values (${hashToken(code)}, ${sealed}, ${challenge},
      now() + ${ttlMs} * interval '1 millisecond')`;
  return code;
}

/** Uses up a code: its token and challenge, or undefined when it's unknown, used or expired. */
export async function takeAppCode(
  sql: Sql,
  code: string,
): Promise<{ token: string; challenge: string } | undefined> {
  const [row] = await sql<{ token_sealed: Buffer; challenge: string; live: boolean }[]>`
    delete from app_codes where code_hash = ${hashToken(code)}
    returning token_sealed, challenge, expires_at > now() as live`;
  if (!row?.live) return undefined;
  const sealed = row.token_sealed;
  try {
    const decipher = createDecipheriv('aes-256-gcm', codeKey(code), sealed.subarray(0, 12));
    decipher.setAuthTag(sealed.subarray(-16));
    const token = Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]);
    return { token: token.toString(), challenge: row.challenge };
  } catch {
    return undefined;
  }
}

const codeKey = (code: string) =>
  createHash('sha256').update('ensydo app code\0').update(code).digest();

export async function listSessions(
  sql: Sql,
  userId: string,
  currentId: string,
): Promise<SessionInfo[]> {
  const rows = await sql<
    {
      id: string;
      created_at: Date;
      last_seen_at: Date;
      user_agent: string | null;
      api_key_id: string | null;
    }[]
  >`
    select id, created_at, last_seen_at, user_agent, api_key_id from sessions
    where user_id = ${userId} and expires_at > now() order by last_seen_at desc`;
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.created_at.toISOString(),
    lastSeenAt: r.last_seen_at.toISOString(),
    userAgent: r.user_agent,
    current: r.id === currentId,
    apiKeyId: r.api_key_id,
  }));
}

/** Ends one of the user's sessions; its local key goes with it. False if there was none. */
export async function revokeSession(sql: Sql, userId: string, id: string): Promise<boolean> {
  const rows =
    await sql`delete from sessions where id = ${id} and user_id = ${userId} returning id`;
  return rows.length > 0;
}

/**
 * Ends every session of the user's but `keepId` (this device), not API keys' sessions (Settings
 * lists those apart). Returns how many ended.
 */
export async function revokeOtherSessions(
  sql: Sql,
  userId: string,
  keepId: string,
): Promise<number> {
  const rows = await sql`
    delete from sessions where user_id = ${userId} and id <> ${keepId} and api_key_id is null
    returning id`;
  return rows.length;
}

/** Every user has a personal space with the user's ID. */
export async function createPersonalSpace(tx: postgres.TransactionSql, userId: string) {
  await tx`insert into spaces (id, kind) values (${userId}, 'personal') on conflict do nothing`;
  await tx`
    insert into space_members (space_id, user_id, role) values (${userId}, ${userId}, 'owner')
    on conflict do nothing`;
}

/** A new person's role: the instance's first person is its admin (until there's one). */
const firstAdmin = (tx: postgres.TransactionSql) =>
  tx`(select case when exists (select 1 from users where role = 'admin') then 'user'
       else 'admin' end)`;

/**
 * Creates a password user. Undefined if the email is taken. `email` must be lower-cased;
 * `verified` only when someone vouches for it (the admin CLI, an invitation sent to it).
 */
export async function createPasswordUser(
  sql: Sql,
  email: string,
  passwordHash: string,
  /** What the client derived the login keys with (null: LOGIN_KDF) */
  kdf: KdfParams | null,
  verified = false,
  /** Runs in the same transaction once the user exists (an invitation is used up); throw to undo */
  also?: (tx: postgres.TransactionSql, userId: string) => Promise<void>,
  /** The campaign of the link that opened the app (SignupRefSchema; Aq2zw1u5) */
  ref: string | null = null,
): Promise<string | undefined> {
  return sql.begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      insert into users (password_hash, login_kdf, email_verified, role, email_enc, email_hmac,
        signup_ref)
      values (${passwordHash}, ${storedKdf(tx, kdf)}, ${verified}, ${firstAdmin(tx)},
        ${sealEmail(email)}, ${emailLookup(email)}, ${ref})
      on conflict (email_hmac) do nothing
      returning id`;
    if (!row) return undefined;
    await createPersonalSpace(tx, row.id);
    await also?.(tx, row.id);
    return row.id;
  });
}

/**
 * Login parameters as stored: null for LOGIN_KDF (what older accounts have, so
 * rows from before and rows on it look the same).
 */
export const storedKdf = (sql: Sql | postgres.TransactionSql, kdf: KdfParams | null) =>
  kdf && !sameKdf(kdf, LOGIN_KDF) ? sql.json(kdf) : null;

export interface PasswordUser {
  id: string;
  passwordHash: string | null;
  /** What the login keys are derived with (core LOGIN_KDF when the row has none) */
  loginKdf: KdfParams;
  /** Which labels the hash was made from: 2 Ensydo's, null todo's (or Ensydo's, unknown) */
  labels: number | null;
}

/** A password user by (lower-cased) email. */
export async function findPasswordUser(sql: Sql, email: string): Promise<PasswordUser | undefined> {
  const [row] = await sql<
    {
      id: string;
      password_hash: string | null;
      login_kdf: KdfParams | null;
      password_labels: number | null;
    }[]
  >`
    select id, password_hash, login_kdf, password_labels from users
    where email_hmac = ${emailLookup(email)} and owner_id is null`;
  return (
    row && {
      id: row.id,
      passwordHash: row.password_hash,
      loginKdf: row.login_kdf ?? LOGIN_KDF,
      labels: row.password_labels,
    }
  );
}

/** What a user's login keys are derived with (LOGIN_KDF for accounts without a password too). */
export async function loginKdfOf(sql: Sql, userId: string): Promise<KdfParams> {
  const [row] = await sql<{ login_kdf: KdfParams | null }[]>`
    select login_kdf from users where id = ${userId}`;
  return row?.login_kdf ?? LOGIN_KDF;
}

/**
 * A login matched the hash of the password's authKey from todo's labels (passwords.ts
 * verifyLogin): the one from Ensydo's takes its place, unless the password changed meanwhile.
 * Sessions stay: it's the same password.
 */
export async function upgradeHash(sql: Sql, userId: string, oldHash: string, newHash: string) {
  await sql`update users set password_hash = ${newHash}, password_labels = 2
    where id = ${userId} and password_hash = ${oldHash}`;
}

export async function getPasswordHash(sql: Sql, userId: string): Promise<string | null> {
  const [row] = await sql<{ password_hash: string | null }[]>`
    select password_hash from users where id = ${userId}`;
  return row?.password_hash ?? null;
}

class KeysConflict extends Error {}

/**
 * Sets a new password and ends the user's other sessions (all of them without `keepId`). With
 * `keys`, the key blob (the master key wrapped with the new password) changes in the same
 * transaction, if its `rev` still matches; returns false (and changes nothing) if it doesn't.
 */
export async function setPassword(
  sql: Sql,
  userId: string,
  passwordHash: string,
  /** What the client derived the new login keys with (null: LOGIN_KDF) */
  kdf: KdfParams | null,
  keepId?: string,
  keys?: { blob: KeyBlob; rev: number },
): Promise<boolean> {
  try {
    await sql.begin(async (tx) => {
      await tx`update users set password_hash = ${passwordHash}, password_labels = 2,
        login_kdf = ${storedKdf(tx, kdf)}
        where id = ${userId}`;
      if (keys) {
        const rows = await tx`
          update key_blobs set blob = ${tx.json(keys.blob)}, rev = rev + 1, updated_at = now()
          where user_id = ${userId} and rev = ${keys.rev} returning rev`;
        if (rows.length === 0) throw new KeysConflict();
      }
      await tx`delete from sessions where user_id = ${userId} and id is distinct from ${keepId ?? null}`;
      await tx`delete from password_resets where user_id = ${userId}`;
    });
    return true;
  } catch (err) {
    if (err instanceof KeysConflict) return false;
    throw err;
  }
}

/**
 * Moves a password account to stronger login parameters (the same password, VlX9EYBc): the hash
 * of the authKey derived with `kdf` replaces the old one, unless the password changed meanwhile,
 * and with `keys` the login slot wrapped with the new wrapKey takes the old one's place in the
 * same transaction, if the blob's `rev` still matches. Nothing of the old parameters stays, so
 * apps that still derive with them get "wrong password" from now on. Sessions stay. False (and
 * nothing changed) if either moved on.
 */
export async function strengthenPassword(
  sql: Sql,
  userId: string,
  oldHash: string,
  newHash: string,
  kdf: KdfParams,
  keys?: { blob: KeyBlob; rev: number },
): Promise<boolean> {
  try {
    await sql.begin(async (tx) => {
      const users = await tx`update users set password_hash = ${newHash}, password_labels = 2,
        login_kdf = ${storedKdf(tx, kdf)}
        where id = ${userId} and password_hash = ${oldHash} returning id`;
      if (users.length === 0) throw new KeysConflict();
      const rows = keys
        ? await tx`
          update key_blobs set blob = ${tx.json(keys.blob)}, rev = rev + 1, updated_at = now()
          where user_id = ${userId} and rev = ${keys.rev} returning rev`
        : // Without keys only when there's no login slot to move with it.
          await tx`select 1 from users where id = ${userId} and not exists (
            select 1 from key_blobs where user_id = ${userId} and blob->'passphrase' ? 'login')`;
      if (rows.length === 0) throw new KeysConflict();
    });
    return true;
  } catch (err) {
    if (err instanceof KeysConflict) return false;
    throw err;
  }
}

/**
 * After a password reset (not a change: there the user still knew the old one): the ways in that
 * outlive a session go too, since whoever held the account may have made them. Every API key
 * (with its sessions), every agent's sessions and the open codes to pair one; the agents stay and
 * pair again with a new code. With `passkeys` (a reset by email), every passkey too (one that
 * unlocks keeps the master key, which a reset doesn't change), except `keep`: the one the reset
 * page opened the data with, kept only if it signed in within the reset link's lifetime. The
 * user's own sessions go again too, so one a removed passkey made after the new password was set
 * doesn't stay. Returns how many of each, for the user to hear about.
 */
export async function revokeWaysIn(
  sql: Sql,
  userId: string,
  passkeys: { keep?: string } | false,
): Promise<{ apiKeys: number; agents: number; passkeys: number }> {
  const keep = passkeys ? (passkeys.keep ?? null) : null;
  const [row] = await sql<{ api_keys: number; agents: number; passkeys: number }[]>`
    with keys as (delete from api_keys where user_id = ${userId} returning id),
    signed_out as (
      delete from sessions where user_id in (select id from users where owner_id = ${userId})
      returning user_id),
    codes as (
      delete from handshakes where kind = 'pairing' and user_id = ${userId} returning agent_id),
    passkeys as (
      delete from passkeys where ${!!passkeys} and user_id = ${userId}
        and (id is distinct from ${keep}::text or last_used_at is null
          or last_used_at <= now() - ${`${RESET_TTL_MS} milliseconds`}::interval)
      returning id),
    own as (delete from sessions where user_id = ${userId} returning id)
    select (select count(*) from keys)::int as api_keys,
      (select count(*) from (select user_id from signed_out union select agent_id from codes) a)::int
        as agents,
      (select count(*) from passkeys)::int as passkeys`;
  return { apiKeys: row!.api_keys, agents: row!.agents, passkeys: row!.passkeys };
}

/** How long a password reset link works. */
export const RESET_TTL_MS = 60 * 60_000;

/**
 * A one-time password reset token for the password account with this (lower-cased) email (only
 * its hash is stored), or undefined when there's none. The same two statements run either way, so
 * how long it takes doesn't tell whether the account exists (yHxA385P).
 */
export async function createPasswordReset(sql: Sql, email: string): Promise<string | undefined> {
  const token = randomBytes(32).toString('base64url');
  const made = await sql`
    insert into password_resets (token_hash, user_id, expires_at)
    select ${hashToken(token)}, id, ${new Date(Date.now() + RESET_TTL_MS)} from users
    where email_hmac = ${emailLookup(email)} and owner_id is null`;
  // Expired links of anyone are of no use any more.
  await sql`delete from password_resets where expires_at < now()`;
  return made.count > 0 ? token : undefined;
}

/** The user a password reset token is for, like takePasswordReset but without using it up. */
export async function peekPasswordReset(
  sql: Sql,
  token: string,
  email: string,
): Promise<string | undefined> {
  const [row] = await sql<{ user_id: string }[]>`
    select r.user_id from password_resets r join users u on u.id = r.user_id
    where r.token_hash = ${hashToken(token)} and r.expires_at > now()
      and u.email_hmac = ${emailLookup(email)} and u.owner_id is null`;
  return row?.user_id;
}

/**
 * Uses up a password reset token: the user's ID if it is valid, unexpired and belongs to the
 * password account with this (lower-cased) email; undefined otherwise.
 */
export async function takePasswordReset(
  sql: Sql,
  token: string,
  email: string,
): Promise<string | undefined> {
  const [row] = await sql<{ user_id: string }[]>`
    delete from password_resets r using users u
    where r.token_hash = ${hashToken(token)} and r.expires_at > now() and u.id = r.user_id
      and u.email_hmac = ${emailLookup(email)} and u.owner_id is null
    returning r.user_id`;
  return row?.user_id;
}

/**
 * Every account's address counts as confirmed (ENSYDO_EMAILS_VERIFIED=true, or a server without
 * email, where nothing could confirm one): run at start, so accounts from before the setting or
 * a switch to it aren't left unable to share. Agents have no address of their own. Returns how
 * many it confirmed.
 */
export async function confirmAllEmails(sql: Sql): Promise<number> {
  const rows = await sql`
    update users set email_verified = true
    where email_enc is not null and not email_verified and owner_id is null returning id`;
  return rows.length;
}

/** The user has shown they own their email (a password reset link, the admin). */
export async function markEmailVerified(sql: Sql, userId: string): Promise<void> {
  await sql`update users set email_verified = true where id = ${userId} and email_enc is not null`;
}
