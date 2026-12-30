/**
 * What a routine's Share does with the people picked (KSGxtCti, option A). A routine sits in one
 * place, "Only me" or one list, and is encrypted with that list's key: whoever is in the list sees
 * it. So the people picked are matched to a place:
 *
 * - the same people as the list picked: it goes (or stays) there;
 * - nobody: back to "Only me";
 * - the routine's own list (one only it is in, which the user owns): that list's people change;
 * - anyone else: it moves into a new list of its own with them, named after it. When people were
 *   only added to a list the user may invite to, adding them to all of that list is the
 *   alternative (`widen`).
 *
 * Each person picked does it too or only watches (6p0xZrPZ: a viewer of the list). Someone's role
 * changes only in the routine's own list: in any other list it would change for all of it, so the
 * routine moves into a list of its own instead, as for someone new. Watchers are never added to
 * all of a list (`widen`): they'd read every task in it.
 */

/**
 * Someone new… by an address with no account found here (KSGxtCti): ticked like a person, as
 * this ID, and invited by email once there's a list (`HabitUi.shareWith`).
 */
export const emailId = (email: string) => `email:${email.toLowerCase()}`;
/** The address of an `emailId`, else null */
export const emailOfId = (id: string) => (id.startsWith('email:') ? id.slice(6) : null);

/** What Share does when pressed */
export type SharePlan =
  /** Nothing to do */
  | { kind: 'none' }
  /** Into this list (null: Only me); possibly only its mode changes */
  | { kind: 'move'; listId: string | null }
  /**
   * Its own list's people change: invite `add`, take out `remove`; `roles`: those who stay and
   * now do it too (`editor`) or only watch (`viewer`)
   */
  | {
      kind: 'members';
      listId: string;
      add: string[];
      remove: string[];
      roles?: { id: string; role: 'editor' | 'viewer' }[];
    }
  /** Into a new list of its own, shared with `people` */
  | { kind: 'new'; people: string[] };

export interface ShareInput {
  /** The list it's in now (null: Only me) */
  current: string | null;
  /** The list it's in now holds only it, and the user owns that list */
  ownList: boolean;
  /** The place picked under "Or put it in a list" (null: Only me) */
  base: string | null;
  /** The people (other than the user, no agents) in each list, by ID */
  peopleOf: (listId: string) => string[];
  /** Who's ticked */
  picked: readonly string[];
  /** Its mode changed (only matters when it stays where it is) */
  modeChanged: boolean;
  /** (6p0xZrPZ) Of those ticked, who only watches */
  watchers?: readonly string[];
  /** (6p0xZrPZ) Who only watches in each list now, by ID */
  watchersOf?: (listId: string) => string[];
}

export interface ShareResult {
  plan: SharePlan;
  /** Ticked, not in the base list */
  added: string[];
  /** In the base list, not ticked */
  removed: string[];
  /** Instead of `new`: add `added` to all of `listId` (`canInvite` decides whether it's offered) */
  widen: { listId: string; add: string[] } | null;
}

const minus = (a: readonly string[], b: readonly string[]) => a.filter((x) => !b.includes(x));

/** What Share does with these picks (see the module's comment). */
export function planShare(s: ShareInput, canInvite: (listId: string) => boolean): ShareResult {
  const basePeople = s.base ? s.peopleOf(s.base) : [];
  const added = minus(s.picked, basePeople);
  const removed = minus(basePeople, s.picked);
  const watchers = s.watchers ?? [];
  const watchedBefore = s.base && s.watchersOf ? s.watchersOf(s.base) : [];
  /** Ticked, in the base list, with another role there than picked */
  const switched = s.picked.filter(
    (id) => basePeople.includes(id) && watchers.includes(id) !== watchedBefore.includes(id),
  );
  const result = (plan: SharePlan, widen: ShareResult['widen'] = null): ShareResult => ({
    plan,
    added,
    removed,
    widen,
  });
  if (!added.length && !removed.length && !switched.length) {
    const stays = s.base === s.current;
    if (stays && (!s.current || !s.modeChanged)) return result({ kind: 'none' });
    return result({ kind: 'move', listId: s.base });
  }
  // Nobody left: back to the user alone.
  if (!s.picked.length) return result({ kind: 'move', listId: null });
  if (s.base && s.base === s.current && s.ownList) {
    const roles = switched.map((id) => ({
      id,
      role: watchers.includes(id) ? ('viewer' as const) : ('editor' as const),
    }));
    return result({
      kind: 'members',
      listId: s.base,
      add: added,
      remove: removed,
      ...(roles.length ? { roles } : {}),
    });
  }
  const widen =
    s.base &&
    !removed.length &&
    !switched.length &&
    !added.some((id) => watchers.includes(id)) &&
    canInvite(s.base)
      ? { listId: s.base, add: added }
      : null;
  return result({ kind: 'new', people: [...s.picked] }, widen);
}

/**
 * The people to offer: those in the base list first (as they are there), then everyone else the
 * user shares a list with, in the order of the lists; each once.
 */
export function sharePeople(
  base: string | null,
  lists: readonly string[],
  peopleOf: (listId: string) => string[],
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of [...(base ? [base] : []), ...lists])
    for (const p of peopleOf(id))
      if (!seen.has(p)) {
        seen.add(p);
        out.push(p);
      }
  return out;
}

/** What `ownList` reads of a list */
export interface OwnListCheck {
  list: { forRoutine: boolean };
  /** This user owns the list */
  owner: boolean;
  /** Other routines (archived too) in it, lists inside it */
  others: number;
}

/**
 * The list a routine is in is its own: made for it (marked `forRoutine` when Share made it), the
 * user's, and holding no other routine. Only then do the people ticked change the list's people.
 */
export const ownList = ({ list, owner, others }: OwnListCheck): boolean =>
  owner && list.forRoutine && !others;

/** The ticks of a routine's Share, and what of them is the user's own doing */
export interface SharePicks {
  /** Who's ticked */
  picked: string[];
  /** Who only watches */
  watchers: string[];
  /** Whose tick, and whose role, the user set by hand */
  byHand: { ticks: readonly string[]; roles: readonly string[] };
}

/**
 * People of the routine's list who turn up while Share is open (`now`; an invitation the server
 * tells of, someone just joined) are ticked with their role there, as those known on opening are:
 * left unticked, Share would take them out (FKJsVtod). What the user set for one of them stays.
 */
export function tickArrived(
  s: SharePicks,
  known: readonly string[],
  now: readonly { id: string; role?: string }[],
): Pick<SharePicks, 'picked' | 'watchers'> {
  const arrived = now.filter((p) => !known.includes(p.id));
  const tick = arrived.filter((p) => !s.byHand.ticks.includes(p.id)).map((p) => p.id);
  const roles = arrived.filter((p) => !s.byHand.roles.includes(p.id));
  return {
    picked: [...new Set([...s.picked, ...tick])],
    watchers: [
      ...minus(
        s.watchers,
        roles.map((p) => p.id),
      ),
      ...roles.filter((p) => p.role === 'viewer').map((p) => p.id),
    ],
  };
}
