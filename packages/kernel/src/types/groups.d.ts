import { MAX_GROUP_NAME } from '../data/groups';
export { MAX_GROUP_NAME };
import { type Sharer } from './nesting';
import type { MemberRole, PendingInviteResult, UserInfo } from './protocol';
import type { GroupInfo, GroupInvite, GroupRequest, GroupsResponse } from './protocol-groups';
import { type ShareRequestApi } from './share-requests';
import type { List } from './view';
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
  rename(
    groupId: string,
    names: {
      user: string;
      sealed: string;
    }[],
  ): Promise<void>;
  invite(
    groupId: string,
    req: {
      to: string;
      sealed: string;
      shares: {
        spaceId: string;
        sealed: string;
      }[];
    },
  ): Promise<void>;
  /** Withdraws (the owner) or declines (the invitee) a group invitation. */
  dropInvite(inviteId: string): Promise<void>;
  /** False: the invitation is gone. */
  acceptInvite(inviteId: string): Promise<boolean>;
  /** Takes someone out (the owner) or leaves (themselves); withdraws an open invitation too. */
  remove(groupId: string, userId: string): Promise<void>;
  makeOwner(groupId: string, userId: string): Promise<void>;
  end(groupId: string): Promise<void>;
  /**
   * Shares a list with everyone in the group (notes the link), to do there what `role` says. The
   * role the link has on the server: nothing from one that doesn't know roles (TZUZD20X).
   */
  link(spaceId: string, groupId: string, role?: MemberRole): Promise<MemberRole | null | void>;
  /** Stops sharing a list with the group (its owner). */
  unlink(spaceId: string, groupId: string): Promise<void>;
  /** The list's owner says what the group's people may do in it. */
  setRole(spaceId: string, groupId: string, role: MemberRole): Promise<void>;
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
export declare function sealGroupName(
  s: Pick<Sharer, 'engine'>,
  to: Pick<UserInfo, 'publicKey' | 'kemPublicKey'>,
  groupId: string,
  name: string,
): Promise<string>;
/**
 * A group's name as sealed for this user by `from`; null if it doesn't open with their key or
 * names another group (the server could swap two groups' copies).
 */
export declare function openGroupName(
  s: Pick<Sharer, 'engine'>,
  sealed: string,
  from: Pick<UserInfo, 'publicKey'>,
  groupId: string,
): Promise<string | null>;
/** The groups and invitations from `GET /api/groups`, with their names opened. */
export declare function readGroups(
  s: Pick<Sharer, 'engine'>,
  res: GroupsResponse,
): Promise<{
  groups: Group[];
  invitations: GroupInvitation[];
  requests: GroupRequest[];
}>;
/** Makes a group this user owns; returns its ID. */
export declare function createGroup(s: Sharer, api: GroupsApi, name: string): Promise<string>;
/** The owner renames the group: the name sealed again for each member. */
export declare function renameGroup(
  s: Sharer,
  api: GroupsApi,
  group: Group,
  name: string,
): Promise<void>;
/**
 * The owner invites someone to the group (the caller has checked their key: trustContact), with
 * invitations to everything shared with the group that this user may invite to, sealed now and
 * accepted with the group (one Accept).
 */
export declare function inviteToGroup(
  s: Sharer,
  api: GroupsApi,
  lists: NestedList[],
  group: Group,
  user: UserInfo,
): Promise<void>;
/**
 * Accepts a group invitation: takes the keys of every list it carries (as joining each would),
 * then joins the group and all of them at once. Lists whose invitation can't be used are left
 * out (the server makes the user a member of them anyway; without a key they stay unread), as are
 * lists sent by anyone but the inviter. Throws, with nothing taken or joined, when the inviter's
 * key isn't the one this user knows (`peekKey`: 'changed'), unless `trusted` is the security code
 * (`fingerprint`) of these keys: what the user was shown with the warning.
 */
export declare function acceptGroupInvitation(
  s: Pick<Sharer, 'engine'>,
  api: GroupsApi,
  invitation: GroupInvite,
  verified: boolean,
  trusted?: string,
): Promise<boolean>;
/**
 * Shares a list (or an area, with the lists inside it) with everyone in a group: notes it, then
 * invites the group's people not in it yet. `role` `viewer`: they only look at it; throws
 * `look_only_unsupported` when the server can't note that.
 */
