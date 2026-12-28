import {
  type ListFields,
  type ListPayload,
  type SectionFields,
  type SectionPayload,
} from '../schema';
import { type SyncEngine } from '../sync/engine';
/**
 * Creates a list: a new space with its own key (a record in the personal space); the list record's
 * ID is the space ID. It comes with its ID key (ListFields.idKey), for member and habit log IDs.
 */
export declare function createList(
  engine: SyncEngine,
  values: {
    name: string;
    order: string;
    inbox?: boolean;
    forRoutine?: boolean;
  },
  /** Its ID, when it's worked out (foldedAreaId); else a new one */
  id?: string,
): Promise<string>;
/** A new list's payload as `createList` writes it (with its `idKey`), its values stamped `t` */
export declare const listPayload: (
  values: Partial<ListFields> & {
    name: string;
  },
  t: string,
) => ListPayload;
export type ListValues = Required<ListFields>;
export type SectionValues = Required<SectionFields>;
/** Adds a section (a heading that groups tasks) to a list. */
export declare function createSection(
  engine: SyncEngine,
  listId: string,
  values: {
    name: string;
    order: string;
  },
  /** Its ID, chosen ahead (an edit shown before it's stored) */
  id?: string,
): Promise<string>;
/** A new section's payload as `createSection` writes it, its values stamped `t` */
export declare const sectionPayload: (
  values: {
    name: string;
    order: string;
  },
  t: string,
) => SectionPayload;
export declare const updateSection: (
  engine: SyncEngine,
  id: string,
  changes: Partial<SectionValues>,
) => Promise<void>;
/** Deletes a section; its tasks keep pointing at it (restoring brings them back), it is purged after TRASH_DAYS. */
export declare const deleteSection: (engine: SyncEngine, id: string) => Promise<void>;
/** `was`: the text its `description` was typed over; what came into it since stays. */
export declare const updateList: (
  engine: SyncEngine,
  id: string,
  changes: Partial<Omit<ListValues, 'inbox'>>,
  was?: string,
) => Promise<void>;
/** Moves a list with its items to the trash. */
export declare const deleteList: (engine: SyncEngine, id: string) => Promise<void>;
/**
 * Marks the lists Share made for a routine before the mark existed (`forRoutine`, 2026-12-04):
 * `true` on those, `false` on the user's other shared lists, so each is guessed once. Every list
 * made since carries the field (`listPayload` always writes it), so only a list record that never
 * had it is guessed: one from before, or one an older app version made (its Share still makes
 * routine lists without the mark), never a list of the user's own that only looks like one. A
 * routine's list, by the guess: the user's own, shared (Share always invited someone), named
 * after the one routine in it, holding nothing else (no tasks, not even in the trash, no notes,
 * sections or lists inside it). Only the owner writes; the other members see the mark once it
 * syncs. Runs after every sync (a list that arrives later, from a restored backup or a device
 * that was offline, is marked too), so it reads only the lists' own records, and a list's other
 * records only for a list still unguessed (none, once done): it ran on the main thread over every
 * record on every sync before. True when it marked one as a routine's.
 */
export declare function markRoutineLists(engine: SyncEngine): Promise<boolean>;
