import { randomBytes } from 'node:crypto';
import type { JoinRequestInfo, PendingInvite, ShareRequest, UserInfo } from '@ensydo/core/protocol';
import { MAX_GROUP_PEOPLE, type GroupRequest } from '@ensydo/core/protocol-groups';
import type postgres from 'postgres';
import { hashToken } from './auth';
import type { Config } from './config';
import { emailLookup, openEmail, sealEmail } from './data-key';
import type { Sql } from './db';
import { INVITE_TTL_MS } from './invitations';
import { ShareError } from './sharing';
import { membership } from './spaces';

/**
 * Pending shares (docs/architecture.md, "Pending shares"; tasks ByFAQnn3, qsRHlgMM): inviting
 * someone to a list by an email address with no account behind it yet (or one that isn't
 * confirmed, or has no key yet). The server keeps who invited whom to which list; once an account
 * with that confirmed email has a key, the inviter's device sees `SpaceInfo.pendingReady` in its
 * pull and sends the normal invitation, sealed for that key, which takes the pending share's
 * place. The server never holds a list key, so it can't do that step itself.
 *
 * Without user discovery (ENSYDO_USER_DISCOVERY off, `discovery: false` below; yHxA385P) the
 * inviter learns nothing of the account until its owner accepted the request (`accepted_at`):
 * not `user`, not `pendingReady`, no wake. Declining leaves the row as it is for the inviter
 * until it expires, as if nobody had the address.
 */

export type PendingVia = PendingInvite['via'];

/** Pending shares last as long as an admin's invitation link. */
export const PENDING_TTL_MS = INVITE_TTL_MS;

type Tx = postgres.TransactionSql | Sql;

/**
 * How this server invites someone without an account to a list: with open sign-up and SMTP an
 * email with a sign-up link; invite-only a request to the admins; open sign-up without SMTP: not
 * at all (the app shows the server's address to pass on).
 */
export function pendingVia(config: Pick<Config, 'passwordSignup'>, mail: boolean) {
  if (config.passwordSignup === 'open') return mail ? 'email' : null;
  return 'admin';
}

/**
 * Stores (or renews) a pending share. `via: 'email'` comes with a sign-up link token (only its
 * hash is stored). The caller must be allowed to invite to the list; agents invite nobody.
 */
export async function createPending(
  sql: Sql,
  spaceId: string,
  from: { id: string; email: string | null; agentOf: string | null },
  email: string,
  via: PendingVia,
): Promise<{ id: string; token: string | null }> {
  const space = await membership(sql, spaceId, from.id, ['list']);
  if (!space) throw new ShareError('not_found', 404);
  if (space.role !== 'owner' && space.role !== 'editor') throw new ShareError('not_owner', 403);
  if (from.agentOf) throw new ShareError('agent_cannot_invite', 403);
  if (from.email?.toLowerCase() === email) throw new ShareError('self', 400);
  const hmac = emailLookup(email);
  const [member] = await sql`
    select 1 from space_members m join users u on u.id = m.user_id
    where m.space_id = ${spaceId} and u.email_hmac = ${hmac}`;
  // The inviter sees the members' emails anyway: this tells them nothing new.
  if (member) throw new ShareError('already_member', 409);
  const token = via === 'email' ? randomBytes(32).toString('base64url') : null;
  return sql.begin(async (tx) => {
    await tx`delete from pending_shares where expires_at < now()`;
    const [row] = await tx<{ id: string }[]>`
      insert into pending_shares (space_id, from_user, email_enc, email_hmac, via, token_hash,
        expires_at)
      values (${spaceId}, ${from.id}, ${sealEmail(email)}, ${hmac}, ${via},
        ${token ? hashToken(token) : null}, ${new Date(Date.now() + PENDING_TTL_MS)})
      on conflict (space_id, email_hmac) do update set from_user = excluded.from_user,
        via = excluded.via, token_hash = excluded.token_hash, expires_at = excluded.expires_at,
        created_at = now(),
        -- An answer was to this inviter: another one asks again.
        accepted_at = case when pending_shares.from_user = excluded.from_user
          then pending_shares.accepted_at end,
        accepted_by = case when pending_shares.from_user = excluded.from_user
          then pending_shares.accepted_by end,
        declined_at = case when pending_shares.from_user = excluded.from_user
          then pending_shares.declined_at end
      returning id`;
    return { id: row!.id, token };
  });
}

