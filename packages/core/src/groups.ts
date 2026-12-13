import * as v from 'valibot';
import { takeInvitation } from './account';
import { openFromUser, sealForUser } from './keys';
import { vouchForSelf } from './members';
import {
  invitedDone,
  invitedHere,
  inviteToList,
  makeOwner,
  noteInvited,
  type Sharer,
  type SharingApi,
} from './nesting';
import type { IncomingShare, PendingInviteResult, UserInfo } from './protocol';
import type { GroupInfo, GroupInvite, GroupRequest, GroupsResponse } from './protocol-groups';
import {
  acceptShareRequest,
  expectedDone,
  expectedInvite,
  type ShareRequestApi,
} from './share-requests';
import { canSeal, checkKey, trustContact } from './sharing';
import { randomUuid } from './uuid';
import type { List } from './view';
import { currentTime } from './host';

/**
 * Groups (gpdH6hma; docs/architecture/sharing.md, "Groups"): a named set of people with one
 * owner, to share areas and lists with. No group key: sharing with a group invites each of its
 * people as usual, sealing the list's keys for each, and the group's people keep it in step (a
 * new member is invited to what's shared with the group by the group owner's device, with the
 * group invitation; something shared later by the sharer's device). The server keeps the group,
 * its members and what's shared with it; the name it never sees: each member's copy is sealed
 * for them (crypto_box) by the owner.
 */

/** The server calls the group flows make; `packages/client` implements it on the typed client. */
export interface GroupsApi {
  list(): Promise<GroupsResponse>;
  create(id: string, sealed: string): Promise<void>;
  rename(groupId: string, names: { user: string; sealed: string }[]): Promise<void>;
  invite(
    groupId: string,
    req: { to: string; sealed: string; shares: { spaceId: string; sealed: string }[] },
  ): Promise<void>;
  /** Withdraws (the owner) or declines (the invitee) a group invitation. */
  dropInvite(inviteId: string): Promise<void>;
  /** False: the invitation is gone. */
  acceptInvite(inviteId: string): Promise<boolean>;
  /** Takes someone out (the owner) or leaves (themselves); withdraws an open invitation too. */
  remove(groupId: string, userId: string): Promise<void>;
  makeOwner(groupId: string, userId: string): Promise<void>;
  end(groupId: string): Promise<void>;
  /** Shares a list with everyone in the group (notes the link). */
  link(spaceId: string, groupId: string): Promise<void>;
  /** Stops sharing a list with the group (its owner). */
  unlink(spaceId: string, groupId: string): Promise<void>;
  /**
   * The owner invites an address without an account (or a confirmed email and a key) yet: a
   * pending share for the group. How it went out, as for a list's.
   */
  invitePending(
    groupId: string,
    email: string,
    locale?: 'en' | 'de',
  ): Promise<PendingInviteResult | null>;
  withdrawPending(groupId: string, pendingId: string): Promise<void>;
}

/** Longest group name. */
export const MAX_GROUP_NAME = 100;

/** What a member's sealed copy of the group's name holds: bound to the group's ID. */
const GroupNoteSchema = v.object({
  groupId: v.string(),
  name: v.pipe(v.string(), v.maxLength(MAX_GROUP_NAME)),
});

/** A group as the app shows it: its name opened (null: it can't be read). */
export interface Group extends Omit<GroupInfo, 'sealed' | 'sealedBy'> {
  name: string | null;
}

/** A group invitation as the app shows it. */
export interface GroupInvitation extends GroupInvite {
  name: string | null;
}

/**
 * Requests to join someone's group (servers without user discovery): the group's name isn't
 * known before the invitation (only its members' copies hold it).
 */
export type { GroupRequest };

type NestedList = Pick<List, 'id' | 'name' | 'parent' | 'sharedParent'>;

/** The group's name sealed for one person (the owner's, or the inviter's for an invitee). */
export async function sealGroupName(
  s: Pick<Sharer, 'engine'>,
  to: Pick<UserInfo, 'publicKey' | 'kemPublicKey'>,
  groupId: string,
  name: string,
): Promise<string> {
  const { secretKey } = await s.engine.identity();
  return sealForUser({ groupId, name: name.slice(0, MAX_GROUP_NAME) }, to, secretKey);
}

/**
 * A group's name as sealed for this user by `from`; null if it doesn't open with their key or
 * names another group (the server could swap two groups' copies).
 */
export async function openGroupName(
  s: Pick<Sharer, 'engine'>,
  sealed: string,
  from: Pick<UserInfo, 'publicKey'>,
  groupId: string,
): Promise<string | null> {
  try {
    const note = v.safeParse(
      GroupNoteSchema,
      await openFromUser(sealed, from.publicKey, await s.engine.shareIdentity()),
    );
    return note.success && note.output.groupId === groupId ? note.output.name : null;
  } catch {
    return null;
  }
}

