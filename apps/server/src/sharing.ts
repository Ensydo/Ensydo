import type { IncomingShare, MembersResponse, UserInfo } from '@ensydo/core/protocol';
import { emailLookup, openEmail, withEmails } from './data-key';
import type { Sql } from './db';
import { joinSpace, optOut } from './groups';
import { pendingDone, pendingOf } from './pending-shares';
import { membership as spaceMembership } from './spaces';

/**
 * Sharing lists between users of this instance. The server stores public keys and passes list
 * keys from one user to another, encrypted for the recipient; it decides who may do what
 * (people who can write invite, owners remove, anyone may leave) but can't read what's passed.
 */

export class ShareError extends Error {
  constructor(
    readonly code: string,
    readonly status: 400 | 403 | 404 | 409 | 426,
  ) {
    super(code);
  }
}

/**
 * Open key shares kept per list, sender and member: an app takes them all at its
 * next sync, and each holds every key version that fits, so older ones beyond these add nothing.
 * Per sender, so the old owner's last one (naming the new owner) stays after a hand-over.
 */
export const MAX_OPEN_KEY_SHARES = 10;

/** A share box v2 by its first byte (oy3ABmLw): anything else is from an app before it. */
export const isShareBox = (sealed: string) => Buffer.from(sealed, 'base64')[0] === 2;

/**
 * Saves the user's public keys: the X25519 one and the post-quantum (X-Wing) one. Both are
 * derived from the master key, so they never change: the first of each stays, and a different
 * one is a 409. A user registered before the KEM key existed (oy3ABmLw) adds it once. (Only the
 * identity reset, migration 037, forgot every key: each app registered its new one.)
 */
export async function putIdentity(
  sql: Sql,
  userId: string,
  publicKey: string,
  kemPublicKey: string,
): Promise<void> {
  // The KEM key is added only next to the same X25519 key: a request with another one changes
  // nothing (no row comes back), so it can't plant a KEM key the real app's would then clash with.
  const [row] = await sql<{ kem_public_key: string }[]>`
    insert into user_keys (user_id, public_key, kem_public_key, kem_at)
    values (${userId}, ${publicKey}, ${kemPublicKey}, now())
    on conflict (user_id) do update set
      kem_public_key = coalesce(user_keys.kem_public_key, excluded.kem_public_key),
      kem_at = coalesce(user_keys.kem_at, excluded.kem_at)
      where user_keys.public_key = excluded.public_key
    returning kem_public_key`;
  if (!row || row.kem_public_key !== kemPublicKey) throw new ShareError('identity_exists', 409);
}

/**
 * For a space in a pull (sync.ts spacesOf, `SpaceInfo.resend`): an invitation the user sent there
 * was made before its invitee's post-quantum key or the user's key was registered, so it's a v1
 * box (oy3ABmLw, migration 059) or sealed to keys the server no longer holds (the identity reset,
 * migration 037), and both have a key again: the user's app sends it again. Keys never change
 * otherwise, so no invitation is newer than them. An empty box is a v1 one migration 061 deleted
 * (made while servers changed over, so it can be newer than the keys): sent again as well.
 */
export const staleInvites = (sql: Sql, userId: string) => sql`
  exists (
    select 1 from space_shares sh
    join user_keys kt on kt.user_id = sh.to_user
    join user_keys kf on kf.user_id = sh.from_user
    where sh.space_id = s.id and sh.from_user = ${userId} and sh.kind = 'invite'
      and kt.kem_at is not null
      and (greatest(kt.kem_at, kf.created_at) > sh.created_at or sh.sealed = ''))`;

/** A user with a public key and a verified email, by (lower-cased) email; not the caller. */
export async function findUser(sql: Sql, email: string, self: string, discovery = true) {
  // Without user discovery only someone in a list with the asker now (yHxA385P).
  const [row] = await sql<
    { id: string; email_enc: Buffer; publicKey: string; kemPublicKey: string | null }[]
  >`
    select u.id, u.email_enc, k.public_key as "publicKey",
      k.kem_public_key as "kemPublicKey" from users u
    join user_keys k on k.user_id = u.id and k.kem_public_key is not null
    where u.email_hmac = ${emailLookup(email)} and u.email_verified and u.id <> ${self}
      and u.owner_id is null
      and (${discovery} or exists (
        select 1 from space_members a join space_members b on b.space_id = a.space_id
        join spaces s on s.id = a.space_id and s.kind = 'list' and s.deleted_at is null
        where a.user_id = ${self} and b.user_id = u.id))
    order by u.created_at limit 1`;
  return (
    row &&
    ({
      id: row.id,
      email: openEmail(row.email_enc),
      publicKey: row.publicKey,
      kemPublicKey: row.kemPublicKey,
    } as UserInfo)
  );
}

