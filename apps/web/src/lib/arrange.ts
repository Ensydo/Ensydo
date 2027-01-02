import { parseHlc, pinnedTasks, splitEvening, type Due, type ListView } from '@ensydo/kernel';
import { addDays, dayLabel, localDate } from './dates';
import { m } from './i18n';
import { plainTitle } from './links';
import { priority as priorityOf } from './priority';
import {
  missedDeadline,
  overdueSince,
  overdueTask,
  tagKey,
  whenOf,
  type List,
  type Task,
} from './tasks';

/** A list's name as shown in a group heading (areas: "Personal › Groceries") */
export type ListLabeler = (list: List) => string;

/**
 * Grouping and sorting of a view's tasks, chosen per device: a list's in `nav.looks` (starting with
 * the list record's), the views that collect tasks from several lists' in `ensydo:view-config`.
 */
export type ViewConfig = Omit<ListView, 'group'> & { group: Grouping };
/**
 * 'changed' (the Notes view's: This week, Earlier; GiCPzQ4c) is the app's alone: offered only
 * where the choice stays on this device (`ensydo:view-config`), never in a list's record, whose
 * schema doesn't know it (`listView`).
 */
export type Grouping = ListView['group'] | 'changed';
export type Sorting = ViewConfig['sort'];

/** A view's choices as a list's record keeps them: the app's own grouping as none */
export const listView = (c: ViewConfig): ListView => ({
  ...c,
  group: c.group === 'changed' ? 'none' : c.group,
});

/** What each kind of view starts with. */
export function defaultConfig(view: string): ViewConfig {
  if (view === 'list') return { group: 'section', sort: 'manual', dir: 'asc' };
  if (view === 'anytime' || view === 'someday')
    return { group: 'list', sort: 'manual', dir: 'asc' };
  if (view === 'assigned') return { group: 'list', sort: 'due', dir: 'asc' };
  if (view === 'upcoming') return { group: 'due', sort: 'due', dir: 'asc' };
  // Today by date (Overdue, the day, This Evening), the most important first (6zRmgfRH, JYUtw1eS)
  if (view === 'today') return { group: 'due', sort: 'priority', dir: 'asc' };
  // The Notes view (1Gbh2nbZ): the last changed first, in This week and Earlier
  if (view === 'notes') return { group: 'changed', sort: 'changed', dir: 'asc' };
  return { group: 'none', sort: 'due', dir: 'asc' };
}

/**
 * What a smart view's board starts with: as its list layout, but Today's is a column per list,
 * each by date (by date it would be one column).
 */
export const defaultBoardConfig = (view: string): ViewConfig =>
  view === 'today' ? { group: 'list', sort: 'due', dir: 'asc' } : defaultConfig(view);

/**
 * A view's View options as this device keeps them (`ensydo:view-config`, by kind): only what
 * someone chose, over the view's default when read, marked `v: 2`. Before the mark the whole
 * config was kept, the default included (`storedChoices`).
 */
export type StoredViewConfig = Partial<ViewConfig> & { v?: 2 };

/** The defaults of before `v: 2` that have changed since: kept unmarked, they weren't chosen */
const OLD_DEFAULTS: Record<string, Pick<ViewConfig, 'group' | 'sort'>> = {
  today: { group: 'list', sort: 'due' },
};

/**
 * What someone chose of a view's options, from what's stored: an unmarked config whose grouping
 * and sorting are the view's old default (in its natural direction) had them only as the default (stored whole), so those
 * (and the direction) count as not chosen and the new default shows; anything else is a choice.
 */
export function storedChoices(view: string, stored: StoredViewConfig | undefined) {
  if (!stored) return {};
  const { v, ...choices } = stored;
  const old = OLD_DEFAULTS[view];
  // (Turned the other way round, it was chosen, all of it.)
  if (
    v !== 2 &&
    old &&
    choices.group === old.group &&
    choices.sort === old.sort &&
    choices.dir !== 'desc'
  ) {
    const { group: _g, sort: _s, dir: _d, ...rest } = choices;
    return rest;
  }
  return choices;
}

