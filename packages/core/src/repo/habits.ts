/**
 * Habits: their per-user prefs, check-ins (habit logs), moving between modes, categories.
 * Split out of repo.ts, which re-exports all of them.
 */
import { newId } from '../ids';
import { habitLogRecordId, habitPrefsRecordId } from '../keys';
import {
  FIELD_DEFAULTS,
  PAYLOAD_SCHEMA,
  type HabitCategoryFields,
  type HabitCategoryPayload,
  type HabitCheckin,
  type HabitFields,
  type HabitLogFields,
  type HabitLogPayload,
  type HabitMode,
  type HabitPayload,
  type HabitPrefsFields,
  type HabitPrefsPayload,
} from '../schema';
import { resolveHabit, type HabitData, type HabitDays, type ResolvedHabit } from '../habits';
import { dayProgress, goalFor, routineOf, type HabitOften, type HabitWho } from '../routines';
import { mergePayloads, payloadsEqual, setEntry, setFields, timeOf } from '../merge';
import type { SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
import { fresh, keyIdFor, updateFields, updateEntries } from './write';
import { currentDate, currentTime } from '../host';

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
const PREFS_KEYS = ['reminders', 'order', 'category', 'archivedAt'] as const;

/**
 * The changes split into the habit's own and this user's (habitPrefs). A new `often` or `kind`
 * brings the `goal` older clients show along (unless one is given), from the routine it makes
 * with `current`'s other parts.
 */
function splitHabit(
  changes: Partial<HabitValues & HabitPrefsValues>,
  current?: { fields: HabitFields; t: string; ts?: Record<string, string> },
) {
  if ((changes.often || changes.kind) && !changes.goal) {
    // How often it is now (an old goal or one an older client set after `often` included), so a
    // switch of kind keeps it, written out along with the goal.
    const now = current ? routineOf(current.fields, current).often : undefined;
    const r = routineOf({
      goal: current?.fields.goal ?? { per: 'day', count: 1 },
      kind: changes.kind ?? current?.fields.kind,
      often: changes.often ?? now,
    });
    changes = { ...changes, often: changes.often ?? r.often, goal: goalFor(r.kind, r.often) };
  }
  const own: Record<string, unknown> = {};
  const mine: Record<string, unknown> = {};
  for (const [k, value] of Object.entries(changes))
    if (value !== undefined)
      ((PREFS_KEYS as readonly string[]).includes(k) ? mine : own)[k] = value;
  return { own, mine };
}

/** A habit's record and its space's current key. */
async function habitRef(engine: SyncEngine, id: string) {
  const record = await engine.storage.get(id);
  if (record?.payload?.type !== 'habit') throw new Error(`No habit ${id}`);
  const keyId = (await engine.currentKeyId(record.spaceId)) ?? record.keyId;
  return { record: record as LocalRecord & { payload: HabitPayload }, keyId };
}

/**
 * What a space's habit log IDs are keyed with (SyncEngine.spaceIdKey): the user's ID key, or the
 * list's, set now where it has none.
 */
async function logKey(engine: SyncEngine, spaceId: string): Promise<Uint8Array> {
  const key = await engine.spaceIdKey(spaceId, { create: true });
  if (!key) throw new Error(`No ID key for list ${spaceId}`);
  return key;
}

/** Writes this user's parts of a habit (its habitPrefs record, made when missing). */
async function setHabitPrefs(engine: SyncEngine, habit: string, changes: Record<string, unknown>) {
  if (!Object.keys(changes).length) return;
  const id = await habitPrefsRecordId(engine, habit);
  const next = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) =>
    cur?.type === 'habitPrefs'
      ? setFields(cur, changes, next)
      : ({
          type: 'habitPrefs',
          schema: PAYLOAD_SCHEMA,
          // Written even at their defaults: they stand for newer values than a habit's old ones.
          ...{ t: next(''), fields: { habit, ...changes } },
        } as HabitPrefsPayload),
  );
}

/**
 * Adds a habit: the user's own (personal space), or in a list, shared with its members (`mode`:
 * whose check-ins count). Its order, reminders and category go to the user's habitPrefs. Returns
 * its ID.
 */
