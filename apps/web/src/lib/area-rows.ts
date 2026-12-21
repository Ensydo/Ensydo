import {
  areaGroups,
  SHARED_WITH_YOU,
  showsAreas,
  type AreaGroup,
  type AreaList,
} from '@ensydo/kernel';
import { m } from './i18n';

/**
 * Lists grouped by area (docs/decisions), as rows for the places that list them
 * outside the sidebar: phones' Places, the calendar's lists, Activity's list filter.
 */
export type AreaRow<L extends AreaList> =
  | { kind: 'area'; key: string; group: AreaGroup<L> }
  | { kind: 'list'; list: L; name: string; area: string; depth: 0 | 1 };

/**
 * Each area's heading, then its lists a step in; no headings while there's one place for lists
 * (showsAreas), as in the sidebar. `folded(key)`: an area whose lists are folded away (its
 * heading stays).
 */
export function areaRows<L extends AreaList>(
  groups: AreaGroup<L>[],
  folded: (key: string) => boolean = () => false,
): AreaRow<L>[] {
  const headings = showsAreas(groups);
  return groups.flatMap((g): AreaRow<L>[] => [
    ...(headings ? [{ kind: 'area' as const, key: g.key, group: g }] : []),
    ...(headings && folded(g.key)
      ? []
      : g.lists.map((x) => ({
          kind: 'list' as const,
          list: x.list,
          name: x.name,
          area: g.key,
          depth: headings ? (1 as const) : (0 as const),
        }))),
  ]);
}

/** An area's name as shown: its own, or "Personal" / "Shared with you" for the built-in groups */
export const areaName = (g: AreaGroup<AreaList>) =>
  g.area
    ? g.area.name || m.untitled()
    : g.key === SHARED_WITH_YOU
      ? m.area_shared_with_you()
      : m.area_default();

/**
 * The areas of the lists in `used`, archived and trashed ones too (each where it would be back),
 * with only those lists; an area is kept for its own ID in `used` too. Activity's list filter.
 * `mine` and `shared` as in core's areaGroups.
 */
export function usedAreaGroups<L extends AreaList>(
  lists: L[],
  used: ReadonlySet<string>,
  mine: (id: string) => boolean,
  shared?: (id: string) => boolean,
): AreaGroup<L>[] {
  const byId = new Map(lists.map((l) => [l.id, l]));
  const all = areaGroups(
    lists.map((l) => ({ ...l, archivedAt: null, deletedAt: null })),
    mine,
    shared,
  );
  return all.flatMap((g) => {
    const kept = g.lists
      .filter((x) => used.has(x.list.id))
      .map((x) => ({ list: byId.get(x.list.id)!, name: x.name }));
    const area = g.area ? byId.get(g.area.id)! : null;
    return kept.length || (area && used.has(area.id)) ? [{ ...g, area, lists: kept }] : [];
  });
}