/** A view's options: what's chosen on this device over its default (its board's on a board) */
export const viewConfig = (
  view: string,
  stored: StoredViewConfig | undefined,
  board = false,
): ViewConfig => ({
  ...(board ? defaultBoardConfig(view) : defaultConfig(view)),
  ...storedChoices(view, stored),
});

/** What's stored once `changes` are chosen: the choices so far and those, marked */
export const storeChoices = (
  view: string,
  stored: StoredViewConfig | undefined,
  changes: Partial<ViewConfig>,
): StoredViewConfig => ({ ...storedChoices(view, stored), ...changes, v: 2 });

/** A board's columns: its sections, or the groups of a date, priority or tag (2kqUSXxc). */
export const BOARD_GROUPINGS: Grouping[] = ['section', 'due', 'priority', 'tag'];

/** A smart view's board's columns: the groups of a list, date, priority or tag (Sk7dTdLv). */
export const SMART_BOARD_GROUPINGS: Grouping[] = ['list', 'due', 'priority', 'tag'];

/**
 * The groupings a view offers: sections only in a list, lists only across lists; a board has no
 * "none" (it's columns).
 */
export function groupings(view: string): Grouping[] {
  // The Notes view (GiCPzQ4c): by when they changed, their list or tag; dates are a task's
  if (view === 'notes') return ['changed', 'list', 'tag', 'none'];
  return view === 'board'
    ? BOARD_GROUPINGS
    : view === 'smart-board'
      ? SMART_BOARD_GROUPINGS
      : view === 'list'
        ? ['section', 'none', 'due', 'priority', 'tag']
        : ['none', 'list', 'due', 'priority', 'tag'];
}
export const SORTINGS: Sorting[] = ['manual', 'due', 'priority', 'title', 'changed'];
/** The sortings a view offers: the Notes view's have no dates or dragged order (GiCPzQ4c) */
export const sortings = (view: string): Sorting[] =>
  view === 'notes' ? ['changed', 'title', 'priority'] : SORTINGS;

export const groupingLabel = (g: Grouping): string =>
  ({
    none: m.group_none,
    section: m.group_section,
    due: m.group_due,
    priority: m.group_priority,
    tag: m.group_tag,
    list: m.group_list,
    changed: m.group_changed,
  })[g]();
export const sortingLabel = (s: Sorting): string =>
  ({
    manual: m.sort_manual,
    due: m.sort_due,
    priority: m.sort_priority,
    title: m.sort_title,
    changed: m.sort_changed,
  })[s]();
/** What a direction means for a sorting ('asc' is the natural order: earliest, highest, newest). */
export function directionLabel(s: Exclude<Sorting, 'manual'>, dir: 'asc' | 'desc'): string {
  return {
    due: { asc: m.dir_due_asc, desc: m.dir_due_desc },
    priority: { asc: m.dir_priority_asc, desc: m.dir_priority_desc },
    title: { asc: m.dir_title_asc, desc: m.dir_title_desc },
    changed: { asc: m.dir_changed_asc, desc: m.dir_changed_desc },
  }[s][dir]();
}

export interface TaskGroup {
  key: string;
  /** Null: no heading (one group of everything) */
  label: string | null;
  tasks: Task[];
  /** The heading in red (overdue) */
  warn?: boolean;
}

/** A group shown with its heading (TaskGroups); the phone's jump menu lists these (uiGXiAgG) */
export const headed = <G extends TaskGroup & { empty?: boolean; events?: unknown }>(
  g: G,
): g is G & { label: string } =>
  g.label !== null && (g.tasks.length > 0 || !!g.empty || !!g.events);

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// The kernel reads every field of a task it's handed, its notes and comments too, so these hand it
// only the dates it asks about, and nothing for a task without any (kqIAHkga).
const dates = (t: Task) =>
  ({ start: t.start, deadline: t.deadline, completedAt: t.completedAt }) as Task;
const dated = (t: Task) => !!t.start || !!t.deadline;
const whenIs = (t: Task, today: string) => (dated(t) ? whenOf(dates(t), today) : null);
const missed = (t: Task, today: string) => !!t.deadline && missedDeadline(dates(t), today);
/** Sorts as `compareDue` does: by date, then time, all-day first */
const dueKey = (due: Due) => `${due.date} ${due.time ?? ''}`;
/** `overdueTask`: open, and started on an earlier day or past its deadline */
export const isLate = (t: Task, today: string) => dated(t) && overdueTask(dates(t), today);

