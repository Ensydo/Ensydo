import {
  confirmKeys,
  everShared,
  heldVersion,
  listOwner,
  namedWithKey,
  notedIn,
  setListOwner,
  vouch,
  vouched,
  vouchForSelf,
  type ListOwner,
} from './members';
import { setFields } from './merge';
import type { MemberRole, MembersResponse, SpaceInfo, UserInfo } from './protocol';
import { createList, moveTree, updateList } from './repo';
import { foldedAreaId, invitedRecordId, personalAreaId } from './keys';
import { movedIds } from './repo/moved';
import { oldKeyedRecordIds, oldPersonalAreaIds } from './legacy-labels';
import { orderBetween } from './order';
import { PAYLOAD_SCHEMA, type InvitedPayload } from './schema';
import {
  checkKey,
  getContact,
  rotateSpaceKey,
  sealSpaceKey,
  setPlacement,
  trustContact,
  type ShareMessage,
  canSeal,
} from './sharing';
import { parseKeyId, type SyncEngine } from './sync/engine';
import { project, type List, type View } from './view';
import { viewLinkHandedOver, viewLinkOf } from './view-links';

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
    },
  ): Promise<void>;
  /** Removes a member or withdraws an invitation. */
  removeMember(spaceId: string, userId: string): Promise<void>;
  /**
   * (6p0xZrPZ) The owner makes a member, or someone invited, an editor or a viewer. Missing: a
   * client without viewers.
   */
  setRole?(spaceId: string, userId: string, role: MemberRole): Promise<void>;
  /** Makes another member the owner; this user becomes an editor. */
  makeOwner(spaceId: string, userId: string): Promise<void>;
  /** Clears a list's rekey mark (`SpaceInfo.rekey`, the value seen) after a new key version. */
  rekeyed(spaceId: string, seen: string): Promise<void>;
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
export function sublistsDeep<L extends Pick<List, 'id' | 'parent'>>(lists: L[], id: string): L[] {
  const kids = lists.filter((l) => l.parent === id);
  return kids.flatMap((k) => [k, ...sublistsDeep(lists, k.id)]);
}

async function spaceOf(engine: SyncEngine, id: string) {
  return (await engine.spaces()).find((s) => s.id === id);
}
const roleIn = async (engine: SyncEngine, id: string) =>
  (await spaceOf(engine, id))?.role ?? 'owner';
const owns = async (engine: SyncEngine, id: string) => (await roleIn(engine, id)) === 'owner';
const shared = async (engine: SyncEngine, id: string) =>
  ((await spaceOf(engine, id))?.members ?? 1) > 1;

/** Everyone in a list or invited to it but this user; null when the server can't be reached. */
async function peopleOf(s: Sharer, id: string): Promise<UserInfo[] | null> {
  try {
    const { members, invited } = await s.api.members(id);
    return [...members, ...invited].filter((p) => p.id !== s.me);
  } catch {
    return null;
  }
}

/**
 * Whether this user acts as a list's owner for its keys: the server says so, and so do this user's
 * own devices (members.ts), or the owner said they hand it to this user (then that's noted now).
 */
async function ownsKeys(s: Sharer, id: string): Promise<boolean> {
  if (!(await owns(s.engine, id))) return false;
  const owner = await listOwner(s.engine, id);
  if (owner?.next === s.me) await setListOwner(s.engine, id, s.me);
  return owner?.user === s.me || owner?.next === s.me;
}

/**
 * The list's owner as this user knows them, for an invitation (none if unknown). A key noted
 * before the identity reset is first checked against the one the server has now (checkKey takes
 * that once): the invitee would pin the old one.
 */
async function ownerFor(s: Sharer, id: string): Promise<ShareMessage['owner']> {
  const owner = await listOwner(s.engine, id);
  if (!owner) return undefined;
  if (owner.user === s.me) return { id: s.me, publicKey: (await s.engine.identity()).publicKey };
  let contact = await getContact(s.engine, owner.user);
  if (contact && contact.keyEpoch < (await s.engine.identityEpoch())) {
    const now = (await peopleOf(s, id))?.find((p) => p.id === owner.user);
    if (!now || (await checkKey(s.engine, now)).status !== 'known') return undefined;
    contact = await getContact(s.engine, owner.user);
  }
  return contact ? { id: owner.user, publicKey: contact.publicKey } : undefined;
}

/**
 * Invites someone to a list and notes them in it (a member record, members.ts). `group`: they're
 * invited because the list is shared with that group (they join it through the group).
 */
async function invite(
  s: Sharer,
  list: Pick<List, 'id' | 'name'> & { forRoutine?: boolean },
  user: UserInfo,
  parent?: string,
  holds?: string[],
  group?: string,
  role?: MemberRole,
) {
  const owner = await ownerFor(s, list.id);
  const sealed = await sealSpaceKey(s.engine, list.id, user, {
    name: list.name,
    parent,
    owner,
    ...(holds ? { holds } : {}),
    ...(list.forRoutine ? { routine: true } : {}),
  });
  await s.api.shareKey(list.id, {
    to: user.id,
    kind: 'invite',
    sealed,
    ...(group ? { group } : {}),
    ...(role === 'viewer' ? { role } : {}),
  });
  await vouchForSelf(s.engine, list.id);
  await vouch(s.engine, list.id, user);
}

/**
 * The groups a list inside `parent` should be shared with as the parent is (gpdH6hma), and for
 * each person in the parent only through groups, the group to invite them through (so they leave
 * it with the group, as they leave the parent). This user links the list to each group they're
 * in; one they aren't in can't be linked, and its people are invited directly. Empty without
 * groups, or offline.
 */
async function groupsOfParent(s: Sharer, list: Pick<List, 'id'>, parent: string) {
  const through = new Map<string, string>();
  if (!s.api.linkGroup) return through;
  let res: MembersResponse;
  try {
    res = await s.api.members(parent);
  } catch {
    return through;
  }
  const linked = new Set<string>();
  for (const g of res.groups ?? []) {
    try {
      await s.api.linkGroup(list.id, g);
      linked.add(g);
    } catch {
      // Not in that group (or offline): its people are invited directly.
    }
  }
  for (const m of res.members) {
    if (m.direct !== false) continue;
    const g = m.groups?.find((id) => linked.has(id));
    if (g) through.set(m.id, g);
  }
  return through;
}

