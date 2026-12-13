import type { IncomingShare, PendingInvite, UserInfo } from '@ensydo/core/protocol';
import {
  MAX_GROUP_PEOPLE,
  MAX_GROUPS_OWNED,
  type GroupInfo,
  type GroupInvite,
  type GroupsResponse,
} from '@ensydo/core/protocol-groups';
import { openEmail } from './data-key';
import type { Sql } from './db';
import {
  groupRequests,
  groupRequestsTag,
  pendingDone,
  pendingGroupDone,
  pendingOfGroup,
} from './pending-shares';
import { isShareBox, ShareError } from './sharing';
import { membership } from './spaces';

/**
 * Groups (gpdH6hma; docs/architecture/sharing.md, "Groups"): a named set of people with one
 * owner, to share areas and lists with. No group key and no group-owned lists: sharing with a
 * group invites each of its people as usual (their apps seal the keys), and the server notes the
 * link (`space_groups`) and why each member is in a list (`space_members.direct`,
 * `space_member_groups`), so leaving a group takes people out of what they had only through it.
 * The server never sees a group's name: each member's row holds it sealed for them.
 */

type Tx = Sql;

/**
 * Locks a group's row and returns its owner (null: no such group). `for no key update`: rows
 * that point at the group (a reason, an opt-out, an invitation, written under a list's lock by
 * sharing.ts) still go in meanwhile, so a list's lock and a group's never wait for each other.
 */
async function lockGroup(tx: Tx, groupId: string): Promise<string | null> {
  const [g] = await tx<{ owner_id: string }[]>`
    select owner_id from groups where id = ${groupId} for no key update`;
  return g?.owner_id ?? null;
}

const isMember = async (tx: Tx, groupId: string, userId: string) =>
  (await tx`select 1 from group_members where group_id = ${groupId} and user_id = ${userId}`)
    .length > 0;

/** A group the user is in, locked; 404 for anyone else (nobody learns which groups exist). */
async function groupOf(tx: Tx, groupId: string, userId: string): Promise<string> {
  const owner = await lockGroup(tx, groupId);
  if (!owner || !(await isMember(tx, groupId, userId))) throw new ShareError('not_found', 404);
  return owner;
}

/** Marks a list for a new key version: someone who held its key left it (sharing.ts). */
const markRekey = (tx: Tx, spaceId: string) =>
  tx`update spaces set rekey_at = now() where id = ${spaceId} and kind = 'list'`;

/**
 * Takes someone out of a list (as removeMember does): membership, their shares to and from it,
 * a new key. The owner never goes this way.
 */
async function dropFromSpace(tx: Tx, spaceId: string, userId: string) {
  await tx`select 1 from spaces where id = ${spaceId} for update`;
  const gone = await tx`
    delete from space_members where space_id = ${spaceId} and user_id = ${userId}
      and role <> 'owner'`;
  if (!gone.count) return false;
  await tx`delete from space_shares where space_id = ${spaceId}
    and (to_user = ${userId} or from_user = ${userId})`;
  await markRekey(tx, spaceId);
  return true;
}

/**
 * Takes away the group as a reason for someone to be in a list; they go if no reason is left
 * (not added directly, through no other group). Returns whether they went.
 */
async function dropReason(tx: Tx, spaceId: string, userId: string, groupId: string) {
  await tx`delete from space_member_groups
    where space_id = ${spaceId} and user_id = ${userId} and group_id = ${groupId}`;
  const [m] = await tx<{ direct: boolean; reasons: number }[]>`
    select m.direct, (select count(*)::int from space_member_groups r
      where r.space_id = m.space_id and r.user_id = m.user_id) as reasons
    from space_members m where m.space_id = ${spaceId} and m.user_id = ${userId}`;
  if (!m || m.direct || m.reasons > 0) return false;
  return dropFromSpace(tx, spaceId, userId);
}

/** Open invitations sent because of a group, to one list or one person: withdrawn, new keys. */
async function dropGroupInvites(
  tx: Tx,
  groupId: string,
  where: { space: string } | { to: string },
) {
  const rows = await tx<{ space_id: string }[]>`
    delete from space_shares where kind = 'invite' and group_id = ${groupId}
      and ${'space' in where ? tx`space_id = ${where.space}` : tx`to_user = ${where.to}`}
    returning space_id`;
  for (const id of new Set(rows.map((r) => r.space_id))) await markRekey(tx, id);
}

