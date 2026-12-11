import type { List } from './view';

/**
 * Areas (docs/decisions): every list lives in one area, an area holds lists and no
 * tasks, lists don't nest. An area is a list record with `kind: 'area'`; a list is in an area
 * through its parent (as shown: the shared parent, else this user's placement).
 *
 * Data from before areas may still nest lists in lists, until the owner's device folds it
 * (foldAreas): a top-level list with lists inside then shows as an area (its own tasks as a
 * list of its name inside it), and lists deeper than one level show in it with their path as
 * their name ("Garden › Beds").
 */

/** The group key of "Shared with you": lists shared with this user alone, not filed by them */
export const SHARED_WITH_YOU = 'shared-with-you';
/** The group key of the first area while the user has none: "Personal", made when needed */
export const DEFAULT_AREA = 'default-area';

export interface AreaGroup<L extends AreaList = List> {
  /** An area's ID, SHARED_WITH_YOU or DEFAULT_AREA */
  key: string;
  /** The area (an area record, or a list from before areas with lists inside); null for the others */
  area: L | null;
  /** Not an area yet: a list from before areas, shown as one until foldAreas makes it one */
  legacy: boolean;
  /** Its lists in order, each with its name as shown in it */
  lists: { list: L; name: string }[];
}

export type AreaList = Pick<
  List,
  'id' | 'name' | 'inbox' | 'order' | 'parent' | 'kind' | 'archivedAt' | 'deletedAt'
>;

/** A list's area and name as shown together ("Personal › Groceries") */
export interface ListLabel {
  /** The area's name; null where there's only one place lists live, or none */
  area: string | null;
  name: string;
}

const byOrder = <L extends AreaList>(a: L, b: L) =>
  a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1;

/**
 * The sidebar's areas and their lists, in order. `mine(id)`: whether this user owns a list (a
 * list someone else shared with them alone, not filed into one of their areas, goes to "Shared
 * with you"). Lists with no area that are this user's show in their first own area that isn't
 * shared (`shared(id)`: they'd look shared there), or in a "Personal" area (DEFAULT_AREA) while
 * they have none. The Inbox, archived and trashed lists are left out.
 */
export function areaGroups<L extends AreaList>(
  lists: L[],
  mine: (id: string) => boolean,
  shared: (id: string) => boolean = () => false,
): AreaGroup<L>[] {
  const live = lists.filter((l) => !l.inbox && !l.archivedAt && !l.deletedAt);
  const byId = new Map(live.map((l) => [l.id, l]));
  /** The way from a list up to its top (itself first); the view has broken any loops */
  const path = (l: L): L[] => {
    const way = [l];
    const seen = new Set([l.id]);
    let at = l;
    while (at.parent && at.kind !== 'area') {
      const up = byId.get(at.parent);
      if (!up || seen.has(up.id)) break;
      way.push(up);
      seen.add(up.id);
      at = up;
    }
    return way;
  };
  const tops = new Map<string, L>();
  const placed: { list: L; top: L | null; name: string }[] = [];
  for (const l of live.sort(byOrder)) {
    if (l.kind === 'area') {
      tops.set(l.id, l);
      continue;
    }
    const way = path(l);
    const top = way.at(-1)!;
    if (top === l) {
      placed.push({ list: l, top: null, name: l.name });
      continue;
    }
    tops.set(top.id, top);
    // The names below the area, top down: "Garden › Beds"
    const below = way.slice(0, -1).reverse();
    placed.push({ list: l, top, name: below.map((x) => x.name).join(' › ') });
  }
  const groups = new Map<string, AreaGroup<L>>();
  for (const top of [...tops.values()].sort(byOrder))
    groups.set(top.id, {
      key: top.id,
      area: top,
      legacy: top.kind !== 'area',
      // A list from before areas keeps its own tasks: it shows as the first list in its area.
      lists: top.kind !== 'area' ? [{ list: top, name: top.name }] : [],
    });
  // Not a shared one: a list there would look shared with its people.
  const firstArea = [...groups.values()].find((g) => !g.legacy && mine(g.key) && !shared(g.key));
  for (const p of placed) {
    // A list from before areas that has lists inside is its own area's first list (above).
    if (!p.top && groups.get(p.list.id)?.legacy) continue;
    let group: AreaGroup<L> | undefined;
    if (p.top) group = groups.get(p.top.id);
    else if (!mine(p.list.id)) {
      group = groups.get(SHARED_WITH_YOU);
      if (!group) {
        group = { key: SHARED_WITH_YOU, area: null, legacy: false, lists: [] };
        groups.set(SHARED_WITH_YOU, group);
      }
    } else {
      group = firstArea ?? groups.get(DEFAULT_AREA);
      if (!group) {
        group = { key: DEFAULT_AREA, area: null, legacy: false, lists: [] };
        groups.set(DEFAULT_AREA, group);
      }
    }
    group!.lists.push({ list: p.list, name: p.name });
  }
  // The default area first, "Shared with you" last.
  const all = [...groups.values()];
  return [
    ...all.filter((g) => g.key === DEFAULT_AREA),
    ...all.filter((g) => g.key !== DEFAULT_AREA && g.key !== SHARED_WITH_YOU),
    ...all.filter((g) => g.key === SHARED_WITH_YOU),
  ];
}

/** Whether area headings show: only with more than one place for lists */
export const showsAreas = (groups: AreaGroup<AreaList>[]) => groups.length > 1;

/** Each list's label (area and name as shown), by list ID, for the places lists are named */
export function listLabels<L extends AreaList>(groups: AreaGroup<L>[]): Map<string, ListLabel> {
  const headings = showsAreas(groups);
  const labels = new Map<string, ListLabel>();
  for (const g of groups) {
    const area = !headings
      ? null
      : g.area
        ? g.area.name
        : g.key === SHARED_WITH_YOU
          ? SHARED_WITH_YOU
          : DEFAULT_AREA;
    for (const { list, name } of g.lists) labels.set(list.id, { area, name });
  }
  return labels;
}

/** The area a list is in (its group's key), or undefined for the Inbox and archived lists */
export function areaOf<L extends AreaList>(groups: AreaGroup<L>[], listId: string) {
  return groups.find((g) => g.lists.some((x) => x.list.id === listId));
}
