import { typeByName } from './file-types';
import { maxT } from './merge';
import { resolveHabit, type HabitData, type HabitDays, type HabitParts } from './habits';
import type { Routine } from './routines';
import { LinkIndex } from './links';
import { joinRepeat } from './repeat';
import { cmpText } from './order';
import { concernsReminders } from './reminders';
import type {
  AttachmentEntry,
  CalendarSource,
  ChecklistEntry,
  Due,
  FilterRules,
  TemplateContent,
  HabitGoal,
  HabitLogFields,
  HabitMode,
  HabitPrefsFields,
  ItemPayload,
  Stamped,
  ListView,
  NotifyLevel,
  RepeatRule,
} from './schema';
import { isPersonalOnly } from './schema';
import { shownParent } from './task-tree';
import type { LocalRecord } from './sync/storage';

/**
 * The view of the local data that every app shows: lists with their tasks, sections, comments,
 * habits, calendars, filters and profiles, worked out from the decrypted records. `ViewBuilder`
 * keeps it up to date change by change, so an edit in a 100k-task account patches the lists it
 * touches instead of re-sorting everything; `project` builds it at once.
 */

export interface Task {
  id: string;
  listId: string;
  /**
   * A note has no checkbox, date, reminders, repeat or assignee: those read as empty here (the
   * record keeps them, so turning it back into a task restores them). It has a priority (2Iw335zO,
   * notes can also have priority and change color and sort order).
   */
  kind: 'task' | 'note';
  title: string;
  body: string;
  completedAt: string | null;
  /** Closed as "Won't do" (only ever with `completedAt`): closed, but not done */
  cancelled: boolean;
  deletedAt: string | null;
  order: string;
  /** When it starts ("When"): in Today from then on */
  start: Due | null;
  reminders: number[];
  repeat: RepeatRule | null;
  /** The date it must be done by; red once missed */
  deadline: Due | null;
  deadlineReminders: number[];
  /** Put off to Someday: out of Today and Anytime until it gets a start date */
  someday: boolean;
  /** Minutes, for the calendar view; null: the default length */
  duration: number | null;
  /** In Today's "This Evening" part (only while it starts today) */
  evening: boolean;
  /** 0 none, 1 low, 2 medium, 3 high */
  priority: number;
  tags: string[];
  /** A section's ID; tasks whose section is gone show without one */
  section: string | null;
  /** The parent task's ID, for a subtask (see `subtasks`) */
  parent: string | null;
  /** HLC of its last change (the newest field), for "recently edited" */
  touched: string;
  /** Shows a checklist below the description */
  checklistMode: boolean;
  /** Checklist lines (not deleted): open ones first, each by order */
  checklist: ChecklistItem[];
  /** When it was pinned: pinned tasks show first in their view, by this */
  pinnedAt: string | null;
  /** The user ID it's assigned to (in a shared list), or null */
  assignee: string | null;
  /** Who made it, and who last set its assignee (null for older tasks) */
  createdBy: string | null;
  assignedBy: string | null;
  /** Who completed it, or null (older tasks, or not done) */
  completedBy: string | null;
  /** Its comments (not deleted), oldest first */
  comments: Comment[];
  /** Up to when this user has read its comments (a read record), or null */
  readAt: string | null;
  /** Attached files (not removed), oldest first */
  attachments: Attachment[];
  /** The IDs it had before it was moved: links to them open it */
  formerIds: string[];
}

export interface ChecklistItem {
  id: string;
  text: string;
  /** ISO timestamp when checked, or null */
  done: string | null;
  order: string;
}

/** A file attached to a task (not removed). */
export interface Attachment {
  id: string;
  name: string;
  /** MIME type, or '' */
  type: string;
  /** Bytes, before encryption */
  size: number;
  /** The file's key (base64) */
  key: string;
  addedAt: string;
  /** Its text, for search ('' when none was found); absent when not read yet */
  text?: string;
  /** What was tried to get `text` (schema.ts AttachmentEntrySchema) */
  textV?: number;
}

export interface Comment {
  id: string;
  taskId: string;
  /** Markdown */
  body: string;
  /** The author's user ID */
  author: string;
  createdAt: string;
  editedAt: string | null;
  /** Files sent with it, stored under the comment's ID in the task's list */
  attachments: Attachment[];
}

export interface Section {
  id: string;
  listId: string;
  name: string;
  order: string;
}

export interface List {
  id: string;
  name: string;
  inbox: boolean;
  order: string;
  deletedAt: string | null;
  /** Palette name or null */
  color: string | null;
  /** "lucide:<name>" or "emoji:<emoji>", or null for the default icon */
  icon: string | null;
  /** The list's own colour (palette name), on its tasks where several lists show; or null */
  tint: string | null;
  /** Notes under the list's title (Markdown); empty for none */
  description: string;
  /** Open tasks (not completed, not in the trash), by order */
  open: Task[];
  /** Completed tasks, newest first */
  done: Task[];
  /** Tasks in the trash, newest deletion first */
  trashed: Task[];
  /** Its sections (not deleted), by order */
  sections: Section[];
  layout: 'list' | 'board';
  archivedAt: string | null;
  /**
   * The list it's inside, as shown: the shared parent (set on the list, for lists shared along
   * with their parent) if that's there, else where this user put it (placement), else none.
   */
  parent: string | null;
  /** The parent set on the list itself, which every member sees */
  sharedParent: string | null;
  /** 'area' for an area (it holds lists, no tasks of its own), else 'list' */
  kind: 'list' | 'area';
  /** Grouping and sorting; null for the default (sections, manual order) */
  view: ListView | null;
  /**
   * Made for one routine's sharing: never shown as a list (sidebar, Move to, pickers, search);
   * its routine shows on the Routines page
   */
  forRoutine: boolean;
}

/** Someone's profile: what they chose to show others (all optional) */
export interface Profile {
  name: string | null;
  initials: string | null;
  color: string | null;
  /** data: URL */
  avatar: string | null;
  nameFromOidc: boolean;
  avatarFromOidc: boolean;
}

/** A habit, the user's own or one in a list, with its check-ins */
export interface Habit {
  id: string;
  /** The list it's in (shared with its members), or null for the user's own */
  listId: string | null;
  /**
   * Kind, how often, how much, who (routines.ts: routineOf); an old habit's is a Do routine of
   * its `goal`. The routine functions (routineDayState, routineStats, isDueOn, nextDue, turnOf,
   * ...) take `data`, which carries it too.
   */
  routine: Routine;
  /** In a list: whose check-ins count (personal habits and chores: together) */
  mode: HabitMode;
  /** Each of us: who's in, by user ID */
  joined: string[];
  /**
   * Whether the user takes part: their own, a Together one, or an Each one they joined; never one
   * they only watch
   */
  takesPart: boolean;
  /** (6p0xZrPZ) In a list this user only watches (a viewer): shown, not done */
  watching?: boolean;
  /** Each person's own days, by user ID (a personal habit's under '') */
  byPerson: Record<string, HabitDays>;
  name: string;
  /** One line of Markdown under the name ('' for none) */
  description: string;
  icon: string | null;
  color: string | null;
  goal: HabitGoal;
  reminders: string[];
  order: string;
  /** Its category's ID, or null (also for one deleted or unknown) */
  category: string | null;
  archivedAt: string | null;
  /** Who made it (user ID), null for an older one */
  createdBy: string | null;
  /**
   * What the statistics need: goal (and routine), start and the user's track (a Together habit
   * or a chore: everyone's)
   */
  data: HabitData & { routine: Routine };
}

