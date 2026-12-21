import type { ItemFields, Payload } from '../schema';
import type { LocalRecord } from '../sync/storage';
/** One part of what an edit stores */
export type ShownChange =
  /**
   * Field changes of a stored record (an item, list, section, ...), as `updateItem` and
   * `updateFields` write them; `spaceId`: it goes to that list (a move: the copy that's stored
   * gets a new ID, which comes with the read-back). Worked out from its fields as they show when
   * `fields` is a function (core's completeChanges, skipChanges).
   */
  | {
      id: string;
      fields: ShownFields;
      spaceId?: string;
    }
  /** A new record, as the engine will store it (`newRecord`) */
  | {
      record: LocalRecord;
    }
  /** A record that goes (purged) */
  | {
      gone: string;
    };
/** Field changes, or what works them out from the record's fields as they are */
export type ShownFields =
  | Record<string, unknown>
  | ((fields: ItemFields & Record<string, unknown>) => Record<string, unknown>);
/** The record a change is about */
export declare const changedId: (c: ShownChange) => string;
/**
 * `rec` with `change`'s fields set as the write sets them, by the user `me` (their personal
 * space ID: who assigned, who completed). Not a record with fields (a key): as it is.
 */
export declare function withShownFields(
  rec: LocalRecord,
  change: {
    fields: ShownFields;
    spaceId?: string;
  },
  me: string,
): LocalRecord;
/** A new record as `engine.write` stores it (not on the server yet) */
export declare function newRecord(
  ref: {
    id: string;
    spaceId: string;
    keyId: string;
  },
  payload: Payload,
): LocalRecord;
/**
 * Two versions of a record show the same: the same space and values, whatever their times (a
 * change worked out in memory and the one stored by the write).
 */
export declare function sameShown(a: LocalRecord | undefined, b: LocalRecord | undefined): boolean;