/**
 * Stores (or renews) a pending share for a group (gpdH6hma): its owner invites an address that
 * has no account with a confirmed email and a key yet. Once it has, the owner's device sends the
 * group invitation (core `completePendingGroupInvites`), which takes its place.
 */
export async function createPendingGroup(
  sql: Sql,
  groupId: string,
  from: { id: string; email: string | null; agentOf: string | null },
  email: string,
  via: PendingVia,
): Promise<{ id: string; token: string | null }> {
  if (from.agentOf) throw new ShareError('agent_cannot_invite', 403);
  if (from.email?.toLowerCase() === email) throw new ShareError('self', 400);
  const hmac = emailLookup(email);
  const token = via === 'email' ? randomBytes(32).toString('base64url') : null;
  return sql.begin(async (tx) => {
    const [group] = await tx<{ owner_id: string; people: number }[]>`
      select g.owner_id,
        (select count(*)::int from group_members where group_id = g.id)
        + (select count(*)::int from group_invites where group_id = g.id)
        + (select count(*)::int from pending_shares q where q.group_id = g.id
            and q.email_hmac <> ${hmac} and q.expires_at > now()) as people
      from groups g join group_members gm on gm.group_id = g.id and gm.user_id = ${from.id}
      where g.id = ${groupId} for no key update of g`;
    if (!group) throw new ShareError('not_found', 404);
    if (group.owner_id !== from.id) throw new ShareError('not_owner', 403);
    // The owner sees the members' emails anyway: this tells them nothing new.
    const [member] = await tx`
      select 1 from group_members m join users u on u.id = m.user_id
      where m.group_id = ${groupId} and u.email_hmac = ${hmac}`;
    if (member) throw new ShareError('already_member', 409);
    if (group.people >= MAX_GROUP_PEOPLE) throw new ShareError('group_full', 409);
    await tx`delete from pending_shares where expires_at < now()`;
    const [row] = await tx<{ id: string }[]>`
      insert into pending_shares (group_id, from_user, email_enc, email_hmac, via, token_hash,
        expires_at)
      values (${groupId}, ${from.id}, ${sealEmail(email)}, ${hmac}, ${via},
        ${token ? hashToken(token) : null}, ${new Date(Date.now() + PENDING_TTL_MS)})
      on conflict (group_id, email_hmac) do update set from_user = excluded.from_user,
        via = excluded.via, token_hash = excluded.token_hash, expires_at = excluded.expires_at,
        created_at = now(),
        accepted_at = case when pending_shares.from_user = excluded.from_user
          then pending_shares.accepted_at end,
        accepted_by = case when pending_shares.from_user = excluded.from_user
          then pending_shares.accepted_by end,
        declined_at = case when pending_shares.from_user = excluded.from_user
          then pending_shares.declined_at end
      returning id`;
    return { id: row!.id, token };
  });
}

/** Withdraws a group's pending share: its owner. */
export async function withdrawPendingGroup(
  sql: Sql,
  groupId: string,
  by: string,
  id: string,
): Promise<void> {
  const rows = await sql`
    delete from pending_shares p using groups g
    where p.id = ${id} and p.group_id = ${groupId} and g.id = p.group_id and g.owner_id = ${by}
    returning p.id`;
  if (rows.length === 0) throw new ShareError('not_found', 404);
}

/** The group invitation went out (or they joined): the group's pending share for them is done. */
export async function pendingGroupDone(tx: Tx, groupId: string, userId: string): Promise<void> {
  await tx`
    delete from pending_shares p using users u
    where u.id = ${userId} and p.group_id = ${groupId} and p.email_hmac = u.email_hmac`;
}

/** What the server knows of the account behind an email: decides which email goes out. */
export async function accountState(
  sql: Sql,
  email: string,
): Promise<
  | { kind: 'none' }
  | { kind: 'unconfirmed' | 'no_key' | 'ready'; id: string; locale: string; email: string }
> {
  const [row] = await sql<
    { id: string; email_enc: Buffer; locale: string; verified: boolean; key: boolean }[]
  >`
    select u.id, u.email_enc, u.locale, u.email_verified as verified,
      exists (select 1 from user_keys k where k.user_id = u.id and k.kem_public_key is not null) as key
    from users u where u.email_hmac = ${emailLookup(email)} and u.owner_id is null
    order by u.email_verified desc, u.created_at limit 1`;
  if (!row) return { kind: 'none' };
  const kind = !row.verified ? 'unconfirmed' : row.key ? 'ready' : 'no_key';
  return { kind, id: row.id, locale: row.locale, email: openEmail(row.email_enc)! };
}

