import { DEFAULT_REMINDER } from '../../data/repo/settings';
export { DEFAULT_REMINDER };
import { type Due, type SettingsFields } from '../schema';
import type { SyncEngine } from '../sync/engine';
import type { ItemValues } from './items';
export type SettingsValues = Required<SettingsFields>;
/** Changes the user's synced settings; the record is created on the first change. */
export declare function updateSettings(
  engine: SyncEngine,
  changes: Partial<SettingsValues>,
): Promise<void>;
/**
 * The automatic reminder (settings' `defaultReminder`, minutes relative to the time): a change
 * that gives a task a time when it had none gets it, unless the task has reminders or the change
 * sets some. `task` is null for a new task.
 */
export declare function withDefaultReminder<C extends Partial<ItemValues>>(
  task: {
    start: Due | null;
    reminders: number[];
  } | null,
  changes: C,
  minutes: number | null | undefined,
): C;
/** The user's automatic reminder (settings' `defaultReminder`): null is none, missing the default. */
export declare function defaultReminderOf(
  fields: {
    defaultReminder?: number | null;
  } | null,
): number | null;
/** The user's automatic reminder (settings' `defaultReminder`), from their settings record. */
export declare function defaultReminder(engine: SyncEngine): Promise<number | null>;
/** The user's synced settings as stored now (null: no settings record yet). */
export declare function settingsFields(engine: SyncEngine): Promise<SettingsFields | null>;
/** The profile picture the user uploaded (settings' `ownAvatar`), kept while their profile shows another. */
export declare function ownAvatar(engine: SyncEngine): Promise<string | null>;