/**
 * Invites people to a list inside `parent` (those not in it or invited yet), naming the parent so
 * they join it without being asked. Only people the parent itself says are in it (members.ts):
 * the server's word isn't enough. The list must be on the server already.
 */
async function shareWith(
  s: Sharer,
  list: NestedList,
  parent: string,
  people: UserInfo[],
  role?: MemberRole,
) {
  const already = new Set(((await peopleOf(s, list.id)) ?? []).map((p) => p.id));
  // Shared with the parent's groups too (gpdH6hma), even when everyone's in it already.
  const through = await groupsOfParent(s, list, parent);
  for (const p of people) {
    if (p.id === s.me || already.has(p.id) || !canSeal(p)) continue;
    if (!(await vouched(s.engine, parent, p))) continue;
    await invite(s, list, p, parent, undefined, through.get(p.id), role);
  }
}

/**
 * Shares the lists inside a shared list with the people given (its members, or someone just
 * invited to it), and makes their nesting shared. Lists this user owns are shared on from
 * wherever this user put them; someone else's only if they're already shared inside it and this
 * user is an editor (editors invite too: docs/decisions.md, "Editors invite").
 */
export async function shareSublists(
  s: Sharer,
  lists: NestedList[],
  parent: Pick<List, 'id'>,
  people: UserInfo[],
  /** (6p0xZrPZ) They're invited to read only, as to the parent */
  role?: MemberRole,
) {
  await s.engine.sync();
  for (const sub of sublistsDeep(lists, parent.id)) {
    if (!sub.parent) continue;
    const mine = await roleIn(s.engine, sub.id);
    if (mine !== 'owner' && !(mine === 'editor' && sub.sharedParent === sub.parent)) continue;
    if (sub.sharedParent !== sub.parent) await updateList(s.engine, sub.id, { parent: sub.parent });
    await shareWith(s, sub, sub.parent, people, role);
  }
}

/**
 * Invites someone to a list (the caller has checked their key: trustContact), and to the lists
 * shared inside it. `role` `viewer`: to read only (6p0xZrPZ, watching a routine).
 */
export async function inviteToList(
  s: Sharer,
  lists: NestedList[],
  list: Pick<List, 'id' | 'name'> & { forRoutine?: boolean },
  user: UserInfo,
  role?: MemberRole,
) {
  // The list must be on the server before someone can join it.
  await s.engine.sync();
  await invite(s, list, user, undefined, undefined, undefined, role);
  await shareSublists(s, lists, list, [user], role);
}

/**
 * (6p0xZrPZ) The owner makes someone in a list (or invited) an editor or a viewer, and in the
 * lists shared inside it that the owner owns. No new key: a viewer holds it all the same.
 */
export async function setRole(
  s: Sharer,
  lists: NestedList[],
  list: Pick<List, 'id'>,
  userId: string,
  role: MemberRole,
) {
  if (!s.api.setRole) throw new Error('setRole: not supported');
  await s.api.setRole(list.id, userId, role);
  for (const sub of sublistsDeep(lists, list.id)) {
    if (sub.sharedParent !== sub.parent || (await roleIn(s.engine, sub.id)) !== 'owner') continue;
    const people = await peopleOf(s, sub.id);
    if (people?.some((p) => p.id === userId)) await s.api.setRole(sub.id, userId, role);
  }
}

/**
 * Puts a list inside another one (or at the top, null). Inside a list with other people in it
 * (members or invited), a list this user owns is shared with them; elsewhere only this user's
 * sidebar changes.
 */
export async function nestList(
  s: Sharer,
  lists: NestedList[],
  list: NestedList,
  parent: string | null,
) {
  const { engine } = s;
  if (parent && (await owns(engine, list.id))) {
    const people = await peopleOf(s, parent);
    // Offline, a shared parent still takes it in; it's shared the next time it's moved or the
    // parent is shared.
    if (people === null ? await shared(engine, parent) : people.length > 0) {
      await updateList(engine, list.id, { parent });
      await setPlacement(engine, list.id, null);
      if (!people) return;
      try {
        await engine.sync();
        await shareWith(s, list, parent, people);
        // Lists inside it come along.
        await shareSublists(s, lists, { id: list.id }, people);
      } catch {
        // Offline meanwhile: as above.
      }
      return;
    }
  }
  // Out of a shared parent: for everyone (it stays shared with whoever has it).
  const role = (await spaceOf(engine, list.id))?.role ?? 'owner';
  if (list.sharedParent && (role === 'owner' || role === 'editor'))
    await updateList(engine, list.id, { parent: null });
  await setPlacement(engine, list.id, parent);
}

/**
 * Notes in a list that the people it names but the server no longer lists (as members or
 * invitees: `listed`) are gone (`removed`): they left, declined or deleted their account, and
 * nobody marked them, so a server listing them again would get them every later key (crypto
 * review M-B). Inviting them again unmarks them. Not for a record from before the identity reset
 * (`keyEpoch` older than the engine's): the server doesn't list an invitee who has no key yet,
 * and such an invitation is sent again once they have one (resendInvites).
 */
async function markGone(s: Sharer, spaceId: string, listed: UserInfo[]) {
  const here = new Set([s.me, ...listed.map((p) => p.id)]);
  const epoch = await s.engine.identityEpoch();
  const seen = new Set<string>();
  for (const r of await s.engine.storage.bySpace(spaceId)) {
    if (r.payload?.type !== 'member') continue;
    const f = r.payload.fields;
    if (f.removed || here.has(f.user) || seen.has(f.user)) continue;
    seen.add(f.user);
    if ((f.keyEpoch ?? 1) < epoch) continue;
    await vouch(s.engine, spaceId, { id: f.user, publicKey: f.publicKey }, true);
  }
}

/**
 * A new key for a list, sent to the members who stay, if the list says they're in it with that
 * key (members.ts); returns the others, whom the server lists but nobody in it vouched for.
 * `listed`: everyone the server lists as in it or invited who stays (markGone), first.
 */
