import * as v from 'valibot';
import { isHlc } from './hlc';

/** Version of the plaintext payload format. Clients leave records with another one untouched. */
export const PAYLOAD_SCHEMA = 4;

/** Checked when parsed, so a bad one keeps its record pending instead of failing the sync. */
const Hlc = v.pipe(
  v.string(),
  v.check((s) => isHlc(s), 'Invalid HLC timestamp'),
);

/**
 * Timestamps (merge.ts): `t` is the time of every value in `fields`, unless `ts` has a newer one
 * for it. Most records are written once and changed in a field or two, so they carry one
 * timestamp, not one per field. A missing value reads as its default (FIELD_DEFAULTS) and loses
 * to any value set on another device.
 */
const STAMPS = { t: Hlc, ts: v.optional(v.record(v.string(), Hlc)) };

/** Values with their timestamps, as a record's or an entry's (checklist line, attachment). */
const stamped = <F extends v.ObjectEntries>(fields: F) =>
  v.object({ ...STAMPS, fields: v.object(fields) });

/** One version of a space's key, in the personal space (master key). Immutable: a new version is a new record. */
export const KeyPayloadSchema = v.object({
  type: v.literal('key'),
  schema: v.literal(PAYLOAD_SCHEMA),
  spaceId: v.string(),
  version: v.pipe(v.number(), v.integer(), v.minValue(1)),
  /** Base64, 32 bytes */
  key: v.string(),
  /** HLC of creation */
  t: Hlc,
  /**
   * (tD53bfvE) 'profile' for a key a profile share brought (profileKeyRecordId).
   * It opens only that space's profile record, never a list's records, and nothing is written
   * with it. Clients before then drop the mark when reading such a record, but never look for
   * one (they read keyRecordId only).
   */
  from: v.optional(v.literal('profile')),
});

/**
 * One change in a list's activity history (history.ts). `k`: created, completed, cancelled (won't
 * do), reopened,
 * deleted, restored, moved (here, `from` the list it came from), movedOut (`to` the list it went
 * to), set (field `f`, with `old` and `new` for short values); for lists (`on: 'list'`) also archived and unarchived. `title` is the task's title (the list's name) then,
 * for entries that may outlive it. Unknown properties (newer clients) are kept.
 */
export const LogEntrySchema = v.looseObject({
  /** Epoch ms */
  at: v.number(),
  item: v.string(),
  /** 'list': about the list itself (item is the list's ID), not a task */
  on: v.optional(v.string()),
  k: v.string(),
  f: v.optional(v.string()),
  old: v.optional(v.unknown()),
  new: v.optional(v.unknown()),
  title: v.optional(v.string()),
  from: v.optional(v.string()),
  to: v.optional(v.string()),
  /** What the change came through, when not the app or a command typed by hand (Via) */
  via: v.optional(v.pipe(v.string(), v.maxLength(32))),
});

/**
 * What a change or comment came through, on history entries and comments: 'mcp' is an AI app
 * through `ensydo mcp` (docs/decisions). Unset: the person's own hand (app, CLI). Unknown values
 * (newer clients) are kept and shown as nothing.
 */
export type Via = 'mcp';

/**
 * A chunk of a list's activity history: the changes one user made on one device,
 * in the list's space, so its members (and only they) read it. Written once: appended to only
 * on the device while it waits to be pushed (SyncEngine), never changed after.
 */
export const LogPayloadSchema = v.object({
  type: v.literal('log'),
  schema: v.literal(PAYLOAD_SCHEMA),
  /** The user who made the changes */
  by: v.string(),
  entries: v.array(LogEntrySchema),
  /** HLC of creation */
  t: Hlc,
});

/** How a list (or a view) groups and sorts its tasks. */
export const ListViewSchema = v.object({
  group: v.picklist(['none', 'section', 'due', 'priority', 'tag', 'list']),
  /** 'manual' is the order the tasks were dragged into; 'changed' by the last change */
  sort: v.picklist(['manual', 'due', 'priority', 'title', 'changed']),
  dir: v.picklist(['asc', 'desc']),
  /** A list with lists inside: shows them as rows at the top ('lists', default) or their tasks as sections. */
  inner: v.optional(v.picklist(['lists', 'sections'])),
  /** A board's completed tasks: a last column ('column', the default) or not shown */
  done: v.optional(v.picklist(['column', 'hidden'])),
  /** What a board's cards show below their title (all when unset) */
  card: v.optional(v.array(v.picklist(['date', 'tags', 'people', 'counts']))),
  /** A board's tasks as cards: a faint tint and edge apart from the column (off when unset) */
  cards: v.optional(v.boolean()),
  /** A row's (or card's) title is cut after this many lines; 0 = never (2 when unset) */
  lines: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(10))),
  /** Rows and cards show their description's start in one line below the title */
  notes: v.optional(v.boolean()),
  /**
   * Today only: where its Overdue group goes. 'top': above everything, habits
   * too; 'bottom': after the day's tasks; unset: under the habits, above the day's tasks.
   */
  overdue: v.optional(v.picklist(['top', 'bottom'])),
});

/** A list's own record: its ID is the list's space ID, encrypted with the space key. */
export const ListFieldsSchema = v.object({
  name: v.string(),
  /** The default list (for new tasks and shared links); can't be deleted. */
  inbox: v.optional(v.boolean()),
  /** Fractional index, for the order in the sidebar */
  order: v.string(),
  /** ISO timestamp; set when moved to the trash (with its tasks), null when restored */
  deletedAt: v.optional(v.nullable(v.string())),
  // Older lists lack them (read as null).
  /** A colour name from the app's palette, e.g. "blue" */
  color: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(32)))),
  /** The list's colour on its tasks where several lists show together, or null */
  tint: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(32)))),
  /** "lucide:<icon name>" or "emoji:<emoji>" */
  icon: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
  /** Tasks as a list, or as a board with a column per section */
  layout: v.optional(v.picklist(['list', 'board'])),
  // Older lists lack them (read as null).
  /** ISO timestamp; set when archived (out of the way, but not in the trash), null when not */
  archivedAt: v.optional(v.nullable(v.string())),
  /**
   * The area it's in (docs/decisions: areas hold lists, lists don't nest), set on the
   * list when the area is shared (every member sees it), or null (this user's placement says).
   * Lists from before areas may name a list that isn't an area (foldAreas turns those into one).
   */
  parent: v.optional(v.nullable(v.string())),
  /**
   * 'area' for an area, which holds lists and no tasks of its own; absent for
   * a list. Old clients show an area as a list.
   */
  kind: v.optional(v.picklist(['list', 'area'])),
  /** How the list shows its tasks: grouping, sort order and direction */
  view: v.optional(v.nullable(ListViewSchema)),
  /** The list's notes (Markdown), shown under its title; absent means none */
  description: v.optional(v.pipe(v.string(), v.maxLength(20_000))),
  /**
   * The key its member and habit log record IDs are keyed with (base64, 32
   * bytes; keys.ts memberRecordId), so the server can't work them out from people's IDs. Set
   * once, by whoever first needs it (SyncEngine.listIdKey); null: none yet.
   */
  idKey: v.optional(v.nullable(v.pipe(v.string(), v.base64(), v.length(44)))),
  /**
   * Made for one routine's sharing (docs/decisions: routines filed by your categories): it holds
   * that routine and its people, and is never shown as a list (sidebar, Move to, pickers,
   * search). Every member sees it; absent: a list like any other.
   */
  forRoutine: v.optional(v.boolean()),
});

export const ListPayloadSchema = v.object({
  type: v.literal('list'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: ListFieldsSchema,
});

export const MAX_REMINDERS = 10;
/** A routine's reminder times a day, at most: every hour (tCostquF; was MAX_REMINDERS) */
export const MAX_HABIT_REMINDERS = 24;
export const MAX_TAGS = 20;
export const MAX_TAG_LENGTH = 64;

/** A floating local date, optionally with a time: the same wall-clock time in any time zone. */
export const DueSchema = v.object({
  date: v.pipe(v.string(), v.isoDate()),
  time: v.nullable(v.pipe(v.string(), v.isoTime())),
});
export type Due = v.InferOutput<typeof DueSchema>;

/**
 * How a task repeats, like a small RRULE: every `interval` days, weeks, months or years. Weekly
 * rules may name weekdays (0 = Sunday). `from: 'done'` counts from the completion day instead of
 * the due date (missing = 'due'). Monthly and yearly rules keep to the due date's day of month;
 * while a short month cuts it short (the 31st on Feb 28), `day` holds the day to go back to.
 * Monthly rules with `last` fall on the month's last day, whatever day the due date is on.
 */
export const RepeatSchema = v.object({
  freq: v.picklist(['daily', 'weekly', 'monthly', 'yearly']),
  interval: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(999)),
  days: v.optional(
    v.pipe(v.array(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6))), v.maxLength(7)),
  ),
  from: v.optional(v.picklist(['due', 'done'])),
  /** Older clients step from the due date's day, see anchorDay in repeat.ts */
  day: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(31))),
  /**
   * On the last day of the month (monthly only). Stored with `day: 31`, so
   * older clients, which strip this key, still step to month ends from a month end.
   */
  last: v.optional(v.literal(true)),
});
export type Repeat = v.InferOutput<typeof RepeatSchema>;

