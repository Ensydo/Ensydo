import type { MemberRole, PendingInvite, Sharer, UserInfo } from '@ensydo/kernel';
import * as core from '@ensydo/kernel/groups';
import type { Group, GroupInvitation, GroupRequest } from '@ensydo/kernel/groups';
import * as api from './api';
import { getLocale } from './i18n';
import { app } from './app.svelte';
import type { List, View } from './tasks';

/**
 * Groups (gpdH6hma; docs/architecture/sharing.md, "Groups"): the groups this user is in and the
 * group invitations waiting, as last fetched, and core's group flows (`groups.ts` there) on this
 * app's engine and API. Loaded only with an account (the sharing housekeeping imports it), so app
 * start doesn't carry it.
 */
class GroupsState {
  /** The groups this user is in (null: not fetched yet) */
  list = $state.raw<Group[] | null>(null);
  /** Invitations to groups, waiting for an answer */
  invitations = $state.raw<GroupInvitation[]>([]);
  /** Requests to join someone's group (servers without user discovery); accepted ones wait */
  requests = $state.raw<GroupRequest[]>([]);

  /** The groups an area or list is shared with */
  of(listId: string): Group[] {
    return (this.list ?? []).filter((g) => g.spaces.some((s) => s.id === listId));
  }

  reset() {
    this.list = null;
    this.invitations = [];
    this.requests = [];
  }
}

export const groups = new GroupsState();

const sharer = (): Sharer => ({ engine: app.engine!, api: api.sharing, me: app.me!.id });

const lists = async (view?: View): Promise<List[]> => (view ?? (await app.readView()))?.lists ?? [];

/** Fetches the groups and invitations, their names opened. */
export async function refreshGroups(): Promise<void> {
  const read = await core.readGroups(sharer(), await api.groups.list());
  groups.list = read.groups;
  groups.invitations = read.invitations;
  groups.requests = read.requests;
}

/**
 * After a sync (the sharing housekeeping): fetched again when the shares changed (the pull's
 * shares tag covers groups) or not yet, then the lists shared with groups are kept in step with
 * their people. Returns whether invitations went out.
 */
export async function syncGroups(sharesChanged: boolean): Promise<boolean> {
  if (!sharesChanged && groups.list) return false;
  // An invitation the user said yes to already (a request): joined without asking again, before
  // it shows.
  let read = await core.readGroups(sharer(), await api.groups.list());
  let joined = 0;
  for (const inv of read.invitations)
    if (await core.expectedGroupInvitation(sharer(), inv)) {
      if (await core.joinExpectedGroup(sharer(), api.groups, inv)) joined++;
    }
  if (joined) read = await core.readGroups(sharer(), await api.groups.list());
  groups.list = read.groups;
  groups.invitations = read.invitations;
  groups.requests = read.requests;
  const all = await lists();
  const sent =
    // Someone the owner invited by email can get the group invitation now.
    (await core.completePendingGroupInvites(sharer(), api.groups, all, groups.list ?? [])) +
    (await core.keepGroupsInStep(sharer(), api.groups, all, groups.list ?? []));
  if (sent) await refreshGroups();
  if (joined) app.changed();
  return sent + joined > 0;
}

/** Makes a group this user owns. */
export async function createGroup(name: string): Promise<string> {
  const id = await core.createGroup(sharer(), api.groups, name);
  await refreshGroups();
  return id;
}

export async function renameGroup(group: Group, name: string) {
  await core.renameGroup(sharer(), api.groups, group, name);
  await refreshGroups();
}

/** The owner invites someone (whose key was checked) with what's shared with the group. */
export async function inviteToGroup(group: Group, user: UserInfo, view?: View) {
  await app.syncNow();
  await core.inviteToGroup(sharer(), api.groups, await lists(view), group, user);
  await refreshGroups();
}

/**
 * Joins a group and everything shared with it (one Accept). `trusted`: the security code the user
 * was shown with the warning that the inviter's key changed; without it such a key is refused.
 */
export async function acceptGroupInvitation(invitation: GroupInvitation, trusted?: string) {
  const ok = await core.acceptGroupInvitation(sharer(), api.groups, invitation, false, trusted);
  groups.invitations = groups.invitations.filter((i) => i.id !== invitation.id);
  // The lists come with this sync.
  await app.syncNow();
  await refreshGroups();
  return ok;
}

export async function declineGroupInvitation(invitation: GroupInvitation) {
  await api.groups.dropInvite(invitation.id);
  groups.invitations = groups.invitations.filter((i) => i.id !== invitation.id);
}