async function rotateFor(
  s: Sharer,
  spaceId: string,
  stay: UserInfo[],
  listed: UserInfo[],
): Promise<UserInfo[]> {
  await markGone(s, spaceId, listed);
  // Syncs before and after, and returns once the server has the new key.
  await rotateSpaceKey(s.engine, spaceId);
  const skipped: UserInfo[] = [];
  for (const other of stay) {
    if (!canSeal(other) || !(await vouched(s.engine, spaceId, other))) {
      skipped.push(other);
      continue;
    }
    const sealed = await sealSpaceKey(s.engine, spaceId, other);
    await s.api.shareKey(spaceId, { to: other.id, kind: 'key', sealed });
  }
  return skipped;
}

/**
 * A device's key changes, one at a time (a removal's and rekeyLists', which the app's syncs run
 * beside it), and the rekey marks it cleared: the last pull may still show one until the next.
 * Else a removal made two versions: a sync meanwhile pulled its mark and rotated again.
 */
const rotations = new WeakMap<
  SyncEngine,
  { queue: Promise<unknown>; cleared: Map<string, string> }
>();

function rotationsOf(engine: SyncEngine) {
  let r = rotations.get(engine);
  if (!r) rotations.set(engine, (r = { queue: Promise.resolve(), cleared: new Map() }));
  return r;
}

function oneAtATime<T>(engine: SyncEngine, run: () => Promise<T>): Promise<T> {
  const r = rotationsOf(engine);
  const done = r.queue.then(run);
  r.queue = done.catch(() => undefined);
  return done;
}

/** Clears a list's rekey mark as the last pull showed it, now that the list has a new key. */
async function clearRekey(s: Sharer, id: string) {
  const mark = (await spaceOf(s.engine, id))?.rekey;
  if (!mark) return;
  try {
    await s.api.rekeyed(id, mark);
    rotationsOf(s.engine).cleared.set(id, mark);
  } catch {
    // Not cleared: rekeyLists makes another version later, which does no harm.
  }
}

/**
 * Thrown by removeFromList when the person is still in lists shared inside the one they were
 * removed from: the server couldn't be reached (or failed) for those. Removing them again
 * finishes it (the lists they're already out of are skipped).
 */
export class StillInListsError extends Error {
  override name = 'StillInListsError';
  constructor(
    readonly lists: string[],
    options?: { cause?: unknown },
  ) {
    super(
      `They're still in ${lists.length} list(s) inside it (the server didn't answer): remove them again`,
      options,
    );
  }
}

/** The server said no (an editor's refusal, a list gone meanwhile), as opposed to not answering. */
const refused = (err: unknown) => {
  const status = (err as { status?: unknown } | null)?.status;
  return status === 400 || status === 403 || status === 404;
};

/**
 * Removes someone from a list this user owns, or withdraws their invitation (the owner, or an
 * editor who sent it), and does the same in every list shared inside it. Each list they were in
 * or invited to gets a new key, sent to the members who stay, where this user owns it (an editor
 * may take their own agent out of a list or withdraw their invitation, but new keys are the
 * owner's: the server's rekey mark tells their devices). Returns whether they were a member of
 * `list` itself.
 */
export async function removeFromList(
  s: Sharer,
  lists: NestedList[],
  list: Pick<List, 'id'>,
  userId: string,
): Promise<boolean> {
  // Lists the server took them out of: a failure after that (the new key) is the rekey mark's.
  const removed = new Set<string>();
  const removeFrom = async (id: string) => {
    const people = await s.api.members(id);
    const { members, invited } = people;
    const them = [...members, ...invited].find((p) => p.id === userId);
    if (!them) return false;
    const wasMember = members.some((p) => p.id === userId);
    // Lists from before member records: noted as they are now, first.
    await ensureOwner(s, id, people);
    await s.api.removeMember(id, userId);
    removed.add(id);
    await vouch(s.engine, id, them, true);
    // The server's word on who owns it is enough here: the new key goes only to the people the
    // list vouches for, and they take it only from the owner they know.
    // A withdrawn invitation too: the invitee could open it. The server marks the list for a new
    // key either way (YVQr8X52), so an owner's device makes it should this one stop before
    // (rekeyLists); made here, the mark is cleared.
    if (await owns(s.engine, id))
      await oneAtATime(s.engine, async () => {
        await rotateFor(
          s,
          id,
          members.filter((p) => p.id !== s.me && p.id !== userId),
          [...members, ...invited].filter((p) => p.id !== userId),
        );
        await clearRekey(s, id);
      });
    return wasMember;
  };
  const wasMember = await removeFrom(list.id);
  const failed: string[] = [];
  let cause: unknown;
  for (const sub of sublistsDeep(lists, list.id)) {
    if (!sub.sharedParent || (await roleIn(s.engine, sub.id)) === 'viewer') continue;
    try {
      // An editor only withdraws invitations they sent; the server refuses the rest.
      await removeFrom(sub.id);
    } catch (err) {
      // Refused or gone meanwhile: left as it is. No connection: they're still in it, say so.
      if (refused(err) || removed.has(sub.id)) continue;
      failed.push(sub.id);
      cause ??= err;
    }
  }
  if (failed.length) throw new StillInListsError(failed, { cause });
  return wasMember;
}

/**
 * A new key version for a list this user owns, sent to the members who stay (those the list
 * vouches for), as when someone is removed: after its read-only link was turned off or expired
 * (view-links.ts), so the old link reads nothing written from now on. Re-encrypting what's older
 * follows as after any rotation (reencryptLists).
 */
export function rotateListKey(s: Sharer, listId: string): Promise<void> {
  return oneAtATime(s.engine, async () => {
    const { members, invited } = await s.api.members(listId);
    await rotateFor(
      s,
      listId,
      members.filter((p) => p.id !== s.me),
      [...members, ...invited],
    );
  });
}

/** Whether a list has a read-only link of this user's whose key rotation isn't done. */
async function linked(engine: SyncEngine, id: string) {
  const link = await viewLinkOf(engine, id);
  return !!link && !(link.off && link.rekeyed);
}

