import { StillInListsError } from '../data/nesting';
export { StillInListsError };
import type { IncomingShare, MemberRole, MembersResponse, UserInfo } from './protocol';
import { type SyncEngine } from './sync/engine';
import { type List, type View } from './view';
/**
 * Sharing lists, and lists inside lists (docs/decisions.md), for every client. Where a user puts
 * a list is their own (a placement record in their personal space), except inside a shared
 * list: a shared parent shares all its content, so lists inside it are shared with its members
 * too, and the nesting (the list's own `parent` field) is the same for everyone. Removing someone
 * removes them from those lists as well, and every list they were a member of gets a new key.
 */
/** The server calls these flows make; `packages/client` implements it on the typed client. */
export interface SharingApi {
  members(spaceId: string): Promise<MembersResponse>;
  shareKey(
    spaceId: string,
    /** `group`: an invitation sent because the list is shared with that group (groups.ts) */
    req: {
      to: string;
      kind: 'invite' | 'key';
      sealed: string;
      group?: string;
      /** (6p0xZrPZ) An invitation to read only */
      role?: MemberRole;
      /** A key share's version (see `makeOwner`) */
      version?: number;
    },
  ): Promise<void>;
  /** Removes a member or withdraws an invitation. */
  removeMember(spaceId: string, userId: string): Promise<void>;
  /**
   * (6p0xZrPZ) The owner makes a member, or someone invited, an editor or a viewer. Missing: a
   * client without viewers.
   */
  setRole?(spaceId: string, userId: string, role: MemberRole): Promise<void>;
  /**
   * Whether the server would let `makeOwner` go through: rejects as it would (413: that person's
   * account has no room for the list). Missing: `makeOwner` alone says.
   */
  checkOwner?(spaceId: string, userId: string): Promise<void>;
  /**
   * Makes another member the owner; this user becomes an editor. `version`: the key version the
   * members were told with. An error with status 409 says that this user sent a newer one since.
   */
  makeOwner(spaceId: string, userId: string, version?: number): Promise<void>;
  /** Clears a list's rekey mark (`SpaceInfo.rekey`, the value seen) after a new key version. */
  rekeyed(spaceId: string, seen: string): Promise<void>;
  /** Clears a list's `SpaceInfo.oldKey` (the value seen) once nothing is left under an old key. */
  oldKeyDone(spaceId: string, seen: number): Promise<void>;
  /**
   * The shares waiting for this user (as `AccountApi`'s): before a list's owner makes a new key
   * version, the ones the owner before them sent are taken (2UISYvKQ).
   */
  getShares(): Promise<IncomingShare[]>;
  acceptShare(id: string): Promise<boolean>;
  declineShare(id: string): Promise<void>;
  /**
   * Shares a list with everyone in a group (groups.ts; notes the link): a list put into an area
   * shared with a group is shared with it too. Missing: a client without groups.
   */
  linkGroup?(spaceId: string, groupId: string): Promise<void>;
}
export interface Sharer {
  engine: SyncEngine;
  api: SharingApi;
  /** This user's ID */
  me: string;
}
type NestedList = Pick<List, 'id' | 'name' | 'parent' | 'sharedParent'>;
/** The lists inside a list, theirs, and so on (as this user sees them). */
export declare function sublistsDeep<L extends Pick<List, 'id' | 'parent'>>(
  lists: L[],
  id: string,
): L[];
/**
 * Shares the lists inside a shared list with the people given (its members, or someone just
 * invited to it), and makes their nesting shared. Lists this user owns are shared on from
 * wherever this user put them; someone else's only if they're already shared inside it and this
 * user is an editor (editors invite too: docs/decisions.md, "Editors invite").
 */
export declare function shareSublists(
  s: Sharer,
  lists: NestedList[],
  parent: Pick<List, 'id'>,
  people: UserInfo[],
  /** (6p0xZrPZ) They're invited to read only, as to the parent */
  role?: MemberRole,
): Promise<void>;
/**
 * Invites someone to a list (the caller has checked their key: trustContact), and to the lists
 * shared inside it. `role` `viewer`: to read only (6p0xZrPZ, watching a routine).
 */
export declare function inviteToList(
  s: Sharer,
  lists: NestedList[],
  list: Pick<List, 'id' | 'name'> & {
    forRoutine?: boolean;
  },
  user: UserInfo,
  role?: MemberRole,
): Promise<void>;
/**
 * (6p0xZrPZ) The owner makes someone in a list (or invited) an editor or a viewer, and in the
 * lists shared inside it that the owner owns. No new key: a viewer holds it all the same.
 */
export declare function setRole(
  s: Sharer,
  lists: NestedList[],
  list: Pick<List, 'id'>,
  userId: string,
  role: MemberRole,
): Promise<void>;
/**
 * Puts a list inside another one (or at the top, null). Inside a list with other people in it
 * (members or invited), a list this user owns is shared with them; elsewhere only this user's
 * sidebar changes.
 */