/**
 * How a repeat ends or pauses, in its own item field (`repeatEnd`) next to `repeat`: `until` is
 * the last day an occurrence may fall on, `left` how many occurrences remain including the
 * current one (counted down on each completion or skip), `paused` keeps the rule but ignores it.
 * Its own field because older clients strip unknown keys inside a known field's value, but keep
 * unknown top-level fields as they are.
 */
export const RepeatEndSchema = v.object({
  until: v.optional(v.pipe(v.string(), v.isoDate())),
  left: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(9999))),
  paused: v.optional(v.boolean()),
});
export type RepeatEnd = v.InferOutput<typeof RepeatEndSchema>;
/** A repeat with its end, as the apps handle it; stored as the two fields `repeat` and `repeatEnd`. */
export type RepeatRule = Repeat & RepeatEnd;

/** One line of a task's checklist; each property has its own timestamp, so concurrent edits both survive. */
export const ChecklistEntrySchema = stamped({
  text: v.optional(v.string()),
  /** ISO timestamp when checked, or null */
  done: v.optional(v.nullable(v.string())),
  /** Fractional index */
  order: v.string(),
  /** ISO timestamp; set when deleted (kept a while, so the deletion syncs), null when restored */
  deletedAt: v.optional(v.nullable(v.string())),
});

/**
 * A file attached to an item. The encrypted file lives on the server at
 * /api/spaces/<list>/files/<entry ID>; its key and metadata stay here. Merged entry by entry.
 */
export const AttachmentEntrySchema = stamped({
  name: v.pipe(v.string(), v.maxLength(255)),
  /** MIME type as the browser saw it, or '' */
  type: v.pipe(v.string(), v.maxLength(255)),
  /** Bytes, before encryption */
  size: v.pipe(v.number(), v.integer(), v.minValue(0)),
  /** The file's key (base64), for crypto_secretstream */
  key: v.string(),
  /** ISO timestamp */
  addedAt: v.string(),
  /** ISO timestamp; set when removed (the file is deleted on the server), null when restored */
  deletedAt: v.optional(v.nullable(v.string())),
  /**
   * The file's text, for search: read once on the device that attached it (or
   * first opened it), never by the server. Capped (repo/attachments.ts ATTACHMENT_TEXT_*).
   */
  text: v.optional(v.string()),
  /**
   * What was tried to get `text` (ATTACHMENT_TEXT_VERSION): 1 the file's own text (a PDF's text
   * layer, a text file), 2 also OCR. Set before a try that could crash the app, so it isn't retried.
   */
  textV: v.optional(v.number()),
});

/** A heading inside a list that groups its tasks (and makes a kanban column). In the list's space. */
export const SectionFieldsSchema = v.object({
  name: v.string(),
  /** Fractional index, for the order within the list */
  order: v.string(),
  /** ISO timestamp; set when deleted (its tasks then show without a section), purged later */
  deletedAt: v.optional(v.nullable(v.string())),
});

export const SectionPayloadSchema = v.object({
  type: v.literal('section'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: SectionFieldsSchema,
});

/**
 * What a swipe on a task does. `date` opens its date picker, `menu` its menu (U7GCY2G4). An app
 * from before a value was added keeps a settings record with it pending until it's updated.
 */
export const SwipeActionSchema = v.picklist([
  'select',
  'complete',
  'delete',
  'today',
  'tomorrow',
  'date',
  'menu',
  'none',
]);
export type SwipeAction = v.InferOutput<typeof SwipeActionSchema>;

/** Settings that follow the user to every device (personal space, ID from settingsRecordId); screen-dependent appearance stays per device. */
/** The longest avatar: a small WebP as a data: URL (about 64 KB of image) */
export const MAX_AVATAR_LENGTH = 90_000;

export const SettingsFieldsSchema = v.object({
  /** An accent colour name, or null for the default */
  accent: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(32)))),
  /** Tag colours: palette names by tag key (lower case, without "#"); a tag without one has none */
  tagColors: v.optional(
    v.pipe(
      v.record(v.pipe(v.string(), v.maxLength(64)), v.pipe(v.string(), v.maxLength(32))),
      v.check((r) => Object.keys(r).length <= 500),
    ),
  ),
  /** Times in 24 or 12 hours; auto from the language and region */
  timeFormat: v.optional(v.picklist(['auto', '24', '12'])),
  /** Full dates: day.month.year, month/day/year, year-month-day, or auto */
  dateFormat: v.optional(v.picklist(['auto', 'dmy', 'mdy', 'ymd'])),
  /** The first day of the week (calendars, weekly habits), or auto */
  weekStart: v.optional(v.picklist(['auto', 'mon', 'sun'])),
  /** Due counts next to lists and views in the sidebar */
  showCounts: v.optional(v.boolean()),
  /** Progress pies next to lists in the sidebar and list switcher (off: none) */
  showProgress: v.optional(v.boolean()),
  /** What swiping a task to the right and to the left does (touch) */
  swipeRight: v.optional(SwipeActionSchema),
  swipeLeft: v.optional(SwipeActionSchema),
  /** Completed sections and columns stay open once opened */
  showDone: v.optional(v.boolean()),
  /** Shown completed tasks of a list go in a Completed section at its end, not in their places */
  doneSection: v.optional(v.boolean()),
  /**
   * Activity notifications by default (activity.ts; lists can say otherwise): a task assigned
   * to me by someone else, comments on tasks I follow, a task I assigned done, all activity
   */
  notifyAssigned: v.optional(v.boolean()),
  notifyComments: v.optional(v.boolean()),
  notifyCompleted: v.optional(v.boolean()),
  notifyAll: v.optional(v.boolean()),
  /**
   * A card while the app is open when the user just changed a task on another
   * of their devices (own-edits.ts); missing: yes
   */
  notifyOwnDevices: v.optional(v.boolean()),
  /**
   * Links typed on the web get their page's title through the server's
   * pass-through (task u16iJLeB; the Android app reads pages itself and ignores this); missing: no
   */
  linkTitles: v.optional(v.boolean()),
  /**
   * The reminder a task gets when it's given a time and has none (minutes
   * relative to the time, like `reminders`: -30 is half an hour before); null: none (picked),
   * missing: at the time (`DEFAULT_REMINDER`)
   */
  defaultReminder: v.optional(
    v.nullable(v.pipe(v.number(), v.integer(), v.minValue(-60 * 24 * 7), v.maxValue(0))),
  ),
  /**
   * The daily overdue nudge (nudge.ts, DmxScquF): one notification on the
   * days picked ('off', 'daily', 'weekdays'; a string, so a newer app can add some: unknown is
   * the default) at `overdueNudgeTime` ("HH:mm"), listing overdue tasks and routines behind.
   * Missing: every day at 9:00
   */
  overdueNudge: v.optional(v.pipe(v.string(), v.maxLength(16))),
  overdueNudgeTime: v.optional(v.pipe(v.string(), v.regex(/^([01]\d|2[0-3]):[0-5]\d$/))),
  /**
   * The streak reminder (streak-reminder.ts, wfDP03qW): on the last day a routine's streak can
   * be kept, a reminder at `streakReminderTime` ("HH:mm") unless it's done. 'off' or 'on' (a
   * string, so a newer app can add some: unknown is on). Missing: on, at 18:00
   */
  streakReminder: v.optional(v.pipe(v.string(), v.maxLength(16))),
  streakReminderTime: v.optional(v.pipe(v.string(), v.regex(/^([01]\d|2[0-3]):[0-5]\d$/))),
  /**
   * The profile picture the user uploaded, kept here (only for them) while their
   * profile shows letters (or, formerly, the single sign-on provider's picture), so
   * switching back brings it back
   */
  ownAvatar: v.optional(
    v.nullable(v.pipe(v.string(), v.maxLength(MAX_AVATAR_LENGTH), v.startsWith('data:image/'))),
  ),
  /**
   * The sign-in provider's picture as of the last login, kept here (only for
   * them) so the profile can show it again; the server forgets its link (task Ba8XIm0Q).
   * null: the provider has none; missing: not known yet
   */
  providerAvatar: v.optional(
    v.nullable(v.pipe(v.string(), v.maxLength(MAX_AVATAR_LENGTH), v.startsWith('data:image/'))),
  ),
  /**
   * Which of a task's actions also show as icons in its details' bottom row
   * (the web app's detail-actions.ts names them; unknown names are ignored, so a newer app can
   * add some); missing: the default ones
   */
  detailActions: v.optional(v.pipe(v.array(v.pipe(v.string(), v.maxLength(32))), v.maxLength(64))),
  /** One-time tips on gestures show (the web app's tips.svelte.ts); missing: yes */
  tips: v.optional(v.boolean()),
  /**
   * The tips already shown or no longer needed (the fast way was used), by
   * name, with when (ISO); unknown names are kept, so a newer app can add some. Reset tips: empty
   */
  tipsSeen: v.optional(
    v.pipe(
      v.record(v.pipe(v.string(), v.maxLength(32)), v.pipe(v.string(), v.maxLength(32))),
      v.check((r) => Object.keys(r).length <= 200),
    ),
  ),
  /**
   * The showcase projects this user added (the web app's showcase.ts), by the
   * project list's ID, with the saved filter made along with it, so the project offers to remove
   * itself and its filter in one go (task kW8sunid)
   */
  showcases: v.optional(
    v.pipe(
      v.record(
        v.pipe(v.string(), v.maxLength(64)),
        v.object({ filter: v.nullable(v.pipe(v.string(), v.maxLength(64))) }),
      ),
      v.check((r) => Object.keys(r).length <= 50),
    ),
  ),
  /**
   * What the calendar view hides, by key: `list:<id>` (a list's tasks),
   * `habit:<id>` (a habit's day marks), `deadlines`; unknown keys are kept, so a newer app can add
   * some. External calendars keep their own `hidden`. Missing: everything shows
   */
  calendarHidden: v.optional(
    v.pipe(v.array(v.pipe(v.string(), v.maxLength(80))), v.maxLength(1000)),
  ),
  /**
   * The calendar's planning hours per weekday (Plan mode's free time), Sunday first: from and to
   * ("HH:mm", to after from; "24:00" is the day's end), or null for a day without planning.
   * Missing: 8:00 to 21:00 every day
   */
  planHours: v.optional(
    v.pipe(
      v.array(
        v.nullable(
          v.object({
            from: v.pipe(v.string(), v.regex(/^([01]\d|2[0-3]):[0-5]\d$/)),
            to: v.pipe(v.string(), v.regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/)),
          }),
        ),
      ),
      v.length(7),
    ),
  ),
  /**
   * What the Habits page hides, by key: `mine` (the user's own habits),
   * `list:<id>` (a list's habits); unknown keys are kept. Missing: everything shows
   */
  habitsHidden: v.optional(v.pipe(v.array(v.pipe(v.string(), v.maxLength(80))), v.maxLength(1000))),
  /**
   * On a server without billing, the donate prompt shows (Settings › About's
   * row and the request after two months); missing: yes
   */
  supportPrompts: v.optional(v.boolean()),
  /**
   * With diagnostics off, something that goes wrong asks once whether to send
   * a report of that one error (the web app's asked-report-queue.ts); false after "Don't ask
   * again". Missing: yes
   */
  askReports: v.optional(v.boolean()),
  /** Always send crash reports, without asking (pYYOGHqD) */
  alwaysReports: v.optional(v.boolean()),
  /**
   * The page colour in light and in dark, by name (the web app's appearance.ts
   * BACKGROUNDS: light white/paper/ivory, dark graphite/charcoal/ash; cream formerly);
   * unknown names are the default. Missing: white and ash (paper and charcoal formerly,
   * graphite formerly, aRhyW7lG)
   */
  lightBackground: v.optional(v.pipe(v.string(), v.maxLength(32))),
  darkBackground: v.optional(v.pipe(v.string(), v.maxLength(32))),
  /**
   * The Get started checklist (the web app's get-started.svelte.ts, task
   * AKuPVXW2): its steps done and skipped, by name, with when (ISO; unknown names are kept, so a
   * newer app can add steps), and when it was hidden (null: shown)
   */
  started: v.optional(
    v.object({
      done: v.pipe(
        v.record(v.pipe(v.string(), v.maxLength(32)), v.pipe(v.string(), v.maxLength(32))),
        v.check((r) => Object.keys(r).length <= 50),
      ),
      skipped: v.pipe(
        v.record(v.pipe(v.string(), v.maxLength(32)), v.pipe(v.string(), v.maxLength(32))),
        v.check((r) => Object.keys(r).length <= 50),
      ),
      hidden: v.nullable(v.pipe(v.string(), v.maxLength(32))),
    }),
  ),
});