/** The groups and invitations from `GET /api/groups`, with their names opened. */
export async function readGroups(
  s: Pick<Sharer, 'engine'>,
  res: GroupsResponse,
): Promise<{ groups: Group[]; invitations: GroupInvitation[]; requests: GroupRequest[] }> {
  const groups: Group[] = [];
  for (const { sealed, sealedBy, ...g } of res.groups)
    groups.push({ ...g, name: sealedBy ? await openGroupName(s, sealed, sealedBy, g.id) : null });
  const invitations: GroupInvitation[] = [];
  for (const i of res.invites)
    invitations.push({ ...i, name: await openGroupName(s, i.sealed, i.from, i.groupId) });
  return { groups, invitations, requests: res.requests ?? [] };
}

/** Makes a group this user owns; returns its ID. */
export async function createGroup(s: Sharer, api: GroupsApi, name: string): Promise<string> {
  const id = randomUuid();
  const { publicKey } = await s.engine.identity();
  const { kemPublicKey } = await s.engine.kemIdentity();
  await api.create(id, await sealGroupName(s, { publicKey, kemPublicKey }, id, name));
  return id;
}

/** The owner renames the group: the name sealed again for each member. */
export async function renameGroup(s: Sharer, api: GroupsApi, group: Group, name: string) {
  const names = [];
  for (const m of group.members)
    if (canSeal(m)) names.push({ user: m.id, sealed: await sealGroupName(s, m, group.id, name) });
  await api.rename(group.id, names);
}

/**
 * A Sharer whose list invitations go out for a group: each list they're for is shared with the
 * group first (lists inside a shared area too, which the invitations reach as for any area), and
 * `send` sends each (or keeps it for a group invitation).
 */
function forGroup(
  s: Sharer,
  api: GroupsApi,
  group: Pick<GroupInfo, 'id'>,
  linked: Set<string>,
  send: (spaceId: string, sealed: string, to: string) => Promise<void>,
): Sharer {
  const sharing: SharingApi = {
    ...s.api,
    async shareKey(spaceId, req) {
      if (req.kind !== 'invite') return s.api.shareKey(spaceId, req);
      if (!linked.has(spaceId)) {
        await api.link(spaceId, group.id);
        linked.add(spaceId);
      }
      await send(spaceId, req.sealed, req.to);
    },
  };
  return { ...s, api: sharing };
}

/**
 * Whether this user's devices take `user`'s key: the one they know, or (`firstUse`: the user
 * asked for it, sharing with the group by hand) a first one, trust on first use, noted as a
 * contact. A changed key isn't taken: they're left out until the user looks (the share sheet
 * warns as for anyone). Invitations that go out by themselves (keeping lists in step) only go to
 * keys this user's devices know: someone the server alone says is in the group gets nothing.
 */
async function takesKey(s: Sharer, user: UserInfo, firstUse: boolean): Promise<boolean> {
  // Both keys (share box v2): someone without a post-quantum key yet is left out until they have one.
  if (!canSeal(user)) return false;
  const known = await checkKey(s.engine, user);
  if (known.status === 'known') return true;
  if (known.status === 'changed' || !firstUse) return false;
  await trustContact(s.engine, user, false);
  return true;
}

/**
 * This user's role in each list, by ID, as the last pull said; a list it doesn't name is one this
 * user made and hasn't pushed yet (theirs, as nesting.ts takes it).
 */
async function rolesOf(s: Pick<Sharer, 'engine'>) {
  const roles = new Map((await s.engine.spaces()).map((sp) => [sp.id, sp.role]));
  return (id: string) => roles.get(id) ?? 'owner';
}

const mayInvite = (role: string) => role === 'owner' || role === 'editor';

/**
 * The owner invites someone to the group (the caller has checked their key: trustContact), with
 * invitations to everything shared with the group that this user may invite to, sealed now and
 * accepted with the group (one Accept).
 */
export async function inviteToGroup(
  s: Sharer,
  api: GroupsApi,
  lists: NestedList[],
  group: Group,
  user: UserInfo,
) {
  const shares: { spaceId: string; sealed: string }[] = [];
  const linked = new Set(group.spaces.map((sp) => sp.id));
  const bundle = forGroup(s, api, group, linked, async (spaceId, sealed) => {
    shares.push({ spaceId, sealed });
  });
  const role = await rolesOf(s);
  for (const sp of group.spaces) {
    const list = lists.find((l) => l.id === sp.id);
    if (!list || !mayInvite(role(sp.id)) || shares.some((sh) => sh.spaceId === sp.id)) continue;
    await inviteToList(bundle, lists, list, user);
  }
  await api.invite(group.id, {
    to: user.id,
    sealed: await sealGroupName(s, user, group.id, group.name ?? ''),
    shares,
  });
}