/**
 * Unshares a list from a group: the link goes, and everyone who was in it only through the group
 * leaves it (a new key). Returns who to notify.
 */
async function unlink(tx: Tx, spaceId: string, groupId: string): Promise<string[]> {
  await tx`delete from space_groups where space_id = ${spaceId} and group_id = ${groupId}`;
  const reasons = await tx<{ user_id: string }[]>`
    select user_id from space_member_groups where space_id = ${spaceId} and group_id = ${groupId}`;
  const touched = [];
  for (const r of reasons)
    if (await dropReason(tx, spaceId, r.user_id, groupId)) touched.push(r.user_id);
  await dropGroupInvites(tx, groupId, { space: spaceId });
  await tx`delete from space_group_optouts where space_id = ${spaceId} and group_id = ${groupId}`;
  return touched;
}

const peopleOfGroup = async (tx: Tx, groupId: string) =>
  (
    await tx<{ user_id: string }[]>`
      select user_id from group_members where group_id = ${groupId}
      union select to_user from group_invites where group_id = ${groupId}`
  ).map((r) => r.user_id);

/** Everyone in the lists shared with a group (to notify), and the group's people. */
async function toNotify(tx: Tx, groupId: string): Promise<string[]> {
  const rows = await tx<{ user_id: string }[]>`
    select m.user_id from space_groups sg join space_members m on m.space_id = sg.space_id
    where sg.group_id = ${groupId}`;
  return [...rows.map((r) => r.user_id), ...(await peopleOfGroup(tx, groupId))];
}

/** A new group, owned by the user, with its name sealed for them. */
export async function createGroup(
  sql: Sql,
  ownerId: string,
  id: string,
  sealed: string,
): Promise<void> {
  return sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Tx;
    await tx`select 1 from users where id = ${ownerId} for update`;
    const [n] = await tx<{ n: number }[]>`
      select count(*)::int as n from groups where owner_id = ${ownerId}`;
    if (n!.n >= MAX_GROUPS_OWNED) throw new ShareError('too_many_groups', 409);
    const [agent] = await tx`select 1 from users where id = ${ownerId} and owner_id is not null`;
    if (agent) throw new ShareError('agent_cannot_group', 403);
    const [g] = await tx`
      insert into groups (id, owner_id) values (${id}, ${ownerId})
      on conflict do nothing returning id`;
    if (!g) throw new ShareError('group_exists', 409);
    await tx`insert into group_members (group_id, user_id, sealed, sealed_by)
      values (${id}, ${ownerId}, ${sealed}, ${ownerId})`;
  });
}

/** The owner renames the group: the new name sealed for each member it lists. */
export async function renameGroup(
  sql: Sql,
  groupId: string,
  by: string,
  names: { user: string; sealed: string }[],
): Promise<string[]> {
  return sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Tx;
    if ((await groupOf(tx, groupId, by)) !== by) throw new ShareError('not_owner', 403);
    for (const n of names)
      await tx`update group_members set sealed = ${n.sealed}, sealed_by = ${by}
        where group_id = ${groupId} and user_id = ${n.user}`;
    return peopleOfGroup(tx, groupId);
  });
}

/**
 * The owner invites someone to the group (replacing an earlier invitation), with invitations to
 * the lists shared with it that the owner may invite to (bundled: accepted with the group).
 * Returns who to notify.
 */
