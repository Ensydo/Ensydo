import { type CalendarFields } from '../schema';
import type { SyncEngine } from '../sync/engine';
export type CalendarValues = Required<CalendarFields>;
/** Writes a new calendar with these values, in the personal space (`addCalendar` adds one by its link). Returns its ID. */
export declare function createCalendar(
  engine: SyncEngine,
  values: Pick<CalendarValues, 'name' | 'color' | 'source' | 'order'> & Partial<CalendarValues>,
): Promise<string>;
/**
 * Adds an external calendar by its link, after the others, called the first of `names` that isn't
 * blank. Returns its ID.
 */
export declare function addCalendar(
  engine: SyncEngine,
  url: string,
  names: string[],
  color: string,
  viaServer: boolean,
): Promise<string>;
/** Shows and hides calendars in one write: only those there that switch. */
export declare function showCalendars(
  engine: SyncEngine,
  show: string[],
  hide: string[],
): Promise<void>;
/**
 * Changes a calendar; removing one sets deletedAt. A name is trimmed, an empty one leaves the
 * calendar's. One gone for good stays gone, without an error.
 */
export declare const updateCalendar: (
  engine: SyncEngine,
  id: string,
  changes: Partial<CalendarValues>,
) => Promise<void>;