export const SettingsPayloadSchema = v.object({
  type: v.literal('settings'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: SettingsFieldsSchema,
});

/** Someone the user shares lists with (personal space, ID from contactRecordId): their first-seen public key; a different one later warns. */
export const ContactFieldsSchema = v.object({
  userId: v.string(),
  email: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(254)))),
  publicKey: v.pipe(v.string(), v.maxLength(64)),
  /**
   * (oy3ABmLw) Their first-seen post-quantum key (UserInfo.kemPublicKey); a different one later
   * warns, as `publicKey` does. Missing: not seen yet, taken when it is (sharing.ts checkKey).
   */
  kemPublicKey: v.optional(v.pipe(v.string(), v.maxLength(2048))),
  verified: v.optional(v.boolean()),
  /** Their profile space, once they shared it (from their key) */
  profile: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
  /**
   * (M51bVT2d) The generation of identity keys `publicKey` is of (protocol.ts
   * IDENTITY_EPOCH); missing: 1. One from an older generation than the server's gives way to the
   * server's key once (sharing.ts checkKey).
   */
  keyEpoch: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
  /**
   * (YfK36e1f) The profile space whose key this user's app stored apart from
   * the list keys (sharing.ts storeProfileKey), written with `profile` at the same time. A
   * `profile` that differs, or was written at another time (by an app from before then), may have
   * its key with the list keys, the old way (merge.ts oldProfileName).
   */
  profileApart: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
});

/**
 * A user's profile, the only record in their profile space (record ID =
 * space ID), which is shared read-only with the people they share lists with.
 */
export const ProfileFieldsSchema = v.object({
  /** Display name; null: the email's first part */
  name: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(100)))),
  /** Avatar letters without a picture; null: from the name */
  initials: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(3)))),
  /** Avatar colour (palette name); null: the default */
  color: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(32)))),
  /** Picture as a data:image/... URL, or null */
  avatar: v.optional(
    v.nullable(v.pipe(v.string(), v.maxLength(MAX_AVATAR_LENGTH), v.startsWith('data:image/'))),
  ),
  /**
   * Taken from the single sign-on provider rather than set by the user. Single sign-on was removed
   * (docs/removed/oidc.md): nothing sets these any more, stored profiles keep them.
   */
  nameFromOidc: v.optional(v.boolean()),
  avatarFromOidc: v.optional(v.boolean()),
  /**
   * SHA-256 of the provider's picture the avatar was made from (single sign-on,
   * formerly), or "removed" once the user removed their picture
   */
  avatarHash: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
});