export async function inviteToGroup(
  sql: Sql,
  groupId: string,
  by: string,
  req: { to: string; sealed: string; shares: { spaceId: string; sealed: string }[] },
): Promise<string[]> {
  if (![req.sealed, ...req.shares.map((sh) => sh.sealed)].every(isShareBox))
    throw new ShareError('update', 426);
  return sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Tx;
    if ((await groupOf(tx, groupId, by)) !== by) throw new ShareError('not_owner', 403);
    if (req.to === by) throw new ShareError('self', 400);
    const [target] = await tx<{ owner_id: string | null }[]>`
      select u.owner_id from users u join user_keys k on k.user_id = u.id
      where u.id = ${req.to} and k.kem_public_key is not null`;
    // Sealed to their post-quantum key too (share box v2, oy3ABmLw): without one they can't open it.
    if (!target) throw new ShareError('no_user', 404);
    // Groups are people: an agent is added to lists by its person, list by list.
    if (target.owner_id) throw new ShareError('agent_cannot_join', 403);
    if (await isMember(tx, groupId, req.to)) throw new ShareError('already_member', 409);
    // Invitations by email count too, but the one for this person's address (it goes now).
    const [people] = await tx<{ n: number }[]>`
      select (select count(*) from group_members where group_id = ${groupId})
        + (select count(*) from group_invites where group_id = ${groupId} and to_user <> ${req.to})
        + (select count(*) from pending_shares p where p.group_id = ${groupId}
            and p.expires_at > now() and p.email_hmac is distinct from
              (select email_hmac from users where id = ${req.to}))
        as n`;
    if (Number(people!.n) >= MAX_GROUP_PEOPLE) throw new ShareError('group_full', 409);
    await withdraw(tx, groupId, req.to);
    await pendingGroupDone(tx, groupId, req.to);
    const [invite] = await tx<{ id: string }[]>`
      insert into group_invites (group_id, from_user, to_user, sealed)
      values (${groupId}, ${by}, ${req.to}, ${req.sealed}) returning id`;
    for (const sh of req.shares) {
      await tx`select 1 from spaces where id = ${sh.spaceId} for update`;
      const space = await membership(tx, sh.spaceId, by, ['list']);
      if (space?.role !== 'owner' && space?.role !== 'editor')
        throw new ShareError('not_owner', 403);
      const [link] = await tx`
        select 1 from space_groups where space_id = ${sh.spaceId} and group_id = ${groupId}`;
      if (!link) throw new ShareError('not_in_group', 409);
      // In it already, or invited to it by someone (that invitation stays theirs).
      const [there] = await tx`
        select 1 from space_members where space_id = ${sh.spaceId} and user_id = ${req.to}
        union all select 1 from space_shares
        where space_id = ${sh.spaceId} and to_user = ${req.to} and kind = 'invite'`;
      if (there) continue;
      await tx`insert into space_shares
          (space_id, from_user, to_user, kind, sealed, group_id, group_invite_id)
        values (${sh.spaceId}, ${by}, ${req.to}, 'invite', ${sh.sealed}, ${groupId}, ${invite!.id})`;
    }
    return [req.to];
  });
}

/** Deletes an open group invitation and what it carried (the lists get new keys). */
async function withdraw(tx: Tx, groupId: string, to: string): Promise<boolean> {
  const bundled = await tx<{ space_id: string }[]>`
    select sh.space_id from space_shares sh join group_invites gi on gi.id = sh.group_invite_id
    where gi.group_id = ${groupId} and gi.to_user = ${to}`;
  const gone = await tx`delete from group_invites where group_id = ${groupId} and to_user = ${to}`;
  for (const id of new Set(bundled.map((r) => r.space_id))) await markRekey(tx, id);
  return gone.count > 0;
}

/**
 * Withdraws (the owner) or declines (the invitee) a group invitation, and the list invitations
 * it carried. Returns who to notify.
 */
export async function dropGroupInvite(sql: Sql, inviteId: string, by: string): Promise<string[]> {
  return sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Tx;
    const [gi] = await tx<{ group_id: string; to_user: string; from_user: string }[]>`
      select group_id, to_user, from_user from group_invites where id = ${inviteId}`;
    if (!gi) throw new ShareError('not_found', 404);
    const owner = await lockGroup(tx, gi.group_id);
    if (by !== gi.to_user && by !== owner) throw new ShareError('not_found', 404);
    await withdraw(tx, gi.group_id, gi.to_user);
    return [gi.to_user, gi.from_user, ...(owner ? [owner] : [])];
  });
}

/**
 * Accepts a group invitation: the user joins the group (its name as sealed for them by the
 * inviter) and every list whose invitation came with it, through the group. The app has stored
 * those lists' keys first. Returns who to notify.
 */
