import {
  GroupInviteSchema,
  MAX_GROUP_SEALED,
  GroupNamesSchema,
  MAX_GROUP_PEOPLE,
  GroupOwnerSchema,
  MAX_GROUPS_OWNED,
  NewGroupSchema,
  SpaceGroupSchema,
} from '../data/protocol-groups';
export {
  GroupInviteSchema,
  MAX_GROUP_SEALED,
  GroupNamesSchema,
  MAX_GROUP_PEOPLE,
  GroupOwnerSchema,
  MAX_GROUPS_OWNED,
  NewGroupSchema,
  SpaceGroupSchema,
};
import * as v from 'valibot';
import {
  type IncomingShare,
  type PendingInvite,
  type ShareRequest,
  type UserInfo,
} from './protocol';
/**
 * (gpdH6hma; docs/architecture/sharing.md, "Groups") A group this user is in, as
 * `GET /api/groups` lists it. `sealed`: its name, sealed for this user by `sealedBy`.
 */
export interface GroupInfo {
  id: string;
  owner: string;
  sealed: string;
  /** Null once whoever sealed it deleted their account (unreadable until the owner renames) */
  sealedBy: UserInfo | null;
  members: UserInfo[];
  /** Open invitations to the group (the owner sees all, the others none) */
  invited: (UserInfo & {
    inviteId: string;
  })[];
  /**
   * The areas and lists shared with the group that this user is in, and in each the group's
   * people still to invite there (not in it, not invited, never left it): for the list's owner and
   * the group's owner to invite (core groups.ts `keepGroupsInStep`).
   */
  spaces: {
    id: string;
    addedBy: string | null;
    missing: string[];
    /** (TZUZD20X) The group's people join it to look only */
    role?: 'viewer';
  }[];
  /**
   * The owner's invitations by email to people without an account (or a confirmed email and a
   * key) yet, as pending shares are for lists: `user` once the owner's device can send the group
   * invitation (core groups.ts `completePendingGroupInvites`). Only for the owner.
   */
  pending?: PendingInvite[];
}
/**
 * A request to join a group (servers without user discovery, as share requests are for lists):
 * someone invited this user's confirmed address to their group. Accepting it lets the group
 * invitation that follows in without a second question (core `expectedGroupInvitation`).
 */
export interface GroupRequest extends Omit<ShareRequest, 'spaceId'> {
  groupId: string;
}
/** An invitation to a group, with the invitations to what's shared with it (one Accept). */
export interface GroupInvite {
  id: string;
  groupId: string;
  from: UserInfo;
  sealed: string;
  shares: IncomingShare[];
}
/** GET /api/groups */
export interface GroupsResponse {
  groups: GroupInfo[];
  invites: GroupInvite[];
  /** Only from servers without user discovery */
  requests?: GroupRequest[];
}
