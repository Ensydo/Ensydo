import {
  DEFAULT_NUDGE,
  DEFAULT_REMINDER,
  DEFAULT_STREAK_REMINDER,
  settingsFields,
  updateSettings,
  type SettingsFields,
  type SwipeAction,
  type SyncEngine,
} from '@ensydo/kernel';
import { formats, type DateFormat, type TimeFormat, type WeekStart } from '../format.svelte';
import { DEFAULT_ACCENT, DEFAULT_BACKGROUND } from '../appearance';
import { autoTagColor } from '../lists';
import { tagKey } from '../tasks';
import { DEFAULT_DETAIL_ACTIONS } from '../detail-actions';
import { pendingMove } from '../move';
import { reportError } from '../report';
import { saving } from '../saving';
import { ACCOUNT_KEY, knownMe, leftLocal } from './records';
import { DEFAULT_PLAN_HOURS, type PlanHours } from '../calendar-page/plan-hours';

/**
 * Preferences about the person, not the screen: synced, with a copy on the device (the keys they
 * had while they were per device) so they hold before the data is unlocked.
 */
const PREFS = {
  showCounts: { key: 'ensydo:show-counts', fallback: true },
  /** Progress pies next to the lists (ListPie) */
  showProgress: { key: 'ensydo:show-progress', fallback: false },
  swipeRight: { key: 'ensydo:swipe-right', fallback: 'complete' as SwipeAction },
  swipeLeft: { key: 'ensydo:swipe-left', fallback: 'select' as SwipeAction },
  notifyAssigned: { key: 'ensydo:notify-assigned', fallback: true },
  notifyComments: { key: 'ensydo:notify-comments', fallback: true },
  notifyCompleted: { key: 'ensydo:notify-completed', fallback: true },
  notifyAll: { key: 'ensydo:notify-all', fallback: false },
  /** A card when the user just changed something on another device (own-edits.ts) */
  notifyOwnDevices: { key: 'ensydo:notify-own-devices', fallback: true },
  /** Links typed on the web get their page's title through the server (link-titles.ts) */
  linkTitles: { key: 'ensydo:link-titles', fallback: false },
  /** Minutes relative to a task's time (core's withDefaultReminder); null: none (picked) */
  defaultReminder: { key: 'ensydo:default-reminder', fallback: DEFAULT_REMINDER as number | null },
  /** The daily overdue nudge: on which days, at what time (core's nudge.ts) */
  overdueNudge: { key: 'ensydo:overdue-nudge', fallback: DEFAULT_NUDGE.days as string },
  overdueNudgeTime: { key: 'ensydo:overdue-nudge-time', fallback: DEFAULT_NUDGE.time as string },
  /** The streak reminder: 'on' or 'off', at what time (core's streak-reminder.ts) */
  streakReminder: { key: 'ensydo:streak-reminder', fallback: 'on' as string },
  streakReminderTime: {
    key: 'ensydo:streak-reminder-time',
    fallback: DEFAULT_STREAK_REMINDER.time as string,
  },
  /** Which actions show as icons in a task's details (detail-actions.ts) */
  detailActions: { key: 'ensydo:detail-actions', fallback: DEFAULT_DETAIL_ACTIONS as string[] },
  /** One-time tips show (tips.svelte.ts) */
  tips: { key: 'ensydo:tips', fallback: true },
  /** The tips shown or no longer needed, by name: when (ISO) */
  tipsSeen: { key: 'ensydo:tips-seen', fallback: {} as Record<string, string> },
  /** The showcase projects added, by the project's ID, with their filter (showcase.ts) */
  showcases: { key: 'ensydo:showcases', fallback: {} as Record<string, { filter: string | null }> },
  /** The Get started checklist: steps done and skipped (when), and when it was hidden (get-started.svelte.ts) */
  started: {
    key: 'ensydo:started',
    fallback: { done: {}, skipped: {}, hidden: null } as {
      done: Record<string, string>;
      skipped: Record<string, string>;
      hidden: string | null;
    },
  },
  /** What the calendar hides: `list:<id>`, `habit:<id>`, `deadlines` (calendar-layers.svelte.ts) */
  calendarHidden: { key: 'ensydo:calendar-hidden', fallback: [] as string[] },
  /** Plan mode's planning hours per weekday, Sunday first (calendar-page/plan-hours.ts) */
  planHours: { key: 'ensydo:plan-hours', fallback: DEFAULT_PLAN_HOURS as PlanHours },
  /** What the Habits page hides: `mine`, `list:<id>` (HabitUi) */
  habitsHidden: { key: 'ensydo:habits-hidden', fallback: [] as string[] },
  /** The donate prompt of servers without billing (support.ts) */
  supportPrompts: { key: 'ensydo:support-prompts', fallback: true },
  /** Ask for a report when something goes wrong with diagnostics off (asked-report-queue.ts) */
  askReports: { key: 'ensydo:ask-reports', fallback: true },
  /** Send crash reports without asking (asked-report-queue.ts `maySendUnasked`, pYYOGHqD) */
  alwaysReports: { key: 'ensydo:always-reports', fallback: false },
  /** The page colour in light and in dark (appearance.ts BACKGROUNDS; app.html reads the copies) */
  lightBackground: { key: 'ensydo:light-bg', fallback: DEFAULT_BACKGROUND.light as string },
  darkBackground: { key: 'ensydo:dark-bg', fallback: DEFAULT_BACKGROUND.dark as string },
};
type PrefName = keyof typeof PREFS;
type PrefValues = { [K in PrefName]: (typeof PREFS)[K]['fallback'] };