/**
 * Tells the members of a list this user owns (those the list vouches for) whom it's handed to:
 * the newest key again, naming the new owner, so their devices take that one's new key versions
 * from now on (members.ts). Before the handover, while the server still lets this user send keys.
 * Only to someone the list itself names with the key the server gives for them, and whose key
 * didn't change in this user's contacts (vouched): the members pin the key it names, so a
 * server's own key or member would get the list's next keys from them (crypto review M-A).
 */
async function announceOwner(s: Sharer, id: string, to: string) {
  const { members } = await s.api.members(id);
  const next = members.find((p) => p.id === to);
  if (!next || !(await vouched(s.engine, id, next)))
    throw new Error('The list does not name the one it would be handed to with that key');
  // A read-only link goes with the handover (the server deletes it, and the new owner's devices
  // don't have it): first a new key version, while this user may still make one, so the link's
  // keys read nothing written from now on and the members are told with the new version (crypto
  // review M-D). Noted off once it's handed over (viewLinkHandedOver).
  if (await linked(s.engine, id)) await rotateListKey(s, id);
  await vouchForSelf(s.engine, id);
  await s.engine.sync();
  const owner = { id: to, publicKey: next.publicKey };
  for (const p of members) {
    if (p.id === s.me || !canSeal(p) || !(await vouched(s.engine, id, p))) continue;
    const sealed = await sealSpaceKey(s.engine, id, p, { owner });
    await s.api.shareKey(id, { to: p.id, kind: 'key', sealed });
  }
}

/**
 * Hands a list this user owns to another member (a person, not an agent), and the lists shared
 * inside it that this user owns and they're in; this user stays as an editor (docs/decisions.md,
 * "Handing a list over"). No new key: the new owner already holds the newest key of each, and
 * rotates like any owner when they remove someone. The members are told first (announceOwner).
 * Returns how many lists inside it went along.
 */
export async function makeOwner(
  s: Sharer,
  lists: NestedList[],
  list: Pick<List, 'id'>,
  userId: string,
): Promise<number> {
  const subs = [];
  for (const sub of sublistsDeep(lists, list.id))
    if (sub.sharedParent && (await owns(s.engine, sub.id))) subs.push(sub);
  await ensureOwner(s, list.id);
  await announceOwner(s, list.id, userId);
  await s.api.makeOwner(list.id, userId);
  await setListOwner(s.engine, list.id, userId);
  await viewLinkHandedOver(s.engine, list.id);
  let along = 0;
  for (const sub of subs) {
    try {
      await ensureOwner(s, sub.id);
      await announceOwner(s, sub.id, userId);
      await s.api.makeOwner(sub.id, userId);
      await setListOwner(s.engine, sub.id, userId);
      await viewLinkHandedOver(s.engine, sub.id);
      along++;
    } catch {
      // Not in it (they left it), or no connection: it stays this user's.
    }
  }
  // The roles change with the next pull.
  await s.engine.sync();
  return along;
}

/**
 * New key versions for lists this user owns that someone who held the key went from: they left,
 * declined or lost an invitation, deleted their account, or were removed by an app that stopped
 * before it made the new key (`SpaceInfo.rekey` in the last pull, tasks eZ25CUm9 and YVQr8X52).
 * Like removing someone: a new key, sent to each member who stays, then the mark is cleared. A
 * list that fails (offline, keys changing elsewhere) is tried again after the next sync. Returns
 * how many.
 */
export function rekeyLists(s: Sharer): Promise<number> {
  return oneAtATime(s.engine, () => rekeyMarked(s));
}

async function rekeyMarked(s: Sharer): Promise<number> {
  let done = 0;
  const { cleared } = rotationsOf(s.engine);
  for (const space of await s.engine.spaces()) {
    if (!space.rekey || space.role !== 'owner') continue;
    if (space.rekey <= (cleared.get(space.id) ?? '')) continue;
    // Only lists this user's devices know they own and that were shared: the mark is the
    // server's word, and so is who's in it.
    if (!(await ownsKeys(s, space.id)) || !(await everShared(s.engine, space.id))) continue;
    try {
      const { members, invited } = await s.api.members(space.id);
      await rotateFor(
        s,
        space.id,
        members.filter((p) => p.id !== s.me),
        [...members, ...invited],
      );
      await s.api.rekeyed(space.id, space.rekey);
      cleared.set(space.id, space.rekey);
      done++;
    } catch {
      // Next time.
    }
  }
  return done;
}

/**
 * Says in each shared list this user is in, but doesn't own, which version of its key they hold
 * (members.ts confirmKeys), so its owner's devices know when they may re-encrypt (reencryptLists).
 * After taking new keys. Returns how many lists it wrote in.
 */
export async function confirmKeyVersions(s: Sharer): Promise<number> {
  let done = 0;
  for (const space of await s.engine.spaces()) {
    if (space.kind !== 'list' || space.members <= 1 || space.role === 'viewer') continue;
    try {
      // An owner says no version, only its key, where the list still names one from before the
      // identity reset (vouchForSelf writes nothing otherwise).
      if (await (space.role === 'owner' ? vouchForSelf : confirmKeys)(s.engine, space.id)) done++;
    } catch {
      // Next time.
    }
  }
  return done;
}

/**
 * Meta: the key versions reencryptLists sent someone again, by `<list>:<user>:<their key>`, on this
 * device. Renamed with share box v2 (oy3ABmLw): migration 059 deleted the key shares sealed before.
 */
const SENT_AGAIN = 'keysSentAgain:v2';

/** Lists found with nothing left to re-encrypt, by engine: their newest key version then */
const settled = new WeakMap<SyncEngine, Map<string, number>>();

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
export async function reencryptLists(s: Sharer): Promise<number> {
  const done = settled.get(s.engine) ?? new Map<string, number>();
  settled.set(s.engine, done);
  let marked = 0;
  for (const space of await s.engine.spaces()) {
    if (space.kind !== 'list' || space.role !== 'owner') continue;
    const keyId = await s.engine.currentKeyId(space.id);
    const version = keyId ? (parseKeyId(keyId)?.version ?? 0) : 0;
    // Never rotated, or nothing left at that version (checked again after a restart).
    if (version < 2 || done.get(space.id) === version) continue;
    try {
      if (!(await ownsKeys(s, space.id))) continue;
      if (!(await s.engine.staleKeyCount(space.id))) {
        done.set(space.id, version);
        continue;
      }
      if (!(await everyoneHolds(s, space.id, version))) continue;
      marked += await s.engine.reencrypt(space.id);
    } catch {
      // Next time.
    }
  }
  return marked;
}