export async function acceptGroupInvite(
  sql: Sql,
  inviteId: string,
  userId: string,
): Promise<string[]> {
  return sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Tx;
    const [gi] = await tx<{ group_id: string; from_user: string; sealed: string }[]>`
      select group_id, from_user, sealed from group_invites
      where id = ${inviteId} and to_user = ${userId}`;
    if (!gi) throw new ShareError('not_found', 404);
    await lockGroup(tx, gi.group_id);
    const shares = await tx<{ id: string; space_id: string }[]>`
      select sh.id, sh.space_id from space_shares sh join spaces s on s.id = sh.space_id
      where sh.group_invite_id = ${inviteId} and s.deleted_at is null`;
    for (const sh of shares) await joinSpace(tx, sh.space_id, userId, gi.group_id);
    await tx`delete from space_shares where group_invite_id = ${inviteId}`;
    await tx`delete from group_invites where id = ${inviteId}`;
    await tx`insert into group_members (group_id, user_id, sealed, sealed_by)
      values (${gi.group_id}, ${userId}, ${gi.sealed}, ${gi.from_user})
      on conflict do nothing`;
    await pendingGroupDone(tx, gi.group_id, userId);
    // Lists shared with the group that they're in already (directly, or through another group):
    // the group is a reason there too.
    await tx`insert into space_member_groups (space_id, user_id, group_id)
      select m.space_id, m.user_id, ${gi.group_id} from space_groups sg
      join space_members m on m.space_id = sg.space_id and m.user_id = ${userId}
      where sg.group_id = ${gi.group_id} and m.role <> 'owner'
      on conflict do nothing`;
    return toNotify(tx, gi.group_id);
  });
}

/**
 * Makes the user a member (an editor, or a viewer when invited to watch: 6p0xZrPZ) of a list,
 * directly (`group` null) or through a group; someone already in it keeps their role and gains the
 * reason. The invitation is done.
 */
export async function joinSpace(
  tx: Tx,
  spaceId: string,
  userId: string,
  group: string | null,
  role: 'editor' | 'viewer' = 'editor',
) {
  await tx`select 1 from spaces where id = ${spaceId} for update`;
  // A group the list isn't shared with (any more: unshared meanwhile) is no reason: directly.
  if (group) {
    const [link] = await tx`
      select 1 from space_groups where space_id = ${spaceId} and group_id = ${group}`;
    if (!link) group = null;
  }
  await tx`
    insert into space_members (space_id, user_id, role, direct)
    values (${spaceId}, ${userId}, ${role}, ${group === null})
    on conflict (space_id, user_id) do update
      set direct = space_members.direct or excluded.direct`;
  if (group)
    await tx`insert into space_member_groups (space_id, user_id, group_id)
      values (${spaceId}, ${userId}, ${group}) on conflict do nothing`;
  else
    await tx`delete from space_group_optouts where space_id = ${spaceId} and user_id = ${userId}`;
  await pendingDone(tx, spaceId, userId);
}

/**
 * Someone left a list (or was taken out, or declined it) that is shared with groups they're in:
 * those groups' people don't invite them to it again (`GroupInfo.spaces[].missing`).
 */
export async function optOut(tx: Tx, spaceId: string, userId: string) {
  await tx`insert into space_group_optouts (space_id, user_id, group_id)
    select ${spaceId}, ${userId}, sg.group_id from space_groups sg
    join group_members gm on gm.group_id = sg.group_id and gm.user_id = ${userId}
    where sg.space_id = ${spaceId}
    on conflict do nothing`;
}

/**
 * The owner takes someone out of the group, or a member leaves it (the owner can't: they hand
 * it over or end it). They leave what they had only through the group; the areas and lists they
 * own that are shared with it stop being shared with it, and those who had them only through
 * the group leave them. Each list they leave gets a new key. Returns who to notify.
 */
export async function leaveGroup(
  sql: Sql,
  groupId: string,
  by: string,
  userId: string,
): Promise<string[]> {
  return sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Tx;
    const owner = await groupOf(tx, groupId, by);
    if (by !== userId && by !== owner) throw new ShareError('not_owner', 403);
    if (userId === owner) throw new ShareError('owner_cannot_leave', 400);
    const notify = await toNotify(tx, groupId);
    // An open invitation (the owner withdraws it this way too).
    if (await withdraw(tx, groupId, userId)) return notify;
    const gone = await tx`
      delete from group_members where group_id = ${groupId} and user_id = ${userId}`;
    if (!gone.count) throw new ShareError('not_member', 409);
    const linked = await tx<{ space_id: string; role: string | null }[]>`
      select sg.space_id, m.role from space_groups sg
      left join space_members m on m.space_id = sg.space_id and m.user_id = ${userId}
      where sg.group_id = ${groupId} order by sg.space_id`;
    for (const l of linked) {
      if (l.role === 'owner') await unlink(tx, l.space_id, groupId);
      else if (l.role) await dropReason(tx, l.space_id, userId, groupId);
    }
    await dropGroupInvites(tx, groupId, { to: userId });
    await tx`delete from space_group_optouts where user_id = ${userId} and group_id = ${groupId}`;
    return notify;
  });
}