export const ProfilePayloadSchema = v.object({
  type: v.literal('profile'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: ProfileFieldsSchema,
});

export const ContactPayloadSchema = v.object({
  type: v.literal('contact'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: ContactFieldsSchema,
});

/**
 * One of the user's agents ((personal) space, ID from agentRecordId): its name
 * and master key, so the user can pair it again (docs/decisions.md, "Agents").
 */
export const AgentFieldsSchema = v.object({
  agentId: v.string(),
  name: v.pipe(v.string(), v.maxLength(100)),
  /** The agent's master key, base64 */
  key: v.pipe(v.string(), v.base64()),
  /** Removed (ISO timestamp): the server account is gone */
  deletedAt: v.optional(v.nullable(v.string())),
});

export const AgentPayloadSchema = v.object({
  type: v.literal('agent'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: AgentFieldsSchema,
});

/** Where the user keeps a list in their sidebar (personal space, ID from placementRecordId); a parent set on the list itself wins. */
export const PlacementFieldsSchema = v.object({
  list: v.string(),
  parent: v.optional(v.nullable(v.string())),
});

export const PlacementPayloadSchema = v.object({
  type: v.literal('placement'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: PlacementFieldsSchema,
});

/**
 * Whom the user takes for a list's owner (A57iWmtk; personal space, ID from
 * ownerRecordId): themselves for the lists they made, else the owner their invitation named, or
 * the one the owner said they're handing it to. Only that owner's new key versions are stored,
 * and only the owner it names rotates the list's key (docs/crypto.md, "Sharing").
 */
export const OwnerFieldsSchema = v.object({
  list: v.string(),
  user: v.string(),
  /** Who the owner is handing it to, until that one's first new key version arrives */
  next: v.optional(v.nullable(v.string())),
  /**
   * The owner known before the user's devices took the server's word that they left: their new key versions still count while the list names them
   */
  prior: v.optional(v.nullable(v.string())),
});

export const OwnerPayloadSchema = v.object({
  type: v.literal('owner'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: OwnerFieldsSchema,
});

/**
 * An address the user invited to a list by email that had no account to send the invitation to
 * (a pending share, (cyy6scp7) personal space, ID from invitedRecordId): the
 * user's app sends the list's keys only to the account of an address it noted here, once that's
 * ready, not to whatever pending share the server says the user made (nesting.ts
 * completePendingInvites). Marked `done` once the invitation went out or was withdrawn.
 */
export const InvitedFieldsSchema = v.object({
  list: v.string(),
  /** Lower-cased, as the server keeps it */
  email: v.pipe(v.string(), v.maxLength(254)),
  /** ISO timestamp: when it was invited (again); the server keeps a pending share 14 days */
  at: v.string(),
  /** The invitation went out, or the user withdrew it (not purged: inviting again reuses the ID) */
  done: v.optional(v.boolean()),
});

export const InvitedPayloadSchema = v.object({
  type: v.literal('invited'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: InvitedFieldsSchema,
});

/**
 * A list invitation the user said yes to before it came (yHxA385P; personal
 * space, ID from expectedRecordId): on a server without user discovery someone asked to share a
 * list with the user's address, and the user accepted that request (share-requests.ts). The
 * sealed invitation that follows from that person, with that public key, for that list is joined
 * without asking again (account.ts receiveShares); from any other key it's asked like any other.
 */
export const ExpectedFieldsSchema = v.object({
  list: v.string(),
  /** The inviter's user ID */
  from: v.string(),
  /** The inviter's public key, as the request showed it */
  publicKey: v.pipe(v.string(), v.maxLength(64)),
  /** ISO timestamp: when the user accepted; a request lasts 14 days */
  at: v.string(),
  /** Joined (or the invitation was declined): not again */
  done: v.optional(v.boolean()),
});

export const ExpectedPayloadSchema = v.object({
  type: v.literal('expected'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: ExpectedFieldsSchema,
});

/**
 * The list's live read-only link (1i6f9mqd; personal space, ID from
 * viewLinkRecordId, one per list): what any of the owner's devices needs to copy the link again,
 * re-seal it after a key rotation and turn it off (view-links.ts). The token and the secret are
 * in the link (`/s/<token>#<secret>`); the server keeps only the token's hash and never sees the
 * secret.
 */
export const ViewLinkFieldsSchema = v.object({
  list: v.string(),
  /** The link's ID on the server (in the sealed blob's AAD) */
  link: v.pipe(v.string(), v.maxLength(64)),
  token: v.pipe(v.string(), v.maxLength(64)),
  secret: v.pipe(v.string(), v.maxLength(64)),
  /** ISO timestamp when it stops working; null: never */
  expiresAt: v.optional(v.nullable(v.string())),
  /** Turned off (or expired): gone from the server */
  off: v.optional(v.boolean()),
  /** After turning off: the list has a new key version, so the old link reads nothing new */
  rekeyed: v.optional(v.boolean()),
  /** How the link shows the list, as its owner picked; unset: as the list's own layout */
  layout: v.optional(v.picklist(['list', 'board'])),
});

export const ViewLinkPayloadSchema = v.object({
  type: v.literal('viewLink'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: ViewLinkFieldsSchema,
});

/**
 * Someone in a shared list (A57iWmtk; in the list's space, ID from
 * memberRecordId), with their public key: written by whoever invited them and by themselves on
 * joining. Writing one takes the list's key, which the server doesn't have, so an owner's new key
 * versions go only to the people in the list with one (`removed` once taken out or gone).
 */
export const MemberFieldsSchema = v.object({
  user: v.string(),
  publicKey: v.pipe(v.string(), v.maxLength(64)),
  removed: v.optional(v.boolean()),
  /**
   * (YVQr8X52) The newest version of the list's key this person holds, as
   * their own devices say (members.ts confirmKeys); missing: not said. The owner's devices
   * re-encrypt the list's older records only once every member holds the newest.
   */
  keyVersion: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
  /**
   * (M51bVT2d) The generation of identity keys `publicKey` is of (protocol.ts
   * IDENTITY_EPOCH); missing: 1. One from an older generation than the server's gives way to the
   * server's key once (members.ts vouched).
   */
  keyEpoch: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
});

export const MemberPayloadSchema = v.object({
  type: v.literal('member'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: MemberFieldsSchema,
});

/**
 * A comment on a task, one record per comment so concurrent comments never
 * conflict. Only its author edits it (enforced by clients: the server can't read it).
 */
export const CommentFieldsSchema = v.object({
  /** The task's record ID, in the same space */
  item: v.string(),
  /** Markdown */
  body: v.pipe(v.string(), v.maxLength(20_000)),
  /** The author's user ID */
  author: v.pipe(v.string(), v.maxLength(64)),
  /** ISO timestamps */
  createdAt: v.string(),
  editedAt: v.optional(v.nullable(v.string())),
  /** Set when deleted (purged later), null when restored */
  deletedAt: v.optional(v.nullable(v.string())),
  /**
   * Files sent with the comment, like an item's; stored on the server under
   * the comment's record ID
   */
  attachments: v.optional(v.record(v.string(), AttachmentEntrySchema)),
  /** Written through an AI app (Via); never changes after */
  via: v.optional(v.pipe(v.string(), v.maxLength(32))),
});

export const CommentPayloadSchema = v.object({
  type: v.literal('comment'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: CommentFieldsSchema,
});

/** Up to when the user has read a task's comments; personal space, one per task (readRecordId). */
export const ReadFieldsSchema = v.object({
  item: v.string(),
  /** ISO timestamp: comments created after it (by others) are unread */
  at: v.string(),
});

export const ReadPayloadSchema = v.object({
  type: v.literal('read'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: ReadFieldsSchema,
});

/**
 * Following a task or not: its activity is notified, or not, whatever the
 * defaults say (activity.ts). Personal space, one per task (followRecordId).
 */
export const FollowFieldsSchema = v.object({
  item: v.string(),
  on: v.boolean(),
});

export const FollowPayloadSchema = v.object({
  type: v.literal('follow'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: FollowFieldsSchema,
});

/**
 * Up to where the user has seen a space's activity: the server's
 * sync position (`seq`) this device had when the user was last really there (input in the app,
 * or a tap or swipe on an activity notification). Events in records up to it aren't told again
 * on any device. Personal space, one per space and sync epoch (seenRecordId); the larger `seq` wins.
 */
export const SeenFieldsSchema = v.object({
  space: v.string(),
  seq: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

export const SeenPayloadSchema = v.object({
  type: v.literal('seen'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: SeenFieldsSchema,
});

/**
 * Up to where the user has looked at a space's news in Updates › For you (PBzt9wJM): the server's sync position (`seq`) this device had when For you had been in view a
 * few seconds, or was left. Unlike `seen`, use of the app elsewhere doesn't move it, so For you
 * shows what came since the user last looked there as New. Personal space, one per space and
 * sync epoch (lookedRecordId); the larger `seq` wins.
 */
export const LookedPayloadSchema = v.object({
  type: v.literal('looked'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: SeenFieldsSchema,
});

/**
 * The latest reminder of a task the user has seen: tapped, swiped
 * away, Done or Snooze on some device. Reminders due at or before `at` (ms) aren't shown again,
 * and ones on screen elsewhere go away. Personal space, one per task (reminderSeenRecordId);
 * the later `at` wins.
 */
export const ReminderSeenFieldsSchema = v.object({
  item: v.string(),
  at: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

export const ReminderSeenPayloadSchema = v.object({
  type: v.literal('reminderSeen'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: ReminderSeenFieldsSchema,
});

/**
 * One of the user's own devices: the device ID that ends every HLC
 * timestamp it writes, and what kind of device it is (the coarse name devices.ts makes: "Android
 * app", "Firefox · Windows", "CLI"). Edits stamped by one of these are the user's own, from
 * another device (own-edits.ts). Personal space, one per device (deviceRecordId).
 */
export const DeviceFieldsSchema = v.object({
  device: v.pipe(v.string(), v.maxLength(32)),
  ua: v.pipe(v.string(), v.maxLength(32)),
});

export const DevicePayloadSchema = v.object({
  type: v.literal('device'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: DeviceFieldsSchema,
});

/** How much of a list's activity is notified (activity.ts) */
export const NOTIFY_LEVELS = ['default', 'all', 'mine', 'off'] as const;
export type NotifyLevel = (typeof NOTIFY_LEVELS)[number];

/** A list's notification level. Personal space, one per list (notifyRecordId). */
export const NotifyFieldsSchema = v.object({
  list: v.string(),
  level: v.picklist(NOTIFY_LEVELS),
});

export const NotifyPayloadSchema = v.object({
  type: v.literal('notify'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: NotifyFieldsSchema,
});

/**
 * A habit's goal: `count` check-ins a day (on `days` only, 0 = Sunday, when given) or a week
 * (Monday to Sunday, on any days). Once a day is { per: 'day', count: 1 }.
 */
export const HabitGoalSchema = v.object({
  per: v.picklist(['day', 'week']),
  count: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(99)),
  days: v.optional(
    v.pipe(
      v.array(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6))),
      v.minLength(1),
      v.maxLength(7),
    ),
  ),
});
export type HabitGoal = v.InferOutput<typeof HabitGoalSchema>;

/**
 * How often a routine is meant to happen, in its own habit field
 * `often` next to the old `goal` (older clients only know `goal`, see routines.ts). Every key but
 * `type` is optional and the words are plain strings, so a newer client can add a shape without
 * this one failing to read the habit: routineOf (routines.ts) turns it into a `HabitOften`, and
 * anything it doesn't know falls back to `goal`.
 *
 * - `{ type: 'times', per: 'day' | 'week' | 'month', count, days? }`: `count` times a period
 *   (`days`, 0 = Sunday, only for `per: 'day'`). For an Avoid routine `count` is the limit
 *   (0 = never).
 * - `{ type: 'every', n, unit: 'day' | 'week' | 'month', from: 'schedule' | 'done' }`: once every
 *   `n` units, in blocks counted from the start date, or `n` units after it was last done.
 */
export const HabitOftenSchema = v.object({
  type: v.pipe(v.string(), v.maxLength(32)),
  per: v.optional(v.pipe(v.string(), v.maxLength(16))),
  count: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(99))),
  days: v.optional(
    v.pipe(
      v.array(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6))),
      v.minLength(1),
      v.maxLength(7),
    ),
  ),
  n: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(999))),
  unit: v.optional(v.pipe(v.string(), v.maxLength(16))),
  from: v.optional(v.pipe(v.string(), v.maxLength(16))),
});
export type HabitOftenFields = v.InferOutput<typeof HabitOftenSchema>;

/**
 * How much makes one time: `target` of `unit` ('times', 'pages',
 * 'min', 'km', 'glasses', 'ml' or the user's own word), and how much a tap adds (`step`).
 * Missing: once (1 times, step 1). Check-ins count in the unit.
 */
export const HabitAmountSchema = v.object({
  /** Up to 99999 since 2026-11-30 (gqPyh2rP: 2000 ml), 999 before */
  target: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(99999)),
  unit: v.pipe(v.string(), v.minLength(1), v.maxLength(24)),
  step: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(99999)),
});
export type HabitAmount = v.InferOutput<typeof HabitAmountSchema>;

/**
 * Who does a chore in a shared list. `mode`: 'anyone' (anyone's
 * tap counts), 'turns' (`members`, user IDs in the order shown, take turns), 'one' (always
 * `person`). A plain string, so a newer mode reads as 'anyone' here.
 */
export const HabitWhoSchema = v.object({
  mode: v.pipe(v.string(), v.maxLength(16)),
  members: v.optional(v.pipe(v.array(v.pipe(v.string(), v.maxLength(64))), v.maxLength(100))),
  person: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
});
export type HabitWhoFields = v.InferOutput<typeof HabitWhoSchema>;

/** One day's check-ins of a habit; only what was set is there (missing: 0, false), so two offline devices keep both. */
export const HabitCheckinSchema = stamped({
  /**
   * How much it was done that day, in the routine's unit (times, pages, min, ml, ...). At most
   * 99999 (MAX_DAY_AMOUNT in routines.ts) since 2026-11-30, 999 before: a client from before
   * keeps a year's log with a bigger day unopened (pending, nothing lost) until it's updated
   * (builds v0.672.0–v0.677.0 a routine with an amount above 999 too)
   * (docs/decisions, 2026-11-30, A day's amount goes up to 99999).
   */
  count: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(99999))),
  /** Skipped (ill, on holiday): neither done nor missed, so the streak goes on */
  skipped: v.optional(v.boolean()),
  /**
   * (FLp1jgIl) The member (user ID) this check-in is credited to, when the
   * person whose log it is did it for someone else (a chore's turns read it); null or missing:
   * themselves. Nobody writes into another person's log.
   */
  for: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
});

/** One person's part in an Each-of-us habit: joined (true) or left (false). */
export const HabitJoinSchema = stamped({
  on: v.optional(v.boolean()),
});

/**
 * A habit: what to do how often. In the personal space (only its owner's) or,
 * in a list's space, shared with the list's members like its tasks.
 *
 * Check-ins live in `habitLog` records (one per habit, person and year) and this user's own parts
 * (reminders, order, category, archived) in a `habitPrefs` record in the personal space. Habits
 * from before then still carry those in `checkins`, `reminders`, `order`, `category` and
 * `archivedAt` here: read along with the new records (newest value wins), never written again.
 */
export const HabitFieldsSchema = v.object({
  name: v.pipe(v.string(), v.maxLength(200)),
  /**
   * One line of Markdown under the name (inline marks and links; PPEBEJPI); missing: none. The
   * apps keep it to one line; a longer text from elsewhere still reads.
   */
  description: v.optional(v.pipe(v.string(), v.maxLength(2000))),
  /** "lucide:<icon name>" or "emoji:<emoji>", or null */
  icon: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
  /** A colour name from the app's palette, or null for the accent */
  color: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(32)))),
  goal: HabitGoalSchema,
  /**
   * Old form: reminder times ("HH:MM", local) on days it's due (now habitPrefs; not
   * now, see foldOldHabits)
   */
  reminders: v.optional(
    v.pipe(v.array(v.pipe(v.string(), v.isoTime())), v.maxLength(MAX_REMINDERS)),
  ),
  /** Fractional index: where it sits on the Habits page until someone's habitPrefs says */
  order: v.string(),
  /**
   * Old form: its habitCategory's record ID, or null (now habitPrefs; not read now, see foldOldHabits)
   */
  category: v.optional(v.nullable(v.string())),
  /** The local date it started: days before it count for nothing */
  startDate: v.pipe(v.string(), v.isoDate()),
  /**
   * Old form: archived, an ISO timestamp or null (now habitPrefs; not read now, see foldOldHabits)
   */
  archivedAt: v.optional(v.nullable(v.string())),
  /** ISO timestamp: in the trash, or null */
  deletedAt: v.optional(v.nullable(v.string())),
  /**
   * Old form: check-ins by local date (YYYY-MM-DD), the owner's (now habitLog; not read
   * now, see foldOldHabits)
   */
  checkins: v.optional(v.record(v.pipe(v.string(), v.isoDate()), HabitCheckinSchema)),
  /**
   * In a list: whose check-ins count. `together` (default): anyone's, one track for all;
   * `each`: everyone who joined has their own track.
   */
  mode: v.optional(v.picklist(['together', 'each'])),
  /** Each of us: who joined (or left), by user ID */
  joined: v.optional(v.record(v.string(), HabitJoinSchema)),
  /**
   * (FLp1jgIl) 'build' (Do), 'avoid' or 'chore'; missing or unknown: 'build'.
   * Read through routineOf (routines.ts), like `often`, `amount` and `who`.
   */
  kind: v.optional(v.pipe(v.string(), v.maxLength(16))),
  /** How often (HabitOftenSchema); wins over `goal` unless `goal` is newer */
  often: v.optional(HabitOftenSchema),
  /** How much makes one time; missing or null: once */
  amount: v.optional(v.nullable(HabitAmountSchema)),
  /** Who does a chore in a shared list; missing or null: anyone */
  who: v.optional(v.nullable(HabitWhoSchema)),
  /**
   * Who made it (user ID; a move keeps the original's). Older habits lack it (read as null).
   * Files a routine its creator made in someone else's list as theirs, not "Shared with me".
   */
  createdBy: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
});

export const HabitPayloadSchema = v.object({
  type: v.literal('habit'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: HabitFieldsSchema,
});

/**
 * One person's check-ins of a habit in one year, in the habit's space (ID
 * from habitLogRecordId). Each person writes only their own, so people checking in at once never
 * write the same record; a person's devices merge day by day.
 */
export const HabitLogFieldsSchema = v.object({
  /** The habit's record ID, in the same space */
  habit: v.string(),
  /** Whose check-ins: a user ID */
  user: v.string(),
  year: v.pipe(v.number(), v.integer(), v.minValue(1900), v.maxValue(9999)),
  /** Check-ins by local date (YYYY-MM-DD, in `year`) */
  days: v.optional(v.record(v.pipe(v.string(), v.isoDate()), HabitCheckinSchema)),
});

export const HabitLogPayloadSchema = v.object({
  type: v.literal('habitLog'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: HabitLogFieldsSchema,
});

/**
 * This user's own parts of a habit, theirs or a shared one, in the personal
 * space (ID from habitPrefsRecordId): its reminders and where it sits on their Habits page.
 */
export const HabitPrefsFieldsSchema = v.object({
  /** The habit's record ID (in the personal space or a list's) */
  habit: v.string(),
  /**
   * Reminder times ("HH:MM", local) on days it's due. Up to 24: a client
   * from before keeps a record with more pending, as one from a newer client.
   */
  reminders: v.optional(
    v.pipe(v.array(v.pipe(v.string(), v.isoTime())), v.maxLength(MAX_HABIT_REMINDERS)),
  ),
  /** Fractional index, for the order on the Habits page (within its category or list) */
  order: v.optional(v.string()),
  /** Its habitCategory's record ID, or null; an unknown one means none */
  category: v.optional(v.nullable(v.string())),
  /** ISO timestamp: archived (stopped, history kept), or null */
  archivedAt: v.optional(v.nullable(v.string())),
});

export const HabitPrefsPayloadSchema = v.object({
  type: v.literal('habitPrefs'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: HabitPrefsFieldsSchema,
});

/**
 * A heading on the Habits page that groups habits, like a list's sections group tasks, in the personal space. Any name: "Morning", "Evening", "Health", ...
 */
export const HabitCategoryFieldsSchema = v.object({
  name: v.pipe(v.string(), v.maxLength(200)),
  /** Fractional index, for the order on the Habits page */
  order: v.string(),
  /** ISO timestamp; set when deleted (its habits then show without a category), purged later */
  deletedAt: v.optional(v.nullable(v.string())),
});

export const HabitCategoryPayloadSchema = v.object({
  type: v.literal('habitCategory'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: HabitCategoryFieldsSchema,
});

/** Where a calendar's events come from. Only ICS links so far; accounts (CalDAV, Google, Microsoft) come later. */
export const CalendarSourceSchema = v.variant('kind', [
  v.object({
    kind: v.literal('ics'),
    /** http(s) URL (webcal:// is stored as https://); may hold a secret token, so it never leaves the record unencrypted except to be fetched */
    url: v.pipe(v.string(), v.url(), v.maxLength(4096)),
  }),
]);
export type CalendarSource = v.InferOutput<typeof CalendarSourceSchema>;

/**
 * An external calendar, in the personal space: where to fetch it and how to
 * show it. Its events aren't records: each device fetches them (through the server) and keeps
 * them in a local cache.
 */
export const CalendarFieldsSchema = v.object({
  name: v.pipe(v.string(), v.maxLength(200)),
  /** A colour name from the app's palette */
  color: v.pipe(v.string(), v.maxLength(32)),
  source: CalendarSourceSchema,
  /** Hidden everywhere (kept, and still fetched when shown again) */
  hidden: v.optional(v.boolean()),
  /** Shown in Today, Tomorrow and Next 7 days, not only in the calendar view */
  inToday: v.boolean(),
  /**
   * Notifications for its events (Rv6Ratd8): 'off', 'alarms' (the events' own VALARMs) or minutes
   * before the start ('0', '10', '30', '60'). A string, so a newer app can add some: unknown or
   * missing is off. Sent to the server like task reminders, as times and opaque tokens only.
   */
  notify: v.optional(v.pipe(v.string(), v.maxLength(16))),
  /** All-day events notify at 9:00 that day (or by their own alarms); false: never. Missing: true */
  notifyAllDay: v.optional(v.boolean()),
  /**
   * The web app may load it through the server (T4DvURTL): the user agreed, once per calendar
   * (browsers can't fetch calendars themselves; the apps fetch them directly and ignore it). False
   * when added in an app; missing: true (every calendar from before was added with the warning).
   */
  viaServer: v.optional(v.boolean()),
  /** Fractional index, for the order in Settings */
  order: v.string(),
  /** ISO timestamp when removed; purged after 30 days */
  deletedAt: v.optional(v.nullable(v.string())),
});

export const CalendarPayloadSchema = v.object({
  type: v.literal('calendar'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: CalendarFieldsSchema,
});

/** The date presets of a saved filter's start date and deadline rules; a task matches when any of them does. */
export const FILTER_DATES = [
  'overdue',
  'today',
  'tomorrow',
  'next7',
  'later',
  'any',
  'none',
] as const;
export type FilterDate = (typeof FILTER_DATES)[number];

/**
 * What a saved filter matches. Rules of different kinds all have to hold; within one kind any
 * value does (tags: every one when `tagsAll`). A missing or empty kind doesn't narrow. Unknown
 * keys of a newer client are kept, since the whole object is one last-write-wins value.
 */
export const FilterRulesSchema = v.looseObject({
  tags: v.optional(v.pipe(v.array(v.pipe(v.string(), v.maxLength(64))), v.maxLength(50))),
  tagsAll: v.optional(v.boolean()),
  /** List IDs */
  lists: v.optional(v.pipe(v.array(v.string()), v.maxLength(200))),
  /** 0 none, 1 low, 2 medium, 3 high */
  priorities: v.optional(v.pipe(v.array(v.picklist([0, 1, 2, 3])), v.maxLength(4))),
  /** User IDs, or "me" (whoever looks) or "none" (unassigned) */
  assignees: v.optional(v.pipe(v.array(v.string()), v.maxLength(100))),
  start: v.optional(v.pipe(v.array(v.picklist(FILTER_DATES)), v.maxLength(7))),
  deadline: v.optional(v.pipe(v.array(v.picklist(FILTER_DATES)), v.maxLength(7))),
  /**
   * Open tasks (the default), done ones, won't-do ones, or all of them.
   * `done` means done only; `all` takes both kinds of closed.
   */
  status: v.optional(v.picklist(['open', 'done', 'wontdo', 'all'])),
});
export type FilterRules = v.InferOutput<typeof FilterRulesSchema>;

/**
 * A saved filter, in the personal space: a name, an icon and rules the client
 * evaluates over its tasks (the server only sees an encrypted record). Shown in the sidebar
 * under the smart views.
 */
export const FilterFieldsSchema = v.object({
  name: v.pipe(v.string(), v.maxLength(200)),
  /** "lucide:<name>" or "emoji:<emoji>", or null for the default */
  icon: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
  /** Fractional index, for the order in the sidebar */
  order: v.string(),
  rules: FilterRulesSchema,
  /** Its notes (Markdown), shown under its title as a list's are; absent means none */
  description: v.optional(v.pipe(v.string(), v.maxLength(20_000))),
  /** ISO timestamp when removed; purged after 30 days */
  deletedAt: v.optional(v.nullable(v.string())),
});

export const FilterPayloadSchema = v.object({
  type: v.literal('filter'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: FilterFieldsSchema,
});

/** How many former IDs an item keeps (the oldest go first) */
export const MAX_FORMER_IDS = 50;

/** An item lives in its list's space; the space is its list. */
export const ItemFieldsSchema = v.object({
  kind: v.optional(v.picklist(['task', 'note'])),
  title: v.string(),
  /** Markdown */
  body: v.optional(v.string()),
  /** ISO timestamp; tasks only */
  completedAt: v.optional(v.nullable(v.string())),
  /** Fractional index */
  order: v.string(),
  /** ISO timestamp; set when moved to the trash, null when restored */
  deletedAt: v.optional(v.nullable(v.string())),
  // Records written before lack them (read as null and []).
  /**
   * When it starts, in the user's local time; tasks only. Called `due` formerly: see
   * `due` below.
   */
  start: v.optional(v.nullable(DueSchema)),
  /**
   * The start date's old name (docs/decisions.md), in older records and from
   * older clients; written alongside `start` by older clients. `normalize()` folds
   * it into `start` when it was written later and leaves it out; code reads and writes `start`
   * only (`ItemFields` leaves `due` out).
   */
  due: v.optional(v.nullable(DueSchema)),
  /**
   * Reminders, as minutes relative to the start date: its time, or midnight for an all-day task.
   * -30 is half an hour before; 540 on an all-day task is 9:00 that day.
   */
  reminders: v.optional(
    v.pipe(
      v.array(v.pipe(v.number(), v.integer(), v.minValue(-60 * 24 * 366), v.maxValue(60 * 24))),
      v.maxLength(MAX_REMINDERS),
    ),
  ),
  /** ISO timestamp of a snoozed reminder, fired once in addition to the others */
  snoozedUntil: v.optional(v.nullable(v.string())),
  /** Needs a due date; completing the task moves it to the next one. */
  repeat: v.optional(v.nullable(RepeatSchema)),
  /** When the repeat ends, or that it's paused. Null/missing: repeats forever. */
  repeatEnd: v.optional(v.nullable(RepeatEndSchema)),
  // Older items lack them (read as 0 and []).
  /** 0 none, 1 low, 2 medium, 3 high */
  priority: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(3))),
  /** Tag names without "#", in the order they were added */
  /** The section's record ID within the same list, or null; an unknown one means no section */
  section: v.optional(v.nullable(v.string())),
  /**
   * The parent task's ID in the same list, for a subtask, or null. An unknown
   * parent (or one in another list) means none.
   */
  parent: v.optional(v.nullable(v.string())),
  tags: v.optional(
    v.pipe(
      v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(MAX_TAG_LENGTH))),
      v.maxLength(MAX_TAGS),
    ),
  ),
  // Older items lack them (read as false and {}).
  /** Shows the checklist below the description */
  checklistMode: v.optional(v.boolean()),
  /** Checklist lines by ID, merged line by line and property by property (see merge.ts) */
  checklist: v.optional(v.record(v.string(), ChecklistEntrySchema)),
  /** When it was pinned (pinned tasks show first, by this), or null */
  pinnedAt: v.optional(v.nullable(v.string())),
  /**
   * The user it's assigned to (a user ID, a member of the list), or null. A
   * user who isn't a member (any more) shows as nobody in particular.
   */
  assignee: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
  // A start date (`due`, as before) and a deadline are apart.
  /** The date it must be done by, apart from when it starts (`due`); tasks only */
  deadline: v.optional(v.nullable(DueSchema)),
  /** Reminders before the deadline, as `reminders` are before the start date */
  deadlineReminders: v.optional(
    v.pipe(
      v.array(v.pipe(v.number(), v.integer(), v.minValue(-60 * 24 * 366), v.maxValue(60 * 24))),
      v.maxLength(MAX_REMINDERS),
    ),
  ),
  /** Put off to "Someday": out of Today and Anytime until it's given a start date */
  someday: v.optional(v.boolean()),
  /**
   * How long it takes, in minutes, for the calendar view (a block from the due
   * time); null shows the default length. Without a time, whole days: a task over several days
   * (up to a year, vIohy5ee)
   */
  duration: v.optional(
    v.nullable(v.pipe(v.number(), v.integer(), v.minValue(5), v.maxValue(366 * 24 * 60))),
  ),
  /**
   * "This Evening" in Today (only meaningful while its start date is today;
   * read as false when missing)
   */
  evening: v.optional(v.boolean()),
  /** Attached files by ID (read as {} when missing) */
  attachments: v.optional(v.record(v.string(), AttachmentEntrySchema)),
  /**
   * For activity notifications (activity.ts): who made it, and who last set
   * `assignee` (written with it, so with its timestamp). Older items lack them (read as null).
   */
  createdBy: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
  assignedBy: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
  /** Who completed it (written with `completedAt`), or null */
  completedBy: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
  /**
   * Closed as "Won't do" rather than done (written with `completedAt`, which
   * stays the closing time). Counts only while `completedAt` is set, so every closed-check keeps
   * working and an older client shows such a task as done, not open (docs/decisions.md).
   */
  cancelled: v.optional(v.boolean()),
  /**
   * How often a repeating task moved on to its next occurrence (completed or
   * skipped); only grows. A merge doesn't let a version that's behind take the start date,
   * deadline or repeat end back (merge.ts keepMovedOn). Read as 0 when missing.
   */
  occurrence: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
  /**
   * The IDs it had before it was moved to another list (a move makes a copy),
   * oldest first, so links to it still open it (LinkIndex)
   */
  formerIds: v.optional(
    v.pipe(v.array(v.pipe(v.string(), v.maxLength(64))), v.maxLength(MAX_FORMER_IDS)),
  ),
});

export const ItemPayloadSchema = v.object({
  type: v.literal('item'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: ItemFieldsSchema,
});

/** How many tasks a template holds (a record stays under the sync size limit anyway) */
export const MAX_TEMPLATE_TASKS = 2000;

/**
 * What a template makes: a list's look, its sections and its open tasks as item fields (without
 * what belongs to one task's life: completion, attachments, comments, authors, former IDs). IDs
 * are the template's own; `parent` and `section` point at them. Dates are as they were on `base`
 * and are moved by as many days as lie between `base` and the day it's used.
 */
export const TemplateContentSchema = v.object({
  base: v.pipe(v.string(), v.isoDate()),
  color: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(32)))),
  tint: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(32)))),
  layout: v.optional(v.picklist(['list', 'board'])),
  view: v.optional(v.nullable(ListViewSchema)),
  description: v.optional(v.pipe(v.string(), v.maxLength(20_000))),
  sections: v.pipe(
    v.array(v.object({ id: v.string(), name: v.string(), order: v.string() })),
    v.maxLength(500),
  ),
  tasks: v.pipe(
    v.array(v.object({ id: v.string(), fields: ItemFieldsSchema })),
    v.maxLength(MAX_TEMPLATE_TASKS),
  ),
});
export type TemplateContent = v.InferOutput<typeof TemplateContentSchema>;

/**
 * A list template, in the personal space: made from a list ("Save as
 * template"), used to make new lists. Its tasks live inside it, not as items, so they never show
 * in Today, search or reminders.
 */
export const TemplateFieldsSchema = v.object({
  name: v.pipe(v.string(), v.maxLength(200)),
  /** "lucide:<name>" or "emoji:<emoji>", or null for the default */
  icon: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
  /** Fractional index, for the order they're offered in */
  order: v.string(),
  /** One last-write-wins value */
  content: TemplateContentSchema,
  /** ISO timestamp when removed; purged after 30 days */
  deletedAt: v.optional(v.nullable(v.string())),
});

export const TemplatePayloadSchema = v.object({
  type: v.literal('template'),
  schema: v.literal(PAYLOAD_SCHEMA),
  ...STAMPS,
  fields: TemplateFieldsSchema,
});

export const PayloadSchema = v.variant('type', [
  KeyPayloadSchema,
  ListPayloadSchema,
  ItemPayloadSchema,
  SectionPayloadSchema,
  SettingsPayloadSchema,
  ContactPayloadSchema,
  PlacementPayloadSchema,
  OwnerPayloadSchema,
  InvitedPayloadSchema,
  ExpectedPayloadSchema,
  ViewLinkPayloadSchema,
  MemberPayloadSchema,
  AgentPayloadSchema,
  CommentPayloadSchema,
  ReadPayloadSchema,
  FollowPayloadSchema,
  NotifyPayloadSchema,
  SeenPayloadSchema,
  LookedPayloadSchema,
  ReminderSeenPayloadSchema,
  DevicePayloadSchema,
  ProfilePayloadSchema,
  HabitPayloadSchema,
  HabitLogPayloadSchema,
  HabitPrefsPayloadSchema,
  HabitCategoryPayloadSchema,
  CalendarPayloadSchema,
  FilterPayloadSchema,
  TemplatePayloadSchema,
  LogPayloadSchema,
]);

export type KeyPayload = v.InferOutput<typeof KeyPayloadSchema>;
export type LogPayload = v.InferOutput<typeof LogPayloadSchema>;
export type LogEntry = v.InferOutput<typeof LogEntrySchema>;
export type ListPayload = v.InferOutput<typeof ListPayloadSchema>;
export type ListView = v.InferOutput<typeof ListViewSchema>;
/** An item as the code sees it: without `due`, the start date's old name (see the schema). */
export type ItemPayload = Omit<v.InferOutput<typeof ItemPayloadSchema>, 'fields'> & {
  fields: ItemFields;
};
export type SectionPayload = v.InferOutput<typeof SectionPayloadSchema>;
export type ChecklistEntry = v.InferOutput<typeof ChecklistEntrySchema>;
export type AttachmentEntry = v.InferOutput<typeof AttachmentEntrySchema>;
export type SettingsPayload = v.InferOutput<typeof SettingsPayloadSchema>;
export type ContactPayload = v.InferOutput<typeof ContactPayloadSchema>;
export type PlacementPayload = v.InferOutput<typeof PlacementPayloadSchema>;
export type OwnerPayload = v.InferOutput<typeof OwnerPayloadSchema>;
export type InvitedPayload = v.InferOutput<typeof InvitedPayloadSchema>;
export type ExpectedPayload = v.InferOutput<typeof ExpectedPayloadSchema>;
export type ViewLinkPayload = v.InferOutput<typeof ViewLinkPayloadSchema>;
export type ViewLinkFields = ViewLinkPayload['fields'];
export type MemberPayload = v.InferOutput<typeof MemberPayloadSchema>;
export type AgentPayload = v.InferOutput<typeof AgentPayloadSchema>;
export type CommentPayload = v.InferOutput<typeof CommentPayloadSchema>;
export type ReadPayload = v.InferOutput<typeof ReadPayloadSchema>;
export type FollowPayload = v.InferOutput<typeof FollowPayloadSchema>;
export type NotifyPayload = v.InferOutput<typeof NotifyPayloadSchema>;
export type SeenPayload = v.InferOutput<typeof SeenPayloadSchema>;
export type LookedPayload = v.InferOutput<typeof LookedPayloadSchema>;
export type ReminderSeenPayload = v.InferOutput<typeof ReminderSeenPayloadSchema>;
export type DevicePayload = v.InferOutput<typeof DevicePayloadSchema>;
export type ProfilePayload = v.InferOutput<typeof ProfilePayloadSchema>;
export type ProfileFields = ProfilePayload['fields'];
export type HabitPayload = v.InferOutput<typeof HabitPayloadSchema>;
export type HabitFields = HabitPayload['fields'];
export type HabitCheckin = v.InferOutput<typeof HabitCheckinSchema>;
export type HabitLogPayload = v.InferOutput<typeof HabitLogPayloadSchema>;
export type HabitLogFields = HabitLogPayload['fields'];
export type HabitPrefsPayload = v.InferOutput<typeof HabitPrefsPayloadSchema>;
export type HabitPrefsFields = HabitPrefsPayload['fields'];
export type HabitMode = NonNullable<HabitFields['mode']>;
export type HabitCategoryPayload = v.InferOutput<typeof HabitCategoryPayloadSchema>;
export type HabitCategoryFields = HabitCategoryPayload['fields'];
export type CalendarPayload = v.InferOutput<typeof CalendarPayloadSchema>;
export type CalendarFields = CalendarPayload['fields'];
export type FilterPayload = v.InferOutput<typeof FilterPayloadSchema>;
export type FilterFields = FilterPayload['fields'];
export type TemplatePayload = v.InferOutput<typeof TemplatePayloadSchema>;
export type TemplateFields = TemplatePayload['fields'];
export type Payload = Exclude<v.InferOutput<typeof PayloadSchema>, { type: 'item' }> | ItemPayload;

/**
 * Which record types only ever live in the user's own personal space: keys, settings and the
 * per-user state (what they read, follow, where they keep a list, ...). Such a record in any
 * other space was put there by someone else (a member of a shared list), so clients ignore it
 * and never let it stand in for the user's own (docs/decisions.md). Every type must
 * be listed: a new one that may be shared says `false` here.
 */
const PERSONAL_ONLY: Record<Payload['type'], boolean> = {
  key: true,
  settings: true,
  contact: true,
  agent: true,
  placement: true,
  owner: true,
  invited: true,
  expected: true,
  viewLink: true,
  read: true,
  follow: true,
  seen: true,
  looked: true,
  reminderSeen: true,
  device: true,
  notify: true,
  habitPrefs: true,
  habitCategory: true,
  calendar: true,
  filter: true,
  template: true,
  list: false,
  item: false,
  section: false,
  comment: false,
  log: false,
  profile: false,
  habit: false,
  habitLog: false,
  member: false,
};

export function isPersonalOnly(type: Payload['type']): boolean {
  return PERSONAL_ONLY[type] ?? false;
}
/** Payloads made of fields with HLC timestamps, merged field by field. */
export type FieldPayload =
  | ListPayload
  | ItemPayload
  | SectionPayload
  | SettingsPayload
  | ContactPayload
  | PlacementPayload
  | OwnerPayload
  | InvitedPayload
  | ExpectedPayload
  | ViewLinkPayload
  | MemberPayload
  | AgentPayload
  | CommentPayload
  | ReadPayload
  | FollowPayload
  | NotifyPayload
  | SeenPayload
  | LookedPayload
  | ReminderSeenPayload
  | DevicePayload
  | ProfilePayload
  | HabitPayload
  | HabitLogPayload
  | HabitPrefsPayload
  | HabitCategoryPayload
  | CalendarPayload
  | FilterPayload
  | TemplatePayload;
export type ListFields = ListPayload['fields'];
export type ItemFields = Omit<v.InferOutput<typeof ItemFieldsSchema>, 'due'>;
export type SectionFields = SectionPayload['fields'];
export type SettingsFields = SettingsPayload['fields'];
export type CommentFields = CommentPayload['fields'];
/** Timestamps and values of a record or an entry (see STAMPS). */
export interface Stamped<F extends object = Record<string, unknown>> {
  t: string;
  ts?: Record<string, string>;
  fields: F;
}

/**
 * What a missing value reads as. New records and entries leave out values that equal these, so
 * most are small. Only "nothing" values: a missing value always reads as its default, so
 * changing one would change every record that never set it (that takes a new schema version).
 */
export const FIELD_DEFAULTS = {
  list: {
    inbox: false,
    deletedAt: null,
    color: null,
    tint: null,
    icon: null,
    layout: 'list',
    archivedAt: null,
    parent: null,
    kind: 'list',
    view: null,
    description: '',
    idKey: null,
    forRoutine: false,
  },
  item: {
    kind: 'task',
    body: '',
    completedAt: null,
    deletedAt: null,
    start: null,
    due: null,
    reminders: [],
    snoozedUntil: null,
    repeat: null,
    repeatEnd: null,
    priority: 0,
    tags: [],
    checklistMode: false,
    checklist: {},
    section: null,
    parent: null,
    pinnedAt: null,
    assignee: null,
    attachments: {},
    deadline: null,
    deadlineReminders: [],
    someday: false,
    formerIds: [],
    duration: null,
    evening: false,
    createdBy: null,
    assignedBy: null,
    completedBy: null,
    cancelled: false,
  },
  section: { deletedAt: null },
  // Not `accent`: missing is the default accent, null the neutral one (picked on purpose).
  settings: {
    tagColors: {},
    timeFormat: 'auto',
    dateFormat: 'auto',
    weekStart: 'auto',
  },
  contact: { email: null, verified: false, profile: null },
  profile: {
    name: null,
    initials: null,
    color: null,
    avatar: null,
    nameFromOidc: false,
    avatarFromOidc: false,
    avatarHash: null,
  },
  placement: { parent: null },
  owner: { next: null, prior: null },
  invited: { done: false },
  expected: { done: false },
  viewLink: { expiresAt: null, off: false, rekeyed: false },
  member: { removed: false },
  agent: { deletedAt: null },
  comment: { editedAt: null, deletedAt: null, attachments: {} },
  read: {},
  follow: {},
  notify: {},
  seen: {},
  looked: {},
  reminderSeen: {},
  device: {},
  habit: {
    description: '',
    icon: null,
    color: null,
    reminders: [],
    archivedAt: null,
    deletedAt: null,
    checkins: {},
    category: null,
    mode: 'together',
    joined: {},
  },
  habitLog: { days: {} },
  habitPrefs: { reminders: [], category: null, archivedAt: null },
  habitCategory: { deletedAt: null },
  calendar: { hidden: false, deletedAt: null, notify: 'off', viaServer: true },
  filter: { icon: null, description: '', deletedAt: null },
  template: { icon: null, deletedAt: null },
  checklist: { text: '', done: null, deletedAt: null },
  attachments: { deletedAt: null },
  checkins: { count: 0, skipped: false },
  days: { count: 0, skipped: false },
  joined: { on: false },
} as const satisfies Record<
  FieldPayload['type'] | 'checklist' | 'attachments' | 'checkins' | 'days' | 'joined',
  object
>;

export class UnsupportedSchemaError extends Error {
  constructor(readonly schema: unknown) {
    super(`Unsupported payload schema: ${String(schema)}`);
    this.name = 'UnsupportedSchemaError';
  }
}

/**
 * Validates a decrypted payload. Throws UnsupportedSchemaError for payloads of another schema
 * version (written by a newer client), so callers can keep them as they are; throws a ValiError
 * for anything else invalid (openRecords keeps those pending too).
 */
export function parsePayload(raw: unknown): Payload {
  const schema = (raw as { schema?: unknown } | null)?.schema;
  if (typeof schema === 'number' && schema !== PAYLOAD_SCHEMA)
    throw new UnsupportedSchemaError(schema);
  // A record type from a newer client: keep it for later, like a newer schema.
  const type = (raw as { type?: unknown } | null)?.type;
  if (!PayloadSchema.options.some((o) => o.entries.type.literal === type))
    throw new UnsupportedSchemaError(`type ${String(type)}`);
  const payload = v.parse(PayloadSchema, raw);
  // Fields added by a newer client are kept (and merged last-write-wins, their timestamps are in
  // `ts` or `t`), so an older client doesn't drop them on its next edit. So are keys a newer
  // client added inside a value (a `due`'s new property, an entry's new field): otherwise the
  // stripped copy, pushed back with the same timestamp, could win the tie and lose them for all.
  if (payload.type !== 'key' && payload.type !== 'log')
    keepUnknown(payload.fields, (raw as Stamped).fields);
  return payload;
}

/** Copies back what validation stripped from `raw` (keys of objects, at any depth) into `parsed`. */
function keepUnknown(parsed: unknown, raw: unknown): void {
  if (Array.isArray(parsed)) {
    if (Array.isArray(raw)) parsed.forEach((x, i) => keepUnknown(x, raw[i]));
    return;
  }
  if (!isPlainObject(parsed) || !isPlainObject(raw)) return;
  for (const [k, value] of Object.entries(raw))
    if (Object.hasOwn(parsed, k)) keepUnknown(parsed[k], value);
    // Defined, not assigned, so a key named `__proto__` stays data.
    else
      Object.defineProperty(parsed, k, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
}

const isPlainObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