/**
 * Whether everyone in a list holds its newest key version, as the list says (members' own
 * `keyVersion`, members.ts): no invitation waiting (it may carry only older versions), and every
 * member the server lists has a member record with the key the server gives for them, saying
 * they hold it. Those whose record says an older version get the newest key again, once per
 * device and version: a rotation that stopped before it reached them, or someone who joined with
 * an invitation from before it. Someone nobody vouched for, or whose app doesn't say (from before
 * keyVersion), holds it up. A viewer, who can't say, counts once it was sent to them.
 */
async function everyoneHolds(s: Sharer, id: string, version: number): Promise<boolean> {
  const { members, invited } = await s.api.members(id);
  if (invited.length) return false;
  let all = true;
  for (const p of members) {
    if (p.id === s.me) continue;
    if (!canSeal(p) || !(await vouched(s.engine, id, p))) {
      all = false;
      continue;
    }
    // A viewer (6p0xZrPZ) can't write a member record to say which version they hold: once the
    // newest went to them from here, it waits on the server until their app takes it.
    if (p.role === 'viewer') {
      await sendAgain(s, id, p, version);
      continue;
    }
    const held = await heldVersion(s.engine, id, p.id);
    if (held >= version) continue;
    all = false;
    if (held) await sendAgain(s, id, p, version);
  }
  return all;
}

/**
 * Sends a member a list's newest key again (everyoneHolds), unless this device did already, to
 * that key of theirs: after the identity reset what went to the old one is gone.
 */
async function sendAgain(s: Sharer, id: string, user: UserInfo, version: number) {
  const { storage } = s.engine;
  const sent = JSON.parse((await storage.getMeta(SENT_AGAIN)) || '{}') as Record<string, number>;
  const at = `${id}:${user.id}:${user.publicKey}`;
  if ((sent[at] ?? 0) >= version) return;
  const sealed = await sealSpaceKey(s.engine, id, user);
  await s.api.shareKey(id, { to: user.id, kind: 'key', sealed });
  await storage.updateMeta(SENT_AGAIN, (saved) =>
    JSON.stringify({ ...(JSON.parse(saved || '{}') as Record<string, number>), [at]: version }),
  );
}

/** How long a pending share lasts on the server (pending-shares.ts there), and a day to spare */
const PENDING_MS = 15 * 24 * 60 * 60 * 1000;

/**
 * Notes that this user invited an address to a list by email (a pending share), so their app
 * sends that address's account the list's keys once it's ready (completePendingInvites), and
 * nobody else's. Before asking the server for the pending share.
 */
export async function noteInvited(
  engine: SyncEngine,
  listId: string,
  email: string,
  now = Date.now(),
): Promise<void> {
  const address = email.trim().toLowerCase();
  const id = await invitedRecordId(engine, listId, address);
  const clock = engine.editClock();
  const values = { list: listId, email: address, at: new Date(now).toISOString(), done: false };
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (c) =>
    c?.type === 'invited'
      ? setFields(c, values, clock)
      : ({
          type: 'invited',
          schema: PAYLOAD_SCHEMA,
          t: clock(''),
          fields: { list: listId, email: address, at: values.at },
        } as InvitedPayload),
  );
}

/** The invitation to an address went out, or the user withdrew it: no more keys for it. */
export async function invitedDone(engine: SyncEngine, listId: string, email: string) {
  const address = email.trim().toLowerCase();
  const id = await invitedRecordId(engine, listId, address);
  const cur = (await engine.personalRecord(id))?.payload;
  if (cur?.type !== 'invited' || cur.fields.done) return;
  const clock = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (c) =>
    c?.type === 'invited' ? setFields(c, { done: true }, clock) : c!,
  );
}

/**
 * Whether this user's devices invited the address to the list (or the group: groups.ts) by email,
 * lately and still open.
 */
export async function invitedHere(
  engine: SyncEngine,
  listId: string,
  address: string,
  now: number,
) {
  const r = await engine.personalRecord(await invitedRecordId(engine, listId, address));
  if (r?.payload?.type !== 'invited') return false;
  const f = r.payload.fields;
  return f.list === listId && f.email === address && !f.done && now - Date.parse(f.at) < PENDING_MS;
}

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
export async function completePendingInvites(s: Sharer, now = Date.now()): Promise<number> {
  const ready = (await s.engine.spaces()).filter((x) => x.pendingReady && x.role !== 'viewer');
  // Almost always none: only then are the lists worked out (for their names and sublists).
  if (!ready.length) return 0;
  const { lists } = project(await s.engine.storage.all());
  let done = 0;
  for (const space of ready) {
    const list = lists.find((l) => l.id === space.id);
    if (!list) continue;
    try {
      const { pending = [] } = await s.api.members(space.id);
      for (const p of pending) {
        if (p.invitedBy !== s.me || !p.user) continue;
        const address = p.email.trim().toLowerCase();
        if (p.user.email?.trim().toLowerCase() !== address) continue;
        if (!(await invitedHere(s.engine, space.id, address, now))) continue;
        const { status } = await checkKey(s.engine, p.user);
        if (status === 'changed') continue;
        if (status === 'new') await trustContact(s.engine, p.user, false);
        await inviteToList(s, lists, list, p.user);
        await invitedDone(s.engine, space.id, address);
        done++;
      }
    } catch {
      // Next time.
    }
  }
  return done;
}

/** Meta: each shared list's membersTag when takeNewKeys last looked at its members, on this device */
const KEYS_SEEN = 'newKeysSeen';

