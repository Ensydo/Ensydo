/**
 * Synced settings and what is derived from them: the default reminder, avatars.
 * Split out of repo.ts, which re-exports all of them.
 */
import { settingsRecordId } from '../keys';
import { PAYLOAD_SCHEMA, type Due, type SettingsFields, type SettingsPayload } from '../schema';
import { setFields } from '../merge';
import type { SyncEngine } from '../sync/engine';
import type { ItemValues } from './items';

export type SettingsValues = Required<SettingsFields>;

/** Changes the user's synced settings; the record is created on the first change. */
export async function updateSettings(
  engine: SyncEngine,
  changes: Partial<SettingsValues>,
): Promise<void> {
  const id = await settingsRecordId(engine);
  const next = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) => {
    const prev: SettingsPayload =
      cur?.type === 'settings'
        ? cur
        : { type: 'settings', schema: PAYLOAD_SCHEMA, t: next(''), fields: {} };
    return setFields(prev, changes, next);
  });
}

/**
 * The automatic reminder (settings' `defaultReminder`, minutes relative to the time): a change
 * that gives a task a time when it had none gets it, unless the task has reminders or the change
 * sets some. `task` is null for a new task.
 */
export function withDefaultReminder<C extends Partial<ItemValues>>(
  task: { start: Due | null; reminders: number[] } | null,
  changes: C,
  minutes: number | null | undefined,
): C {
  if (minutes === null || minutes === undefined) return changes;
  const start = changes.start !== undefined ? changes.start : (task?.start ?? null);
  if (!start?.time || task?.start?.time) return changes;
  const reminders = changes.reminders ?? task?.reminders ?? [];
  if (reminders.length) return changes;
  return { ...changes, reminders: [minutes] };
}

/**
 * The automatic reminder of someone who never picked one (task 93x0Zqy4): at
 * the task's time. A `null` in the settings record is an explicit "None" and stays.
 */
export const DEFAULT_REMINDER = 0;

/** The user's automatic reminder (settings' `defaultReminder`): null is none, missing the default. */
export function defaultReminderOf(
  fields: { defaultReminder?: number | null } | null,
): number | null {
  const picked = fields?.defaultReminder;
  return picked === undefined ? DEFAULT_REMINDER : picked;
}

/** The user's automatic reminder (settings' `defaultReminder`), from their settings record. */
export async function defaultReminder(engine: SyncEngine): Promise<number | null> {
  const r = await engine.personalRecord(await settingsRecordId(engine));
  return defaultReminderOf(r?.payload?.type === 'settings' ? r.payload.fields : null);
}

/** The user's synced settings as stored now (null: no settings record yet). */
export async function settingsFields(engine: SyncEngine): Promise<SettingsFields | null> {
  const r = await engine.personalRecord(await settingsRecordId(engine));
  return r?.payload?.type === 'settings' ? r.payload.fields : null;
}

/** The profile picture the user uploaded (settings' `ownAvatar`), kept while their profile shows another. */
export async function ownAvatar(engine: SyncEngine): Promise<string | null> {
  const r = await engine.personalRecord(await settingsRecordId(engine));
  return r?.payload?.type === 'settings' ? (r.payload.fields.ownAvatar ?? null) : null;
}