/** When there was last activity on a task (epoch ms): its newest change or its newest comment. */
export function lastActivity(task: Task): number {
  let at = task.touched ? parseHlc(task.touched).wall : 0;
  for (const c of task.comments) at = Math.max(at, Date.parse(c.editedAt ?? c.createdAt) || 0);
  return at;
}

/**
 * The task open in place (or whose title is being typed in its row) with its last activity and
 * title from then: sorted by "last changed" or by title, it keeps that place while it's edited and
 * moves once it's closed (or the title left).
 */
export type HeldActivity = { id: string; at: number; title?: string } | null;

/**
 * Sorts tasks. 'manual' is the dragged order: by list (in the sidebar's order), then the task's
 * order. Ties fall back to `tie` (if given), then the manual order, so sorting is stable
 * everywhere.
 */
export function sortTasks(
  tasks: Task[],
  sort: Sorting,
  dir: 'asc' | 'desc',
  lists: List[],
  held: HeldActivity = null,
  tie: (a: Task, b: Task) => number = () => 0,
) {
  const listIndex = new Map(lists.map((l, i) => [l.id, i]));
  const manual = (a: Task, b: Task) =>
    (listIndex.get(a.listId) ?? 0) - (listIndex.get(b.listId) ?? 0) ||
    cmp(a.order, b.order) ||
    cmp(a.id, b.id);
  const sign = dir === 'desc' ? -1 : 1;
  /** Sorts by what `of` reads from a task: once for each, not at every comparison (kqIAHkga) */
  const sorted = <K>(of: (t: Task) => K, by: (a: K, b: K, x: Task, y: Task) => number) =>
    tasks
      .map((t) => ({ t, key: of(t) }))
      .sort((a, b) => by(a.key, b.key, a.t, b.t) || tie(a.t, b.t) || manual(a.t, b.t))
      .map(({ t }) => t);
  switch (sort) {
    case 'manual':
      return sorted(
        () => null,
        (_a, _b, x, y) => sign * manual(x, y),
      );
    case 'due': {
      const today = localDate();
      return sorted(
        (t) => {
          const when = whenIs(t, today);
          return when && dueKey(when);
        },
        // Tasks without a date go last either way; the same date puts higher priorities first.
        (a, b, x, y) =>
          a === null || b === null
            ? a === b
              ? sign * (y.priority - x.priority)
              : a === null
                ? 1
                : -1
            : sign * (cmp(a, b) || y.priority - x.priority),
      );
    }
    case 'priority':
      return sorted(
        (t) => t.priority,
        (a, b) => sign * (b - a),
      );
    case 'title': {
      const { compare } = new Intl.Collator(undefined, { sensitivity: 'base' });
      return sorted(
        (t) => plainTitle(t.id === held?.id ? (held.title ?? t.title) : t.title),
        (a, b) => sign * compare(a, b),
      );
    }
    case 'changed':
      // Like priority, ascending puts the most relevant first: the most recently changed.
      return sorted(
        (t) => (t.id === held?.id ? held.at : lastActivity(t)),
        (a, b) => sign * (b - a),
      );
  }
}

/** A group a task is in; its heading is made only once, for the group's first task */
type Bucket = { key: string; order: string; label: () => string; warn?: boolean };

/** Which "due" group a task is in: overdue, a day within the week, later, or no date. */
function dueBucket(task: Task, today: string, week = addDays(today, 6)): Bucket {
  // Only a missed deadline is overdue; a start date in the past is today.
  if (missed(task, today)) return { key: OVERDUE, order: '0', label: m.overdue, warn: true };
  const d = whenIs(task, today)?.date;
  if (!d) return { key: 'none', order: '9', label: m.no_date };
  if (d <= week) return { key: d, order: `1${d}`, label: () => dayLabel(d, today) };
  return { key: 'later', order: '8', label: m.group_later };
}

/** The group of pinned tasks, shown above all others whatever the grouping and sorting. */
export const PINNED = 'pinned';

/** Today's "Overdue" group, above the day's tasks. */
export const OVERDUE = 'overdue';