/** The user's role in a list or profile space, and its kind. */
const membership = (sql: Sql, spaceId: string, userId: string) =>
  spaceMembership(sql, spaceId, userId, ['list', 'profile']);

/**
 * The user's profile space (created on first use): their name and picture, encrypted, for the
 * people they share lists with.
 */
export async function profileSpace(sql: Sql, userId: string): Promise<string> {
  return sql.begin(async (tx) => {
    // One at a time per user, so two devices asking at once get the same space.
    await tx`select 1 from users where id = ${userId} for update`;
    const [row] = await tx<{ id: string }[]>`
      select s.id from spaces s join space_members m on m.space_id = s.id
      where s.kind = 'profile' and m.user_id = ${userId} and m.role = 'owner'`;
    if (row) return row.id;
    const [created] = await tx<{ id: string }[]>`
      insert into spaces (id, kind) values (gen_random_uuid(), 'profile') returning id`;
    await tx`insert into space_members (space_id, user_id, role)
      values (${created!.id}, ${userId}, 'owner')`;
    return created!.id;
  });
}

/**
 * Members and pending invitations of a list the user is in. A profile space is shared with
 * everyone its owner shares any list with, so only the owner sees who else is in it: the others
 * see the owner and themselves.
 */
export async function members(
  sql: Sql,
  spaceId: string,
  userId: string,
  discovery = true,
): Promise<MembersResponse> {
  const space = await membership(sql, spaceId, userId);
  if (!space) throw new ShareError('not_found', 404);
  const all = space.kind !== 'profile' || space.role === 'owner';
  const members = withEmails(
    await sql<(MembersResponse['members'][number] & { email: Buffer })[]>`
    select u.id, u.email_enc as email, coalesce(k.public_key, '') as "publicKey",
      k.kem_public_key as "kemPublicKey", m.role,
      u.owner_id as "agentOf", m.direct, coalesce((select array_agg(r.group_id order by r.group_id)
        from space_member_groups r where r.space_id = m.space_id and r.user_id = m.user_id),
        '{}') as groups
    from space_members m join users u on u.id = m.user_id
    left join user_keys k on k.user_id = u.id
    where m.space_id = ${spaceId} and (${all} or m.role = 'owner' or m.user_id = ${userId})
    order by m.created_at`,
  ) as MembersResponse['members'];
  const groups = (
    await sql<{ group_id: string }[]>`
      select group_id from space_groups where space_id = ${spaceId} order by created_at, group_id`
  ).map((r) => r.group_id);
  if (!all)
    return {
      members,
      ...(groups.length ? { groups } : {}),
      invited: [],
      pending: await pendingOf(sql, spaceId, userId, false, discovery),
    };
  const invited = withEmails(
    await sql<(MembersResponse['invited'][number] & { email: Buffer })[]>`
    select u.id, u.email_enc as email, k.public_key as "publicKey",
      k.kem_public_key as "kemPublicKey", u.owner_id as "agentOf", sh.from_user as "invitedBy",
      sh.role
    from space_shares sh
    join users u on u.id = sh.to_user join user_keys k on k.user_id = u.id
    where sh.space_id = ${spaceId} and sh.kind in ('invite', 'profile') order by sh.created_at`,
  ).map(({ role, ...u }) => ({
    ...u,
    ...(role === 'viewer' ? { role } : {}),
  })) as MembersResponse['invited'];
  const pending =
    space.kind === 'list'
      ? await pendingOf(sql, spaceId, userId, space.role === 'owner', discovery)
      : [];
  return { members, ...(groups.length ? { groups } : {}), invited, pending };
}

/**
 * Passes a list key to another user: an invitation (an owner or editor, to someone not in the
 * list yet; replaces an earlier one), or a new key version (the owner, to a member).
 */
