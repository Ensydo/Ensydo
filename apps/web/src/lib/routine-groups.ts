/**
 * How the Routines page groups routines (docs/decisions/2026-12-04-routines-filed-by-your-
 * categories.md): by the user's own category by default, shared or not, with "Shared with me" for
 * routines others shared that the user hasn't filed yet; or by list: Only me, each real list, and
 * one "Shared with people" for every routine in a list made for a routine.
 */

import type { List } from '#lib/tasks.js';

export type RoutinesGroupBy = 'category' | 'list';

/** A routine's small label on the page (RoutineLabel): its real list, or its category */
export type RoutineLabelOf = { name: string; list?: Pick<List, 'icon' | 'color' | 'inbox'> };

/** Grouped by category: the routines without one (no heading) */
export const NO_CATEGORY = '';
/** Grouped by category: routines others shared with the user, not filed in a category of theirs */
export const SHARED_WITH_ME = 'shared';
/** Grouped by list: the user's own routines (Only me) */
export const ONLY_ME = 'mine';
/** Grouped by list: routines in lists made for a routine (shared with people, no list of theirs) */
export const WITH_PEOPLE = 'people';

/** What grouping needs of a routine */
export interface Groupable {
  id: string;
  listId: string | null;
  /** The user's own category (null: none, or one deleted since) */
  category: string | null;
  /** Who made it (user ID; null or missing: not known, an older routine) */
  createdBy?: string | null;
  /** Someone else's routine the user only watches (6p0xZrPZ): shared with them, in no list of theirs */
  watching?: boolean;
}

/** What grouping needs of the user's lists */
export interface ListFacts {
  /** The user owns the list (made it) */
  owns: (listId: string) => boolean;
  /** The list was made for a routine (List.forRoutine): it never shows as a list */
  marked: (listId: string) => boolean;
  /** The user ID is this user's */
  isMe: (userId: string) => boolean;
}

/**
 * Shared with the user by someone else: in a list the user doesn't own, made for the routine by
 * whoever shared it, or a real one they were invited to where someone else made the routine (one
 * the user made there is theirs: it goes under none)
 */
export const sharedWithMe = (h: Groupable, f: ListFacts) =>
  !!h.listId &&
  (!!h.watching ||
    (!f.owns(h.listId) && (f.marked(h.listId) || !h.createdBy || !f.isMe(h.createdBy))));

/** The category group a routine goes under: its category, else Shared with me or none */
export const categoryKey = (h: Groupable, f: ListFacts): string =>
  h.category ?? (sharedWithMe(h, f) ? SHARED_WITH_ME : NO_CATEGORY);

/**
 * The list group a routine goes under: Only me, its list's (`list:<id>`), or Shared with people
 * (also a watched one: the list it's in is never one of the user's, 6p0xZrPZ)
 */
export const listKey = (h: Groupable, f: Pick<ListFacts, 'marked'>): string =>
  !h.listId ? ONLY_ME : h.watching || f.marked(h.listId) ? WITH_PEOPLE : `list:${h.listId}`;

/** The key of the group a routine is under, grouped `by` */
export const groupKey = (by: RoutinesGroupBy, h: Groupable, f: ListFacts) =>
  by === 'category' ? categoryKey(h, f) : listKey(h, f);

/**
 * The group keys in the page's order: grouped by category, none first, then the categories (in
 * their order), then Shared with me; by list, Only me, the real lists (the sidebar's order), then
 * Shared with people.
 */
export const groupKeys = (
  by: RoutinesGroupBy,
  o: { categories: readonly string[]; lists: readonly string[] },
): string[] =>
  by === 'category'
    ? [NO_CATEGORY, ...o.categories, SHARED_WITH_ME]
    : [ONLY_ME, ...o.lists.map((id) => `list:${id}`), WITH_PEOPLE];

/**
 * The routines' IDs per group, every group of `groupKeys` there (empty or not), in the routines'
 * order. A routine in a group not among them (a list not shown) is left out.
 */
export function groupRoutines<H extends Groupable>(
  habits: readonly H[],
  by: RoutinesGroupBy,
  o: { categories: readonly string[]; lists: readonly string[] } & ListFacts,
): Record<string, string[]> {
  const out: Record<string, string[]> = Object.fromEntries(
    groupKeys(by, o).map((k) => [k, [] as string[]]),
  );
  for (const h of habits) out[groupKey(by, h, o)]?.push(h.id);
  return out;
}

/**
 * Where a routine dragged into group `key` goes. Grouped by category, only the user's own
 * category changes, never its list (out of a category: back to none, or to Shared with me for one
 * someone shared; not the other way round). Grouped by list,
 * it moves into that list or out to Only me; Shared with people is no place to move to (`null`:
 * the drop is undone), only to reorder within.
 */
export function dropTarget(
  by: RoutinesGroupBy,
  key: string,
  h: Groupable,
  f: ListFacts,
): { category: string | null } | { listId: string | null } | 'order' | null {
  const from = groupKey(by, h, f);
  if (by === 'category') {
    if (key === from) return 'order';
    if (key !== NO_CATEGORY && key !== SHARED_WITH_ME) return { category: key };
    // Out of its category: it goes where a routine without one goes (the user's own under none,
    // one shared with them under Shared with me), so only there
    return categoryKey({ ...h, category: null }, f) === key ? { category: null } : null;
  }
  if (key === from) return 'order';
  if (key === WITH_PEOPLE || from === WITH_PEOPLE) return null;
  return { listId: key === ONLY_ME ? null : key.slice(5) };
}

/**
 * Whether a dropped order, held until it's saved, can still be shown: every routine in it is there.
 * A move into another list makes a new routine and removes the old one before the save ends, and
 * the held order knows only the old one: its card would be missing.
 */
export const stillThere = (
  held: Record<string, readonly string[]>,
  routines: { has(id: string): boolean },
) => Object.values(held).every((ids) => ids.every((id) => routines.has(id)));

/**
 * The small label on a card: grouped by category, the real list it's in (none for the user's own
 * and those in a list made for a routine); grouped by list, its category's name.
 */
export function cardLabel(
  by: RoutinesGroupBy,
  h: Groupable,
  f: Pick<ListFacts, 'marked'> & { categoryName: (id: string) => string | undefined },
): { list: string } | { category: string } | null {
  if (by === 'category')
    return h.listId && !h.watching && !f.marked(h.listId) ? { list: h.listId } : null;
  const name = h.category ? f.categoryName(h.category) : undefined;
  return name ? { category: name } : null;
}

/**
 * What the spots beside the routines of group `key` say when + is let go there: among a
 * category's, a new one is of that category, whoever's stand there; by list, its neighbour says
 * whose it is. `null`: none, among the shared ones a new one (shared with nobody yet) has no place.
 */
export const spotsIn = (key: string): { category?: string } | null =>
  key === SHARED_WITH_ME || key === WITH_PEOPLE
    ? null
    : key === ONLY_ME || key.startsWith('list:')
      ? {}
      : { category: key };