/** The owner hands the group to another member (a person). Returns who to notify. */
export async function makeGroupOwner(
  sql: Sql,
  groupId: string,
  by: string,
  to: string,
): Promise<string[]> {
  return sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Tx;
    if ((await groupOf(tx, groupId, by)) !== by) throw new ShareError('not_owner', 403);
    if (to === by) throw new ShareError('self', 400);
    if (!(await isMember(tx, groupId, to))) throw new ShareError('not_member', 409);
    await tx`update groups set owner_id = ${to} where id = ${groupId}`;
    // Invitations by email were noted on the old owner's devices, who can't send them any more.
    await tx`delete from pending_shares where group_id = ${groupId}`;
    return peopleOfGroup(tx, groupId);
  });
}

/**
 * The owner ends the group: what was shared through it stays shared with the same people, as
 * direct shares (the `groups_end` trigger, migration 057). Returns who to notify.
 */
export async function endGroup(sql: Sql, groupId: string, by: string): Promise<string[]> {
  return sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Tx;
    if ((await groupOf(tx, groupId, by)) !== by) throw new ShareError('not_owner', 403);
    const notify = await toNotify(tx, groupId);
    await tx`delete from groups where id = ${groupId}`;
    return notify;
  });
}

/**
 * Shares a list with everyone in a group (a member of both who may invite to the list): notes
 * the link, and the group as a reason for those of its members already in the list. The app then
 * invites the others (`missing`). Returns who to notify.
 */
export async function linkSpace(
  sql: Sql,
  spaceId: string,
  groupId: string,
  by: string,
): Promise<string[]> {
  return sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Tx;
    await groupOf(tx, groupId, by);
    await tx`select 1 from spaces where id = ${spaceId} for update`;
    const space = await membership(tx, spaceId, by, ['list']);
    if (!space) throw new ShareError('not_found', 404);
    if (space.role !== 'owner' && space.role !== 'editor') throw new ShareError('not_owner', 403);
    await tx`insert into space_groups (space_id, group_id, added_by)
      values (${spaceId}, ${groupId}, ${by}) on conflict do nothing`;
    await tx`insert into space_member_groups (space_id, user_id, group_id)
      select m.space_id, m.user_id, ${groupId} from space_members m
      join group_members gm on gm.group_id = ${groupId} and gm.user_id = m.user_id
      where m.space_id = ${spaceId} and m.role <> 'owner'
      on conflict do nothing`;
    return toNotify(tx, groupId);
  });
}

/**
 * Stops sharing a list with a group (the list's owner, or an editor who shared it with the group): those
 * in it only through the group leave it (a new key). Returns who to notify.
 */
export async function unlinkSpace(
  sql: Sql,
  spaceId: string,
  groupId: string,
  by: string,
): Promise<string[]> {
  return sql.begin(async (tx_) => {
    const tx = tx_ as unknown as Tx;
    await lockGroup(tx, groupId);
    await tx`select 1 from spaces where id = ${spaceId} for update`;
    const space = await membership(tx, spaceId, by, ['list']);
    if (!space) throw new ShareError('not_found', 404);
    const [link] = await tx<{ added_by: string | null }[]>`
      select added_by from space_groups where space_id = ${spaceId} and group_id = ${groupId}`;
    if (!link) throw new ShareError('not_found', 404);
    // Whoever shared it with the group, while they may still share: not once they only watch.
    if (space.role !== 'owner' && !(space.role === 'editor' && link.added_by === by))
      throw new ShareError('not_owner', 403);
    const notify = await toNotify(tx, groupId);
    await unlink(tx, spaceId, groupId);
    return notify;
  });
}

type PersonRow = {
  id: string;
  email: Buffer | null;
  public_key: string | null;
  kem_public_key: string | null;
  agent_of: string | null;
};
const person = (r: PersonRow): UserInfo => ({
  id: r.id,
  email: openEmail(r.email),
  publicKey: r.public_key ?? '',
  kemPublicKey: r.kem_public_key,
  agentOf: r.agent_of,
});

/**
 * The groups the user is in and the group invitations waiting for them (`GET /api/groups`);
 * without user discovery the requests to join a group too (pending shares for their address).
 */