/** The owner takes someone out (or withdraws their invitation). */
export async function removeFromGroup(group: Group, userId: string) {
  await api.groups.remove(group.id, userId);
  await app.syncNow();
  await refreshGroups();
}

/** Leaves a group, handing the lists picked to its owner first. */
export async function leaveGroup(group: Group, handOver: string[], view?: View) {
  await core.leaveGroup(sharer(), api.groups, await lists(view), group, handOver);
  await app.syncNow();
  await refreshGroups();
}

/** The lists and areas this user owns that are shared with the group (the leave dialog). */
export const ownedInGroup = (group: Group) => core.ownedInGroup(sharer(), group);

export async function makeGroupOwner(group: Group, userId: string) {
  await api.groups.makeOwner(group.id, userId);
  await refreshGroups();
}

/** The owner ends the group: what's shared through it stays shared with the same people. */
export async function endGroup(group: Group) {
  await api.groups.end(group.id);
  await app.syncNow();
  await refreshGroups();
}

/** What a group's people may do in a list shared with it (TZUZD20X) */
export const groupRole = (group: Group, listId: string): MemberRole =>
  group.spaces.find((s) => s.id === listId)?.role ?? 'editor';

/** Shares an area or list with everyone in a group, to change it or only look at it. */
export async function shareWithGroup(view: View, list: List, group: Group, role?: MemberRole) {
  try {
    await core.shareWithGroup(sharer(), api.groups, view.lists, list, group, role);
  } catch (err) {
    if ((err as Error).message !== 'look_only_unsupported') throw err;
    // Shared with the group already (from elsewhere), for changing: its role is set instead.
    await refreshGroups();
    const linked = groups.of(list.id).find((g) => g.id === group.id);
    if (!linked) throw new api.LookOnlyUnsupportedError();
    return setGroupRole(view, list, linked, 'viewer');
  }
  app.changed();
  await refreshGroups();
}

/** (TZUZD20X) The list's owner says what a group may do in it: its people's role changes too. */
export async function setGroupRole(view: View, list: List, group: Group, role: MemberRole) {
  // Their lists inside it follow, the ones put away too.
  const all = [...view.lists, ...view.archivedLists, ...view.trashedLists];
  await core.setGroupRole(sharer(), api.groups, all, list.id, group, role);
  app.changed();
  await refreshGroups();
}

/** Stops sharing a list with a group (its owner): who had it only through the group leaves it. */
export async function unshareFromGroup(list: Pick<List, 'id'>, group: Group) {
  await api.groups.unlink(list.id, group.id);
  await app.syncNow();
  await refreshGroups();
}

/** The group has its most people (members, invitations) already. */
export class GroupFullError extends Error {
  constructor() {
    super('group full');
    this.name = 'GroupFullError';
  }
}

/**
 * The owner invites an address the app couldn't find (or any on a server without user discovery)
 * by email: the group invitation goes out once its account is ready. Null: the server can't
 * invite by email (open sign-up without SMTP).
 */
export async function invitePendingToGroup(group: Group, email: string) {
  try {
    const res = await core.invitePendingToGroup(
      sharer(),
      api.groups,
      group,
      email,
      getLocale() === 'de' ? 'de' : 'en',
    );
    await refreshGroups();
    return res;
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 429) throw new api.LimitError('invite');
    if (status === 403 && (err as Error).message === 'email_unconfirmed')
      throw new api.EmailUnconfirmedError();
    if (status === 409 && (err as Error).message === 'group_full') throw new GroupFullError();
    if (status === 409) throw new api.AlreadyMemberError();
    throw err;
  }
}

/** The owner withdraws an invitation by email. */
export async function withdrawPendingFromGroup(group: Group, pending: PendingInvite) {
  await core.withdrawPendingFromGroup(sharer(), api.groups, group, pending);
  await refreshGroups();
}

/**
 * Accepts a request to join a group: its invitation joins by itself when it comes. Shown as
 * accepted at once. `trusted`: as in `acceptGroupInvitation`.
 */
export async function acceptGroupRequest(request: GroupRequest, trusted?: string) {
  const ok = await core.acceptGroupRequest(api.account, sharer(), request, undefined, trusted);
  groups.requests = ok
    ? groups.requests.map((r) => (r.id === request.id ? { ...r, accepted: true as const } : r))
    : groups.requests.filter((r) => r.id !== request.id);
}

export async function declineGroupRequest(request: GroupRequest) {
  await api.account.answerShareRequest(request.id, 'decline');
  groups.requests = groups.requests.filter((r) => r.id !== request.id);
}