/** Today's "This Evening" group, below the day's tasks. */
export const EVENING = 'evening';

/**
 * Today's tasks arranged: pinned ones first, then "Overdue" (started on an earlier day or past
 * the deadline, in one group whatever the grouping, sorted as the view says; by date or
 * dragged order longest overdue first), the day's part as
 * `config` says, then "This Evening" (the tasks with the evening flag, sorted the same way, in
 * one group).
 */
export function arrangeToday(
  tasks: Task[],
  config: ViewConfig,
  ctx: { lists: List[]; today: string; held?: HeldActivity; label?: ListLabeler },
): TaskGroup[] {
  const pinned = tasks.filter((t) => t.pinnedAt);
  const overdueNow: Task[] = [];
  const now: Task[] = [];
  for (const t of tasks) if (!t.pinnedAt) (isLate(t, ctx.today) ? overdueNow : now).push(t);
  const { day, evening } = splitEvening(now, ctx.today);
  const groups = arrange([...pinned, ...day], config, ctx);
  let overdue: TaskGroup | null = null;
  if (overdueNow.length) {
    // Sorted as the view says: by priority, title or last change with ties longest overdue
    // first; by date by how long it's overdue (longest first, or last when descending); in the
    // dragged order, which overdue tasks from many lists don't share, longest overdue first.
    const since = new Map(overdueNow.map((t) => [t, dueKey(overdueSince(dates(t))!)]));
    const longest = (a: Task, b: Task) => cmp(since.get(a)!, since.get(b)!);
    const sign = config.sort === 'due' && config.dir === 'desc' ? -1 : 1;
    const byDate = config.sort === 'due' || config.sort === 'manual';
    const sorted = byDate
      ? // By date, then by priority (a stable sort keeps that order on ties).
        sortTasks(overdueNow, 'priority', 'asc', ctx.lists, ctx.held).sort(
          (a, b) => sign * longest(a, b),
        )
      : sortTasks(overdueNow, config.sort, config.dir, ctx.lists, ctx.held, longest);
    const group = { key: OVERDUE, label: m.overdue(), tasks: sorted, warn: true };
    // At the bottom: after the evening too, so it's the last thing in the view.
    if (config.overdue === 'bottom') overdue = group;
    else groups.splice(groups[0]?.key === PINNED ? 1 : 0, 0, group);
  }
  const rest: TaskGroup[] = overdue ? [overdue] : [];
  if (!evening.length) return [...groups, ...rest];
  return [
    ...groups,
    {
      key: EVENING,
      label: m.this_evening(),
      tasks: sortTasks(evening, config.sort, config.dir, ctx.lists, ctx.held),
    },
    ...rest,
  ];
}

/** The Notes view's groups after Pinned: changed in the last 7 days, and before (1Gbh2nbZ) */
export const NOTES_WEEK = 'week';
export const NOTES_EARLIER = 'earlier';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The Notes view (1Gbh2nbZ): every note, pinned ones first. Grouped by when they changed (the
 * default, `changed`): This week and Earlier by their last activity (`lastActivity`, their newest
 * change or comment), each sorted as the view says (GiCPzQ4c; Oldest first puts Earlier first);
 * any other grouping as other views group. Empty groups are left out. `held`: the note open in
 * place keeps its place while it's edited.
 */
export function arrangeNotes(
  notes: Task[],
  config: ViewConfig,
  ctx: { lists: List[]; today: string; now?: number; held?: HeldActivity; label?: ListLabeler },
): TaskGroup[] {
  if (config.group !== 'changed') return arrange(notes, config, ctx);
  const now = ctx.now ?? Date.now();
  const at = (t: Task) => (ctx.held?.id === t.id ? ctx.held.at : lastActivity(t));
  const sort = (tasks: Task[]) => sortTasks(tasks, config.sort, config.dir, ctx.lists, ctx.held);
  const unpinned = notes.filter((t) => !t.pinnedAt);
  const week = {
    key: NOTES_WEEK,
    label: m.notes_week(),
    tasks: sort(unpinned.filter((t) => at(t) >= now - WEEK_MS)),
  };
  const earlier = {
    key: NOTES_EARLIER,
    label: m.notes_earlier(),
    tasks: sort(unpinned.filter((t) => at(t) < now - WEEK_MS)),
  };
  const oldestFirst = config.sort === 'changed' && config.dir === 'desc';
  return [
    { key: PINNED, label: m.group_pinned(), tasks: sort(notes.filter((t) => t.pinnedAt)) },
    ...(oldestFirst ? [earlier, week] : [week, earlier]),
  ].filter((g) => g.tasks.length);
}