/**
 * After the identity reset (M51bVT2d; the engine's identityEpoch above 1): takes the
 * new keys of the people in this user's shared lists as soon as the server has them, rather than
 * whenever a flow first needs one (checkKey and members.ts vouched take a key noted before the
 * reset once): so a key the server swaps in later warns. A list is looked at again only when its
 * members changed (`SpaceInfo.membersTag`, which their keys are part of): when someone registers
 * their new key. Returns how many lists it asked the server about.
 */
export async function takeNewKeys(s: Sharer): Promise<number> {
  const { engine } = s;
  if ((await engine.identityEpoch()) < 2) return 0;
  const seen = JSON.parse((await engine.storage.getMeta(KEYS_SEEN)) || '{}') as Record<
    string,
    string
  >;
  const epoch = await engine.identityEpoch();
  let done = 0;
  let noted = false;
  for (const space of await engine.spaces()) {
    if (space.kind !== 'list' || space.members <= 1 || !space.membersTag) continue;
    if (seen[space.id] === space.membersTag) continue;
    try {
      // Only where the list or this user's contacts still name someone by an older key.
      if (await olderKeysIn(engine, space.id, s.me, epoch)) {
        const { members } = await s.api.members(space.id);
        for (const p of members) {
          if (p.id === s.me || !p.publicKey) continue;
          if ((await checkKey(engine, p)).status === 'new') continue;
          await vouched(engine, space.id, p);
        }
        done++;
      }
      seen[space.id] = space.membersTag;
      noted = true;
    } catch {
      // Next time.
    }
  }
  if (noted) await engine.storage.setMeta(KEYS_SEEN, JSON.stringify(seen));
  return done;
}

/** Whether a list's member records, or this user's contacts of its members, hold a key of an older generation. */
async function olderKeysIn(engine: SyncEngine, listId: string, me: string, epoch: number) {
  for (const r of await engine.storage.bySpace(listId)) {
    if (r.payload?.type !== 'member') continue;
    const f = r.payload.fields;
    if (f.user === me || f.removed) continue;
    if ((f.keyEpoch ?? 1) < epoch) return true;
    if (((await getContact(engine, f.user))?.keyEpoch ?? epoch) < epoch) return true;
  }
  return false;
}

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
export async function resendInvites(s: Sharer): Promise<number> {
  const flagged = (await s.engine.spaces()).filter(
    (x) => x.resend && x.kind === 'list' && (x.role === 'owner' || x.role === 'editor'),
  );
  // Almost always none: only then are the lists worked out (for their names and parents).
  if (!flagged.length) return 0;
  const { lists } = project(await s.engine.storage.all());
  let done = 0;
  for (const space of flagged) {
    const list = lists.find((l) => l.id === space.id);
    if (!list) continue;
    try {
      const { invited } = await s.api.members(space.id);
      for (const p of invited) {
        if (p.invitedBy !== s.me || !canSeal(p)) continue;
        if ((await checkKey(s.engine, p)).status !== 'known') continue;
        // The list names them with another key since the reset: not the one invited.
        if ((await notedIn(s.engine, space.id, p.id)) && !(await vouched(s.engine, space.id, p)))
          continue;
        await invite(s, list, p, list.sharedParent ?? undefined, undefined, undefined, p.role);
        done++;
      }
    } catch {
      // Next time.
    }
  }
  return done;
}

/**
 * Notes a list's owner (also in the list), and if it's this user's and shared, who's in it or
 * invited, as the server says now: once, for a list from before these records (or joined from an
 * invitation that named no owner). Trust on first use, like a person's first key (docs/crypto.md, "Known limits").
 * A list that has member records already (any device that lacks its owner record: a new one, or
 * one the server keeps it from) takes the server's owner only if those records name them with the
 * key the server gives for them (vouched), and notes nobody else: else the server could name an
 * owner of its own, whose keys would be taken (crypto review M-E); none is noted then, and keys
 * are taken from nobody meanwhile.
 * `people`: the list's members and invitations, if the caller has them. Whether it noted one.
 */
async function ensureOwner(s: Sharer, id: string, people?: MembersResponse): Promise<boolean> {
  const { engine } = s;
  if (await listOwner(engine, id)) return false;
  const space = await spaceOf(engine, id);
  if (!space || space.kind !== 'list') return false;
  if (space.role === 'owner' && space.members <= 1) {
    await setListOwner(engine, id, s.me);
    return true;
  }
  const { members, invited } = people ?? (await s.api.members(id));
  const owner = members.find((p) => p.role === 'owner');
  if (!owner) return false;
  if (await hasMemberRecords(engine, id)) {
    const named =
      owner.id === s.me
        ? await namedWithKey(engine, id, {
            ...owner,
            publicKey: (await engine.identity()).publicKey,
          })
        : await vouched(engine, id, owner);
    if (!named) return false;
    if (owner.id !== s.me && (await checkKey(engine, owner)).status === 'new')
      await trustContact(engine, owner, false);
    await setListOwner(engine, id, owner.id);
    return true;
  }
  for (const p of [...members, ...invited]) {
    if (p.id === s.me || !p.publicKey) continue;
    const { status } = await checkKey(engine, p);
    if (status === 'changed') continue;
    if (p.id === owner.id && status === 'new') await trustContact(engine, p, false);
    // A member notes only the owner (and themselves): the others note themselves.
    if (owner.id === s.me || p.id === owner.id) await vouch(engine, id, p);
  }
  if (space.role !== 'viewer') await vouchForSelf(engine, id);
  await setListOwner(engine, id, owner.id);
  return true;
}

/** Whether a list has any member record (lists from before them have none). */
async function hasMemberRecords(engine: SyncEngine, id: string) {
  return (await engine.storage.bySpace(id)).some((r) => r.payload?.type === 'member');
}