/**
 * Accepts a group invitation: takes the keys of every list it carries (as joining each would),
 * then joins the group and all of them at once. Lists whose invitation can't be used are left
 * out (the server makes the user a member of them anyway; without a key they stay unread).
 */
export async function acceptGroupInvitation(
  s: Pick<Sharer, 'engine'>,
  api: GroupsApi,
  invitation: Pick<GroupInvite, 'id'> & { shares: IncomingShare[] },
  verified: boolean,
): Promise<boolean> {
  const taken: string[] = [];
  for (const share of invitation.shares) {
    try {
      taken.push((await takeInvitation(s.engine, share, verified)).spaceId);
    } catch {
      // A bad or replayed invitation, or a list this user is in already: nothing to take.
    }
  }
  // The lists' records must be here before the server counts us as a member.
  await s.engine.sync();
  if (!(await api.acceptInvite(invitation.id))) return false;
  for (const id of taken) await vouchForSelf(s.engine, id);
  return true;
}

/**
 * Shares a list (or an area, with the lists inside it) with everyone in a group: notes it, then
 * invites the group's people not in it yet.
 */
export async function shareWithGroup(
  s: Sharer,
  api: GroupsApi,
  lists: NestedList[],
  list: NestedList,
  group: Group,
): Promise<number> {
  // The list must be on the server before it can be shared.
  await s.engine.sync();
  await api.link(list.id, group.id);
  return inviteMissing(
    s,
    api,
    lists,
    list,
    group,
    group.members.map((m) => m.id),
    true,
  );
}

/** Invites the given people of a group to a list shared with it, as the group's. */
async function inviteMissing(
  s: Sharer,
  api: GroupsApi,
  lists: NestedList[],
  list: NestedList,
  group: Group,
  people: string[],
  firstUse: boolean,
): Promise<number> {
  const linked = new Set([list.id, ...group.spaces.map((sp) => sp.id)]);
  const tagged = forGroup(s, api, group, linked, (spaceId, sealed, to) =>
    s.api.shareKey(spaceId, { to, kind: 'invite', sealed, group: group.id }),
  );
  let invited = 0;
  for (const id of people) {
    const person = group.members.find((m) => m.id === id);
    if (!person || person.id === s.me || person.agentOf) continue;
    if (!(await takesKey(s, person, firstUse))) continue;
    try {
      await inviteToList(tagged, lists, list, person);
      invited++;
    } catch {
      // In it meanwhile, or no connection: the next round sees what's still missing.
    }
  }
  return invited;
}

/**
 * Keeps what's shared with groups in step with their people (after a sync that changed groups):
 * someone in a group and not yet in a list shared with it (`missing`: not invited, never left
 * it) is invited by the list's owner, by whoever shared it with the group, and by the group's
 * owner. Returns how many invitations went out.
 */
export async function keepGroupsInStep(
  s: Sharer,
  api: GroupsApi,
  lists: NestedList[],
  groups: Group[],
): Promise<number> {
  const roleOf = await rolesOf(s);
  let invited = 0;
  for (const group of groups)
    for (const sp of group.spaces) {
      if (!sp.missing.length) continue;
      const role = roleOf(sp.id);
      if (!mayInvite(role)) continue;
      if (role !== 'owner' && sp.addedBy !== s.me && group.owner !== s.me) continue;
      const list = lists.find((l) => l.id === sp.id);
      if (!list) continue;
      invited += await inviteMissing(s, api, lists, list, group, sp.missing, false);
    }
  return invited;
}

/**
 * Leaves a group. `handOver`: lists this user owns that are shared with it, handed to the group's
 * owner first (Make owner), so the group keeps them; the others stop being shared with it. A
 * hand-over that fails (offline, the owner not in it any more) doesn't stop the leaving: returns
 * the lists that stayed this user's.
 */
export async function leaveGroup(
  s: Sharer,
  api: GroupsApi,
  lists: NestedList[],
  group: Group,
  handOver: string[],
): Promise<string[]> {
  const kept = [];
  for (const id of handOver) {
    try {
      await makeOwner(s, lists, { id }, group.owner);
    } catch {
      kept.push(id);
    }
  }
  await api.remove(group.id, s.me);
  return kept;
}

/**
 * The lists and areas this user owns that are shared with the group and can go to its owner
 * (the leave dialog): the group's owner is in them.
 */