/** The rest of the synced settings: no copy of their own here, the default until the record is read */
const OTHERS = {
  // null is the neutral one, picked on purpose.
  accent: DEFAULT_ACCENT as string | null,
  tagColors: {} as Record<string, string>,
  timeFormat: 'auto' as TimeFormat,
  dateFormat: 'auto' as DateFormat,
  weekStart: 'auto' as WeekStart,
};
type OtherName = keyof typeof OTHERS;
type SettingName = PrefName | OtherName;
/** Where `formats` has them */
const FORMATS = { timeFormat: 'time', dateFormat: 'date', weekStart: 'week' } as const;
const isPref = (name: SettingName): name is PrefName => name in PREFS;
const isFormat = (name: SettingName): name is keyof typeof FORMATS => name in FORMATS;
const NAMES = [...Object.keys(PREFS), ...Object.keys(OTHERS)] as SettingName[];

function readCopy(name: PrefName): { value: PrefValues[PrefName]; stored: boolean } {
  const { key, fallback } = PREFS[name];
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) return { value: JSON.parse(raw), stored: true };
  } catch {
    // Unreadable or no storage: the default.
  }
  return { value: fallback, stored: false };
}

function writeCopy(name: PrefName, value: unknown) {
  try {
    localStorage.setItem(PREFS[name].key, JSON.stringify(value));
  } catch {
    // No storage: it still applies until the next start.
  }
}

/**
 * Whose copies are on this device: the user ID (an account's or a local profile's) of who had it
 * open last. Empty after a logout, missing on a device nobody used yet: whatever is there is
 * nobody's, and goes to whoever opens it.
 */
const OWNER_KEY = 'ensydo:settings-of';

/** Whose copies are on this device; null: nobody's */
function owner(): string | null {
  try {
    return localStorage.getItem(OWNER_KEY) || null;
  } catch {
    return null;
  }
}

function setOwner(id: string) {
  try {
    localStorage.setItem(OWNER_KEY, id);
  } catch {
    // Storage full: no copies are written either (`#mine`), and the start goes on.
  }
}

/** Copies from before they had an owner: of the last one here, who may not be known any more. */
function giveOwner() {
  try {
    if (localStorage.getItem(OWNER_KEY) !== null) return;
    const last = knownMe()?.id ?? pendingMove()?.me.id;
    const used = leftLocal() || localStorage.getItem(ACCOUNT_KEY);
    if (last || used) localStorage.setItem(OWNER_KEY, last ?? 'unknown');
  } catch {
    // No storage: no copies either.
  }
}

