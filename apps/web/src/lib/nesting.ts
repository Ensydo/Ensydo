import * as core from '@ensydo/kernel';
import type { UserInfo } from '@ensydo/kernel';
import * as api from './api';
import { app } from './app.svelte';
import { m } from './i18n';
import type { List, View } from './tasks';

/**
 * Lists inside lists and sharing them: core's flows (`nesting.ts` there), on this app's engine
 * and API, with the view refreshed afterwards.
 */

const sharer = (): core.Sharer => ({ engine: app.engine!, api: api.sharing, me: app.me!.id });

/** The lists inside a list, theirs, and so on (as this user sees them). */
export const sublistsDeep = (view: View, id: string): List[] => core.sublistsDeep(view.lists, id);

/**
 * Every list, the archived and trashed ones too: for the flows that take someone out, change their
 * role or hand a list on. A list put away keeps its members and its key.
 */
const everyList = (view: View): List[] => [
  ...view.lists,
  ...view.archivedLists,
  ...view.trashedLists,
];

/**
 * Invites someone (whose key was checked) to a list and the lists shared inside it; `role`
 * `viewer`: to read only (6p0xZrPZ, watching a routine).
 */
export async function inviteToList(view: View, list: List, user: UserInfo, role?: core.MemberRole) {
  await core.inviteToList(sharer(), view.lists, list, user, role);
  app.changed();
}

/** (6p0xZrPZ) The owner makes someone in a list (or invited) an editor or a viewer. */
export async function setRole(view: View, list: List, userId: string, role: core.MemberRole) {
  await core.setRole(sharer(), everyList(view), list, userId, role);
  app.changed();
}

/** Puts a list inside another one (or at the top, null); see core's nestList. */
export async function nestList(
  view: View,
  list: Pick<List, 'id' | 'name' | 'parent' | 'sharedParent'>,
  parent: string | null,
) {
  await core.nestList(sharer(), view.lists, list, parent);
  app.changed();
}

/** Removes someone from a list and the lists shared inside it; true if they were a member. */
export async function removeFromList(view: View, list: List, userId: string): Promise<boolean> {
  const wasMember = await core.removeFromList(sharer(), everyList(view), list, userId);
  app.changed();
  return wasMember;
}

/** The lists inside `list` that someone just removed from it is still in: their owners' to change. */
export async function stillInLists(view: View, list: List, userId: string) {
  const lists = everyList(view);
  const still = await core.stillInLists(sharer(), lists, list, userId);
  return still.map((x) => ({
    name: lists.find((l) => l.id === x.list)?.name ?? '',
    owner: x.owner,
  }));
}

/** Hands a list (and the lists shared inside it this user owns) to another member. */
export async function makeOwner(view: View, list: List, userId: string): Promise<void> {
  await core.makeOwner(sharer(), everyList(view), list, userId);
  app.changed();
}

/** Leaves a shared list and the lists shared inside it. */
export const leaveList = (view: View, list: List) =>
  core.leaveList(sharer(), everyList(view), list);

/**
 * Folds lists nested from before areas into areas (core's foldAreas), after a sync; local mode
 * has no server to share an area's lists through. Then makes the user's "Personal" area if they
 * have none of their own (ensurePersonalArea).
 */
export async function foldAreas(engine: core.SyncEngine, local: boolean) {
  const s: core.Sharer = { engine, api: api.sharing, me: app.me?.id ?? '' };
  // The view the screens have, not every record read and opened again (MGrNUS0B).
  const view = (await app.readView()) ?? undefined;
  const folded = await core.foldAreas(s, { local, view });
  // (After a fold, what it wrote: read again.)
  if ((await ensurePersonalArea(engine, folded ? undefined : view)) || folded) app.changed();
}

/** Makes the user's "Personal" area if they have none of their own (core's ensurePersonalArea) */
export const ensurePersonalArea = (engine: core.SyncEngine, view?: View) =>
  core.ensurePersonalArea(engine, m.area_default(), view);