/**
 * Sorts and groups a view's tasks. Pinned tasks come first, in a group of their own, neither
 * sorted nor grouped. A list grouped by section shows its sections itself (SectionListView).
 */
export function arrange(
  tasks: Task[],
  config: ViewConfig,
  /** `unpinned`: pinned tasks stay in their groups (a board has no pinned part) */
  ctx: {
    lists: List[];
    today: string;
    held?: HeldActivity;
    unpinned?: boolean;
    label?: ListLabeler;
  },
): TaskGroup[] {
  if (ctx.unpinned) return arrangeUnpinned(tasks, config, ctx);
  const pinned = pinnedTasks(tasks);
  const rest = arrangeUnpinned(
    pinned.length ? tasks.filter((t) => !t.pinnedAt) : tasks,
    config,
    ctx,
  );
  if (!pinned.length) return rest;
  return [{ key: PINNED, label: m.group_pinned(), tasks: pinned }, ...rest];
}

function arrangeUnpinned(
  tasks: Task[],
  config: ViewConfig,
  ctx: { lists: List[]; today: string; held?: HeldActivity; label?: ListLabeler },
): TaskGroup[] {
  const sorted = sortTasks(tasks, config.sort, config.dir, ctx.lists, ctx.held);
  const { group } = config;
  if (group === 'none' || group === 'section') return [{ key: 'all', label: null, tasks: sorted }];

  const groups = new Map<string, TaskGroup & { order: string }>();
  const put = (t: Task, { key, order, label, warn }: Bucket) => {
    const g = groups.get(key);
    if (g) g.tasks.push(t);
    else groups.set(key, { key, order, label: label(), tasks: [t], warn });
  };
  const listIndex = new Map(ctx.lists.map((l, i) => [l.id, i]));
  const week = addDays(ctx.today, 6);
  for (const t of sorted) {
    if (group === 'due') {
      put(t, dueBucket(t, ctx.today, week));
    } else if (group === 'priority') {
      put(t, {
        key: `p${t.priority}`,
        order: String(3 - t.priority),
        label: () => priorityOf(t.priority).label(),
      });
    } else if (group === 'tag') {
      // By its first tag, so each task shows once.
      const tag = t.tags[0];
      if (tag) put(t, { key: `#${tagKey(tag)}`, order: `0${tagKey(tag)}`, label: () => tag });
      else put(t, { key: 'no-tag', order: '1', label: m.group_no_tag });
    } else if (group === 'list') {
      const at = listIndex.get(t.listId);
      const l = at === undefined ? undefined : ctx.lists[at];
      put(t, {
        key: t.listId,
        order: String(at ?? 0).padStart(5, '0'),
        label: () => (l ? (ctx.label?.(l) ?? (l.name || m.untitled())) : m.untitled()),
      });
    }
  }
  return [...groups.values()].sort((a, b) => cmp(a.order, b.order)).map(({ order: _, ...g }) => g);
}

/** Where a group of Upcoming by date goes: Pinned, Overdue, the days in order, Later, No date */
const dayRank = (key: string) =>
  key === PINNED
    ? '0'
    : key === OVERDUE
      ? '1'
      : /^\d{4}-\d\d-\d\d$/.test(key)
        ? `2${key}`
        : key === 'later'
          ? '3'
          : key === 'none'
            ? '4'
            : '5';

/**
 * Upcoming, and Today's board, grouped by date (6zRmgfRH, JYUtw1eS, aANPPMy5): each day's calendar
 * events go with that day's group, above its tasks, and a day with events and no tasks gets a group
 * of its own (its heading) among the days, in date order. `days`: the days with events, as the
 * Schedule has them.
 */