export declare function shareWithGroup(
  s: Sharer,
  api: GroupsApi,
  lists: NestedList[],
  list: NestedList,
  group: Group,
  role?: MemberRole,
): Promise<number>;
/**
 * The owner of a list says whether a group it's shared with may change it or only look at it, also
 * in their lists inside it that are shared with the group (TZUZD20X).
 */
export declare function setGroupRole(
  s: Sharer,
  api: GroupsApi,
  lists: NestedList[],
  listId: string,
  group: Group,
  role: MemberRole,
): Promise<void>;
/**
 * Keeps what's shared with groups in step with their people (after a sync that changed groups):
 * someone in a group and not yet in a list shared with it (`missing`: not invited, never left
 * it) is invited by the list's owner, by whoever shared it with the group, and by the group's
 * owner. Returns how many invitations went out.
 */
export declare function keepGroupsInStep(
  s: Sharer,
  api: GroupsApi,
  lists: NestedList[],
  groups: Group[],
): Promise<number>;
/**
 * Leaves a group. `handOver`: lists this user owns that are shared with it, handed to the group's
 * owner first (Make owner), so the group keeps them; the others stop being shared with it. A
 * hand-over that fails (offline, the owner not in it any more) doesn't stop the leaving: returns
 * the lists that stayed this user's.
 */
export declare function leaveGroup(
  s: Sharer,
  api: GroupsApi,
  lists: NestedList[],
  group: Group,
  handOver: string[],
): Promise<string[]>;
/**
 * The lists and areas this user owns that are shared with the group and can go to its owner
 * (the leave dialog): the group's owner is in them.
 */
export declare function ownedInGroup(s: Sharer, group: Group): Promise<string[]>;
/**
 * The owner invites an address by email (an account the app couldn't find, or any address on a
 * server without user discovery): noted first, so only this user's devices send that address's
 * account the group invitation once it's ready (`completePendingGroupInvites`), then a pending
 * share for the group. Null: the server can't invite by email (open sign-up without SMTP).
 */
export declare function invitePendingToGroup(
  s: Pick<Sharer, 'engine'>,
  api: GroupsApi,
  group: Pick<Group, 'id'>,
  email: string,
  locale?: 'en' | 'de',
): Promise<PendingInviteResult | null>;
/** The owner withdraws an invitation by email. */
export declare function withdrawPendingFromGroup(
  s: Pick<Sharer, 'engine'>,
  api: GroupsApi,
  group: Pick<Group, 'id'>,
  pending: {
    id: string;
    email: string;
  },
): Promise<void>;
/**
 * Sends the group invitations this user's invitations by email waited for: someone they invited
 * has a confirmed email and a key now (`GroupInfo.pending[].user`). As for lists (nesting.ts
 * `completePendingInvites`): only addresses this user's devices invited, to the account with that
 * address, its key trusted on first use (a changed one is left for the user to look at). Returns
 * how many went out.
 */
export declare function completePendingGroupInvites(
  s: Sharer,
  api: GroupsApi,
  lists: NestedList[],
  groups: Group[],
  now?: number,
): Promise<number>;
/**
 * Accepts a request to join a group (servers without user discovery): as a share request, the
 * inviter's key noted and the group invitation that follows expected, so it joins without a
 * second question (`expectedGroupInvitation`). A changed key only with `trusted`, as there.
 */
export declare function acceptGroupRequest(
  api: ShareRequestApi,
  s: Pick<Sharer, 'engine'>,
  request: GroupRequest,
  now?: number,
  trusted?: string,
): Promise<boolean>;
/**
 * Whether the user said yes to this group invitation already (a request they accepted): from that
 * person, for that group, sealed by the key the request showed, lately. Only one whose name opens
 * with that key (it is theirs) and whose list invitations are all theirs, from that key: the
 * server could otherwise bundle a list of its own into it, taken without a question.
 */
export declare function expectedGroupInvitation(
  s: Pick<Sharer, 'engine'>,
  invitation: Pick<GroupInvitation, 'id' | 'groupId' | 'from' | 'sealed' | 'name' | 'shares'>,
  now?: number,
): Promise<boolean>;
/** Joins a group invitation the user said yes to already (a request); the note is used up. */
export declare function joinExpectedGroup(
  s: Pick<Sharer, 'engine'>,
  api: GroupsApi,
  invitation: GroupInvitation,
): Promise<boolean>;
