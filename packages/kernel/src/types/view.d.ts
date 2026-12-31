import { type HabitData, type HabitDays } from './habits';
import type { Routine } from './routines';
import { LinkIndex } from './links';
import type {
  AttachmentEntry,
  CalendarSource,
  ChecklistEntry,
  Due,
  FilterRules,
  TemplateContent,
  HabitGoal,
  HabitMode,
  ListView,
  ViewType,
  NotifyLevel,
  RepeatRule,
} from './schema';
import type { SpaceInfo } from './protocol';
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
  /** In a shopping list: the group of the shop it is ("dairy"), whatever it's called */
  group?: string;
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
  /** A shopping list: what's added goes under its group. Only there when it is one. */
  shopping?: true;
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
  data: HabitData & {
    routine: Routine;
  };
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
  /**
   * Lists whose view type (list, board, notebook) this user picked on one of their devices, by
   * list ID (`listLayout` records, synced between their own devices only)
   */
  listLayouts: ReadonlyMap<string, ViewType>;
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
  /** Whether the app speaks German: a shopping list's groups are named in it (default: no) */
  german?: () => boolean;
  /**
   * (6p0xZrPZ) The lists this user only watches (a viewer), each with whose track an Each-of-us
   * habit there shows (its owner; null: none): their habits are shown, not done
   * (`Habit.watching`). After it changes, `watchedChanged`.
   */
  watched?: () => ReadonlyMap<string, string | null>;
  /**
   * The spaces as of the last sync (`SyncEngine.spaces`, read after the records): whose each list
   * is, which decides the one that is the Inbox. After it changes, `watchedChanged`. By default
   * none are known: right for records that are all the user's own.
   */
  spaces?: () => readonly SpaceInfo[] | null;
}
/** A task's checklist lines that aren't deleted: open ones by order, then checked ones by order. */
export declare function checklistItems(
  lines: Record<string, ChecklistEntry> | undefined,
): ChecklistItem[];
/** A task's attachments that aren't removed, oldest first. */
export declare function attachmentsOf(
  entries: Record<string, AttachmentEntry> | undefined,
): Attachment[];
/** Keeps the view of a changing set of records, working out only what a change touches. */
export declare class ViewBuilder {
  #private;
  constructor(options?: ViewOptions);
  /** (6p0xZrPZ) The lists this user only watches, or the spaces, changed: the view after it. */
  watchedChanged(): View;
  /** The view as of the last change (empty before any) */
  get view(): View;
  /** Everything anew from these records. */
  reset(records: Iterable<LocalRecord>): View;
  /** Records that are new or changed, and the IDs of those gone: the view after them. */
  update(changed: Iterable<LocalRecord>, removed?: Iterable<string>): View;
  /**
   * Takes records in as `update` does, without working out the view: the next `update` does, for
   * all of them. Thousands of records (older tasks asked for, the comments and history read after
   * start) go in a few hundred at a time, the page's turn between them, and the view is worked
   * out and drawn once (the Agents board: 20 views of 500 records each, ~120 ms apiece).
   */
  stage(changed: Iterable<LocalRecord>, removed?: Iterable<string>): void;
}
/** The view of these records, built at once. */
export declare function project(records: Iterable<LocalRecord>, options?: ViewOptions): View;
/**
 * The Inbox's ID as `project` finds it (the user's own; the first by order, if devices made two),
 * or null. `spaces`: `SyncEngine.spaces`, read after the records.
 */
export declare function inboxIdOf(
  records: Iterable<LocalRecord>,
  spaces: readonly SpaceInfo[] | null,
): string | null;