export async function share(
  sql: Sql,
  spaceId: string,
  from: string,
  req: {
    to: string;
    kind: 'invite' | 'key' | 'profile';
    sealed: string;
    group?: string;
    role?: 'editor' | 'viewer';
  },
): Promise<void> {
  // Share box v2 only (oy3ABmLw): an app from before would store a v1 box its recipient, who
  // has a post-quantum key by now, can't open.
  if (!isShareBox(req.sealed)) throw new ShareError('update', 426);
  // Only an invitation says how its invitee joins (6p0xZrPZ).
  if (req.role && req.kind !== 'invite') throw new ShareError('wrong_kind', 400);
  await sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Sql;
    // One share at a time per space: two devices sending the same profile key at once would
    // both delete, then both insert, and the second insert hit the unique index. Who may send
    // what is read under it, so a removal (removeMember takes the same lock) can't commit between
    // the check and the insert and leave an invitation from someone no longer in the list.
    await tx`select 1 from spaces where id = ${spaceId} for update`;
    const space = await membership(tx, spaceId, from);
    // Editors invite too (docs/decisions.md, "Editors invite"); new key versions are the owner's.
    const mayInvite = req.kind === 'invite' && space?.role === 'editor';
    if (space?.role !== 'owner' && !mayInvite) throw new ShareError('not_owner', 403);
    // A profile space's key goes out as a profile share, a list's as an invitation or a new key.
    if ((space.kind === 'profile') !== (req.kind === 'profile'))
      throw new ShareError('wrong_kind', 400);
    if (req.to === from) throw new ShareError('self', 400);
    const [target] = await tx<{ member: boolean; owner_id: string | null }[]>`
      select exists (select 1 from space_members where space_id = ${spaceId} and user_id = u.id)
        as member, u.owner_id
      from users u join user_keys k on k.user_id = u.id
      where u.id = ${req.to} and k.kem_public_key is not null`;
    // Sealed to their post-quantum key (share box v2, oy3ABmLw): someone without one can't open it.
    if (!target) throw new ShareError('no_user', 404);
    // Only its owner adds an agent to lists (docs/decisions.md, "Agents"), and agents invite nobody.
    if (req.kind === 'invite' && target.owner_id && target.owner_id !== from)
      throw new ShareError('not_your_agent', 403);
    if (req.kind === 'invite' && (await isAgent(tx, from)))
      throw new ShareError('agent_cannot_invite', 403);
    if (req.kind !== 'key' && target.member) throw new ShareError('already_member', 409);
    if (req.kind === 'key' && !target.member) throw new ShareError('not_member', 409);
    // A profile goes only to the people its owner shares a list with: anyone else
    // would become a viewer of whatever the space holds, without being asked.
    if (req.kind === 'profile' && !(await shareAList(tx, from, req.to)))
      throw new ShareError('no_shared_list', 403);
    // Because of a group (gpdH6hma): the list is shared with it and the invitee is in it.
    if (req.group !== undefined) {
      const [link] = await tx`
        select 1 from space_groups sg
        join group_members gm on gm.group_id = sg.group_id and gm.user_id = ${req.to}
        where sg.space_id = ${spaceId} and sg.group_id = ${req.group}`;
      if (req.kind !== 'invite' || !link) throw new ShareError('not_in_group', 409);
    }
    // An editor's invitation doesn't replace someone else's: the owner's says how the invitee
    // joins (a viewer stays one), and the invitee is invited already.
    if (req.kind === 'invite' && space.role === 'editor') {
      const [other] = await tx`
        select 1 from space_shares where space_id = ${spaceId} and to_user = ${req.to}
          and kind = 'invite' and from_user <> ${from}`;
      if (other) {
        await pendingDone(tx, spaceId, req.to);
        return;
      }
    }
    if (req.kind !== 'key')
      await tx`delete from space_shares
        where space_id = ${spaceId} and to_user = ${req.to} and kind = ${req.kind}`;
    await tx`
      insert into space_shares (space_id, from_user, to_user, kind, sealed, group_id, role)
      values (${spaceId}, ${from}, ${req.to}, ${req.kind}, ${req.sealed}, ${req.group ?? null},
        ${req.role === 'viewer' ? 'viewer' : null})`;
    // Key shares pile up until the member's app takes them: only the sender's newest stay.
    if (req.kind === 'key')
      await tx`delete from space_shares where id in (
        select id from space_shares
        where space_id = ${spaceId} and from_user = ${from} and to_user = ${req.to} and kind = 'key'
        order by created_at desc, id desc offset ${MAX_OPEN_KEY_SHARES})`;
    // The invitation a pending share waited for (pending-shares.ts) is on its way.
    if (req.kind === 'invite') await pendingDone(tx, spaceId, req.to);
  });
}