export declare function nestList(
  s: Sharer,
  lists: NestedList[],
  list: NestedList,
  parent: string | null,
): Promise<void>;
/**
 * Removes someone from a list this user owns, or withdraws their invitation (the owner, or an
 * editor who sent it), and does the same in every list shared inside it. Each list they were in
 * or invited to gets a new key, sent to the members who stay, where this user owns it (an editor
 * may take their own agent out of a list or withdraw their invitation, but new keys are the
 * owner's: the server's rekey mark tells their devices). Returns whether they were a member of
 * `list` itself.
 */
export declare function removeFromList(
  s: Sharer,
  lists: NestedList[],
  list: Pick<List, 'id'>,
  userId: string,
): Promise<boolean>;
/**
 * The lists shared inside `list` that someone just removed from it (`removeFromList`) is still in,
 * or invited to: those someone else owns, who alone can take them out.
 */
export declare function stillInLists(
  s: Sharer,
  lists: NestedList[],
  list: Pick<List, 'id'>,
  userId: string,
): Promise<{ list: string; owner: Pick<UserInfo, 'id' | 'email'> }[]>;
/**
 * A new key version for a list this user owns, sent to the members who stay (those the list
 * vouches for), as when someone is removed: after its read-only link was turned off or expired
 * (view-links.ts), so the old link reads nothing written from now on. Re-encrypting what's older
 * follows as after any rotation (reencryptLists).
 */
export declare function rotateListKey(s: Sharer, listId: string): Promise<void>;
/**
 * Hands a list this user owns to another member (a person, not an agent), and the lists shared
 * inside it that this user owns and they're in; this user stays as an editor (docs/decisions.md,
 * "Handing a list over"). No new key: the new owner already holds the newest key of each, and
 * rotates like any owner when they remove someone. The members are told first (announceOwner).
 * Returns how many lists inside it went along.
 */
export declare function makeOwner(
  s: Sharer,
  lists: NestedList[],
  list: Pick<List, 'id'>,
  userId: string,
): Promise<number>;
/**
 * New key versions for lists this user owns that someone who held the key went from: they left,
 * declined or lost an invitation, deleted their account, or were removed by an app that stopped
 * before it made the new key (`SpaceInfo.rekey` in the last pull, tasks eZ25CUm9 and YVQr8X52).
 * Like removing someone: a new key, sent to each member who stays, then the mark is cleared. A
 * list that fails (offline, keys changing elsewhere) is tried again after the next sync. Returns
 * how many.
 */
export declare function rekeyLists(s: Sharer): Promise<number>;
/**
 * Says in each shared list this user is in, but doesn't own, which version of its key they hold
 * (members.ts confirmKeys), so its owner's devices know when they may re-encrypt (reencryptLists).
 * After taking new keys. Returns how many lists it wrote in.
 */
export declare function confirmKeyVersions(s: Sharer): Promise<number>;
/**
 * Re-encrypts what's still under older key versions in the lists this user owns (YVQr8X52): after
 * a key rotation (removing someone, someone leaving or deleting their account), so nothing of the
 * list stays readable with a key a former member holds. Only once everyone in the list holds the
 * newest version (everyoneHolds): nobody loses access to a record. A step at a time
 * (SyncEngine.reencrypt), each pushed by the next sync; worked out from the records every time,
 * so a device that stops halfway, two devices doing it at once, and a device that comes back with
 * changes made under an old key all end with every record under the newest. Returns how many
 * records it marked (the caller syncs then).
 */
export declare function reencryptLists(s: Sharer): Promise<number>;
/**
 * Notes that this user invited an address to a list by email (a pending share), so their app
 * sends that address's account the list's keys once it's ready (completePendingInvites), and
 * nobody else's. Before asking the server for the pending share.
 */
export declare function noteInvited(
  engine: SyncEngine,
  listId: string,
  email: string,
  now?: number,
): Promise<void>;
/** The invitation to an address went out, or the user withdrew it: no more keys for it. */
export declare function invitedDone(
  engine: SyncEngine,
  listId: string,
  email: string,
): Promise<void>;
/**
 * Whether this user's devices invited the address to the list (or the group: groups.ts) by email,
 * lately and still open.
 */
export declare function invitedHere(
  engine: SyncEngine,
  listId: string,
  address: string,
  now: number,
): Promise<boolean>;
/**
 * Sends the invitations this user's pending shares waited for (docs/architecture.md, "Pending
 * shares"): someone they invited by email has a confirmed email and a key now
 * (`SpaceInfo.pendingReady` in the last pull). Only for addresses this user's devices invited
 * (noteInvited), to the account with that address: the server's word that this user made a
 * pending share isn't enough, or it could make one up and get a list's keys sealed to an account
 * of its own (cyy6scp7). The key is trusted on first use, like inviting them by hand; one that
 * changed since this user last saw it is left for them to look at (inviting by hand shows the
 * warning). A list that fails is tried again after the next sync. Returns how many went out.
 */