export function withEventDays<G extends TaskGroup, E extends { day: string }>(
  groups: G[],
  days: E[],
  today: string,
): (G | (TaskGroup & { events: E }))[] {
  if (!days.length) return groups;
  const byDay = new Map(days.map((d) => [d.day, d]));
  const out: (G | (TaskGroup & { events: E }))[] = groups.map((g) => {
    const events = byDay.get(g.key);
    // A day with events is a group of its own, also while a drag adds the empty days: its full
    // heading, not the thin one of a day shown only to drop on (as in the core).
    return events
      ? { ...g, events, ...('ghost' in g || 'empty' in g ? { ghost: false, empty: false } : {}) }
      : g;
  });
  for (const d of days) {
    if (groups.some((g) => g.key === d.day)) continue;
    const rank = dayRank(d.day);
    const at = out.findIndex((g) => dayRank(g.key) > rank);
    const group = { key: d.day, label: dayLabel(d.day, today), tasks: [], events: d };
    out.splice(at < 0 ? out.length : at, 0, group);
  }
  return out;
}

/**
 * The group a task is in under a grouping (as `arrange` puts it, pinned and Today's own groups
 * aside): what a drop into a group must leave it in.
 */
export function groupOf(task: Task, group: Grouping, today: string): string {
  if (group === 'due') return dueBucket(task, today).key;
  if (group === 'priority') return `p${task.priority}`;
  if (group === 'tag') return task.tags[0] ? `#${tagKey(task.tags[0])}` : 'no-tag';
  if (group === 'list') return task.listId;
  return 'all';
}

/**
 * Every group a grouping can show that takes dropped tasks, in order: while a task is dragged,
 * the empty ones show too, so it can be dropped there (rUfbJOtm). Overdue takes none (it's in the
 * past); tags only offer "No tag" (the others are the tags in view).
 */
export function groupSlots(
  config: ViewConfig,
  ctx: { lists: List[]; today: string; evening?: boolean; label?: ListLabeler },
): { key: string; label: string }[] {
  const slots: { key: string; label: string }[] =
    config.group === 'due'
      ? [
          ...[0, 1, 2, 3, 4, 5, 6].map((n) => {
            const d = addDays(ctx.today, n);
            return { key: d, label: dayLabel(d, ctx.today) };
          }),
          { key: 'later', label: m.group_later() },
          { key: 'none', label: m.no_date() },
        ]
      : config.group === 'priority'
        ? [3, 2, 1, 0].map((p) => ({ key: `p${p}`, label: priorityOf(p).label() }))
        : config.group === 'tag'
          ? [{ key: 'no-tag', label: m.group_no_tag() }]
          : config.group === 'list'
            ? ctx.lists.map((l) => ({
                key: l.id,
                label: ctx.label?.(l) ?? (l.name || m.untitled()),
              }))
            : [];
  return ctx.evening ? [...slots, { key: EVENING, label: m.this_evening() }] : slots;
}

/**
 * The groups with the empty `slots` put in where they belong (labelled, without tasks); groups
 * that aren't slots (pinned, overdue, a tag) keep their places.
 */
export function withEmptyGroups(
  groups: TaskGroup[],
  slots: { key: string; label: string }[],
): (TaskGroup & { empty?: boolean })[] {
  const have = new Set(groups.map((g) => g.key));
  const out: (TaskGroup & { empty?: boolean })[] = [];
  const emptyOne = (s: { key: string; label: string }) => ({ ...s, tasks: [], empty: true });
  let next = 0;
  for (const g of groups) {
    const at = slots.findIndex((s) => s.key === g.key);
    if (at >= 0) {
      for (; next < at; next++) if (!have.has(slots[next]!.key)) out.push(emptyOne(slots[next]!));
      next = Math.max(next, at + 1);
    }
    out.push(g);
  }
  for (; next < slots.length; next++)
    if (!have.has(slots[next]!.key)) out.push(emptyOne(slots[next]!));
  return out;
}

/** A notebook's newest note (1Gbh2nbZ): the one changed last (what opening the notebook shows), if any */
export function newestNote(tasks: readonly Task[]): Task | null {
  let best: Task | null = null;
  let at = -1;
  for (const t of tasks) {
    if (t.kind !== 'note' || t.parent || t.completedAt) continue;
    const a = lastActivity(t);
    if (a > at) [best, at] = [t, a];
  }
  return best;
}
