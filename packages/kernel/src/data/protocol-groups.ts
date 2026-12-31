import * as v from 'valibot';
import { MAX_SHARE_SEALED, UuidSchema } from './protocol';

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

/**
 * POST /api/spaces/:id/groups: shares an area or list with everyone in a group. `role`: to look
 * only (TZUZD20X); the server then answers with the role it noted.
 */
export const SpaceGroupSchema = v.object({
  group: UuidSchema,
  role: v.optional(v.picklist(['editor', 'viewer'])),
});