export async function ownedInGroup(s: Sharer, group: Group): Promise<string[]> {
  const role = await rolesOf(s);
  const owned = [];
  for (const sp of group.spaces) {
    if (role(sp.id) !== 'owner' || group.owner === s.me) continue;
    try {
      const { members } = await s.api.members(sp.id);
      if (members.some((m) => m.id === group.owner)) owned.push(sp.id);
    } catch {
      // Offline: not offered.
    }
  }
  return owned;
}

/**
 * The owner invites an address by email (an account the app couldn't find, or any address on a
 * server without user discovery): noted first, so only this user's devices send that address's
 * account the group invitation once it's ready (`completePendingGroupInvites`), then a pending
 * share for the group. Null: the server can't invite by email (open sign-up without SMTP).
 */
export async function invitePendingToGroup(
  s: Pick<Sharer, 'engine'>,
  api: GroupsApi,
  group: Pick<Group, 'id'>,
  email: string,
  locale?: 'en' | 'de',
): Promise<PendingInviteResult | null> {
  await noteInvited(s.engine, group.id, email);
  await s.engine.sync();
  return api.invitePending(group.id, email.trim().toLowerCase(), locale);
}

/** The owner withdraws an invitation by email. */
export async function withdrawPendingFromGroup(
  s: Pick<Sharer, 'engine'>,
  api: GroupsApi,
  group: Pick<Group, 'id'>,
  pending: { id: string; email: string },
) {
  await api.withdrawPending(group.id, pending.id);
  await invitedDone(s.engine, group.id, pending.email);
}

/**
 * Sends the group invitations this user's invitations by email waited for: someone they invited
 * has a confirmed email and a key now (`GroupInfo.pending[].user`). As for lists (nesting.ts
 * `completePendingInvites`): only addresses this user's devices invited, to the account with that
 * address, its key trusted on first use (a changed one is left for the user to look at). Returns
 * how many went out.
 */
export async function completePendingGroupInvites(
  s: Sharer,
  api: GroupsApi,
  lists: NestedList[],
  groups: Group[],
  now = currentTime(),
): Promise<number> {
  let done = 0;
  for (const group of groups) {
    if (group.owner !== s.me) continue;
    for (const p of group.pending ?? []) {
      if (p.invitedBy !== s.me || !p.user) continue;
      const address = p.email.trim().toLowerCase();
      if (p.user.email?.trim().toLowerCase() !== address) continue;
      try {
        if (!(await invitedHere(s.engine, group.id, address, now))) continue;
        if (!(await takesKey(s, p.user, true))) continue;
        await inviteToGroup(s, api, lists, group, p.user);
        await invitedDone(s.engine, group.id, address);
        done++;
      } catch {
        // Next time.
      }
    }
  }
  return done;
}

/**
 * Accepts a request to join a group (servers without user discovery): as a share request, the
 * inviter's key noted and the group invitation that follows expected, so it joins without a
 * second question (`expectedGroupInvitation`).
 */
export function acceptGroupRequest(
  api: ShareRequestApi,
  s: Pick<Sharer, 'engine'>,
  request: GroupRequest,
  now = currentTime(),
): Promise<boolean> {
  const { groupId, ...rest } = request;
  return acceptShareRequest(api, s.engine, { ...rest, spaceId: groupId }, now);
}

/**
 * Whether the user said yes to this group invitation already (a request they accepted): from that
 * person, for that group, sealed by the key the request showed, lately. Only one whose name opens
 * with that key (it is theirs) and whose list invitations are all theirs, from that key: the
 * server could otherwise bundle a list of its own into it, taken without a question.
 */
export async function expectedGroupInvitation(
  s: Pick<Sharer, 'engine'>,
  invitation: Pick<GroupInvitation, 'id' | 'groupId' | 'from' | 'sealed' | 'name' | 'shares'>,
  now = currentTime(),
): Promise<boolean> {
  if (invitation.name === null) return false;
  const { from } = invitation;
  if (
    invitation.shares.some((sh) => sh.from.id !== from.id || sh.from.publicKey !== from.publicKey)
  )
    return false;
  return expectedInvite(
    s.engine,
    {
      id: invitation.id,
      spaceId: invitation.groupId,
      kind: 'invite',
      sealed: invitation.sealed,
      from: invitation.from,
    },
    now,
  );
}

/** Joins a group invitation the user said yes to already (a request); the note is used up. */
export async function joinExpectedGroup(
  s: Pick<Sharer, 'engine'>,
  api: GroupsApi,
  invitation: GroupInvitation,
): Promise<boolean> {
  const ok = await acceptGroupInvitation(s, api, invitation, false);
  await expectedDone(s.engine, invitation.groupId, invitation.from.id);
  return ok;
}
