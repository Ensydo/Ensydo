import { addDays } from './dates';
import type { Due, FilterDate, FilterRules } from './schema';
import { Picks } from './picks';
import { hasTagWithin } from './tags';
import type { Task, View } from './view';

/**
 * Saved filters: rules over a task's tags, list, priority, dates, assignee and status. Rules of
 * different kinds all have to hold; within one kind any value does (tags: every one with
 * `tagsAll`). A missing or empty kind doesn't narrow. Evaluated on the client; the server only
 * sees the encrypted record.
 */

export interface FilterContext {
  /** Today as YYYY-MM-DD */
  today: string;
  /** The user ID of whoever looks, for the "me" assignee */
  me?: string | null;
}

/** The presets in the order the editor offers them */
export const DATE_PRESETS: FilterDate[] = [
  'overdue',
  'today',
  'tomorrow',
  'next7',
  'later',
  'any',
  'none',
];

/**
 * A date against a preset. "Next 7 days" is today through the sixth day after, "later" what
 * comes after that; "overdue" is before today.
 */
export function dateMatches(date: string | null, preset: FilterDate, today: string): boolean {
  if (preset === 'none') return date === null;
  if (date === null) return false;
  switch (preset) {
    case 'any':
      return true;
    case 'overdue':
      return date < today;
    case 'today':
      return date === today;
    case 'tomorrow':
      return date === addDays(today, 1);
    case 'next7':
      return date >= today && date <= addDays(today, 6);
    case 'later':
      return date > addDays(today, 6);
  }
}

const dateOk = (due: Due | null, presets: FilterDate[] | undefined, today: string) =>
  !presets?.length || presets.some((p) => dateMatches(due?.date ?? null, p, today));

/** The rules narrow something (a filter without rules would match every open task). */
export const hasRules = (rules: FilterRules) =>
  !!(
    rules.tags?.length ||
    rules.lists?.length ||
    rules.priorities?.length ||
    rules.assignees?.length ||
    rules.start?.length ||
    rules.deadline?.length ||
    (rules.status && rules.status !== 'open')
  );

/**
 * An assignee filter's choice of one person: their tasks only (`in`) or everything but theirs
 * (`out`). The key `none` stands for nobody: `in` takes the unassigned tasks, `out` the assigned
 * ones.
 */
export type AssigneePick = 'in' | 'out';

/** The key for "nobody" in an assignee filter */
export const NOBODY = 'none';

/**
 * Whether a task assigned to `assignee` (null: nobody) passes the picks: assigned to one of the
 * people taken in (if any are), and to none of those left out.
 */
export function assigneeMatches(
  assignee: string | null,
  picks: ReadonlyMap<string, AssigneePick>,
): boolean {
  const key = assignee ?? NOBODY;
  let anyIn = false;
  for (const p of picks.values()) if (p === 'in') anyIn = true;
  const pick = picks.get(key);
  if (pick === 'out') return false;
  return !anyIn || pick === 'in';
}

/**
 * A saved filter's assignees as picks: `me`, `none` or a user ID; a leading `!` leaves them out
 * (`!me`: not assigned to me). The later of two entries for one key wins.
 */
export function parseAssignees(entries: readonly string[]): Map<string, AssigneePick> {
  const out = new Map<string, AssigneePick>();
  for (const e of entries)
    if (e.startsWith('!')) out.set(e.slice(1), 'out');
    else out.set(e, 'in');
  return out;
}

/** Picks as a saved filter's assignees (`parseAssignees` backwards) */
export const formatAssignees = (picks: ReadonlyMap<string, AssigneePick>): string[] =>
  [...picks].map(([id, p]) => (p === 'out' ? `!${id}` : id));

/** The next state of a pick when it's chosen again: off → in → out → off */
export const cyclePick = (p: AssigneePick | undefined): AssigneePick | undefined =>
  p === undefined ? 'in' : p === 'in' ? 'out' : undefined;

/** Whether a task satisfies the rules (the parent of a subtask isn't looked at). */
export function matchesFilter(task: Task, rules: FilterRules, ctx: FilterContext): boolean {
  const status = rules.status ?? 'open';
  if (status === 'open' && task.completedAt) return false;
  if (status === 'done' && (!task.completedAt || task.cancelled)) return false;
  if (status === 'wontdo' && !task.cancelled) return false;
  if (rules.tags?.length) {
    // A parent tag matches the tags inside it (tags.ts).
    const test = (tag: string) => hasTagWithin(task.tags, tag);
    if (!(rules.tagsAll ? rules.tags.every(test) : rules.tags.some(test))) return false;
  }
  if (rules.lists?.length && !rules.lists.includes(task.listId)) return false;
  if (rules.priorities?.length && !rules.priorities.includes(task.priority as 0 | 1 | 2 | 3))
    return false;
  if (rules.assignees?.length) {
    // (Without a known user, "me" stays "me": nobody's ID.)
    const resolved = new Map(
      [...parseAssignees(rules.assignees)].map(([id, p]) => [id === 'me' ? (ctx.me ?? id) : id, p]),
    );
    if (!assigneeMatches(task.assignee ?? null, resolved)) return false;
  }
  if (!dateOk(task.start, rules.start, ctx.today)) return false;
  if (!dateOk(task.deadline, rules.deadline, ctx.today)) return false;
  return true;
}

/** The tasks of the lists (not in the trash) that match, in the lists' order. */
export function filterTasks(view: View, rules: FilterRules, ctx: FilterContext): Task[] {
  const status = rules.status ?? 'open';
  return filtered.pick(
    view,
    JSON.stringify([rules, ctx.today, ctx.me ?? null]),
    (t) => matchesFilter(t, rules, ctx),
    { from: status === 'open' ? 'open' : status === 'all' ? 'all' : 'done' },
  );
}
/** (Picks: a list's tasks are looked at again only when they changed.) */
const filtered = new Picks();