/** A heading on the Habits page that groups habits, like a list's sections */
export interface HabitCategory {
  id: string;
  name: string;
  order: string;
}

/** An external calendar (its events are fetched by the apps) */
export interface Calendar {
  id: string;
  name: string;
  /** A palette name */
  color: string;
  source: CalendarSource;
  hidden: boolean;
  inToday: boolean;
  /** Notifications for its events: 'off', 'alarms' (their own) or minutes before ('0', '10', …) */
  notify: string;
  /** All-day events notify (at 9:00, or by their own alarms) */
  notifyAllDay: boolean;
  /** The web app may load it through the server (the user agreed; T4DvURTL) */
  viaServer: boolean;
  order: string;
}

/** A saved filter (its rules are evaluated by the apps) */
export interface SavedFilter {
  id: string;
  name: string;
  /** "lucide:<name>" or "emoji:<emoji>", or null for the default */
  icon: string | null;
  order: string;
  rules: FilterRules;
  /** Its notes (Markdown), shown under its title; '' or absent: none */
  description?: string;
}

export interface ListTemplate {
  id: string;
  name: string;
  /** "lucide:<name>" or "emoji:<emoji>", or null */
  icon: string | null;
  order: string;
  content: TemplateContent;
}

export interface View {
  /** Saved filters not removed, by order */
  filters: SavedFilter[];
  /** List templates not removed, by order */
  templates: ListTemplate[];
  /** External calendars not removed, by order */
  calendars: Calendar[];
  /** Habits not archived or deleted, by order */
  habits: Habit[];
  /** Archived habits, newest first */
  archivedHabits: Habit[];
  /** Habit categories not deleted, by order */
  habitCategories: HabitCategory[];
  /** Profiles by the ID of the space they're in (this user's own, and those shared with them) */
  profiles: ReadonlyMap<string, Profile>;
  /** Contacts' profile spaces by their user ID (from the contact records) */
  profileSpaces: ReadonlyMap<string, string>;
  /** The Inbox, if it exists yet */
  inbox: List | null;
  /** Lists not in the trash or the archive, Inbox first, then by order */
  lists: List[];
  /** Archived lists (not in the trash), newest first */
  archivedLists: List[];
  /** Lists in the trash, newest deletion first */
  trashedLists: List[];
  /** Tasks in the trash whose list isn't, newest deletion first */
  trashedTasks: Task[];
  /** Every task by ID */
  tasks: ReadonlyMap<string, Task>;
  /** Subtasks (not in the trash) by their parent's ID: open ones first, each by order */
  subtasks: ReadonlyMap<string, Task[]>;
  /** Tasks and lists by the codes in their links */
  links: LinkIndex;
  /** Tasks this user follows (true) or unfollowed (false) on purpose, by task ID */
  follows: ReadonlyMap<string, boolean>;
  /** Lists whose notification level this user set, by list ID */
  notifyLevels: ReadonlyMap<string, NotifyLevel>;
  /** Up to which server seq the user has seen each space's activity (seen records), by space ID */
  seen: ReadonlyMap<string, number>;
  /** Up to which server seq the user has looked at each space's news in For you (looked records) */
  looked: ReadonlyMap<string, number>;
  /** The latest reminder (ms) the user has seen of each task (reminderSeen records), by task ID */
  remindersSeen: ReadonlyMap<string, number>;
  /** The user's own devices (device records): their kind (a coarse name), by device ID */
  devices: ReadonlyMap<string, string>;
  /**
   * The records the reminders are worked out from (`concernsReminders`), for `reminderTimeline`
   * and `scheduledReminders`: the same array until one of them changes.
   */
  reminderRecords: LocalRecord[];
}

export interface ViewOptions {
  /** The Inbox's name, in the app's language (default "Inbox") */
  inboxName?: () => string;
  /**
   * The user's ID (their personal space), for whose check-ins an Each-of-us habit shows; by
   * default the space of the first personal-only record (settings, placements, ...)
   */
  me?: () => string | null;
  /**
   * (6p0xZrPZ) The lists this user only watches (a viewer), each with whose track an Each-of-us
   * habit there shows (its owner; null: none): their habits are shown, not done
   * (`Habit.watching`). After it changes, `watchedChanged`.
   */
  watched?: () => ReadonlyMap<string, string | null>;
}

const cmp = cmpText;
const byOrder = (a: { order: string; id: string }, b: { order: string; id: string }) =>
  cmp(a.order, b.order) || cmp(a.id, b.id);
/** Newest first by `key`, then by order */
const newestFirst =
  <T extends { order: string; id: string }>(key: (x: T) => string | null) =>
  (a: T, b: T) =>
    cmp(key(b) ?? '', key(a) ?? '') || byOrder(a, b);
const byDone = newestFirst<Task>((t) => t.completedAt);
const byDeleted = newestFirst<Task>((t) => t.deletedAt);

/** A task's checklist lines that aren't deleted: open ones by order, then checked ones by order. */
export function checklistItems(lines: Record<string, ChecklistEntry> | undefined): ChecklistItem[] {
  const items = Object.entries(lines ?? {})
    .filter(([, l]) => !l.fields.deletedAt)
    .map(([id, { fields: l }]) => ({
      id,
      text: l.text ?? '',
      done: l.done ?? null,
      order: l.order,
    }))
    .sort((a, b) => cmp(a.order, b.order) || cmp(a.id, b.id));
  return [...items.filter((i) => !i.done), ...items.filter((i) => i.done)];
}

/** A task's attachments that aren't removed, oldest first. */
export function attachmentsOf(entries: Record<string, AttachmentEntry> | undefined): Attachment[] {
  return Object.entries(entries ?? {})
    .filter(([, a]) => !a.fields.deletedAt)
    .map(([id, { fields: a }]) => ({
      id,
      name: a.name,
      // (Stored without one: by its name's ending, so it shows as what it is.)
      type: a.type || typeByName(a.name),
      size: a.size,
      key: a.key,
      addedAt: a.addedAt,
      ...(a.text !== undefined ? { text: a.text } : {}),
      ...(a.textV !== undefined ? { textV: a.textV } : {}),
    }))
    .sort((a, b) => cmp(a.addedAt, b.addedAt));
}