export async function listGroups(
  sql: Sql,
  userId: string,
  discovery = true,
): Promise<GroupsResponse> {
  const mine = await sql<
    { id: string; owner_id: string; sealed: string; sealed_by: string | null }[]
  >`
    select g.id, g.owner_id, gm.sealed, gm.sealed_by from group_members gm
    join groups g on g.id = gm.group_id where gm.user_id = ${userId} order by gm.created_at, g.id`;
  const ids = mine.map((g) => g.id);
  const people = ids.length
    ? await sql<(PersonRow & { group_id: string })[]>`
        select gm.group_id, u.id, u.email_enc as email, k.public_key, k.kem_public_key, u.owner_id as agent_of
        from group_members gm join users u on u.id = gm.user_id
        left join user_keys k on k.user_id = u.id
        where gm.group_id in ${sql(ids)} order by gm.created_at, u.id`
    : [];
  const sealedBy = [...new Set(mine.flatMap((g) => (g.sealed_by ? [g.sealed_by] : [])))];
  const sealers = sealedBy.length
    ? await sql<PersonRow[]>`
        select u.id, u.email_enc as email, k.public_key, k.kem_public_key, u.owner_id as agent_of
        from users u left join user_keys k on k.user_id = u.id
        where u.id in ${sql(sealedBy)}`
    : [];
  const owned = mine.filter((g) => g.owner_id === userId).map((g) => g.id);
  const invited = owned.length
    ? await sql<(PersonRow & { group_id: string; invite_id: string })[]>`
        select gi.group_id, gi.id as invite_id, u.id, u.email_enc as email, k.public_key, k.kem_public_key,
          u.owner_id as agent_of
        from group_invites gi join users u on u.id = gi.to_user
        left join user_keys k on k.user_id = u.id
        where gi.group_id in ${sql(owned)} order by gi.created_at, u.id`
    : [];
  const spaces = ids.length
    ? await sql<{ group_id: string; space_id: string; added_by: string | null }[]>`
        select sg.group_id, sg.space_id, sg.added_by from space_groups sg
        join space_members me on me.space_id = sg.space_id and me.user_id = ${userId}
        join spaces s on s.id = sg.space_id and s.deleted_at is null
        where sg.group_id in ${sql(ids)} order by sg.created_at, sg.space_id`
    : [];
  const missing = ids.length
    ? await sql<{ group_id: string; space_id: string; user_id: string }[]>`
        select sg.group_id, sg.space_id, gm.user_id from space_groups sg
        join space_members me on me.space_id = sg.space_id and me.user_id = ${userId}
        join spaces s on s.id = sg.space_id and s.deleted_at is null
        join group_members gm on gm.group_id = sg.group_id
        join user_keys k on k.user_id = gm.user_id and k.kem_public_key is not null
        where sg.group_id in ${sql(ids)}
          and not exists (select 1 from space_members m
            where m.space_id = sg.space_id and m.user_id = gm.user_id)
          and not exists (select 1 from space_shares sh where sh.space_id = sg.space_id
            and sh.to_user = gm.user_id and sh.kind = 'invite')
          and not exists (select 1 from space_group_optouts o where o.space_id = sg.space_id
            and o.user_id = gm.user_id and o.group_id = sg.group_id)
        order by gm.user_id`
    : [];
  const pending = new Map<string, PendingInvite[]>();
  for (const id of owned) pending.set(id, await pendingOfGroup(sql, id, userId, discovery));
  const sealer = new Map(sealers.map((r) => [r.id, person(r)]));
  const groups: GroupInfo[] = mine.map((g) => ({
    id: g.id,
    owner: g.owner_id,
    sealed: g.sealed,
    sealedBy: (g.sealed_by && sealer.get(g.sealed_by)) || null,
    members: people.filter((p) => p.group_id === g.id).map(person),
    invited: invited
      .filter((p) => p.group_id === g.id)
      .map((p) => ({ ...person(p), inviteId: p.invite_id })),
    spaces: spaces
      .filter((s) => s.group_id === g.id)
      .map((s) => ({
        id: s.space_id,
        addedBy: s.added_by,
        missing: missing
          .filter((m) => m.group_id === g.id && m.space_id === s.space_id)
          .map((m) => m.user_id),
      })),
    ...(pending.get(g.id)?.length ? { pending: pending.get(g.id) } : {}),
  }));
  return {
    groups,
    invites: await invitesTo(sql, userId),
    ...(discovery ? {} : { requests: await groupRequests(sql, userId) }),
  };
}