/** A synced preference with the shape of runed's PersistedState (`.current`). */
export interface SyncedPref<T> {
  current: T;
}

/** Settings synced across the user's devices (MainApp reads them from the settings record). */
export class SyncedSettings {
  values = $state<{ accent: string | null; tagColors: Record<string, string> } & PrefValues>({
    accent: DEFAULT_ACCENT,
    tagColors: {},
    ...(Object.fromEntries(
      (Object.keys(PREFS) as PrefName[]).map((n) => [n, readCopy(n).value]),
    ) as PrefValues),
  });
  /** This device's old per-device choices were offered to the settings record (once a start) */
  #carried = false;
  /** Logged out (`forget`), and nobody's data opened since */
  #left = false;
  /** Who has their data open here (openedBy) */
  #me: string | null = null;
  /**
   * The settings with a change still being written, how many each: the record read meanwhile
   * is older than what shows (it put an earlier choice back on screen, and a quick next click
   * worked from that, ruEDnnlU), so `load` leaves them alone until it's stored.
   */
  #writing = new Map<SettingName, number>();
  /** Those of them a record came for meanwhile */
  #skipped = new Set<SettingName>();
  /** Writes started, by setting: a record read after one finished counts only if none started since */
  #started = new Map<SettingName, number>();

  constructor(
    private readonly engine: () => SyncEngine | null,
    private readonly changed: () => void,
  ) {
    giveOwner();
  }

  readonly showCounts = this.#pref('showCounts');
  readonly showProgress = this.#pref('showProgress');
  readonly swipeRight = this.#pref('swipeRight');
  readonly swipeLeft = this.#pref('swipeLeft');
  readonly notifyAssigned = this.#pref('notifyAssigned');
  readonly notifyComments = this.#pref('notifyComments');
  readonly notifyCompleted = this.#pref('notifyCompleted');
  readonly notifyAll = this.#pref('notifyAll');
  readonly notifyOwnDevices = this.#pref('notifyOwnDevices');
  readonly linkTitles = this.#pref('linkTitles');
  readonly defaultReminder = this.#pref('defaultReminder');
  readonly overdueNudge = this.#pref('overdueNudge');
  readonly overdueNudgeTime = this.#pref('overdueNudgeTime');
  readonly streakReminder = this.#pref('streakReminder');
  readonly streakReminderTime = this.#pref('streakReminderTime');
  readonly detailActions = this.#pref('detailActions');
  readonly tips = this.#pref('tips');
  readonly tipsSeen = this.#pref('tipsSeen');
  readonly showcases = this.#pref('showcases');
  readonly started = this.#pref('started');
  readonly calendarHidden = this.#pref('calendarHidden');
  readonly planHours = this.#pref('planHours');
  readonly habitsHidden = this.#pref('habitsHidden');
  readonly supportPrompts = this.#pref('supportPrompts');
  readonly askReports = this.#pref('askReports');
  readonly alwaysReports = this.#pref('alwaysReports');
  readonly lightBackground = this.#pref('lightBackground');
  readonly darkBackground = this.#pref('darkBackground');

