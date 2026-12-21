import { DEFAULT_AREA, SHARED_WITH_YOU } from '../data/areas';
export { DEFAULT_AREA, SHARED_WITH_YOU };
import type { List } from './view';
export interface AreaGroup<L extends AreaList = List> {
  /** An area's ID, SHARED_WITH_YOU or DEFAULT_AREA */
  key: string;
  /** The area (an area record, or a list from before areas with lists inside); null for the others */
  area: L | null;
  /** Not an area yet: a list from before areas, shown as one until foldAreas makes it one */
  legacy: boolean;
  /** Its lists in order, each with its name as shown in it */
  lists: {
    list: L;
    name: string;
  }[];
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
/**
 * The sidebar's areas and their lists, in order. `mine(id)`: whether this user owns a list (a
 * list someone else shared with them alone, not filed into one of their areas, goes to "Shared
 * with you"). Lists with no area that are this user's show in their first own area that isn't
 * shared (`shared(id)`: they'd look shared there), or in a "Personal" area (DEFAULT_AREA) while
 * they have none. The Inbox, archived and trashed lists are left out.
 */
export declare function areaGroups<L extends AreaList>(
  lists: L[],
  mine: (id: string) => boolean,
  shared?: (id: string) => boolean,
): AreaGroup<L>[];
/** Whether area headings show: only with more than one place for lists */
export declare const showsAreas: (groups: AreaGroup<AreaList>[]) => boolean;
/** Each list's label (area and name as shown), by list ID, for the places lists are named */
export declare function listLabels<L extends AreaList>(
  groups: AreaGroup<L>[],
): Map<string, ListLabel>;
/** The area a list is in (its group's key), or undefined for the Inbox and archived lists */
export declare function areaOf<L extends AreaList>(
  groups: AreaGroup<L>[],
  listId: string,
): AreaGroup<L> | undefined;
