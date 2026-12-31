import { type HabitFields, type HabitMode, type HabitPrefsFields } from '../schema';
import { type HabitData, type ResolvedHabit } from '../habits';
import { type HabitOften, type HabitWho } from '../routines';
import type { SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
/**
 * A habit's own parts, which everyone it's shared with sees. The routine's parts (routines.ts):
 * `kind`, `often` (how often; give it instead of `goal`, which is then written for older
 * clients by `goalFor`), `amount` (null: once) and `who` (a chore's in a list; null: anyone).
 */
export type HabitValues = Required<
  Pick<
    HabitFields,
    'name' | 'description' | 'icon' | 'color' | 'goal' | 'startDate' | 'deletedAt' | 'mode'
  >
> & {
  /** Who made it (user ID); createHabit writes the user unless given (a move keeps the original's) */
  createdBy: string | null;
  kind: 'build' | 'avoid' | 'chore';
  often: HabitOften;
  amount: NonNullable<HabitFields['amount']> | null;
  who: HabitWho | null;
};
/** This user's parts of a habit (habitPrefs): reminders and where it sits */
export type HabitPrefsValues = Required<Omit<HabitPrefsFields, 'habit'>>;
/**
 * Adds a habit: the user's own (personal space), or in a list, shared with its members (`mode`:
 * whose check-ins count). Its order, reminders and category go to the user's habitPrefs. Returns
 * its ID.
 */
export declare function createHabit(
  engine: SyncEngine,
  values: Pick<HabitValues, 'name' | 'startDate'> & {
    order: string;
  } & Partial<HabitValues & HabitPrefsValues>,
  listId?: string | null,
): Promise<string>;
/** Changes a habit: its own parts for everyone, reminders, order, category and archived for this user. `was`: the text its `description` was typed over; what came into it since stays. */
export declare function updateHabit(
  engine: SyncEngine,
  id: string,
  changes: Partial<HabitValues & HabitPrefsValues>,
  was?: string,
): Promise<void>;
/** A change to a day's check-ins: how much, skipped, whom it's for (null: oneself). */
export type CheckinChange = {
  count?: number;
  skipped?: boolean;
  for?: string | null;
};
/**
 * Sets a day's check-ins of a habit, the user's own: how much, or skipped, and `for` whom (a
 * member's user ID: done for them, credited to them; null: oneself). They go to the user's
 * habitLog for the year, in the habit's space: nobody writes into someone else's. `for` is the
 * day's, and stays until set again: a tap done by oneself on a day logged for someone sends
 * `for: null`.
 */
export declare function setCheckin(
  engine: SyncEngine,
  id: string,
  date: string,
  change: CheckinChange,
): Promise<void>;
/**
 * Sets a day of the track the user sees (`ResolvedHabit.data`, the view's `Habit.data`): a
 * Together habit's count is everyone's, so the user's own becomes what's left of it after the
 * others' (never below 0). `own` and `tapped` (an Undo's, `dayAsItWas`): the user's own before the
 * tap and after it; what the tap changed is taken back.
 */
export declare function setHabitDay(
  engine: SyncEngine,
  habit: Pick<ResolvedHabit, 'id' | 'listId' | 'mode' | 'byPerson'> & {
    data: HabitData;
  },
  date: string,
  change: CheckinChange & { own?: number; tapped?: number },
): Promise<void>;
/** Joins an Each-of-us habit (or leaves it: the user's check-ins stay, for when they're back). */
export declare const joinHabit: (engine: SyncEngine, id: string, on: boolean) => Promise<void>;
/**
 * Moves what personal habits from before the habit split kept in the habit record into the records
 * that hold them since (docs/decisions.md): its check-ins into this user's habitLog
 * per year, each day with its own times (merged with what the log has), and its reminders,
 * order, category and archived into habitPrefs where they're newer than what's there. Nothing
 * reads them from the habit record anymore. Adds and changes only those records (the habit's
 * old values stay, unread), and writes nothing once done, so every device may run it after each
 * sync. True when it wrote something. `records`: the local records, when the caller keeps them
 * open already (the app does): spares opening every record of the personal space after each sync
 * (MGrNUS0B).
 */
export declare function foldOldHabits(
  engine: SyncEngine,
  records?: readonly LocalRecord[],
): Promise<boolean>;
/** A habit's records: the habit, this user's habitPrefs, its habitLogs; resolved for this user. */
export declare function habitOf(engine: SyncEngine, id: string): Promise<ResolvedHabit | null>;
/**
 * Checks in once more today (or on `date`), up to the day's goal: what a reminder's Done does.
 * Returns whether it did (false: done or skipped already, or no such habit).
 */
export declare function checkInOnce(engine: SyncEngine, id: string, date: string): Promise<boolean>;
/**
 * Moves a habit into a list (`mode`: whose check-ins count there), to another, or out of one
 * into the personal space (`listId` null). Like moving a task, it's a copy plus a purge: a new
 * habit in the target space with its check-ins, the user's parts under the new ID. What comes
 * along: from the personal space, the user's check-ins (as theirs); from one list to another,
 * everyone's as they were; out of a list, the track the user saw (a Together habit's sum, or
 * their own). `place`: where it was dropped there, this user's, in the same write. Fails for a
 * list that takes no routine (gone, archived, in the trash, an area, the Inbox, view-only). A list
 * made for it (`forRoutine`) that it leaves empty goes to the trash, unless `goingInto` says
 * something else is on its way there. Returns the new ID.
 */
export declare function moveHabit(
  engine: SyncEngine,
  id: string,
  listId: string | null,
  mode?: HabitMode,
  place?: Partial<Pick<HabitPrefsValues, 'order' | 'category'>>,
  goingInto?: (listId: string) => boolean,
): Promise<string>;
/**
 * Moves a habit into a new list of its own called `name`, after the others and marked as made for
 * it (what Share does for people no list of the user's has). Returns the list's ID and the
 * habit's new one.
 */
export declare function moveHabitToOwnList(
  engine: SyncEngine,
  id: string,
  name: string,
  mode: HabitMode,
): Promise<[listId: string, id: string]>;
/**
 * Sets a habit's description, on one line, typed over `was`: what came into it since stays.
 * Nothing is written when it says that already.
 */
export declare function describeHabit(
  engine: SyncEngine,
  id: string,
  text: string,
  was?: string,
): Promise<void>;
/** Adds a habit category (a heading on the Habits page), in the personal space. Returns its ID. */
export declare function createHabitCategory(
  engine: SyncEngine,
  values: {
    name: string;
    order: string;
  },
): Promise<string>;
/** A new habit category after the others. Returns its ID. */
export declare function addHabitCategory(engine: SyncEngine, name: string): Promise<string>;
/** Renames a habit category; an emptied or unchanged name writes nothing. */
export declare function renameHabitCategory(
  engine: SyncEngine,
  id: string,
  name: string,
): Promise<void>;
/**
 * Puts a habit category at place `to` among those `shown`: as on screen before the move, or
 * without it (`to` counts the others).
 */
export declare function placeHabitCategory(
  engine: SyncEngine,
  shown: readonly string[],
  id: string,
  to: number,
): Promise<void>;
/**
 * Deletes a habit category, or brings it back; its habits keep pointing at it and show without
 * one meanwhile. Purged after TRASH_DAYS.
 */
export declare function setHabitCategoryGone(
  engine: SyncEngine,
  id: string,
  gone: boolean,
  now?: number,
): Promise<void>;