/**
 * For a share `sh`: not an invitation, or one whose sender may still invite (the owner or an
 * editor). One sent before its sender only watches stays unanswerable (setRole withdraws them).
 */
export const inviterMayInvite = (sql: Sql) => sql`(sh.kind <> 'invite' or exists (
  select 1 from space_members f where f.space_id = sh.space_id and f.user_id = sh.from_user
    and f.role in ('owner', 'editor')))`;

/**
 * Whether two users are members of a live list together. An open invitation isn't enough: the
 * invitee never agreed to anything, and a profile share is accepted without asking.
 */
async function shareAList(sql: Sql, a: string, b: string) {
  const rows = await sql`
    select 1 from space_members m join spaces s on s.id = m.space_id
    join space_members o on o.space_id = m.space_id and o.user_id = ${b}
    where s.kind = 'list' and s.deleted_at is null and m.user_id = ${a}
    limit 1`;
  return rows.length > 0;
}

const isAgent = async (sql: Sql, userId: string) =>
  (await sql`select 1 from users where id = ${userId} and owner_id is not null`).length > 0;

/** What other users sent this user (only from users still in the list). */
export async function incoming(sql: Sql, userId: string): Promise<IncomingShare[]> {
  const rows = await sql<
    (Omit<IncomingShare, 'from'> & {
      from_id: string;
      from_email: Buffer | null;
      from_key: string;
      from_kem_key: string | null;
      from_agent_of: string | null;
      role: string | null;
    })[]
  >`
    select sh.id, sh.space_id as "spaceId", sh.kind, sh.sealed, sh.role, u.id as from_id,
      u.email_enc as from_email, k.public_key as from_key, k.kem_public_key as from_kem_key,
      u.owner_id as from_agent_of
    from space_shares sh join users u on u.id = sh.from_user
    join user_keys k on k.user_id = u.id
    join spaces s on s.id = sh.space_id and s.deleted_at is null
    join user_keys mine on mine.user_id = sh.to_user
    -- Older than this user's post-quantum key: a v1 box, which their app can't open (migration
    -- 059); an invitation comes again (staleInvites), the rest was deleted or is from an old app.
    -- An empty one is a v1 box gone (migration 061), to come again the same way.
    where sh.to_user = ${userId} and sh.group_invite_id is null and mine.kem_at <= sh.created_at
      and sh.sealed <> '' and ${inviterMayInvite(sql)}
    order by sh.created_at`;
  return rows.map(
    ({ from_id, from_email, from_key, from_kem_key, from_agent_of, role, ...share }) => ({
      ...share,
      ...(role === 'viewer' ? { role } : {}),
      from: {
        id: from_id,
        email: openEmail(from_email),
        publicKey: from_key,
        kemPublicKey: from_kem_key,
        agentOf: from_agent_of,
      },
    }),
  ) as IncomingShare[];
}

/**
 * Accepts an invitation (joins the list as an editor, or a viewer when it says so: 6p0xZrPZ) or
 * someone's profile (as a viewer), or
 * acknowledges a key. Returns the space's members to notify.
 */
export async function accept(sql: Sql, shareId: string, userId: string): Promise<string[]> {
  return sql.begin(async (tx) => {
    // The list's row first, as every change of members takes it (removeMember, setRole): taken
    // after the share's, the two could wait on each other.
    await tx`select 1 from spaces where id = (
      select space_id from space_shares where id = ${shareId} and to_user = ${userId}) for update`;
    const [sh] = await tx<
      { space_id: string; kind: string; group_id: string | null; role: string | null }[]
    >`
      delete from space_shares sh where id = ${shareId} and to_user = ${userId}
        and group_invite_id is null and ${inviterMayInvite(tx as unknown as Sql)}
      returning space_id, kind, group_id, role`;
    if (!sh) throw new ShareError('not_found', 404);
    if (sh.kind === 'invite' || sh.kind === 'profile') {
      const [space] = await tx`
        select 1 from spaces where id = ${sh.space_id} and deleted_at is null for update`;
      if (!space) throw new ShareError('not_found', 404);
      // Someone's profile is read only.
      if (sh.kind === 'profile')
        await tx`
          insert into space_members (space_id, user_id, role)
          values (${sh.space_id}, ${userId}, 'viewer')
          on conflict do nothing`;
      // Directly, or through the group it came from (gpdH6hma).
      else
        await joinSpace(
          tx as unknown as Sql,
          sh.space_id,
          userId,
          sh.group_id,
          sh.role === 'viewer' ? 'viewer' : 'editor',
        );
    }
    const rows = await tx<{ user_id: string }[]>`
      select user_id from space_members where space_id = ${sh.space_id}`;
    return rows.map((r) => r.user_id);
  });
}

