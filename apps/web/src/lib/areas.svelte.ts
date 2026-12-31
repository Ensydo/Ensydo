import {
  areaGroups,
  DEFAULT_AREA,
  listLabels,
  SHARED_WITH_YOU,
  showsAreas,
  type AreaGroup,
} from '@ensydo/kernel';
import { m } from './i18n';
import { app } from './app.svelte';
import { changeable } from './changeable';
import type { List } from './tasks';

// Areas (docs/decisions/areas-hold-lists-lists-don-t-nest.md): every list lives in an
// area, lists don't nest.

/** Whether this user owns a list (or it's local: no server, no space info) */
export const ownsList = (id: string) =>
  (app.spaces.find((s) => s.id === id)?.role ?? 'owner') === 'owner';

/**
 * Whether a list shows as a list (the sidebar, search): not one made for a routine (`forRoutine`),
 * whose routine is on the Routines page. One this user may only look at does; it's no place to add
 * or move anything to (`changeable`).
 */
export const listedList = (l: Pick<List, 'forRoutine'>) => !l.forRoutine;

/** The sidebar's areas, each with its lists, in order (core's areaGroups) */
export const sidebarAreas = (lists: List[]): AreaGroup<List>[] =>
  areaGroups(
    lists.filter(listedList),
    ownsList,
    (id) => (app.spaces.find((s) => s.id === id)?.members ?? 1) > 1,
  );

/**
 * (TZUZD20X) This user may only look at the list (a viewer): its owner said so, the server refuses
 * their changes, and so does the engine (`LookOnly`). A list made for a routine they watch
 * (6p0xZrPZ) is one too.
 */
export const onlyLooks = (id: string) => app.spaces.find((s) => s.id === id)?.role === 'viewer';

/** The sidebar's areas for a picker: only lists that can be changed */
export const targetAreas = (lists: List[]) => sidebarAreas(lists.filter(changeable));

/**
 * Whether a new routine can go right into a list: not the Inbox (the user's own has no list), an
 * archived one, one made for a routine or an area (it holds lists alone); nor one the user can
 * only view, whose routine would never leave this device.
 */
export const takesRoutine = (l: List) =>
  !l.inbox && !l.archivedAt && !l.forRoutine && l.kind !== 'area' && !onlyLooks(l.id);

export { showsAreas };

/**
 * The sidebar's keys for its groups, so rows stay the same elements when headings come: the one
 * group shown alone keeps its key both when its area is made (the first sync's "Personal") and
 * when a second area shows. New rows there would take a list's open menu with them.
 */
export function groupKeys() {
  let alone: string | undefined;
  return (groups: readonly { key: string }[], headings: boolean): string[] => {
    if (!headings) alone = groups[0]?.key;
    return groups.map((g) => (g.key === alone ? 'alone' : g.key));
  };
}

/**
 * The areas a new list can go in (New list's Area): this user's own, in the sidebar's order, the
 * first one where a list without an area shows (core's areaGroups).
 */
export const newListAreas = (lists: readonly List[]): List[] =>
  lists
    .filter((l) => l.kind === 'area' && !l.archivedAt && ownsList(l.id))
    .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));

const labels = new WeakMap<readonly List[], Map<string, { area: string | null; name: string }>>();

/**
 * A list's name where it isn't obvious which area it's in: "Personal › Groceries" (Today and
 * Upcoming's list groups, a task's list chip, search; q13). Only its name while there's one
 * place for lists.
 */
export function areaLabel(lists: readonly List[], list: Pick<List, 'id' | 'name'>): string {
  const name = list.name || m.untitled();
  let byId = labels.get(lists);
  if (!byId) {
    byId = listLabels(sidebarAreas(lists as List[]));
    labels.set(lists, byId);
  }
  const area = byId.get(list.id)?.area;
  if (!area) return name;
  const shown =
    area === SHARED_WITH_YOU
      ? m.area_shared_with_you()
      : area === DEFAULT_AREA
        ? m.area_default()
        : area;
  return `${shown} › ${byId.get(list.id)!.name || name}`;
}