export declare function completePendingInvites(s: Sharer, now?: number): Promise<number>;
/**
 * After the identity reset (M51bVT2d; the engine's identityEpoch above 1): takes the
 * new keys of the people in this user's shared lists as soon as the server has them, rather than
 * whenever a flow first needs one (checkKey and members.ts vouched take a key noted before the
 * reset once): so a key the server swaps in later warns. A list is looked at again only when its
 * members changed (`SpaceInfo.membersTag`, which their keys are part of): when someone registers
 * their new key. Returns how many lists it asked the server about.
 */
export declare function takeNewKeys(s: Sharer): Promise<number>;
/**
 * Sends again the invitations this user sent that are sealed to keys the server no longer holds
 * (`SpaceInfo.resend` in the last pull): the identity reset (M51bVT2d) gave every
 * user a new key, and the invitee and this user have registered theirs since. Sealed to the
 * invitee's key now, if this user's devices take it: the one they knew from before the reset gives
 * way to it once (checkKey, members.ts vouched); one that changed since stays unsent (inviting by
 * hand shows the warning). Lists inside a shared list go with their parent again; an area's
 * `holds` isn't known any more, so that invitation is asked. A list that fails is tried again
 * after the next sync. Returns how many went out.
 */
export declare function resendInvites(s: Sharer): Promise<number>;
/**
 * Notes the owner (and members) of each list that has no owner record yet (ensureOwner): lists
 * from before these records, once; and the new owner of a list whose owner deleted their account
 * (followHeir). Runs before the other housekeeping after a sync; a list that fails (offline) is
 * tried again next time. Returns how many were noted.
 */
export declare function ensureOwners(s: Sharer): Promise<number>;
/** Leaves a list shared with this user, and the lists shared inside it. */
export declare function leaveList(
  s: Sharer,
  lists: NestedList[],
  list: Pick<List, 'id'>,
): Promise<void>;
/**
 * Makes an area (docs/decisions): a list record with `kind: 'area'`, which holds
 * lists and no tasks. Its own space, key and owner, like any list. `id`: a worked-out one
 * (foldedAreaId), else a new one.
 */
export declare function createArea(
  engine: SyncEngine,
  values: {
    name: string;
    order: string;
    icon?: string | null;
    color?: string | null;
  },
  id?: string,
): Promise<string>;
/**
 * Every user has an area of their own, "Personal": a real area they can
 * rename, give an icon and colour, or delete; its heading hides while it's the only place for
 * lists. Made here when the user has no area of their own that isn't shared (where their lists
 * with no area show: areaGroups), first among their lists. Its ID is worked out
 * (personalAreaId), so the user's devices doing it at once make one; once made it isn't made
 * again (deleted or archived, their lists with no area show in a built-in "Personal" group).
 * Returns the area made, or null. `view`: the local data's current view, when the caller keeps one
 * (the app does): spares reading and opening every record (the main thread's, MGrNUS0B).
 */
export declare function ensurePersonalArea(
  engine: SyncEngine,
  name: string,
  view?: View,
): Promise<{
  id: string;
  order: string;
} | null>;
type FoldList = Pick<
  List,
  'id' | 'name' | 'inbox' | 'order' | 'parent' | 'sharedParent' | 'kind' | 'icon' | 'color'
>;
/** What foldAreas does with lists nested from before areas */
export interface FoldPlan {
  /** An area to make for each top-level list that has lists inside (this user's own) */
  areas: {
    from: string;
    name: string;
    icon: string | null;
    color: string | null;
    order: string;
  }[];
  /**
   * Each list to put into an area: an area's ID, or `{ from }` for the one made from that list;
   * `name`: its new name (its path below the area, for lists that were deeper); `order`: a new
   * place among the area's lists (the former parent goes first)
   */
  moves: {
    list: string;
    area:
      | string
      | {
          from: string;
        };
    name?: string;
    order?: string;
  }[];
}
/**
 * Works out how lists nested from before areas go into areas (pure): a top-level list with
 * lists inside that this user owns becomes an area of its name, with itself as its first list
 * (its own tasks stay in it: "Home › Home"); lists further in go into that area too, named by
 * their path below it ("Garden › Beds"); lists nested in a list that's already in an area go
 * into that area. Someone else's top-level list with lists inside waits for its owner's app.
 */
export declare function foldPlan(lists: FoldList[], mine: (id: string) => boolean): FoldPlan;
/**
 * Folds lists nested from before areas into areas (foldPlan). Idempotent and cheap once done
 * (nothing to fold: no writes), so the app runs it after every sync, which also folds what an
 * older client or a restored backup nests later. Each area's ID is worked out from the list it's
 * made from (foldedAreaId), so the user's devices doing it at once make the same area, and their
 * moves are the same writes. `local`: no server (local mode). `view`: the local data's current
 * view, when the caller keeps one (the app does): with nothing to fold, nothing is read (it ran
 * after every sync and opened every record three times, MGrNUS0B). True when it changed something.
 */
export declare function foldAreas(
  s: Sharer,
  opts?: {
    local?: boolean;
    view?: View;
  },
): Promise<boolean>;
export {};
