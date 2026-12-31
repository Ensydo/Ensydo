import type { ListFields } from '../schema';
import type { SyncEngine } from '../sync/engine';
/** Lists with the fields an Undo puts back, by ID. */
export type ListsBack = [id: string, was: Partial<ListFields>][];
/**
 * Archives a list or takes it out of the archive. An area takes the lists right inside it along:
 * into the archive only `withLists` (else let them out of it first), out of it those archived with
 * it. All of them in one write.
 */
export declare function archiveList(
  engine: SyncEngine,
  id: string,
  archived: boolean,
  withLists: boolean,
): Promise<ListsBack>;
/**
 * Moves a list to the trash, `withLists` those inside it, theirs and so on too, in one write.
 * (Without it, let an area's lists out of it first.)
 */
export declare function trashList(
  engine: SyncEngine,
  id: string,
  withLists: boolean,
): Promise<ListsBack>;
/** Moves these lists to the trash, all or none of them (the tour's end). */
export declare function trashLists(engine: SyncEngine, ids: readonly string[]): Promise<ListsBack>;
/** The Undo of `archiveList`, `trashList` and `trashLists`: in one write. Fails, with the
 * others back, for a list that's gone for good since. */
export declare function putBackLists(engine: SyncEngine, back: ListsBack): Promise<void>;
/** Puts a list at place `to` among the lists `shown` (as on screen, with or without it). */
export declare function placeList(
  engine: SyncEngine,
  shown: readonly string[],
  id: string,
  to: number,
): Promise<void>;
/**
 * A new area after the others; first the user's "Personal" one (called `personal`) if they have
 * no area of their own yet. Returns the new area's ID.
 */
export declare function newArea(
  engine: SyncEngine,
  name: string,
  icon: string | null | undefined,
  color: string | null | undefined,
  personal: string,
): Promise<string>;