export async function createHabit(
  engine: SyncEngine,
  values: Pick<HabitValues, 'name' | 'startDate'> & { order: string } & Partial<
      HabitValues & HabitPrefsValues
    >,
  listId: string | null = null,
): Promise<string> {
  const id = await newId();
  const t = engine.now();
  const { own, mine } = splitHabit(values);
  delete own.mode;
  const spaceId = listId ?? engine.personalSpace;
  const fields: Record<string, unknown> = {
    goal: { per: 'day', count: 1 },
    ...own,
    createdBy: values.createdBy ?? engine.personalSpace,
    order: values.order,
  };
  const payload: HabitPayload = {
    type: 'habit',
    schema: PAYLOAD_SCHEMA,
    ...fresh<HabitFields>(fields, t, FIELD_DEFAULTS.habit),
  };
  if (listId) {
    // Always written, so a list's habit says so even to a client that doesn't know the default.
    const mode = values.mode ?? 'together';
    payload.fields.mode = mode;
    // Who makes an Each-of-us habit is in it.
    if (mode === 'each')
      payload.fields.joined = { [engine.personalSpace]: { t, fields: { on: true } } };
  }
  const keyId = listId ? await keyIdFor(engine, listId) : 'master';
  const prefsId = await habitPrefsRecordId(engine, id);
  const prefs: HabitPrefsPayload = {
    type: 'habitPrefs',
    schema: PAYLOAD_SCHEMA,
    ...fresh<HabitPrefsFields>({ habit: id, ...mine }, t, FIELD_DEFAULTS.habitPrefs),
  };
  await engine.writeMany(
    [
      { spaceId, id, keyId },
      { spaceId: engine.personalSpace, id: prefsId, keyId: 'master' },
    ],
    (_, ref) => (ref.id === id ? payload : prefs),
  );
  return id;
}

/** Changes a habit: its own parts for everyone, reminders, order, category and archived for this user. */
export async function updateHabit(
  engine: SyncEngine,
  id: string,
  changes: Partial<HabitValues & HabitPrefsValues>,
): Promise<void> {
  const cur = changes.often || changes.kind ? await engine.storage.get(id) : null;
  const { own, mine } = splitHabit(
    changes,
    cur?.payload?.type === 'habit' ? cur.payload : undefined,
  );
  if (Object.keys(own).length) await updateFields(engine, 'habit', id, own);
  await setHabitPrefs(engine, id, mine);
}

/** The year a day's check-ins are logged under. */
const yearOf = (date: string) => Number(date.slice(0, 4));

/** A change to a day's check-ins: how much, skipped, whom it's for (null: oneself). */
export type CheckinChange = { count?: number; skipped?: boolean; for?: string | null };

/** A day's check-in as a log entry, every value stamped `t` (zeros too: they outvote older counts). */
const dayEntry = (change: CheckinChange, t: string) => ({
  t,
  fields: change,
});

/**
 * Sets a day's check-ins of a habit, the user's own: how much, or skipped, and `for` whom (a
 * member's user ID: done for them, credited to them; null: oneself). They go to the user's
 * habitLog for the year, in the habit's space: nobody writes into someone else's. `for` is the
 * day's, and stays until set again: a tap done by oneself on a day logged for someone sends
 * `for: null`.
 */
export async function setCheckin(
  engine: SyncEngine,
  id: string,
  date: string,
  change: CheckinChange,
): Promise<void> {
  const { record, keyId } = await habitRef(engine, id);
  const user = engine.personalSpace;
  const year = yearOf(date);
  const logId = await habitLogRecordId(await logKey(engine, record.spaceId), id, user, year);
  const next = engine.editClock();
  await engine.write({ spaceId: record.spaceId, id: logId, keyId }, (cur) => {
    const log: HabitLogPayload =
      cur?.type === 'habitLog'
        ? cur
        : {
            type: 'habitLog',
            schema: PAYLOAD_SCHEMA,
            ...fresh<HabitLogFields>({ habit: id, user, year }, next(''), {}),
          };
    const days = { ...log.fields.days };
    const old = days[date];
    days[date] = old ? setEntry(old, change, next) : dayEntry(change, next(''));
    return setFields(log, { days }, next);
  });
}

/**
 * Sets a day of the track the user sees (`ResolvedHabit.data`, the view's `Habit.data`): a
 * Together habit's count is everyone's, so the user's own becomes what's left of it after the
 * others' (never below 0).
 */
export function setHabitDay(
  engine: SyncEngine,
  habit: Pick<ResolvedHabit, 'id' | 'listId' | 'mode' | 'byPerson'> & { data: HabitData },
  date: string,
  change: CheckinChange,
): Promise<void> {
  if (!habit.listId || habit.mode !== 'together' || change.count === undefined)
    return setCheckin(engine, habit.id, date, change);
  const total = habit.data.checkins[date]?.count ?? 0;
  const own = habit.byPerson[engine.personalSpace]?.[date]?.count ?? 0;
  return setCheckin(engine, habit.id, date, {
    ...change,
    count: Math.max(0, change.count - (total - own)),
  });
}