/**
 * Declines an invitation (or drops a key). A declined invitation marks the list for a new key
 * (`rekey_at`): the invitee could open it.
 */
export async function decline(sql: Sql, shareId: string, userId: string): Promise<void> {
  await sql.begin(async (tx) => {
    const rows = await tx<{ space_id: string; kind: string; group_id: string | null }[]>`
      delete from space_shares where id = ${shareId} and to_user = ${userId}
        and group_invite_id is null
      returning space_id, kind, group_id`;
    if (rows.length === 0) throw new ShareError('not_found', 404);
    if (rows[0]!.kind === 'invite') await markRekey(tx as unknown as Sql, rows[0]!.space_id);
    // Declined what a group shared: not asked again (gpdH6hma).
    if (rows[0]!.group_id) await optOut(tx as unknown as Sql, rows[0]!.space_id, userId);
  });
}

/**
 * Marks a list for a new key version (`spaces[].rekey` in its owner's pulls): someone who held
 * its key left it.
 */
async function markRekey(tx: Sql, spaceId: string) {
  await tx`update spaces set rekey_at = now() where id = ${spaceId} and kind = 'list'`;
}

/** Whether `userId` is invited to the space by `by` (and not a member). */
async function invitedBy(sql: Sql, spaceId: string, userId: string, by: string) {
  const rows = await sql`
    select 1 from space_shares sh
    where sh.space_id = ${spaceId} and sh.to_user = ${userId} and sh.from_user = ${by}
      and sh.kind = 'invite' and not exists (
        select 1 from space_members m where m.space_id = ${spaceId} and m.user_id = ${userId})`;
  return rows.length > 0;
}

/** Whether `userId` is one of `by`'s agents. */
const agentOf = async (sql: Sql, userId: string, by: string) =>
  (await sql`select 1 from users where id = ${userId} and owner_id = ${by}`).length > 0;

/**
 * Removes a member: the owner removes someone else, or a member leaves. The owner can't leave or
 * be removed (they delete the list or hand it over first). An invitation is withdrawn the same
 * way, by the owner or by whoever sent it; a person takes their own agent out of any list.
 * Either way they held the list's key (an invitation carries it), so the list is marked for a new
 * one. Returns the users to notify.
 */
export async function removeMember(
  sql: Sql,
  spaceId: string,
  by: string,
  userId: string,
): Promise<string[]> {
  return sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Sql;
    // One change of members at a time, and the roles are read under it: a hand-over (makeOwner)
    // or an account deletion that picked this member as the new owner can't lose them halfway,
    // which left lists with no owner.
    await tx`select 1 from spaces where id = ${spaceId} for update`;
    const role = (await membership(tx, spaceId, by))?.role;
    if (!role) throw new ShareError('not_found', 404);
    if (
      by !== userId &&
      role !== 'owner' &&
      !(await invitedBy(tx, spaceId, userId, by)) &&
      !(await agentOf(tx, userId, by))
    )
      throw new ShareError('not_owner', 403);
    const target = by === userId ? role : (await membership(tx, spaceId, userId))?.role;
    if (target === 'owner') throw new ShareError('owner_cannot_leave', 400);
    const before = await tx<{ user_id: string }[]>`
      select user_id from space_members where space_id = ${spaceId}`;
    const gone = await tx`
      delete from space_members where space_id = ${spaceId} and user_id = ${userId}`;
    const shares = await tx<{ kind: string }[]>`
      delete from space_shares where space_id = ${spaceId}
        and (to_user = ${userId} or from_user = ${userId})
      returning kind`;
    if (gone.count > 0 || shares.some((sh) => sh.kind === 'invite')) await markRekey(tx, spaceId);
    // Left (or taken out of) a list shared with their groups: not invited to it again.
    await optOut(tx, spaceId, userId);
    return [...new Set([...before.map((r) => r.user_id), userId])];
  });
}

