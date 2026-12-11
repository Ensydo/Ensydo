/**
 * Calendar subscriptions.
 * Split out of repo.ts, which re-exports all of them.
 */
import { newId } from '../ids';
import {
  FIELD_DEFAULTS,
  PAYLOAD_SCHEMA,
  type CalendarFields,
  type CalendarPayload,
} from '../schema';
import type { SyncEngine } from '../sync/engine';
import { fresh, updateFields } from './write';

export type CalendarValues = Required<CalendarFields>;

/** Adds an external calendar, in the personal space. Returns its ID. */
export async function createCalendar(
  engine: SyncEngine,
  values: Pick<CalendarValues, 'name' | 'color' | 'source' | 'order'> & Partial<CalendarValues>,
): Promise<string> {
  const id = await newId();
  const t = engine.now();
  const all: CalendarValues = {
    hidden: false,
    inToday: true,
    notify: 'off',
    notifyAllDay: true,
    viaServer: true,
    deletedAt: null,
    ...values,
  };
  const payload: CalendarPayload = {
    type: 'calendar',
    schema: PAYLOAD_SCHEMA,
    ...fresh<CalendarFields>(all, t, FIELD_DEFAULTS.calendar),
  };
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, () => payload);
  return id;
}

/** Changes a calendar; removing one sets deletedAt. */
export const updateCalendar = (engine: SyncEngine, id: string, changes: Partial<CalendarValues>) =>
  updateFields(engine, 'calendar', id, changes);
