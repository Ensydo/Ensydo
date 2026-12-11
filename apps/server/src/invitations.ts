import { randomBytes } from 'node:crypto';
import type { AccountInfo, InvitationInfo, InvitationPreview } from '@ensydo/core/protocol';
import type postgres from 'postgres';
import { hashToken } from './auth';
import { billingOf, personAccount, planInfo } from './billing';
import { emailLookup, openEmail, sealEmail } from './data-key';
import type { Sql } from './db';

/** How long an invitation link works. */
export const INVITE_TTL_MS = 14 * 24 * 60 * 60_000;
/** Used and expired invitations stay listed this long. */
const KEEP_DAYS = 30;

/** The join page's link for a token: in the fragment, so it never reaches a server's logs. */
export const joinLink = (appUrl: URL, token: string) => {
  const link = new URL('/join', appUrl);
  link.hash = new URLSearchParams({ token }).toString();
  return link.href;
};

/**
 * Invites someone: a new one-time token (only its hash is stored). An open invitation to the same
 * email is replaced, so its old link stops working.
 */
export async function createInvitation(
  sql: Sql,
  /** `by`: the admin, or null from cli.js */
  invite: { email: string; by: string | null; name: string | null; freePlan?: boolean },
): Promise<{ id: string; token: string }> {
  const token = randomBytes(32).toString('base64url');
  return sql.begin(async (tx) => {
    const hmac = emailLookup(invite.email);
    await tx`delete from invitations where email_hmac = ${hmac} and used_at is null`;
    await tx`
      delete from invitations
      where coalesce(used_at, expires_at) < now() - make_interval(days => ${KEEP_DAYS})`;
    const [row] = await tx<{ id: string }[]>`
      insert into invitations (token_hash, email_enc, email_hmac, invited_by, inviter_name,
        expires_at, free_plan)
      values (${hashToken(token)}, ${sealEmail(invite.email)}, ${hmac},
        ${invite.by}, ${invite.name}, ${new Date(Date.now() + INVITE_TTL_MS)},
        ${!!invite.freePlan})
      returning id`;
    return { id: row!.id, token };
  });
}

/** Open, used and recently expired invitations, newest first. */
export async function listInvitations(sql: Sql): Promise<InvitationInfo[]> {
  const rows = await sql<
    {
      id: string;
      email_enc: Buffer;
      created_at: Date;
      expires_at: Date;
      used_at: Date | null;
      used_by: Buffer | null;
      free_plan: boolean;
    }[]
  >`
    select i.id, i.email_enc, i.created_at, i.expires_at, i.used_at, u.email_enc as used_by,
      i.free_plan
    from invitations i left join users u on u.id = i.used_by
    where coalesce(i.used_at, i.expires_at) > now() - make_interval(days => ${KEEP_DAYS})
    order by i.created_at desc`;
  return rows.map((r) => ({
    id: r.id,
    email: openEmail(r.email_enc)!,
    createdAt: r.created_at.toISOString(),
    expiresAt: r.expires_at.toISOString(),
    usedAt: r.used_at?.toISOString() ?? null,
    usedBy: openEmail(r.used_by),
    freePlan: r.free_plan,
  }));
}

/** Withdraws an open invitation; false if there's none with this ID. */
export async function withdrawInvitation(sql: Sql, id: string): Promise<boolean> {
  const rows = await sql`delete from invitations where id = ${id} and used_at is null returning id`;
  return rows.length > 0;
}

/** What the join page shows for a token; undefined if it's used, expired or withdrawn. */
export async function previewInvitation(
  sql: Sql,
  token: string,
): Promise<InvitationPreview | undefined> {
  const [row] = await sql<{ email_enc: Buffer; inviter_name: string | null; by: Buffer | null }[]>`
    select i.email_enc, i.inviter_name, u.email_enc as by
    from invitations i left join users u on u.id = i.invited_by
    where i.token_hash = ${hashToken(token)} and i.used_at is null and i.expires_at > now()`;
  return row && { from: row.inviter_name ?? openEmail(row.by), email: openEmail(row.email_enc)! };
}

/**
 * Uses up an invitation for a new account; the email it was sent to, or undefined if invalid.
 * One that comes with a free plan gives it to the account.
 */
export async function useInvitation(
  tx: postgres.TransactionSql | Sql,
  token: string,
  userId: string,
): Promise<string | undefined> {
  const [row] = await tx<{ email_enc: Buffer; free_plan: boolean; invited_by: string | null }[]>`
    update invitations set used_by = ${userId}, used_at = now()
    where token_hash = ${hashToken(token)} and used_at is null and expires_at > now()
    returning email_enc, free_plan, invited_by`;
  if (row?.free_plan) {
    const account = await personAccount(tx as unknown as Sql, userId);
    if (account)
      await tx`
        insert into grants (account_id, kind, given_by)
        select ${account}::uuid, 'free', ${row.invited_by}::uuid
        where not exists (
          select 1 from grants where account_id = ${account}::uuid and kind = 'free')`;
  }
  return row ? openEmail(row.email_enc)! : undefined;
}