/** Shared by every task without comments */
const NO_COMMENTS: Comment[] = [];

/**
 * The task of an item record, by itself (comments, read state and a checked parent come later),
 * or null for an item of a kind this version doesn't know.
 */
function taskOf(r: LocalRecord, f: ItemPayload['fields']): Task | null {
  const kind = f.kind ?? 'task';
  const note = kind === 'note';
  if (kind !== 'task' && !note) return null;
  return {
    id: r.id,
    listId: r.spaceId,
    kind: note ? 'note' : 'task',
    title: f.title,
    body: f.body ?? '',
    completedAt: note ? null : (f.completedAt ?? null),
    cancelled: !note && !!f.completedAt && !!f.cancelled,
    deletedAt: f.deletedAt ?? null,
    order: f.order,
    start: note ? null : (f.start ?? null),
    reminders: note ? [] : (f.reminders ?? []),
    repeat: note ? null : joinRepeat(f.repeat, f.repeatEnd),
    deadline: note ? null : (f.deadline ?? null),
    deadlineReminders: note ? [] : (f.deadlineReminders ?? []),
    someday: note ? false : (f.someday ?? false),
    duration: f.duration ?? null,
    evening: note ? false : (f.evening ?? false),
    priority: f.priority ?? 0,
    tags: f.tags ?? [],
    section: f.section ?? null,
    parent: f.parent ?? null,
    touched: maxT(r.payload!),
    checklistMode: f.checklistMode ?? false,
    checklist: checklistItems(f.checklist),
    pinnedAt: f.pinnedAt ?? null,
    assignee: note ? null : (f.assignee ?? null),
    createdBy: f.createdBy ?? null,
    assignedBy: f.assignedBy ?? null,
    completedBy: f.completedBy ?? null,
    comments: NO_COMMENTS,
    readAt: null,
    attachments: attachmentsOf(f.attachments),
    formerIds: f.formerIds ?? [],
  };
}

/**
 * Tasks and comments as made from their records before: a record that didn't change gives the
 * same object, in every builder (an app keeps unchanged records), so what shows it needn't update.
 */
const taskCache = new WeakMap<LocalRecord, Task | null>();
const commentCache = new WeakMap<LocalRecord, { listId: string; comment: Comment }>();
/** The task last shown for one made from its record (with comments, read state, parent) */
const shown = new WeakMap<Task, Task>();

/** What a list's record says (its tasks and sections come from elsewhere) */
type ListMeta = Omit<List, 'open' | 'done' | 'trashed' | 'sections' | 'parent'>;

/**
 * A read-only window on a map that the builder keeps changing: each view gets its own (so a new
 * view is a new object everywhere), without copying 100k entries on every change. An older view's
 * window shows the current entries.
 */
class MapWindow<K, V> implements ReadonlyMap<K, V> {
  readonly #map: ReadonlyMap<K, V>;
  constructor(map: ReadonlyMap<K, V>) {
    this.#map = map;
  }
  get size() {
    return this.#map.size;
  }
  get(key: K) {
    return this.#map.get(key);
  }
  has(key: K) {
    return this.#map.has(key);
  }
  forEach(fn: (value: V, key: K, map: ReadonlyMap<K, V>) => void, thisArg?: unknown) {
    this.#map.forEach((v, k) => fn.call(thisArg, v, k, this));
  }
  entries() {
    return this.#map.entries();
  }
  keys() {
    return this.#map.keys();
  }
  values() {
    return this.#map.values();
  }
  [Symbol.iterator]() {
    return this.#map[Symbol.iterator]();
  }
}

const addTo = <K, V>(index: Map<K, Set<V>>, key: K, value: V) => {
  const set = index.get(key);
  if (set) set.add(value);
  else index.set(key, new Set([value]));
};
const removeFrom = <K, V>(index: Map<K, Set<V>>, key: K, value: V) => {
  const set = index.get(key);
  if (!set) return;
  set.delete(value);
  if (!set.size) index.delete(key);
};