/** The group invitations waiting for the user, with the list invitations they carry. */
async function invitesTo(sql: Sql, userId: string): Promise<GroupInvite[]> {
  const rows = await sql<(PersonRow & { invite_id: string; group_id: string; sealed: string })[]>`
    select gi.id as invite_id, gi.group_id, gi.sealed, u.id, u.email_enc as email, k.public_key, k.kem_public_key,
      u.owner_id as agent_of
    from group_invites gi join users u on u.id = gi.from_user
    join user_keys k on k.user_id = u.id
    where gi.to_user = ${userId} order by gi.created_at, gi.id`;
  if (!rows.length) return [];
  const shares = await sql<
    { id: string; space_id: string; sealed: string; group_invite_id: string }[]
  >`
    select sh.id, sh.space_id, sh.sealed, sh.group_invite_id from space_shares sh
    join spaces s on s.id = sh.space_id and s.deleted_at is null
    where sh.to_user = ${userId} and sh.group_invite_id in ${sql(rows.map((r) => r.invite_id))}
    order by sh.created_at, sh.id`;
  return rows.map((r) => {
    const from = person(r);
    return {
      id: r.invite_id,
      groupId: r.group_id,
      from,
      sealed: r.sealed,
      shares: shares
        .filter((sh) => sh.group_invite_id === r.invite_id)
        .map((sh): IncomingShare => ({
          id: sh.id,
          spaceId: sh.space_id,
          kind: 'invite',
          sealed: sh.sealed,
          from,
        })),
    };
  });
}

/**
 * Part of `sharesTag` (sync.ts): changes whenever `GET /api/groups` would answer differently, so
 * apps fetch it only then. '' for someone in no group and invited to none.
 */
export async function groupsTag(sql: Sql, userId: string, discovery = true): Promise<string> {
  // One query of what the answer is made of (not the answer itself: pulls are frequent).
  const [row] = await sql<{ tag: string | null }[]>`
    with g as (select group_id from group_members where user_id = ${userId}),
      s as (select space_id from space_groups where group_id in (select group_id from g)),
      r as (select ${discovery ? sql`null::text` : groupRequestsTag(sql, userId)} as requests)
    select case when not exists (select 1 from g)
        and not exists (select 1 from group_invites where to_user = ${userId})
        and (select requests from r) is null then null
      else left(md5(concat_ws('|',
        (select requests from r),
        -- The owner's invitations by email, and whether each invitee is ready for theirs
        (select string_agg(concat_ws(' ', p.id, p.accepted_by, p.expires_at > now(),
            exists (select 1 from users u join user_keys k on k.user_id = u.id
              where k.kem_public_key is not null and u.email_hmac = p.email_hmac and u.email_verified and u.owner_id is null
                and (${discovery} or u.id = p.accepted_by))), ',' order by p.id)
          from pending_shares p join groups o on o.id = p.group_id and o.owner_id = ${userId}),
        (select string_agg(concat_ws(' ', id, owner_id), ',' order by id)
          from groups where id in (select group_id from g)),
        (select string_agg(concat_ws(' ', group_id, user_id, md5(sealed), sealed_by), ','
            order by group_id, user_id)
          from group_members where group_id in (select group_id from g)),
        (select string_agg(id::text, ',' order by id) from group_invites
          where group_id in (select group_id from g) or to_user = ${userId}),
        (select string_agg(concat_ws(' ', space_id, group_id, added_by), ',' order by space_id, group_id)
          from space_groups where group_id in (select group_id from g)),
        (select string_agg(concat_ws(' ', space_id, user_id), ',' order by space_id, user_id)
          from space_members where space_id in (select space_id from s)),
        (select string_agg(id::text, ',' order by id) from space_shares
          where kind = 'invite' and space_id in (select space_id from s)),
        (select string_agg(concat_ws(' ', space_id, user_id, group_id), ','
            order by space_id, user_id, group_id)
          from space_group_optouts where group_id in (select group_id from g)),
        (select string_agg(id::text, ',' order by id) from spaces
          where deleted_at is not null and id in (select space_id from s))
      )), 12) end as tag`;
  return row?.tag ?? '';
}