/**
 * Hands a list to another member: the owner makes a person in it (not an agent) the owner and
 * becomes an editor (docs/decisions.md, "Handing a list over"). Nothing key-wise changes: every
 * member already holds the list's newest key and the public keys of the others come from the
 * members list, so the new owner rotates like any owner when they remove someone. Returns the
 * members to notify.
 */
export async function makeOwner(
  sql: Sql,
  spaceId: string,
  by: string,
  to: string,
): Promise<string[]> {
  if (to === by) throw new ShareError('self', 400);
  return sql.begin(async (tx) => {
    // One change of hands at a time, and nobody joins or leaves meanwhile.
    await tx`select 1 from spaces where id = ${spaceId} for update`;
    const [space] = await tx<{ role: string }[]>`
      select m.role from space_members m join spaces s on s.id = m.space_id
      where m.space_id = ${spaceId} and m.user_id = ${by}
        and s.kind = 'list' and s.deleted_at is null`;
    if (!space) throw new ShareError('not_found', 404);
    if (space.role !== 'owner') throw new ShareError('not_owner', 403);
    const [target] = await tx<{ role: string; owner_id: string | null }[]>`
      select m.role, u.owner_id from space_members m join users u on u.id = m.user_id
      where m.space_id = ${spaceId} and m.user_id = ${to}`;
    if (!target) throw new ShareError('not_member', 409);
    // An agent acts for its person (docs/decisions.md, "Agents"): it can't own their lists.
    if (target.owner_id) throw new ShareError('agent_cannot_own', 403);
    await tx`update space_members set role = 'editor' where space_id = ${spaceId} and user_id = ${by}`;
    const promoted = await tx`
      update space_members set role = 'owner' where space_id = ${spaceId} and user_id = ${to}
      returning user_id`;
    // Gone meanwhile: rolled back, so the list keeps its owner (the database refuses a list
    // without one anyway, migration 034).
    if (!promoted.length) throw new ShareError('not_member', 409);
    const rows = await tx<{ user_id: string }[]>`
      select user_id from space_members where space_id = ${spaceId}`;
    return rows.map((r) => r.user_id);
  });
}

/**
 * The owner makes a member, or someone invited, an editor or a viewer (6p0xZrPZ: someone who
 * does a routine or only watches it). No new key: a viewer holds the list's key all the same, the
 * server only refuses their pushes ("can't change it here"). Returns the members to notify.
 */
export async function setRole(
  sql: Sql,
  spaceId: string,
  by: string,
  userId: string,
  role: 'editor' | 'viewer',
): Promise<string[]> {
  if (userId === by) throw new ShareError('self', 400);
  return sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Sql;
    // Read under the list's lock, as every change of members (a hand-over can't pass it).
    await tx`select 1 from spaces where id = ${spaceId} for update`;
    const space = await membership(tx, spaceId, by);
    if (!space || space.kind !== 'list') throw new ShareError('not_found', 404);
    if (space.role !== 'owner') throw new ShareError('not_owner', 403);
    const member = await tx`
      update space_members set role = ${role}
      where space_id = ${spaceId} and user_id = ${userId} and role <> 'owner'
      returning user_id`;
    const invited = member.length
      ? []
      : await tx`
          update space_shares set role = ${role === 'viewer' ? 'viewer' : null}
          where space_id = ${spaceId} and to_user = ${userId} and kind = 'invite'
          returning to_user`;
    if (!member.length && !invited.length) throw new ShareError('not_member', 409);
    // A viewer invites nobody: what they sent as an editor goes, so nobody joins through it
    // later (a second account of theirs as an editor, say). Its invitees could open the list's
    // key, so the list gets a new one, as for any withdrawn invitation.
    let withdrawn: string[] = [];
    if (member.length && role === 'viewer') {
      const gone = await tx<{ to_user: string }[]>`
        delete from space_shares
        where space_id = ${spaceId} and from_user = ${userId} and kind = 'invite'
        returning to_user`;
      await tx`delete from pending_shares where space_id = ${spaceId} and from_user = ${userId}`;
      if (gone.length) await markRekey(tx, spaceId);
      withdrawn = gone.map((r) => r.to_user);
    }
    const rows = await tx<{ user_id: string }[]>`
      select user_id from space_members where space_id = ${spaceId}`;
    return [...new Set([...rows.map((r) => r.user_id), userId, ...withdrawn])];
  });
}