/** Joins an Each-of-us habit (or leaves it: the user's check-ins stay, for when they're back). */
export const joinHabit = (engine: SyncEngine, id: string, on: boolean) =>
  updateEntries(engine, id, 'joined', { [engine.personalSpace]: { on } }, (c) => c, currentTime());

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
export async function foldOldHabits(
  engine: SyncEngine,
  records?: readonly LocalRecord[],
): Promise<boolean> {
  const me = engine.personalSpace;
  let wrote = false;
  for (const r of records ?? (await engine.storage.bySpace(me))) {
    if (r.spaceId !== me || r.payload?.type !== 'habit') continue;
    const habit = r.payload;
    const { id } = r;
    const { keyId } = await habitRef(engine, id);
    const byYear = new Map<number, NonNullable<HabitLogFields['days']>>();
    for (const [date, entry] of Object.entries(habit.fields.checkins ?? {}))
      byYear.set(yearOf(date), { ...byYear.get(yearOf(date)), [date]: entry });
    for (const [year, days] of byYear) {
      const logId = await habitLogRecordId(await engine.idKey(), id, me, year);
      const cur = (await engine.personalRecord(logId))?.payload;
      const old: HabitLogPayload = {
        type: 'habitLog',
        schema: PAYLOAD_SCHEMA,
        t: cur?.t ?? habit.t,
        fields: { habit: id, user: me, year, days },
      };
      const merged = cur?.type === 'habitLog' ? mergePayloads(cur, old) : old;
      if (cur && payloadsEqual(cur, merged)) continue;
      await engine.write({ spaceId: me, id: logId, keyId }, (now) =>
        now?.type === 'habitLog' ? mergePayloads(now, old) : old,
      );
      wrote = true;
    }
    const prefsId = await habitPrefsRecordId(engine, id);
    const prefs = (await engine.personalRecord(prefsId))?.payload;
    const own = prefs?.type === 'habitPrefs' ? prefs : null;
    const changes: Record<string, unknown> = {};
    for (const name of PREFS_KEYS)
      if (
        name in habit.fields &&
        (!own || !(name in own.fields) || timeOf(own, name) < timeOf(habit, name))
      )
        changes[name] = habit.fields[name];
    if (!Object.keys(changes).length) continue;
    await setHabitPrefs(engine, id, changes);
    wrote = true;
  }
  return wrote;
}

/** A habit's records: the habit, this user's habitPrefs, its habitLogs; resolved for this user. */
export async function habitOf(engine: SyncEngine, id: string): Promise<ResolvedHabit | null> {
  const record = await engine.storage.get(id);
  if (record?.payload?.type !== 'habit') return null;
  const prefs = (await engine.personalRecord(await habitPrefsRecordId(engine, id)))?.payload;
  const logs = (await engine.storage.bySpace(record.spaceId)).flatMap((r) =>
    r.payload?.type === 'habitLog' && r.payload.fields.habit === id ? [r.payload.fields] : [],
  );
  return resolveHabit(
    {
      id,
      spaceId: record.spaceId,
      listId: record.spaceId === engine.personalSpace ? null : record.spaceId,
      fields: record.payload.fields,
      stamps: record.payload,
      prefs: prefs?.type === 'habitPrefs' ? prefs : null,
      logs,
    },
    engine.personalSpace,
  );
}

/**
 * Checks in once more today (or on `date`), up to the day's goal: what a reminder's Done does.
 * Returns whether it did (false: done or skipped already, or no such habit).
 */
export async function checkInOnce(engine: SyncEngine, id: string, date: string): Promise<boolean> {
  const h = await habitOf(engine, id);
  if (!h) return false;
  const day = h.data.checkins[date];
  // A reminder never logs a slip.
  if (h.routine.kind === 'avoid') return false;
  if (day?.skipped || (day?.count ?? 0) >= dayProgress(h.data, date).need) return false;
  // Together: this user's own count goes up (the others' stay theirs), by one tap's step.
  const own = h.listId ? (h.byPerson[engine.personalSpace]?.[date]?.count ?? 0) : (day?.count ?? 0);
  await setCheckin(engine, id, date, { count: own + h.routine.amount.step });
  return true;
}

/**
 * Moves a habit into a list (`mode`: whose check-ins count there), to another, or out of one
 * into the personal space (`listId` null). Like moving a task, it's a copy plus a purge: a new
 * habit in the target space with its check-ins, the user's parts under the new ID. What comes
 * along: from the personal space, the user's check-ins (as theirs); from one list to another,
 * everyone's as they were; out of a list, the track the user saw (a Together habit's sum, or
 * their own). Returns the new ID.
 */