/**
 * The pending shares of a list: all of them for its owner, the ones they sent for anyone else.
 * `user` is there once the invitee can get the invitation (a confirmed email and a key), and
 * without user discovery only once they accepted it.
 */
export function pendingOf(
  sql: Sql,
  spaceId: string,
  viewer: string,
  all: boolean,
  discovery: boolean,
): Promise<PendingInvite[]> {
  return pendingRows(sql, sql`p.space_id = ${spaceId}`, viewer, all, discovery);
}

/** The pending shares of a group (gpdH6hma): for its owner, who alone invites to it. */
export function pendingOfGroup(
  sql: Sql,
  groupId: string,
  owner: string,
  discovery: boolean,
): Promise<PendingInvite[]> {
  return pendingRows(sql, sql`p.group_id = ${groupId}`, owner, true, discovery);
}

async function pendingRows(
  sql: Sql,
  target: postgres.PendingQuery<postgres.Row[]>,
  viewer: string,
  all: boolean,
  discovery: boolean,
): Promise<PendingInvite[]> {
  const rows = await sql<
    {
      id: string;
      email_enc: Buffer;
      via: PendingVia;
      from_user: string;
      expires_at: Date;
      user_id: string | null;
      user_email: Buffer | null;
      public_key: string | null;
      kem_public_key: string | null;
    }[]
  >`
    select p.id, p.email_enc, p.via, p.from_user, p.expires_at,
      u.id as user_id, u.email_enc as user_email, k.public_key, k.kem_public_key
    from pending_shares p
    left join lateral (
      select u.id, u.email_enc from users u
      where u.email_hmac = p.email_hmac and u.email_verified and u.owner_id is null
        and exists (select 1 from user_keys k where k.user_id = u.id and k.kem_public_key is not null)
        and (${discovery} or u.id = p.accepted_by)
      order by u.created_at limit 1) u on true
    left join user_keys k on k.user_id = u.id
    where ${target} and p.expires_at > now()
      and (${all} or p.from_user = ${viewer})
    order by p.created_at`;
  return rows.map((r) => ({
    id: r.id,
    email: openEmail(r.email_enc)!,
    via: r.via,
    invitedBy: r.from_user,
    expiresAt: r.expires_at.toISOString(),
    ...(r.user_id && r.public_key
      ? {
          user: {
            id: r.user_id,
            email: openEmail(r.user_email),
            publicKey: r.public_key,
            kemPublicKey: r.kem_public_key,
          } as UserInfo,
        }
      : {}),
  }));
}

/**
 * SQL for `spacesOf`: whether this user sent a pending share for the space whose invitee is ready
 * now (a confirmed email and a key, not in the list yet).
 */
export const readyCondition = (sql: Sql, userId: string, discovery: boolean) => sql`
  exists (
    select 1 from pending_shares p join users u on u.email_hmac = p.email_hmac
    where p.space_id = s.id and p.from_user = ${userId} and p.expires_at > now()
      and (${discovery} or u.id = p.accepted_by)
      and u.email_verified and u.owner_id is null
      and exists (select 1 from user_keys k where k.user_id = u.id and k.kem_public_key is not null)
      and not exists (select 1 from space_members x where x.space_id = s.id and x.user_id = u.id))`;

/** Withdraws a pending share: the list's owner, or whoever sent it. */
export async function withdrawPending(
  sql: Sql,
  spaceId: string,
  by: string,
  id: string,
): Promise<void> {
  const space = await membership(sql, spaceId, by, ['list']);
  if (!space) throw new ShareError('not_found', 404);
  const rows = await sql`
    delete from pending_shares where id = ${id} and space_id = ${spaceId}
      and (${space.role === 'owner'} or from_user = ${by})
    returning id`;
  if (rows.length === 0) throw new ShareError('not_found', 404);
}

/** The real invitation went out (or they joined): the pending share for this user is done. */
export async function pendingDone(tx: Tx, spaceId: string, userId: string): Promise<void> {
  await tx`
    delete from pending_shares p using users u
    where u.id = ${userId} and p.space_id = ${spaceId} and p.email_hmac = u.email_hmac`;
}

/**
 * Who sent pending shares to this user's email: their devices have an invitation to send. Without
 * user discovery only those the user accepted (waking the others would tell them of the account).
 */