  #pref<K extends PrefName>(name: K): SyncedPref<PrefValues[K]> {
    const values = this.values;
    const update = (v: PrefValues[K]) => this.#save({ [name]: v });
    return {
      get current() {
        return values[name];
      },
      set current(v) {
        update(v);
      },
    };
  }

  /**
   * `me`'s data opens on this device: the copies somebody else left (their session ended, or it's
   * a local profile logged out of, which keeps its data) aren't theirs, and would go into their
   * record (VpYYdP0k). Only a local profile's go along into the account it starts syncing with.
   */
  openedBy(me: { id: string }) {
    const last = owner();
    if (last && last !== me.id && last !== pendingMove()?.me.id) this.#clear(true);
    this.#left = false;
    this.#me = me.id;
    setOwner(me.id);
  }

  /**
   * At a logout: the copies go and every setting is back at its default, or the next account here
   * took them over as its own, the yes to sending crash reports included (VpYYdP0k). Nothing
   * brings them back (the account's record is still on screen) until somebody's data opens.
   */
  forget() {
    const mine = this.#mine();
    this.#left = true;
    this.#clear(mine);
    if (mine) setOwner('');
  }

  /** Every setting back at its default here, with the `copies` on the device or without */
  #clear(copies: boolean) {
    this.#carried = false;
    this.#started.clear();
    for (const name of NAMES) {
      if (copies && isPref(name)) localStorage.removeItem(PREFS[name].key);
      this.#set(name, isPref(name) ? PREFS[name].fallback : OTHERS[name]);
    }
  }

  /** The copies are this user's: not once another tab has somebody else's data open. */
  #mine(): boolean {
    return this.#me === null || owner() === this.#me;
  }

  /**
   * Takes the settings from the settings record (null: none yet). One the record doesn't have
   * yet keeps this device's choice, which is saved to the record, so a choice made while it was
   * per device carries over. Only once `all` of the account is here: until its first sync is through
   * the record may be on its way, and an older choice left on this device, saved now, was the newest
   * and went over the account's on every device (AGvzrtMO).
   *
   * One changed here since the start isn't taken from a record that says something else: it may
   * have been read before that change was stored and come after it (the view held it), and put
   * the older choice back, with the next click working from that (xDzlhfj8). The stored record says
   * which it is.
   */
  load(fields: SettingsFields | null, all: boolean) {
    if (this.#left) return;
    const carry: Partial<PrefValues> = {};
    const check = new Map<SettingName, number>();
    const mine = this.#mine();
    for (const name of NAMES) {
      if (this.#writing.has(name)) {
        this.#skipped.add(name);
        continue;
      }
      const synced = fields?.[name];
      const started = this.#started.get(name);
      if (started && !this.#shows(name, synced)) {
        check.set(name, started);
        continue;
      }
      if (!isPref(name) || synced !== undefined) {
        this.#take(name, synced);
        continue;
      }
      if (!mine) continue;
      const copy = readCopy(name);
      this.#set(name, copy.value);
      if (copy.stored && copy.value !== PREFS[name].fallback) (carry[name] as unknown) = copy.value;
    }
    if (all && !this.#carried && this.engine() && Object.keys(carry).length) {
      this.#carried = true;
      this.#save(carry);
    }
    if (check.size) void this.#takeStored(check);
  }

  /** Whether a setting shows what a record has for it (undefined: nothing) */
  #shows(name: SettingName, synced: unknown): boolean {
    if (isPref(name) && synced === undefined) return true; // This device's choice stays.
    const now = isFormat(name) ? formats[FORMATS[name]] : $state.snapshot(this.values[name]);
    const then = !isPref(name) && synced === undefined ? OTHERS[name] : synced;
    return now === then || JSON.stringify(now) === JSON.stringify(then);
  }

  /**
   * Takes settings from the record as stored now, which has every write so far, unless another
   * write of one started since `names` counted them.
   */
  async #takeStored(names: Map<SettingName, number>) {
    const engine = this.engine();
    if (!engine) return;
    let fields: SettingsFields | null;
    try {
      fields = await settingsFields(engine);
    } catch {
      return; // Unreadable: what shows stays, and the next record brings it.
    }
    // (Logged out meanwhile: not the last one's settings back.)
    if (!fields || this.#left || this.engine() !== engine) return;
    for (const [n, started] of names)
      if (!this.#writing.has(n) && this.#started.get(n) === started) this.#take(n, fields[n]);
  }

  /** Shows what the record has for a setting (undefined: nothing) */
  #take(name: SettingName, synced: unknown) {
    if (!isPref(name)) this.#set(name, synced === undefined ? OTHERS[name] : synced);
    else if (synced !== undefined && this.#set(name, synced) && this.#mine())
      writeCopy(name, synced);
  }

  /** Sets a setting unless it holds that already (its readers would run again); true if set */
  #set(name: SettingName, value: unknown): boolean {
    if (isFormat(name)) {
      (formats[FORMATS[name]] as unknown) = value;
      return true;
    }
    const now = $state.snapshot(this.values[name]);
    if (now === value || JSON.stringify(now) === JSON.stringify(value)) return false;
    (this.values[name] as unknown) = value;
    return true;
  }

  /** A tag's colour (palette name): the one picked, or its automatic one. */
  tagColor(tag: string): string {
    return this.tagColorPicked(tag) ?? autoTagColor(tagKey(tag));
  }

  /** The colour picked for a tag, or null if it has its automatic one. */
  tagColorPicked(tag: string): string | null {
    return this.values.tagColors[tagKey(tag)] ?? null;
  }

  /** Picks a tag's colour; null goes back to the automatic one. */
  setTagColor(tag: string, color: string | null) {
    const { [tagKey(tag)]: _, ...rest } = this.values.tagColors;
    this.#save({ tagColors: color ? { ...rest, [tagKey(tag)]: color } : rest });
  }

  /** The colours picked, by tag key */
  get pickedColors() {
    return this.values.tagColors;
  }

  /** Replaces all picked colours (a tag was renamed, or that is undone). */
  setTagColors(colors: Record<string, string>) {
    this.#save({ tagColors: colors });
  }

  /**
   * `update`, not waited for (a setter, a tip counted): a write that fails (the local database
   * refusing it, a full disk) is reported, and the value holds until the page goes. Let through,
   * it was an unexpected error, whose toast came up over the phone's + for 6 s (TbKy5mLC).
   */
  #save(changes: Parameters<SyncedSettings['update']>[0]) {
    this.update(changes).catch((err: unknown) => reportError('settings not saved', err));
  }

  /** Changes synced settings; shown right away, saved and synced like any edit. */
  async update(
    changes: {
      accent?: string | null;
      tagColors?: Record<string, string>;
      timeFormat?: TimeFormat;
      dateFormat?: DateFormat;
      weekStart?: WeekStart;
    } & Partial<PrefValues>,
  ) {
    if (this.#left) return;
    const { timeFormat, dateFormat, weekStart, ...rest } = changes;
    Object.assign(this.values, rest);
    const mine = this.#mine();
    for (const name of Object.keys(PREFS) as PrefName[])
      if (mine && rest[name] !== undefined) writeCopy(name, rest[name]);
    if (timeFormat) formats.time = timeFormat;
    if (dateFormat) formats.date = dateFormat;
    if (weekStart) formats.week = weekStart;
    const engine = this.engine();
    if (!engine) return;
    const names = NAMES.filter((n) => changes[n] !== undefined);
    for (const n of names) {
      this.#writing.set(n, (this.#writing.get(n) ?? 0) + 1);
      this.#started.set(n, (this.#started.get(n) ?? 0) + 1);
    }
    let stored = false;
    /** The settings done writing that a record came for meanwhile, with the writes started then */
    const settle = new Map<SettingName, number>();
    try {
      // Counted as a local write (`saving`): the update reload and logout (`storePending`) wait
      // for it, and so do tests before a reload; one cut off put the record's older choice back
      // after the reload (DMQRVoyQ).
      await saving(updateSettings(engine, changes));
      stored = true;
    } finally {
      for (const n of names) {
        const left = this.#writing.get(n)! - 1;
        if (left) {
          this.#writing.set(n, left);
          continue;
        }
        this.#writing.delete(n);
        if (this.#skipped.delete(n) && stored) settle.set(n, this.#started.get(n)!);
      }
    }
    // A record that came while it was written (another device's change merged in) counts once it's
    // done, but not as it came: it may be an earlier write's, read before this one was stored, and
    // put that older choice back (Teeth's routines hidden again after quick switches, 3kophPod).
    // The record as stored now has every write so far. One refused keeps what shows until the next
    // record: it disagrees, so the stored value is read and shown again.
    if (settle.size) await this.#takeStored(settle);
    this.changed();
  }
}