/** Where `item` goes in `sorted` (after equal ones) */
function insertAt<T>(sorted: T[], item: T, compare: (a: T, b: T) => number) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (compare(sorted[mid]!, item) <= 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Changed tasks in one list up to which its lists are patched rather than sorted anew */
const PATCH_LIMIT = 64;

/** Keeps the view of a changing set of records, working out only what a change touches. */
export class ViewBuilder {
  readonly #inboxName: () => string;
  #view: View | null = null;
  /** Records taken in by `stage`, not in a view yet */
  #staged = false;

  // The records, and what each kind of them says
  readonly #records = new Map<string, LocalRecord>();
  readonly #listMeta = new Map<string, ListMeta>();
  /** Placement records: list → parent, by record ID */
  readonly #placements = new Map<string, { list: string; parent: string | null }>();
  readonly #sections = new Map<string, Section>();
  readonly #sectionsOf = new Map<string, Set<string>>();
  /** Tasks as made from their records alone */
  readonly #base = new Map<string, Task>();
  readonly #tasksOf = new Map<string, Set<string>>();
  /** Tasks by the parent their record names (checked or not) */
  readonly #childrenOf = new Map<string, Set<string>>();
  readonly #comments = new Map<string, { listId: string; comment: Comment }>();
  readonly #commentsOf = new Map<string, Set<string>>();
  /** Read records: item and when, by record ID */
  readonly #reads = new Map<string, { item: string; at: string }>();
  readonly #readsOf = new Map<string, Set<string>>();
  /** Follow and notify records (this user's own): what they're about, by record ID */
  readonly #follows = new Map<string, { item: string; on: boolean }>();
  readonly #notifies = new Map<string, { list: string; level: NotifyLevel }>();
  /** Seen and reminderSeen records (this user's own): what they're about and how far */
  readonly #seens = new Map<string, { space: string; seq: number }>();
  readonly #lookeds = new Map<string, { space: string; seq: number }>();
  readonly #reminderSeens = new Map<string, { item: string; at: number }>();
  /** Device records (this user's own): device ID and kind, by record ID */
  readonly #devices = new Map<string, { device: string; ua: string }>();
  readonly #profiles = new Map<string, Profile>();
  /** Contact records: user and their profile space, by record ID */
  readonly #contacts = new Map<string, { userId: string; profile: string }>();
  /** Habit records not in the trash, by ID */
  readonly #habitRecords = new Map<string, Omit<HabitParts, 'prefs' | 'logs' | 'listId'>>();
  /** habitPrefs (the user's), by habit ID */
  readonly #habitPrefs = new Map<string, { recordId: string; prefs: Stamped<HabitPrefsFields> }>();
  /** habitLogs by habit ID, then record ID, with the space each is in */
  readonly #habitLogs = new Map<string, Map<string, { spaceId: string; fields: HabitLogFields }>>();
  /** The user's ID as guessed from their personal-only records (ViewOptions.me) */
  #personalGuess: string | null = null;
  readonly #habitCategories = new Map<string, HabitCategory>();
  readonly #calendars = new Map<string, Calendar>();
  readonly #filters = new Map<string, SavedFilter>();
  readonly #templates = new Map<string, ListTemplate>();
  /** The records that have a part in reminders (`concernsReminders`), by ID */
  readonly #reminderRecords = new Map<string, LocalRecord>();

  // What's shown, kept from view to view
  readonly #tasks = new Map<string, Task>();
  /** The parent each shown subtask has (checked: there, same list, no loop) */
  readonly #parentOf = new Map<string, string>();
  readonly #subtasks = new Map<string, Task[]>();
  /**
   * The view's `subtasks`: the same object until a parent's subtasks change, so what reads only
   * them (every row's subtask count) isn't worked out again on each change (QvUVQ7Jy).
   */
  #subtaskWindow: MapWindow<string, Task[]> | null = null;
  readonly #lists = new Map<string, List>();
  #profileMap: Map<string, Profile> = new Map();
  #profileSpaces: Map<string, string> = new Map();
  #habitArrays: Pick<View, 'habits' | 'archivedHabits' | 'habitCategories'> = {
    habits: [],
    archivedHabits: [],
    habitCategories: [],
  };
  #calendarArray: Calendar[] = [];
  #filterArray: SavedFilter[] = [];
  #templateArray: ListTemplate[] = [];
  #followMap: Map<string, boolean> = new Map();
  #notifyMap: Map<string, NotifyLevel> = new Map();
  #seenMap: Map<string, number> = new Map();
  #lookedMap: Map<string, number> = new Map();
  #deviceMap: Map<string, string> = new Map();
  #reminderSeenMap: Map<string, number> = new Map();
  #reminderArray: LocalRecord[] = [];
  /** The links' index: one, kept up to date as tasks, lists and filters come, go or move */
  #links: LinkIndex | null = null;
  /** The trash of each list not in the trash, as `trashedTasks` was made from */
  #trashOf: Task[][] = [];
  #listArrays: Pick<View, 'inbox' | 'lists' | 'archivedLists' | 'trashedLists' | 'trashedTasks'> = {
    inbox: null,
    lists: [],
    archivedLists: [],
    trashedLists: [],
    trashedTasks: [],
  };

  // What a change touched, until the next view
  readonly #dirtyTasks = new Set<string>();
  readonly #dirtyLists = new Set<string>();
  readonly #dirtySubtasks = new Set<string>();
  /**
   * Habits whose records changed (the habit, this user's prefs, a log): only these are resolved
   * anew, the others keep their object, so a tick doesn't rebuild every habit and everything
   * showing one (RB30etuU). All of them when what every habit depends on changed (`#allHabits`:
   * the categories, who the user is; the lists, `listMeta`).
   */
  readonly #dirtyHabits = new Set<string>();
  #allHabits = true;
  /** The habits of the last view, by ID, and the user they were resolved for */
  #habitById = new Map<string, Habit>();
  #habitsMe: string | null = null;
  #dirty = {
    listMeta: false,
    habits: false,
    calendars: false,
    filters: false,
    templates: false,
    profiles: false,
    contacts: false,
    follows: false,
    seen: false,
    devices: false,
    reminders: false,
  };

  readonly #me: () => string | null;
  readonly #watched: () => ReadonlyMap<string, string | null>;
  /** The watched lists the habits were worked out for (`ViewOptions.watched`) */
  #habitsWatched = '';

  constructor(options: ViewOptions = {}) {
    this.#inboxName = options.inboxName ?? (() => 'Inbox');
    this.#me = options.me ?? (() => this.#personalGuess);
    this.#watched = options.watched ?? (() => new Map());
  }

  /** (6p0xZrPZ) The lists this user only watches changed: the view after it. */
  watchedChanged(): View {
    this.#dirty.habits = true;
    this.#staged = false;
    this.#view = this.#build();
    return this.#view;
  }

  /** The view as of the last change (empty before any) */
  get view(): View {
    return (this.#view ??= this.#build());
  }

  /** Everything anew from these records. */
  reset(records: Iterable<LocalRecord>): View {
    const next = new Map<string, LocalRecord>();
    for (const r of records) next.set(r.id, r);
    const removed = [...this.#records.keys()].filter((id) => !next.has(id));
    return this.update(next.values(), removed);
  }

  /** Records that are new or changed, and the IDs of those gone: the view after them. */
  update(changed: Iterable<LocalRecord>, removed: Iterable<string> = []): View {
    // Nothing new (the records as they were, as storage hands back unchanged ones: jwrTKxzX): the
    // same View, so nothing that shows it works anything out again.
    const touched = this.#apply(changed, removed) || this.#staged;
    if (!touched && this.#view) return this.#view;
    this.#staged = false;
    this.#view = this.#build();
    return this.#view;
  }

  /**
   * Takes records in as `update` does, without working out the view: the next `update` does, for
   * all of them. Thousands of records (older tasks asked for, the comments and history read after
   * start) go in a few hundred at a time, the page's turn between them, and the view is worked
   * out and drawn once (the Agents board: 20 views of 500 records each, ~120 ms apiece).
   */
  stage(changed: Iterable<LocalRecord>, removed: Iterable<string> = []) {
    if (this.#apply(changed, removed)) this.#staged = true;
  }

  /** Records in and out of the builder's parts; whether any changed */
  #apply(changed: Iterable<LocalRecord>, removed: Iterable<string>): boolean {
    let touched = false;
    for (const id of removed) {
      const old = this.#records.get(id);
      if (!old) continue;
      touched = true;
      this.#records.delete(id);
      this.#remove(old);
      if (this.#reminderRecords.delete(id)) this.#dirty.reminders = true;
    }
    for (const r of changed) {
      const old = this.#records.get(r.id);
      if (old === r) continue;
      touched = true;
      if (old) this.#remove(old);
      this.#records.set(r.id, r);
      this.#add(r);
      if (concernsReminders(r)) {
        this.#reminderRecords.set(r.id, r);
        this.#dirty.reminders = true;
      } else if (this.#reminderRecords.delete(r.id)) this.#dirty.reminders = true;
    }
    return touched;
  }

  // Taking a record's part in, or out

  /** A habit's records changed (null: what all of them depend on) */
  #habitChanged(id: string | null) {
    this.#dirty.habits = true;
    if (id === null) this.#allHabits = true;
    else this.#dirtyHabits.add(id);
  }

  #add(r: LocalRecord) {
    const p = r.payload;
    if (!p) return;
    if (this.#personalGuess === null && isPersonalOnly(p.type)) {
      this.#personalGuess = r.spaceId;
      this.#dirty.habits = true;
      this.#allHabits = true;
    }
    switch (p.type) {
      case 'template': {
        const f = p.fields;
        if (f.deletedAt) return;
        this.#templates.set(r.id, {
          id: r.id,
          name: f.name,
          icon: f.icon ?? null,
          order: f.order,
          content: f.content,
        });
        this.#dirty.templates = true;
        return;
      }
      case 'filter': {
        const f = p.fields;
        if (f.deletedAt) return;
        this.#filters.set(r.id, {
          id: r.id,
          name: f.name,
          icon: f.icon ?? null,
          order: f.order,
          rules: f.rules,
          description: f.description ?? '',
        });
        this.#dirty.filters = true;
        return;
      }
      case 'calendar': {
        const f = p.fields;
        if (f.deletedAt) return;
        this.#calendars.set(r.id, {
          id: r.id,
          name: f.name,
          color: f.color,
          source: f.source,
          hidden: f.hidden ?? false,
          inToday: f.inToday,
          notify: f.notify ?? 'off',
          notifyAllDay: f.notifyAllDay ?? true,
          viaServer: f.viaServer ?? true,
          order: f.order,
        });
        this.#dirty.calendars = true;
        return;
      }
      case 'habit': {
        if (p.fields.deletedAt) return;
        this.#habitRecords.set(r.id, { id: r.id, spaceId: r.spaceId, fields: p.fields, stamps: p });
        this.#habitChanged(r.id);
        return;
      }
      case 'habitPrefs':
        this.#habitPrefs.set(p.fields.habit, { recordId: r.id, prefs: p });
        this.#habitChanged(p.fields.habit);
        return;
      case 'habitLog': {
        const logs =
          this.#habitLogs.get(p.fields.habit) ??
          new Map<string, { spaceId: string; fields: HabitLogFields }>();
        logs.set(r.id, { spaceId: r.spaceId, fields: p.fields });
        this.#habitLogs.set(p.fields.habit, logs);
        this.#habitChanged(p.fields.habit);
        return;
      }
      case 'habitCategory': {
        const f = p.fields;
        if (f.deletedAt) return;
        this.#habitCategories.set(r.id, { id: r.id, name: f.name, order: f.order });
        this.#habitChanged(null);
        return;
      }
      case 'profile': {
        if (r.id !== r.spaceId) return;
        const f = p.fields;
        this.#profiles.set(r.spaceId, {
          name: f.name ?? null,
          initials: f.initials ?? null,
          color: f.color ?? null,
          avatar: f.avatar ?? null,
          nameFromOidc: f.nameFromOidc ?? false,
          avatarFromOidc: f.avatarFromOidc ?? false,
        });
        this.#dirty.profiles = true;
        return;
      }
      case 'contact': {
        if (!p.fields.profile) return;
        this.#contacts.set(r.id, { userId: p.fields.userId, profile: p.fields.profile });
        this.#dirty.contacts = true;
        return;
      }
      case 'comment': {
        const f = p.fields;
        if (f.deletedAt) return;
        let c = commentCache.get(r);
        if (!c) {
          c = {
            listId: r.spaceId,
            comment: {
              id: r.id,
              taskId: f.item,
              body: f.body,
              author: f.author,
              createdAt: f.createdAt,
              editedAt: f.editedAt ?? null,
              attachments: attachmentsOf(f.attachments),
            },
          };
          commentCache.set(r, c);
        }
        this.#comments.set(r.id, c);
        addTo(this.#commentsOf, c.comment.taskId, r.id);
        this.#dirtyTasks.add(c.comment.taskId);
        return;
      }
      case 'follow':
        this.#follows.set(r.id, { item: p.fields.item, on: p.fields.on });
        this.#dirty.follows = true;
        return;
      case 'notify':
        this.#notifies.set(r.id, { list: p.fields.list, level: p.fields.level });
        this.#dirty.follows = true;
        return;
      case 'seen':
        this.#seens.set(r.id, { space: p.fields.space, seq: p.fields.seq });
        this.#dirty.seen = true;
        return;
      case 'looked':
        this.#lookeds.set(r.id, { space: p.fields.space, seq: p.fields.seq });
        this.#dirty.seen = true;
        return;
      case 'reminderSeen':
        this.#reminderSeens.set(r.id, { item: p.fields.item, at: p.fields.at });
        this.#dirty.seen = true;
        return;
      case 'device':
        this.#devices.set(r.id, { device: p.fields.device, ua: p.fields.ua });
        this.#dirty.devices = true;
        return;
      case 'read': {
        const item = p.fields.item;
        this.#reads.set(r.id, { item, at: p.fields.at });
        addTo(this.#readsOf, item, r.id);
        this.#dirtyTasks.add(item);
        return;
      }
      case 'placement':
        this.#placements.set(r.id, { list: p.fields.list, parent: p.fields.parent ?? null });
        this.#dirty.listMeta = true;
        return;
      case 'item': {
        let t = taskCache.get(r);
        if (t === undefined) {
          t = taskOf(r, p.fields);
          taskCache.set(r, t);
        }
        if (!t) return;
        this.#base.set(t.id, t);
        addTo(this.#tasksOf, t.listId, t.id);
        if (t.parent) addTo(this.#childrenOf, t.parent, t.id);
        this.#taskChanged(t);
        return;
      }
      case 'section': {
        const f = p.fields;
        if (f.deletedAt) return;
        this.#sections.set(r.id, { id: r.id, listId: r.spaceId, name: f.name, order: f.order });
        addTo(this.#sectionsOf, r.spaceId, r.id);
        this.#dirtyLists.add(r.spaceId);
        return;
      }
      case 'list': {
        if (r.id !== r.spaceId) return;
        const f = p.fields;
        this.#listMeta.set(r.id, {
          id: r.id,
          name: f.name,
          inbox: f.inbox ?? false,
          order: f.order,
          deletedAt: f.deletedAt ?? null,
          color: f.color ?? null,
          icon: f.icon ?? null,
          tint: f.tint ?? null,
          description: f.description ?? '',
          layout: f.layout ?? 'list',
          archivedAt: f.archivedAt ?? null,
          sharedParent: f.parent ?? null,
          kind: f.kind ?? 'list',
          view: f.view ?? null,
          forRoutine: f.forRoutine ?? false,
        });
        this.#dirty.listMeta = true;
        this.#dirtyLists.add(r.id);
        return;
      }
    }
  }

  #remove(r: LocalRecord) {
    const p = r.payload;
    if (!p) return;
    switch (p.type) {
      case 'filter':
        if (this.#filters.delete(r.id)) this.#dirty.filters = true;
        return;
      case 'template':
        if (this.#templates.delete(r.id)) this.#dirty.templates = true;
        return;
      case 'calendar':
        if (this.#calendars.delete(r.id)) this.#dirty.calendars = true;
        return;
      case 'habit':
        if (this.#habitRecords.delete(r.id)) this.#habitChanged(r.id);
        return;
      case 'habitPrefs':
        if (this.#habitPrefs.get(p.fields.habit)?.recordId === r.id) {
          this.#habitPrefs.delete(p.fields.habit);
          this.#habitChanged(p.fields.habit);
        }
        return;
      case 'habitLog':
        if (this.#habitLogs.get(p.fields.habit)?.delete(r.id)) this.#habitChanged(p.fields.habit);
        return;
      case 'habitCategory':
        if (this.#habitCategories.delete(r.id)) this.#habitChanged(null);
        return;
      case 'profile':
        if (r.id === r.spaceId && this.#profiles.delete(r.spaceId)) this.#dirty.profiles = true;
        return;
      case 'contact':
        if (this.#contacts.delete(r.id)) this.#dirty.contacts = true;
        return;
      case 'comment': {
        const c = this.#comments.get(r.id);
        if (!c) return;
        this.#comments.delete(r.id);
        removeFrom(this.#commentsOf, c.comment.taskId, r.id);
        this.#dirtyTasks.add(c.comment.taskId);
        return;
      }
      case 'follow':
        if (this.#follows.delete(r.id)) this.#dirty.follows = true;
        return;
      case 'notify':
        if (this.#notifies.delete(r.id)) this.#dirty.follows = true;
        return;
      case 'seen':
        if (this.#seens.delete(r.id)) this.#dirty.seen = true;
        return;
      case 'looked':
        if (this.#lookeds.delete(r.id)) this.#dirty.seen = true;
        return;
      case 'reminderSeen':
        if (this.#reminderSeens.delete(r.id)) this.#dirty.seen = true;
        return;
      case 'device':
        if (this.#devices.delete(r.id)) this.#dirty.devices = true;
        return;
      case 'read': {
        const read = this.#reads.get(r.id);
        if (!read) return;
        this.#reads.delete(r.id);
        removeFrom(this.#readsOf, read.item, r.id);
        this.#dirtyTasks.add(read.item);
        return;
      }
      case 'placement':
        if (this.#placements.delete(r.id)) this.#dirty.listMeta = true;
        return;
      case 'item': {
        const t = this.#base.get(r.id);
        if (!t) return;
        this.#taskChanged(t);
        this.#base.delete(r.id);
        removeFrom(this.#tasksOf, t.listId, t.id);
        if (t.parent) removeFrom(this.#childrenOf, t.parent, t.id);
        return;
      }
      case 'section': {
        if (!this.#sections.delete(r.id)) return;
        removeFrom(this.#sectionsOf, r.spaceId, r.id);
        this.#dirtyLists.add(r.spaceId);
        return;
      }
      case 'list':
        if (r.id !== r.spaceId || !this.#listMeta.delete(r.id)) return;
        this.#dirty.listMeta = true;
        this.#dirtyLists.add(r.id);
        return;
    }
  }

  /**
   * A task came, went or changed (called for the old and the new one): it, the tasks naming it as
   * their parent (whether that still holds), and its ancestors (a loop through it) need a look.
   */
  #taskChanged(t: Task) {
    this.#dirtyTasks.add(t.id);
    for (const child of this.#childrenOf.get(t.id) ?? []) this.#dirtyTasks.add(child);
    const seen = new Set([t.id]);
    for (let p = t.parent; p && !seen.has(p); p = this.#base.get(p)?.parent ?? null) {
      seen.add(p);
      this.#dirtyTasks.add(p);
    }
  }

  // Working out what's shown

  /** The task as shown: with its comments, read state and checked parent. */
  #shownTask(base: Task): Task {
    const of = this.#commentsOf.get(base.id);
    const own = of
      ? [...of]
          .map((id) => this.#comments.get(id)!)
          .filter((c) => c.listId === base.listId)
          .map((c) => c.comment)
          .sort((a, b) => cmp(a.createdAt, b.createdAt) || cmp(a.id, b.id))
      : [];
    const comments = own.length ? own : NO_COMMENTS;
    // Of several read records for one task, the one with the largest ID counts.
    let readAt: string | null = null;
    let readId = '';
    for (const id of this.#readsOf.get(base.id) ?? [])
      if (id > readId) {
        readId = id;
        readAt = this.#reads.get(id)!.at;
      }
    const parent = this.#parentOf.get(base.id) ?? null;
    if (comments === NO_COMMENTS && readAt === null && parent === base.parent) return base;
    const before = shown.get(base);
    if (
      before &&
      before.readAt === readAt &&
      before.parent === parent &&
      before.comments.length === comments.length &&
      before.comments.every((c, j) => c === comments[j])
    )
      return before;
    const t = { ...base, comments, readAt, parent };
    shown.set(base, t);
    return t;
  }

  #build(): View {
    const lists = this.#lists;
    const filtersChanged = this.#dirty.filters;
    let listsCameOrWent = false;
    // Which tasks have a parent to show under; then the tasks themselves.
    const dirty = [...this.#dirtyTasks];
    this.#dirtyTasks.clear();
    for (const id of dirty) {
      const base = this.#base.get(id);
      const before = this.#parentOf.get(id);
      // The rule the repo's walks down the tree follow too (task-tree.ts)
      const parent = base ? shownParent(base, this.#base) : null;
      if (parent) this.#parentOf.set(id, parent);
      else this.#parentOf.delete(id);
      if (before !== parent) {
        if (before) this.#dirtySubtasks.add(before);
        if (parent) this.#dirtySubtasks.add(parent);
      }
    }
    /** Lists whose tasks changed: the tasks before and after, by ID */
    const changedIn = new Map<string, Map<string, { before?: Task; after?: Task }>>();
    const note = (listId: string, id: string, change: { before?: Task; after?: Task }) => {
      let m = changedIn.get(listId);
      if (!m) changedIn.set(listId, (m = new Map()));
      const had = m.get(id);
      m.set(id, { before: had ? had.before : change.before, after: change.after });
    };
    for (const id of dirty) {
      const before = this.#tasks.get(id);
      const base = this.#base.get(id);
      const after = base ? this.#shownTask(base) : undefined;
      if (before === after) continue;
      if (
        !before ||
        !after ||
        before.listId !== after.listId ||
        !sameItems(before.formerIds, after.formerIds)
      )
        this.#links?.changeTask(before, after);
      if (after) this.#tasks.set(id, after);
      else this.#tasks.delete(id);
      // (A shown task's `parent` is the one it shows under.)
      if (before) {
        note(before.listId, id, { before, after: undefined });
        if (before.parent) this.#dirtySubtasks.add(before.parent);
      }
      if (after) {
        note(after.listId, id, { before: undefined, after });
        if (after.parent) this.#dirtySubtasks.add(after.parent);
      }
    }
    // Subtasks under the parents whose children changed.
    let subtasksChanged = !this.#subtaskWindow;
    for (const parent of this.#dirtySubtasks) {
      const kids = [...(this.#childrenOf.get(parent) ?? [])]
        .filter((id) => this.#parentOf.get(id) === parent)
        .map((id) => this.#tasks.get(id)!)
        .filter((k) => k && !k.deletedAt)
        .sort(byOrder);
      const had = this.#subtasks.get(parent);
      if (kids.length) {
        const next = [...kids.filter((k) => !k.completedAt), ...kids.filter((k) => k.completedAt)];
        if (had && sameItems(had, next)) continue;
        this.#subtasks.set(parent, next);
      } else if (!this.#subtasks.delete(parent)) continue;
      subtasksChanged = true;
    }
    this.#dirtySubtasks.clear();
    if (subtasksChanged) this.#subtaskWindow = new MapWindow(this.#subtasks);

    // Where each list shows: inside its shared parent, else where this user put it. A parent
    // must be another list that's there (not in the trash); a loop leaves the list at the top.
    let listsChanged = this.#dirty.listMeta;
    const parents = new Map<string, string | null>();
    if (this.#dirty.listMeta) {
      // Of several placements for one list, the one with the largest record ID counts.
      const placed = new Map<string, { id: string; parent: string | null }>();
      for (const [id, pl] of this.#placements) {
        const had = placed.get(pl.list);
        if (!had || id > had.id) placed.set(pl.list, { id, parent: pl.parent });
      }
      const usable = (id: string | null | undefined, self: string) =>
        !!id && id !== self && !!this.#listMeta.get(id) && !this.#listMeta.get(id)!.deletedAt;
      for (const l of this.#listMeta.values()) {
        const p = placed.get(l.id)?.parent;
        parents.set(
          l.id,
          usable(l.sharedParent, l.id) ? l.sharedParent : usable(p, l.id) ? p! : null,
        );
      }
      // A list whose parents loop back: of the lists in the loop, the smallest ID is at the top.
      for (const id of [...parents.keys()].sort()) {
        const seen = [id];
        for (let p = parents.get(id); p; p = parents.get(p) ?? null) {
          if (p === id) {
            parents.set(
              seen.reduce((a, b) => (b < a ? b : a)),
              null,
            );
            break;
          }
          if (seen.includes(p)) break;
          seen.push(p);
        }
      }
      for (const [id, parent] of parents)
        if (lists.get(id)?.parent !== parent) this.#dirtyLists.add(id);
      for (const id of lists.keys()) if (!this.#listMeta.has(id)) this.#dirtyLists.add(id);
    }
    for (const id of changedIn.keys()) this.#dirtyLists.add(id);
    for (const id of this.#dirtyLists) {
      const meta = this.#listMeta.get(id);
      const before = lists.get(id);
      if (!meta) {
        if (before) {
          lists.delete(id);
          listsChanged = listsCameOrWent = true;
        }
        continue;
      }
      if (!before) listsCameOrWent = true;
      const parent = parents.has(id) ? parents.get(id)! : (before?.parent ?? null);
      const sections = [...(this.#sectionsOf.get(id) ?? [])]
        .map((s) => this.#sections.get(s)!)
        .sort(byOrder);
      const changes = changedIn.get(id);
      const buckets =
        before && (!changes || changes.size <= PATCH_LIMIT)
          ? patchBuckets(before, changes)
          : this.#bucketsOf(id);
      lists.set(id, {
        ...meta,
        // The Inbox's name is the app's, in the app's language.
        name: meta.inbox ? this.#inboxName() : meta.name,
        parent,
        sections: before && sameItems(before.sections, sections) ? before.sections : sections,
        ...buckets,
      });
      listsChanged = true;
    }
    this.#dirtyLists.clear();

    if (listsChanged) {
      const all = [...lists.values()];
      // If two devices created an Inbox before syncing, the first one by order is the Inbox; the
      // other shows up as a normal list.
      const notTrashed = all.filter((l) => !l.deletedAt).sort(byOrder);
      // The Inbox can't be archived.
      const active = notTrashed.filter((l) => !l.archivedAt || l.inbox);
      const inbox = active.find((l) => l.inbox) ?? null;
      // (Sorted again only when some list's trash changed, not on every edit: bszVigRP.)
      const trash = notTrashed.map((l) => l.trashed);
      const trashedTasks = sameItems(this.#trashOf, trash)
        ? this.#listArrays.trashedTasks
        : trash.flat().sort(byDeleted);
      this.#trashOf = trash;
      this.#listArrays = {
        inbox,
        lists: inbox ? [inbox, ...active.filter((l) => l !== inbox)] : active,
        archivedLists: notTrashed
          .filter((l) => l.archivedAt && !l.inbox)
          .sort((a, b) => cmp(b.archivedAt ?? '', a.archivedAt ?? '') || byOrder(a, b)),
        trashedLists: all
          .filter((l) => l.deletedAt)
          .sort((a, b) => cmp(b.deletedAt ?? '', a.deletedAt ?? '') || byOrder(a, b)),
        trashedTasks,
      };
    }
    if (this.#dirty.habits || this.#dirty.listMeta) {
      const categories = this.#habitCategories;
      const me = this.#me();
      const watched = this.#watched();
      const watchedKey = [...watched].sort().join();
      const all =
        this.#allHabits ||
        this.#dirty.listMeta ||
        me !== this.#habitsMe ||
        watchedKey !== this.#habitsWatched;
      this.#habitsWatched = watchedKey;
      const habits: Habit[] = [];
      for (const h of this.#habitRecords.values()) {
        const listId = me === null || h.spaceId === me ? null : h.spaceId;
        // A list in the trash (or not synced yet) takes its habits along.
        if (listId) {
          const list = this.#listMeta.get(listId);
          if (!list || list.deletedAt) continue;
        }
        const kept = all || this.#dirtyHabits.has(h.id) ? undefined : this.#habitById.get(h.id);
        if (kept) {
          habits.push(kept);
          continue;
        }
        const r = resolveHabit(
          {
            ...h,
            listId,
            prefs: this.#habitPrefs.get(h.id)?.prefs ?? null,
            // Only logs in the habit's own space: anyone can name a habit in theirs.
            logs: [...(this.#habitLogs.get(h.id)?.values() ?? [])]
              .filter((l) => l.spaceId === h.spaceId)
              .map((l) => l.fields),
          },
          // Watched: an Each-of-us habit shows its owner's track (the watcher has none).
          listId && watched.has(listId) ? (watched.get(listId) ?? null) : me,
        );
        const f = h.fields;
        habits.push({
          id: h.id,
          listId,
          routine: r.routine,
          mode: r.mode,
          joined: r.joined,
          takesPart: r.takesPart && !(listId && watched.has(listId)),
          ...(listId && watched.has(listId) ? { watching: true } : {}),
          byPerson: r.byPerson,
          name: f.name,
          description: f.description ?? '',
          icon: f.icon ?? null,
          color: f.color ?? null,
          goal: f.goal,
          reminders: r.reminders,
          order: r.order,
          // A habit in a deleted (or not yet synced) category shows without one.
          category: r.category && categories.has(r.category) ? r.category : null,
          archivedAt: r.archivedAt,
          createdBy: f.createdBy ?? null,
          data: r.data,
        });
      }
      habits.sort(byOrder);
      this.#habitById = new Map(habits.map((h) => [h.id, h]));
      this.#habitsMe = me;
      this.#allHabits = false;
      this.#dirtyHabits.clear();
      this.#habitArrays = {
        habitCategories: [...categories.values()].sort(byOrder),
        habits: habits.filter((h) => !h.archivedAt),
        archivedHabits: habits
          .filter((h) => h.archivedAt)
          .sort((a, b) => cmp(b.archivedAt ?? '', a.archivedAt ?? '') || byOrder(a, b)),
      };
    }
    if (this.#dirty.calendars) this.#calendarArray = [...this.#calendars.values()].sort(byOrder);
    if (this.#dirty.filters) this.#filterArray = [...this.#filters.values()].sort(byOrder);
    if (this.#dirty.templates) this.#templateArray = [...this.#templates.values()].sort(byOrder);
    if (this.#dirty.profiles) this.#profileMap = new Map(this.#profiles);
    if (this.#dirty.follows) {
      this.#followMap = new Map([...this.#follows.values()].map((f) => [f.item, f.on]));
      this.#notifyMap = new Map([...this.#notifies.values()].map((n) => [n.list, n.level]));
    }
    if (this.#dirty.seen) {
      // Of several records for one space or task (none: they have derived IDs), the furthest.
      const furthest = (pairs: Iterable<[string, number]>) => {
        const out = new Map<string, number>();
        for (const [k, n] of pairs) if (n > (out.get(k) ?? -1)) out.set(k, n);
        return out;
      };
      this.#seenMap = furthest([...this.#seens.values()].map((x) => [x.space, x.seq]));
      this.#lookedMap = furthest([...this.#lookeds.values()].map((x) => [x.space, x.seq]));
      this.#reminderSeenMap = furthest(
        [...this.#reminderSeens.values()].map((x) => [x.item, x.at]),
      );
    }
    if (this.#dirty.devices)
      this.#deviceMap = new Map([...this.#devices.values()].map((d) => [d.device, d.ua]));
    if (this.#dirty.reminders) this.#reminderArray = [...this.#reminderRecords.values()];
    if (this.#dirty.contacts) {
      // Of several contacts for one user, the one with the largest record ID counts.
      const spaces = new Map<string, { id: string; profile: string }>();
      for (const [id, c] of this.#contacts) {
        const had = spaces.get(c.userId);
        if (!had || id > had.id) spaces.set(c.userId, { id, profile: c.profile });
      }
      this.#profileSpaces = new Map([...spaces].map(([user, s]) => [user, s.profile]));
    }
    this.#dirty = {
      listMeta: false,
      habits: false,
      calendars: false,
      filters: false,
      templates: false,
      profiles: false,
      contacts: false,
      follows: false,
      seen: false,
      devices: false,
      reminders: false,
    };
    const tasks = new MapWindow(this.#tasks);
    // (Built when first asked, from the tasks and lists as they are then; after that changed task
    // by task above, and its lists and filters read again when they came or went.)
    if (!this.#links)
      this.#links = new LinkIndex(
        { [Symbol.iterator]: () => this.#tasks.values() },
        { [Symbol.iterator]: () => lists.values() },
        this.#filterArray,
      );
    else {
      if (listsCameOrWent) this.#links.setLists({ [Symbol.iterator]: () => lists.values() });
      if (filtersChanged) this.#links.setFilters(this.#filterArray);
    }
    return {
      calendars: this.#calendarArray,
      filters: this.#filterArray,
      templates: this.#templateArray,
      ...this.#habitArrays,
      profiles: this.#profileMap,
      profileSpaces: this.#profileSpaces,
      ...this.#listArrays,
      tasks,
      subtasks: this.#subtaskWindow!,
      links: this.#links,
      follows: this.#followMap,
      notifyLevels: this.#notifyMap,
      seen: this.#seenMap,
      looked: this.#lookedMap,
      remindersSeen: this.#reminderSeenMap,
      devices: this.#deviceMap,
      reminderRecords: this.#reminderArray,
    };
  }

  /** A list's tasks sorted anew */
  #bucketsOf(listId: string): Pick<List, 'open' | 'done' | 'trashed'> {
    const open: Task[] = [];
    const done: Task[] = [];
    const trashed: Task[] = [];
    for (const id of this.#tasksOf.get(listId) ?? []) {
      const t = this.#tasks.get(id)!;
      (t.deletedAt ? trashed : t.completedAt ? done : open).push(t);
    }
    return { open: open.sort(byOrder), done: done.sort(byDone), trashed: trashed.sort(byDeleted) };
  }
}

type Bucket = 'open' | 'done' | 'trashed';
const bucketOf = (t: Task): Bucket => (t.deletedAt ? 'trashed' : t.completedAt ? 'done' : 'open');
const compareIn: Record<Bucket, (a: Task, b: Task) => number> = {
  open: byOrder,
  done: byDone,
  trashed: byDeleted,
};

/** A list's tasks with a few of them changed: the others stay as they were, in their places. */
function patchBuckets(
  list: List,
  changes: Map<string, { before?: Task; after?: Task }> | undefined,
): Pick<List, 'open' | 'done' | 'trashed'> {
  const out = { open: list.open, done: list.done, trashed: list.trashed };
  if (!changes) return out;
  const copied = new Set<Bucket>();
  const own = (b: Bucket) => {
    if (!copied.has(b)) {
      out[b] = out[b].slice();
      copied.add(b);
    }
    return out[b];
  };
  for (const { before } of changes.values()) {
    if (!before) continue;
    const arr = own(bucketOf(before));
    const at = arr.indexOf(before);
    if (at >= 0) arr.splice(at, 1);
  }
  for (const { after } of changes.values()) {
    if (!after) continue;
    const b = bucketOf(after);
    const arr = own(b);
    arr.splice(insertAt(arr, after, compareIn[b]), 0, after);
  }
  return out;
}

const sameItems = <T>(a: T[], b: T[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The view of these records, built at once. */
export function project(records: Iterable<LocalRecord>, options?: ViewOptions): View {
  return new ViewBuilder(options).reset(records);
}

/** The Inbox's ID as `project` finds it (the first by order, if devices made two), or null. */
export function inboxIdOf(records: Iterable<LocalRecord>): string | null {
  let best: { id: string; order: string } | null = null;
  for (const r of records) {
    const p = r.payload;
    if (p?.type !== 'list' || r.id !== r.spaceId) continue;
    const f = p.fields;
    if (!f.inbox || f.deletedAt) continue;
    const l = { id: r.id, order: f.order };
    if (!best || byOrder(l, best) < 0) best = l;
  }
  return best?.id ?? null;
}