export async function pendingInviters(
  sql: Sql,
  userId: string,
  discovery: boolean,
): Promise<string[]> {
  const rows = await sql<{ from_user: string }[]>`
    select distinct p.from_user from pending_shares p join users u on p.email_hmac = u.email_hmac
    where u.id = ${userId} and p.expires_at > now()
      and (${discovery} or p.accepted_by = u.id)`;
  return rows.map((r) => r.from_user);
}

/**
 * SQL of the share requests waiting for this user (without user discovery): pending shares for
 * the user's confirmed address, not declined, from someone with a key, for a list they aren't in.
 * `GET /api/shares` lists them, `sharesTag` hashes the same rows.
 */
const requestRows = (sql: Sql, userId: string) => sql`
  from pending_shares p join users me on me.id = ${userId} and me.email_hmac = p.email_hmac
  join users f on f.id = p.from_user join user_keys k on k.user_id = f.id
  join spaces s on s.id = p.space_id and s.deleted_at is null
  where me.email_verified and p.expires_at > now() and p.declined_at is null
    and (p.accepted_by is null or p.accepted_by = me.id) and p.from_user <> me.id
    and not exists (select 1 from space_members x where x.space_id = p.space_id
      and x.user_id = me.id)`;

/**
 * The share requests for this user (`GET /api/shares` `requests`): who asks (their email and
 * public key) and for which list (its ID: the server has no name), `accepted` once the user said
 * yes, until the inviter's device sends the invitation.
 */
export async function shareRequests(sql: Sql, userId: string): Promise<ShareRequest[]> {
  const rows = await sql<
    {
      id: string;
      space_id: string;
      from_id: string;
      from_email: Buffer | null;
      public_key: string;
      kem_public_key: string | null;
      expires_at: Date;
      accepted: boolean;
    }[]
  >`
    select p.id, p.space_id, f.id as from_id, f.email_enc as from_email, k.public_key,
      k.kem_public_key, p.expires_at, p.accepted_by is not distinct from me.id as accepted
    ${requestRows(sql, userId)}
    order by p.created_at`;
  return rows.map((r) => ({
    id: r.id,
    spaceId: r.space_id,
    from: {
      id: r.from_id,
      email: openEmail(r.from_email),
      publicKey: r.public_key,
      kemPublicKey: r.kem_public_key,
    },
    expiresAt: r.expires_at.toISOString(),
    ...(r.accepted ? { accepted: true as const } : {}),
  }));
}

/**
 * SQL of the group requests waiting for this user (gpdH6hma; as share requests, for a group):
 * `GET /api/groups` lists them, `groupsTag` hashes the same rows.
 */
const groupRequestRows = (sql: Sql, userId: string) => sql`
  from pending_shares p join users me on me.id = ${userId} and me.email_hmac = p.email_hmac
  join users f on f.id = p.from_user join user_keys k on k.user_id = f.id
  join groups g on g.id = p.group_id
  where me.email_verified and p.expires_at > now() and p.declined_at is null
    and (p.accepted_by is null or p.accepted_by = me.id) and p.from_user <> me.id
    and not exists (select 1 from group_members x where x.group_id = p.group_id
      and x.user_id = me.id)`;

/** The group requests for this user (`GET /api/groups` `requests`). */
export async function groupRequests(sql: Sql, userId: string): Promise<GroupRequest[]> {
  const rows = await sql<
    {
      id: string;
      group_id: string;
      from_id: string;
      from_email: Buffer | null;
      public_key: string;
      kem_public_key: string | null;
      expires_at: Date;
      accepted: boolean;
    }[]
  >`
    select p.id, p.group_id, f.id as from_id, f.email_enc as from_email, k.public_key,
      k.kem_public_key, p.expires_at, p.accepted_by is not distinct from me.id as accepted
    ${groupRequestRows(sql, userId)}
    order by p.created_at`;
  return rows.map((r) => ({
    id: r.id,
    groupId: r.group_id,
    from: {
      id: r.from_id,
      email: openEmail(r.from_email),
      publicKey: r.public_key,
      kemPublicKey: r.kem_public_key,
    },
    expiresAt: r.expires_at.toISOString(),
    ...(r.accepted ? { accepted: true as const } : {}),
  }));
}

