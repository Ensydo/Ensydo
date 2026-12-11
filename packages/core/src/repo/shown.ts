/**
 * What a local edit will store, worked out on the records a client has in memory, so it can show
 * the edit before the write is done (the web app's pending changes: apps/web workspace/pending.ts,
 * gMAtEoIl). Made with the same pure steps the writes take (changedBy, splitEnd, normalize), not a
 * second copy of them, so what shows at once is what the read-back brings.
 */
import { MERGE_STRATEGIES, normalize } from '../merge';
import type { FieldPayload, ItemFields, Payload } from '../schema';
import type { LocalRecord } from '../sync/storage';
import { splitEnd } from './items';
import { changedBy } from './write';

/** One part of what an edit stores */
export type ShownChange =
  /**
   * Field changes of a stored record (an item, list, section, ...), as `updateItem` and
   * `updateFields` write them; `spaceId`: it goes to that list (a move: the copy that's stored
   * gets a new ID, which comes with the read-back). Worked out from its fields as they show when
   * `fields` is a function (core's completeChanges, skipChanges).
   */
  | { id: string; fields: ShownFields; spaceId?: string }
  /** A new record, as the engine will store it (`newRecord`) */
  | { record: LocalRecord }
  /** A record that goes (purged) */
  | { gone: string };

/** Field changes, or what works them out from the record's fields as they are */
export type ShownFields =
  | Record<string, unknown>
  | ((fields: ItemFields & Record<string, unknown>) => Record<string, unknown>);

/** The record a change is about */
export const changedId = (c: ShownChange): string =>
  'gone' in c ? c.gone : 'record' in c ? c.record.id : c.id;

const hasFields = (p: Payload | null): p is FieldPayload => !!p && p.type in MERGE_STRATEGIES;

/**
 * Times for values changed in memory only: the view doesn't read them, and the stored record gets
 * its own (a stamp here would only push the HLC on).
 */
const kept = (previous: string) => previous;

/**
 * `rec` with `change`'s fields set as the write sets them, by the user `me` (their personal
 * space ID: who assigned, who completed). Not a record with fields (a key): as it is.
 */
export function withShownFields(
  rec: LocalRecord,
  change: { fields: ShownFields; spaceId?: string },
  me: string,
): LocalRecord {
  const p = rec.payload;
  if (!hasFields(p)) return rec;
  const given =
    typeof change.fields === 'function'
      ? change.fields(p.fields as ItemFields & Record<string, unknown>)
      : change.fields;
  const asked = p.type === 'item' ? splitEnd(given) : given;
  const payload = normalize(changedBy(me, p, asked, kept));
  return { ...rec, ...(change.spaceId ? { spaceId: change.spaceId } : {}), payload };
}

/** A new record as `engine.write` stores it (not on the server yet) */
export function newRecord(
  ref: { id: string; spaceId: string; keyId: string },
  payload: Payload,
): LocalRecord {
  return {
    ...ref,
    payload: normalize(payload),
    seq: 0,
    dirty: true,
    rev: 1,
    synced: null,
    pending: null,
  };
}

/**
 * Two versions of a record show the same: the same space and values, whatever their times (a
 * change worked out in memory and the one stored by the write).
 */
export function sameShown(a: LocalRecord | undefined, b: LocalRecord | undefined): boolean {
  if (!a || !b) return a === b;
  return a.id === b.id && a.spaceId === b.spaceId && sameValues(a.payload, b.payload);
}

/** Deep equality, leaving out times (`t`, `ts`: Stamped) */
function sameValues(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const y = b as unknown[];
    return a.length === y.length && a.every((v, i) => sameValues(v, y[i]));
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = (o: Record<string, unknown>) =>
    Object.keys(o).filter((k) => k !== 't' && k !== 'ts' && o[k] !== undefined);
  const kx = keys(x);
  const ky = keys(y);
  return kx.length === ky.length && kx.every((k) => sameValues(x[k], y[k]));
}
