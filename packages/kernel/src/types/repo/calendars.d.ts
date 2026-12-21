import { type CalendarFields } from '../schema';
import type { SyncEngine } from '../sync/engine';
export type CalendarValues = Required<CalendarFields>;
/** Adds an external calendar, in the personal space. Returns its ID. */
export declare function createCalendar(
  engine: SyncEngine,
  values: Pick<CalendarValues, 'name' | 'color' | 'source' | 'order'> & Partial<CalendarValues>,
): Promise<string>;
/** Changes a calendar; removing one sets deletedAt. */
export declare const updateCalendar: (
  engine: SyncEngine,
  id: string,
  changes: Partial<CalendarValues>,
) => Promise<void>;
