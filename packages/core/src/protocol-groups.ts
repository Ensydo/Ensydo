import * as v from 'valibot';
import {
  MAX_SHARE_SEALED,
  UuidSchema,
  type IncomingShare,
  type PendingInvite,
  type ShareRequest,
  type UserInfo,
} from './protocol';

/**
 * The groups API's shapes (gpdH6hma; crates/ensydo-server/src/routes/sharing/groups.rs): apart from
 * protocol.ts, so the app's start doesn't carry their schemas while groups are behind their flag.
 */

/** Longest sealed group name (base64; `{ groupId, name }` sealed for one member). */
export const MAX_GROUP_SEALED = 2048;
/** Most people in a group (members and open invitations). */
export const MAX_GROUP_PEOPLE = 50;
/** Most groups one person owns. */
export const MAX_GROUPS_OWNED = 20;

const GroupSealedSchema = v.pipe(v.string(), v.maxLength(MAX_GROUP_SEALED), v.base64());
const ShareSealedSchema = v.pipe(v.string(), v.maxLength(MAX_SHARE_SEALED), v.base64());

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
  invited: (UserInfo & { inviteId: string })[];
  /**
   * The areas and lists shared with the group that this user is in, and in each the group's
   * people still to invite there (not in it, not invited, never left it): for the list's owner and
   * the group's owner to invite (core groups.ts `keepGroupsInStep`).
   */
  spaces: { id: string; addedBy: string | null; missing: string[] }[];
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

/**
 * POST /api/groups: a new group (its ID made by the app, as the sealed name names it), its name
 * sealed for its owner.
 */
export const NewGroupSchema = v.object({ id: UuidSchema, sealed: GroupSealedSchema });

/** PUT /api/groups/:id/names: the owner renames the group, sealing the name for each member. */
export const GroupNamesSchema = v.object({
  names: v.pipe(
    v.array(v.object({ user: UuidSchema, sealed: GroupSealedSchema })),
    v.maxLength(MAX_GROUP_PEOPLE),
  ),
});

/**
 * POST /api/groups/:id/invites: the owner invites someone, with the invitations to everything
 * already shared with the group that the owner can invite to (bundled: one Accept).
 */
export const GroupInviteSchema = v.object({
  to: UuidSchema,
  sealed: GroupSealedSchema,
  shares: v.pipe(
    v.array(v.object({ spaceId: UuidSchema, sealed: ShareSealedSchema })),
    v.maxLength(200),
  ),
});

/** POST /api/groups/:id/owner: hands the group to another member. */
export const GroupOwnerSchema = v.object({ to: UuidSchema });

/** POST /api/spaces/:id/groups: shares an area or list with everyone in a group. */
export const SpaceGroupSchema = v.object({ group: UuidSchema });