/**
 * After the owner this user's devices know left the list without handing it over (they deleted
 * their account: the pull names another owner, and they aren't among its members any more), the
 * server handed it to a member who stays (apps/server accounts.ts): that one is the owner from now
 * on if it's this user, or someone the list itself names with the key the server gives for them
 * (members.ts), whose new key versions are then taken. Not from the pull's `deleted`: the server
 * forgets who left once the heir made a new key (HS7FANsw), maybe before this device syncs. A
 * server that lied could only move the list to one of its real members, whose new keys go only
 * to the people the list names; it can't plant a key or a member (JdDcIzYx). The owner who left
 * stays as `prior` (not `next`, which a handover and the new owner's keys change), so a new key
 * version from them (they never left: the server lied) still counts and makes them the owner
 * again while the list names them (account.ts fromListOwner, crypto review M-C). Account deletion
 * ends that: the heir's device marks them gone before its first key version (markGone). Whether
 * it noted one.
 */
async function followHeir(s: Sharer, space: SpaceInfo, owner: ListOwner): Promise<boolean> {
  const { engine } = s;
  if (owner.user === s.me) return false;
  const named = space.role === 'owner' ? s.me : space.owner;
  // The one the owner said they hand it to: their first key version makes them the owner.
  if (!named || named === owner.user || named === owner.next) return false;
  const { members } = await s.api.members(space.id);
  // Still in it: handed over the usual way, and the owner's word (announceOwner) is on its way.
  if (members.some((p) => p.id === owner.user)) return false;
  if (space.role === 'owner') {
    await setListOwner(engine, space.id, s.me, null, owner.user);
    return true;
  }
  const heir = members.find((p) => p.role === 'owner');
  if (!heir || heir.id === s.me || !(await vouched(engine, space.id, heir))) return false;
  if ((await checkKey(engine, heir)).status === 'new') await trustContact(engine, heir, false);
  await setListOwner(engine, space.id, heir.id, null, owner.user);
  return true;
}

/**
 * Notes the owner (and members) of each list that has no owner record yet (ensureOwner): lists
 * from before these records, once; and the new owner of a list whose owner deleted their account
 * (followHeir). Runs before the other housekeeping after a sync; a list that fails (offline) is
 * tried again next time. Returns how many were noted.
 */
export async function ensureOwners(s: Sharer): Promise<number> {
  let done = 0;
  for (const space of await s.engine.spaces()) {
    if (space.kind !== 'list') continue;
    try {
      const owner = await listOwner(s.engine, space.id);
      if (owner ? await followHeir(s, space, owner) : await ensureOwner(s, space.id)) done++;
    } catch {
      // Next time.
    }
  }
  return done;
}

/** Leaves a list shared with this user, and the lists shared inside it. */
export async function leaveList(s: Sharer, lists: NestedList[], list: Pick<List, 'id'>) {
  for (const sub of sublistsDeep(lists, list.id)) {
    if (!sub.sharedParent || (await owns(s.engine, sub.id))) continue;
    await s.api.removeMember(sub.id, s.me).catch(() => undefined);
  }
  await s.api.removeMember(list.id, s.me);
}

// ---------------------------------------------------------------------------------- Areas

/**
 * Makes an area (docs/decisions): a list record with `kind: 'area'`, which holds
 * lists and no tasks. Its own space, key and owner, like any list. `id`: a worked-out one
 * (foldedAreaId), else a new one.
 */
export async function createArea(
  engine: SyncEngine,
  values: { name: string; order: string; icon?: string | null; color?: string | null },
  id?: string,
): Promise<string> {
  const area = await createList(engine, { name: values.name, order: values.order }, id);
  await updateList(engine, area, {
    kind: 'area',
    icon: values.icon ?? null,
    color: values.color ?? null,
  });
  return area;
}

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
export async function ensurePersonalArea(
  engine: SyncEngine,
  name: string,
  view?: View,
): Promise<{ id: string; order: string } | null> {
  const spaces = new Map((await engine.spaces()).map((x) => [x.id, x]));
  view ??= project(await engine.storage.all());
  const ownArea = view.lists.some((l) => {
    const space = spaces.get(l.id);
    return l.kind === 'area' && (space?.role ?? 'owner') === 'owner' && (space?.members ?? 1) <= 1;
  });
  if (ownArea) return null;
  const id = await personalAreaId(engine, engine.personalSpace);
  // (Or made before, with todo's labels: areas are spaces, their IDs never move.)
  const oldKey = await engine.oldIdKey();
  const before = oldKey ? await oldPersonalAreaIds(oldKey, engine.personalSpace) : [];
  const all = [...view.lists, ...view.archivedLists, ...view.trashedLists];
  if (all.some((l) => l.id === id || before.includes(l.id))) return null;
  const first = view.lists
    .filter((l) => !l.inbox)
    .map((l) => l.order)
    .sort()[0];
  const order = orderBetween(null, first ?? null);
  // A house on teal, changed like any area's.
  await createArea(engine, { name, order, icon: 'lucide:house', color: 'teal' }, id);
  return { id, order };
}

type FoldList = Pick<
  List,
  'id' | 'name' | 'inbox' | 'order' | 'parent' | 'sharedParent' | 'kind' | 'icon' | 'color'
>;

/** What foldAreas does with lists nested from before areas */
export interface FoldPlan {
  /** An area to make for each top-level list that has lists inside (this user's own) */
  areas: { from: string; name: string; icon: string | null; color: string | null; order: string }[];
  /**
   * Each list to put into an area: an area's ID, or `{ from }` for the one made from that list;
   * `name`: its new name (its path below the area, for lists that were deeper); `order`: a new
   * place among the area's lists (the former parent goes first)
   */
  moves: { list: string; area: string | { from: string }; name?: string; order?: string }[];
}

/**
 * Works out how lists nested from before areas go into areas (pure): a top-level list with
 * lists inside that this user owns becomes an area of its name, with itself as its first list
 * (its own tasks stay in it: "Home › Home"); lists further in go into that area too, named by
 * their path below it ("Garden › Beds"); lists nested in a list that's already in an area go
 * into that area. Someone else's top-level list with lists inside waits for its owner's app.
 */