/** Every person's account with what the server knows about it (agents are counted, not listed). */
export async function listAccounts(sql: Sql): Promise<AccountInfo[]> {
  const rows = await sql<
    {
      id: string;
      email_enc: Buffer | null;
      admin: boolean;
      blocked: boolean;
      password: boolean;
      passkeys: number;
      created_at: Date;
      last_active: Date | null;
      devices: number;
      agents: number;
      data_bytes: string;
      file_bytes: string;
    }[]
  >`
    with people as (select * from users where owner_id is null),
    owned as (
      select m.user_id, m.space_id from space_members m
      join people p on p.id = m.user_id where m.role = 'owner'),
    record_bytes as (
      select o.user_id, sum(octet_length(r.ciphertext)) as n
      from owned o join records r on r.space_id = o.space_id group by o.user_id),
    file_bytes as (
      select o.user_id, sum(f.size) as n
      from owned o join files f on f.space_id = o.space_id group by o.user_id)
    select p.id, p.email_enc, p.role = 'admin' as admin, p.blocked_at is not null as blocked,
      p.password_hash is not null as password,
      (select count(*)::int from passkeys k where k.user_id = p.id) as passkeys,
      p.created_at,
      (select max(s.last_seen_at) from sessions s join users u on u.id = s.user_id
        where u.id = p.id or u.owner_id = p.id) as last_active,
      (select count(*)::int from sessions s where s.user_id = p.id and s.expires_at > now())
        as devices,
      (select count(*)::int from users a where a.owner_id = p.id) as agents,
      coalesce(rb.n, 0)::text as data_bytes, coalesce(fb.n, 0)::text as file_bytes
    from people p
    left join record_bytes rb on rb.user_id = p.id
    left join file_bytes fb on fb.user_id = p.id
    order by p.created_at, p.id`;
  const billing = await billingOf(
    sql,
    rows.map((r) => r.id),
  );
  return rows.map((r) => ({
    id: r.id,
    email: openEmail(r.email_enc),
    admin: r.admin,
    blocked: r.blocked,
    signIn: [...(r.password ? ['password'] : []), ...(r.passkeys ? ['passkey'] : [])],
    createdAt: r.created_at.toISOString(),
    lastActiveAt: r.last_active?.toISOString() ?? null,
    dataBytes: Number(r.data_bytes),
    fileBytes: Number(r.file_bytes),
    devices: r.devices,
    agents: r.agents,
    plan: planInfo(billing.get(r.id)),
  }));
}

/** Why an admin change was refused */
export type AccountChangeError = 'not_found' | 'last_admin' | 'self' | 'blocked';

/**
 * Makes or removes an admin, blocks or unblocks a person. Blocking ends their and their agents'
 * sessions and takes the admin role. The last admin can't lose it, nobody blocks themselves, and
 * a blocked person can't be made admin.
 */
export async function updateAccount(
  sql: Sql,
  by: string,
  id: string,
  change: { admin?: boolean; blocked?: boolean },
): Promise<AccountChangeError | undefined> {
  return sql.begin(async (tx) => {
    // One change at a time, so two admins can't take each other's role at once.
    await tx`select pg_advisory_xact_lock(hashtext('ensydo admin roles'))`;
    const [user] = await tx<{ admin: boolean; blocked: boolean }[]>`
      select role = 'admin' as admin, blocked_at is not null as blocked
      from users where id = ${id} and owner_id is null`;
    if (!user) return 'not_found';
    const blocked = change.blocked ?? user.blocked;
    const admin = blocked ? false : (change.admin ?? user.admin);
    if (change.blocked && id === by) return 'self';
    if (change.admin && blocked) return 'blocked';
    if (user.admin && !admin) {
      const [row] = await tx<{ n: number }[]>`
        select count(*)::int as n from users where role = 'admin' and blocked_at is null`;
      if (row!.n <= 1) return 'last_admin';
    }
    await tx`
      update users set role = ${admin ? 'admin' : 'user'},
        blocked_at = ${blocked ? tx`coalesce(blocked_at, now())` : null}
      where id = ${id}`;
    if (blocked && !user.blocked)
      await tx`delete from sessions where user_id = ${id}
        or user_id in (select id from users where owner_id = ${id})`;
    return undefined;
  });
}