export async function moveHabit(
  engine: SyncEngine,
  id: string,
  listId: string | null,
  mode: HabitMode = 'together',
): Promise<string> {
  const h = await habitOf(engine, id);
  if (!h) throw new Error(`No habit ${id}`);
  const me = engine.personalSpace;
  const spaceId = listId ?? me;
  if (spaceId === h.spaceId && (!listId || mode === h.mode)) return id;
  if (spaceId === h.spaceId) {
    await updateFields(engine, 'habit', id, { mode });
    if (mode === 'each' && !h.joined.includes(me)) await joinHabit(engine, id, true);
    return id;
  }
  const f = h.fields;
  const copy = await createHabit(
    engine,
    {
      name: f.name,
      ...(f.description ? { description: f.description } : {}),
      icon: f.icon ?? null,
      color: f.color ?? null,
      goal: f.goal,
      ...(f.kind !== undefined ? { kind: f.kind as HabitValues['kind'] } : {}),
      // How often as it reads now (a goal an older client changed later included).
      ...(f.often ? { often: h.routine.often } : {}),
      ...(f.amount ? { amount: f.amount } : {}),
      ...(f.who ? { who: f.who as HabitWho } : {}),
      startDate: f.startDate,
      // Its maker stays its maker (an older one without: whoever moves it).
      ...(f.createdBy ? { createdBy: f.createdBy } : {}),
      order: h.order,
      reminders: h.reminders,
      // The user's own category, wherever it goes (2026-12-04: routines filed by your categories)
      category: h.category,
      archivedAt: h.archivedAt,
      ...(listId ? { mode } : {}),
    },
    listId,
  );
  // Whose days go along, under which user.
  const people: Record<string, HabitDays> =
    h.listId && listId ? h.byPerson : { [me]: h.data.checkins };
  if (h.listId && listId && mode === 'each') {
    const joined = new Set([...h.joined, me]);
    for (const user of joined)
      if (user !== me)
        await updateEntries(
          engine,
          copy,
          'joined',
          { [user]: { on: true } },
          (c) => c,
          currentTime(),
        );
  }
  const keyId = listId ? await keyIdFor(engine, listId) : 'master';
  const t = engine.now();
  const logs: { id: string; payload: HabitLogPayload }[] = [];
  const key = await logKey(engine, spaceId);
  for (const [user, days] of Object.entries(people)) {
    const years = new Map<number, Record<string, HabitCheckin>>();
    for (const [date, c] of Object.entries(days)) {
      const y = years.get(yearOf(date)) ?? {};
      y[date] = dayEntry(
        {
          ...(c.count ? { count: c.count } : {}),
          ...(c.skipped ? { skipped: true } : {}),
          // Whom it was for only means something in a list.
          ...(c.for && listId ? { for: c.for } : {}),
        },
        t,
      ) as HabitCheckin;
      years.set(yearOf(date), y);
    }
    for (const [year, entries] of years)
      logs.push({
        id: await habitLogRecordId(key, copy, user, year),
        payload: {
          type: 'habitLog',
          schema: PAYLOAD_SCHEMA,
          t,
          fields: { habit: copy, user, year, days: entries },
        },
      });
  }
  if (logs.length) {
    const byId = new Map(logs.map((l) => [l.id, l.payload]));
    await engine.writeMany(
      logs.map((l) => ({ spaceId, id: l.id, keyId })),
      (_, ref) => byId.get(ref.id)!,
    );
  }
  await engine.purge([id, ...(await habitRecordsOf(engine, [id]))]);
  return copy;
}

/** The records that go with these habits: their logs and this user's habitPrefs. */
export async function habitRecordsOf(
  engine: SyncEngine,
  ids: string[],
  records?: LocalRecord[],
): Promise<string[]> {
  const set = new Set(ids);
  const pool = records ?? (await engine.storage.all());
  return pool.flatMap((r) =>
    (r.payload?.type === 'habitLog' || r.payload?.type === 'habitPrefs') &&
    set.has(r.payload.fields.habit)
      ? [r.id]
      : [],
  );
}

export type HabitCategoryValues = Required<HabitCategoryFields>;

/** Adds a habit category (a heading on the Habits page), in the personal space. Returns its ID. */
export async function createHabitCategory(
  engine: SyncEngine,
  values: { name: string; order: string },
): Promise<string> {
  const id = await newId();
  const t = engine.now();
  const payload: HabitCategoryPayload = {
    type: 'habitCategory',
    schema: PAYLOAD_SCHEMA,
    ...fresh<HabitCategoryFields>(values, t, FIELD_DEFAULTS.habitCategory),
  };
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, () => payload);
  return id;
}

export const updateHabitCategory = (
  engine: SyncEngine,
  id: string,
  changes: Partial<HabitCategoryValues>,
) => updateFields(engine, 'habitCategory', id, changes);

/**
 * Deletes a habit category; its habits keep pointing at it (restoring brings them back) and show
 * without one meanwhile. Purged after TRASH_DAYS.
 */
export const deleteHabitCategory = (engine: SyncEngine, id: string) =>
  updateHabitCategory(engine, id, { deletedAt: currentDate().toISOString() });