export function foldPlan(lists: FoldList[], mine: (id: string) => boolean): FoldPlan {
  const live = lists.filter((l) => !l.inbox);
  const byId = new Map(live.map((l) => [l.id, l]));
  const kids = (id: string) => live.filter((l) => l.parent === id);
  const plan: FoldPlan = { areas: [], moves: [] };
  for (const top of live) {
    if (top.kind === 'area' || top.parent || !kids(top.id).length || !mine(top.id)) continue;
    plan.areas.push({
      from: top.id,
      name: top.name,
      icon: top.icon,
      color: top.color,
      order: top.order,
    });
    const first = kids(top.id).reduce<string | null>(
      (min, k) => (min === null || k.order < min ? k.order : min),
      null,
    );
    plan.moves.push({ list: top.id, area: { from: top.id }, order: orderBetween(null, first) });
  }
  // Every list inside a list (not an area): into the area at its top.
  for (const l of live) {
    if (l.kind === 'area' || !l.parent) continue;
    const parent = byId.get(l.parent);
    if (!parent || parent.kind === 'area') continue;
    const path = [l];
    let at: FoldList = parent;
    const seen = new Set([l.id]);
    while (at.parent && at.kind !== 'area' && !seen.has(at.id)) {
      seen.add(at.id);
      path.push(at);
      const up = byId.get(at.parent);
      if (!up) break;
      at = up;
    }
    let area: FoldMove['area'];
    if (at.kind === 'area') area = at.id;
    else if (plan.areas.some((a) => a.from === at.id)) area = { from: at.id };
    else continue; // someone else's: their app folds it
    // Its name: the names below the area, top down (the former parent's own isn't one of them).
    const below = path.reverse().map((x) => x.name);
    plan.moves.push({ list: l.id, area, ...(below.length > 1 ? { name: below.join(' › ') } : {}) });
  }
  return plan;
}
type FoldMove = FoldPlan['moves'][number];

/**
 * Folds lists nested from before areas into areas (foldPlan). Idempotent and cheap once done
 * (nothing to fold: no writes), so the app runs it after every sync, which also folds what an
 * older client or a restored backup nests later. Each area's ID is worked out from the list it's
 * made from (foldedAreaId), so the user's devices doing it at once make the same area, and their
 * moves are the same writes. `local`: no server (local mode). `view`: the local data's current
 * view, when the caller keeps one (the app does): with nothing to fold, nothing is read (it ran
 * after every sync and opened every record three times, MGrNUS0B). True when it changed something.
 */
export async function foldAreas(
  s: Sharer,
  opts: { local?: boolean; view?: View } = {},
): Promise<boolean> {
  const { engine } = s;
  const roles = new Map((await engine.spaces()).map((x) => [x.id, x.role]));
  const mine = (id: string) => (roles.get(id) ?? 'owner') === 'owner';
  const before = opts.view ?? project(await engine.storage.all());
  const all = [...before.lists, ...before.archivedLists];
  const plan = foldPlan(all, mine);
  if (!plan.moves.length) return moveOutOfAreas(engine, roles, before);

  const areas = new Map<string, string>();
  const oldKey = await engine.oldIdKey();
  for (const a of plan.areas) {
    // One a device made with todo's labels before is the same area (an area's ID never moves).
    const old = oldKey && (await oldKeyedRecordIds.foldedArea(oldKey, a.from));
    const id = old && all.some((l) => l.id === old) ? old : await foldedAreaId(engine, a.from);
    areas.set(a.from, id);
    if (!all.some((l) => l.id === id)) await createArea(engine, a, id);
  }
  if (!opts.local && plan.areas.length) await engine.sync();

  // Who's in each former parent: its area is shared with them (they join it unasked: `holds`).
  if (!opts.local)
    for (const a of plan.areas) {
      const people = (await peopleOf(s, a.from)) ?? [];
      if (!people.length) continue;
      const area = { id: areas.get(a.from)!, name: a.name };
      const already = new Set(((await peopleOf(s, area.id)) ?? []).map((p) => p.id));
      for (const p of people) {
        if (already.has(p.id) || !canSeal(p)) continue;
        if (!(await vouched(engine, a.from, p))) continue;
        await invite(s, area, p, undefined, [a.from]);
      }
    }

  const lists = project(await engine.storage.all()).lists;
  for (const m of plan.moves) {
    const areaId = typeof m.area === 'string' ? m.area : areas.get(m.area.from)!;
    const list = lists.find((l) => l.id === m.list) ?? all.find((l) => l.id === m.list)!;
    const role = roles.get(list.id) ?? 'owner';
    const canEdit = role === 'owner' || role === 'editor';
    if (role === 'owner') await nestList(s, lists, list, areaId);
    else if (list.sharedParent && canEdit) await updateList(engine, list.id, { parent: areaId });
    else await setPlacement(engine, list.id, areaId);
    const changes: Parameters<typeof updateList>[2] = {};
    if (m.name && canEdit) changes.name = m.name;
    if (m.order && canEdit) changes.order = m.order;
    if (Object.keys(changes).length) await updateList(engine, list.id, changes);
  }
  await moveOutOfAreas(engine, roles);
  return true;
}

/**
 * Tasks in an area (an older client shows an area as a list, so it can add to one) go to the
 * area's first list, with their subtasks, under IDs everyone derives the same (movedRecordId):
 * the area's other members doing it at once make one copy. Not where this user can't write to
 * both, nor in an area with no list yet. `view`: what was read already, if it's current.
 */
async function moveOutOfAreas(
  engine: SyncEngine,
  roles: Map<string, SpaceInfo['role']>,
  view?: View,
): Promise<boolean> {
  view ??= project(await engine.storage.all());
  const writes = (id: string) => ['owner', 'editor'].includes(roles.get(id) ?? 'owner');
  const areas = view.lists.filter((l) => l.kind === 'area' && writes(l.id));
  if (!areas.length) return false;
  // From the areas' own tasks, not all of them: it runs after every sync, and every user has an
  // area (bszVigRP).
  const stray = areas.flatMap((a) => [...a.open, ...a.done, ...a.trashed].filter((t) => !t.parent));
  let moved = false;
  for (const t of stray) {
    const to = view.lists
      .filter((l) => l.parent === t.listId && l.kind !== 'area' && writes(l.id))
      .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1))[0];
    if (!to) continue;
    await moveTree(engine, t.id, to.id, null, undefined, undefined, movedIds(engine));
    moved = true;
  }
  return moved;
}