/** Part of `groupsTag`: what changes with the group requests. */
export const groupRequestsTag = (sql: Sql, userId: string) => sql`
  (select string_agg(concat_ws(' ', p.id, p.from_user, f.email_hmac, k.public_key, p.accepted_by), ','
      order by p.id)
    ${groupRequestRows(sql, userId)})`;

/** Part of `sharesTag`: what changes with the share requests. */
export const requestsTag = (sql: Sql, userId: string) => sql`
  (select string_agg(concat_ws(' ', p.id, p.from_user, f.email_hmac, k.public_key, p.accepted_by), ','
      order by p.id)
    ${requestRows(sql, userId)})`;

/**
 * The user answers a share request: accepting sets `accepted_at` (the inviter learns the account
 * and sends the list's keys), declining `declined_at` (the inviter's row stays until it expires).
 * Returns the inviter, whose devices to wake (none for a decline).
 */
export async function answerRequest(
  sql: Sql,
  userId: string,
  id: string,
  answer: 'accept' | 'decline',
): Promise<string[]> {
  // Accepted is for good (the invitation may be on its way); one account answers for an address.
  const rows = await sql<{ from_user: string }[]>`
    update pending_shares p
    set accepted_at = case when ${answer === 'accept'} then now() end,
      accepted_by = case when ${answer === 'accept'} then me.id end,
      declined_at = case when ${answer === 'decline'} then now() end
    from users me
    where p.id = ${id} and me.id = ${userId} and me.email_hmac = p.email_hmac and me.email_verified
      and p.expires_at > now() and p.declined_at is null and p.accepted_by is null
      and p.from_user <> me.id
    returning p.from_user`;
  if (rows.length === 0) throw new ShareError('not_found', 404);
  return answer === 'accept' ? rows.map((r) => r.from_user) : [];
}

/** The join page for a pending share's sign-up link: who invited, and the address. */
export async function previewPendingToken(
  sql: Sql,
  token: string,
): Promise<{ from: string | null; email: string } | undefined> {
  const [row] = await sql<{ email_enc: Buffer; from: Buffer | null }[]>`
    select p.email_enc, u.email_enc as from from pending_shares p join users u on u.id = p.from_user
    where p.token_hash = ${hashToken(token)} and p.via = 'email' and p.expires_at > now()`;
  return row && { from: openEmail(row.from), email: openEmail(row.email_enc)! };
}

/**
 * Uses up a pending share's sign-up link: the address it was sent to (signing up with it there
 * confirms that email), or undefined if it isn't valid. The pending share itself stays until its
 * invitation goes out.
 */
export async function usePendingToken(tx: Tx, token: string): Promise<string | undefined> {
  const [row] = await tx<{ email_enc: Buffer }[]>`
    update pending_shares set token_hash = null
    where token_hash = ${hashToken(token)} and via = 'email' and expires_at > now()
    returning email_enc`;
  return row ? openEmail(row.email_enc)! : undefined;
}

/**
 * Admin › Invitations: people someone asked the admins to invite (invite-only servers), one row
 * per address, without the ones who have an account by now.
 */
export async function joinRequests(sql: Sql): Promise<JoinRequestInfo[]> {
  const rows = await sql<
    { email_enc: Buffer; by: (Buffer | null)[]; created_at: Date; invited_at: Date | null }[]
  >`
    select (array_agg(p.email_enc order by p.created_at))[1] as email_enc,
      array_agg(u.email_enc) as by,
      min(p.created_at) as created_at,
      (select max(i.created_at) from invitations i
        where i.email_hmac = p.email_hmac and i.used_at is null and i.expires_at > now())
        as invited_at
    from pending_shares p join users u on u.id = p.from_user
    where p.via = 'admin' and p.expires_at > now()
      and not exists (
        select 1 from users x where x.email_hmac = p.email_hmac and x.owner_id is null)
    group by p.email_hmac order by min(p.created_at)`;
  return rows.map((r) => ({
    email: openEmail(r.email_enc)!,
    requestedBy: [...new Set(r.by.map(openEmail).filter((e): e is string => !!e))].sort(),
    createdAt: r.created_at.toISOString(),
    invitedAt: r.invited_at?.toISOString() ?? null,
  }));
}

/** An admin turns a request down: the pending shares asking for that address go. */
export async function dismissJoinRequest(sql: Sql, email: string): Promise<boolean> {
  const rows = await sql`
    delete from pending_shares where email_hmac = ${emailLookup(email)} and via = 'admin'
    returning id`;
  return rows.length > 0;
}
