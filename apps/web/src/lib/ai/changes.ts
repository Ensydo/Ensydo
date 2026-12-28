/**
 * Ask's bulk changes (a9p7Ewvq, plan RDDu4kBq): what the model proposes to change, shown before →
 * after with a checkbox per field, and the record "Undo last Ask change" puts back (24 h). Pure:
 * ask-changes.ts writes them.
 *
 * The rules (corner cases of the plan):
 * - **At most MAX_CHANGES tasks** per answer; the rest is counted ("ask again for the rest").
 * - **Nothing is deleted**, and routines never go to the model (ask-context.ts), so it can't name one.
 * - **Repeating tasks**: a new start date moves the series (said so beside it); checking one off
 *   isn't offered (which occurrence? the person ticks it).
 * - **Notes** have no checkbox: done isn't offered.
 * - **Subtasks** move only with their parent (a move takes its subtasks along, said so).
 * - **Shared lists**: a change there is seen by its people, named beside the task; moving a task
 *   between lists of different people is unticked to start with.
 * - **Sync conflicts**: a field that changed since it was shown (another device, another person)
 *   is unticked, before applying and before undoing; ticking it again overwrites that change.
 */
import type { Due, Task } from '@ensydo/kernel';

/** The most tasks one answer may change */
export const MAX_CHANGES = 50;
/** "Undo last Ask change" is offered this long */
export const UNDO_MS = 24 * 3600_000;

export type Field = 'title' | 'start' | 'deadline' | 'priority' | 'tags' | 'list' | 'done';
/** The order fields show in */
export const FIELDS: Field[] = ['title', 'done', 'start', 'deadline', 'priority', 'tags', 'list'];

/** A field's value as compared and written: JSON, so the undo record can be stored */
export type Value = string | number | boolean | string[] | Due | null;

/** A change the model proposed (ask.ts reads it from the answer; IDs, not refs) */
export interface Proposed {
  id: string;
  title?: string;
  /** null: no start date */
  start?: Due | null;
  deadline?: Due | null;
  priority?: number;
  addTags?: string[];
  removeTags?: string[];
  /** Another list's ID */
  list?: string;
  done?: true;
}

/** Why a field is said to be special, or isn't offered */
export type Why =
  /** a repeating task's new start: the series moves */
  | 'series'
  /** a move takes the task's subtasks along (`n`) */
  | 'along'
  /** a move between lists shared with different people */
  | 'sharing'
  /** it changed since it was shown */
  | 'changed'
  /** not offered: a repeating task isn't checked off from Ask */
  | 'repeats'
  /** not offered: a note has no checkbox */
  | 'note'
  /** not offered: a subtask moves with its parent */
  | 'subtask'
  /** not offered: the task is gone */
  | 'gone';

export interface FieldChange {
  field: Field;
  /** As it was when shown (the undo record: as it was before the change) */
  before: Value;
  after: Value;
  /** Ticked to start with */
  on: boolean;
  why?: Why;
  /** For 'along': how many subtasks */
  n?: number;
}

export interface TaskChange {
  id: string;
  title: string;
  listId: string;
  /** Its list's other people, when shared (they see the change); []: not known by name yet */
  sharedWith: string[] | null;
  fields: FieldChange[];
  /** What the model asked that isn't offered, and why */
  left: { field: Field; why: Why }[];
}

export interface Preview {
  tasks: TaskChange[];
  /** Tasks past MAX_CHANGES, not shown */
  more: number;
}

/** What the rules need to know beyond the tasks */
export interface Context {
  task: (id: string) => Task | undefined;
  /** A task's subtasks, theirs, and so on */
  descendants: (id: string) => Task[];
  /** Lists a task may go to */
  listIds: ReadonlySet<string>;
  /** Other people of a list (null when it's not shared, [] when they aren't known yet) */
  sharedWith: (listId: string) => string[] | null;
}

const dueOf = (d: Due | null | undefined): Due | null =>
  d ? { date: d.date, time: d.time ?? null } : null;

/** A task's value of `field`, as compared and written */
export function valueOf(t: Task, field: Field): Value {
  switch (field) {
    case 'title':
      return t.title;
    case 'start':
      return dueOf(t.start);
    case 'deadline':
      return dueOf(t.deadline);
    case 'priority':
      return t.priority;
    case 'tags':
      return [...t.tags].sort();
    case 'list':
      return t.listId;
    case 'done':
      return !!t.completedAt;
  }
}

export const same = (a: Value, b: Value): boolean => JSON.stringify(a) === JSON.stringify(b);

/** A date the model gave: its time when it named one, else the task's own (as reschedule keeps it) */
const withTime = (to: Due | null, was: Due | null): Due | null =>
  to ? { date: to.date, time: to.time ?? was?.time ?? null } : null;

/** What `p` asks of `t`, field by field (unchanged ones left out) */
function asked(t: Task, p: Proposed): [Field, Value][] {
  const out: [Field, Value][] = [];
  if (p.title !== undefined && p.title.trim()) out.push(['title', p.title.trim()]);
  if (p.done) out.push(['done', true]);
  if (p.start !== undefined) out.push(['start', withTime(p.start, t.start)]);
  if (p.deadline !== undefined) out.push(['deadline', withTime(p.deadline, t.deadline)]);
  if (p.priority !== undefined) out.push(['priority', p.priority]);
  if (p.addTags?.length || p.removeTags?.length) {
    const drop = new Set((p.removeTags ?? []).map((x) => x.toLowerCase()));
    const has = new Set(t.tags.map((x) => x.toLowerCase()));
    const add = (p.addTags ?? []).filter((x) => {
      const k = x.toLowerCase();
      return has.has(k) ? false : (has.add(k), true);
    });
    const tags = [...t.tags, ...add].filter((x) => !drop.has(x.toLowerCase()));
    out.push(['tags', tags.sort()]);
  }
  if (p.list !== undefined) out.push(['list', p.list]);
  return out.filter(([f, v]) => !same(valueOf(t, f), v));
}

const sameSet = (a: string[], b: string[]) => same([...a].sort(), [...b].sort());

/** The model's proposals as the preview shows them, by the rules above */
export function preview(proposed: Proposed[], cx: Context): Preview {
  // One entry per task: the model may name a task twice; later fields win.
  const byTask = new Map<string, Proposed>();
  for (const p of proposed) byTask.set(p.id, { ...byTask.get(p.id), ...p });
  const tasks: TaskChange[] = [];
  let more = 0;
  for (const p of byTask.values()) {
    const t = cx.task(p.id);
    if (!t || t.deletedAt) continue;
    const fields: FieldChange[] = [];
    const left: TaskChange['left'] = [];
    for (const [field, after] of asked(t, p)) {
      const c: FieldChange = { field, before: valueOf(t, field), after, on: true };
      if (field === 'done') {
        if (t.kind === 'note') left.push({ field, why: 'note' });
        else if (t.repeat && t.start) left.push({ field, why: 'repeats' });
        else fields.push(c);
        continue;
      }
      if (field === 'list') {
        if (!cx.listIds.has(after as string)) continue;
        if (t.parent) {
          left.push({ field, why: 'subtask' });
          continue;
        }
        const from = cx.sharedWith(t.listId);
        const to = cx.sharedWith(after as string);
        const n = cx.descendants(t.id).length;
        if ((from || to) && !(from?.length && to && sameSet(from, to))) {
          c.on = false;
          c.why = 'sharing';
        } else if (n) {
          c.why = 'along';
        }
        if (n) c.n = n;
        fields.push(c);
        continue;
      }
      if (field === 'start' && t.repeat && t.start && after) c.why = 'series';
      fields.push(c);
    }
    if (!fields.length && !left.length) continue;
    if (tasks.length >= MAX_CHANGES) {
      more++;
      continue;
    }
    fields.sort((a, b) => FIELDS.indexOf(a.field) - FIELDS.indexOf(b.field));
    tasks.push({
      id: t.id,
      title: t.title,
      listId: t.listId,
      sharedWith: cx.sharedWith(t.listId),
      fields,
      left,
    });
  }
  return { tasks, more };
}

/** A field as it is now: unticked when it changed since `c.before` was read (a sync came in) */
export function stale(c: FieldChange, now: Task | undefined): boolean {
  return !now || !same(valueOf(now, c.field), c.before);
}

/** What "Undo last Ask change" keeps: per task, its fields before and after */
export interface Applied {
  /** When it was applied (ms) */
  at: number;
  tasks: AppliedTask[];
}

export interface AppliedTask {
  /** Its ID now (a move gives it a new one) */
  id: string;
  title: string;
  fields: { field: Field; before: Value; after: Value }[];
  /** Moved: where it was, to move it back (its parent and section, and its subtasks' sections by
   * their IDs now) */
  moved?: {
    section: string | null;
    subs: [string, string | null][];
    /** The list it was in was shared then */
    shared?: boolean;
  };
  /** A new start cleared these: put back with the start */
  day?: { someday: boolean; evening: boolean };
}

/** Whether `applied` can still be undone at `now` */
export const undoable = (applied: Applied | null, now = Date.now()): applied is Applied =>
  !!applied && applied.tasks.length > 0 && now - applied.at < UNDO_MS;

/**
 * What undoing `applied` would do, as a preview (before = as it is now, after = as it was): a
 * field that changed since Ask changed it is unticked, as is a move back into a list that was
 * shared since (its people would see the task); a task that's gone isn't offered. A task
 * moved since (another device: a new ID) is found by its former IDs.
 */
export function undoPreview(applied: Applied, cx: Pick<Context, 'task' | 'sharedWith'>): Preview {
  const tasks: TaskChange[] = [];
  for (const a of applied.tasks) {
    const t = cx.task(a.id);
    if (!t || t.deletedAt) {
      tasks.push({
        id: a.id,
        title: a.title,
        listId: '',
        sharedWith: null,
        fields: [],
        left: [{ field: a.fields[0]?.field ?? 'title', why: 'gone' }],
      });
      continue;
    }
    const fields = a.fields.flatMap((f): FieldChange[] => {
      const now = valueOf(t, f.field);
      // Already as it was: nothing to undo.
      if (same(now, f.before)) return [];
      const sharing =
        f.field === 'list' && !a.moved?.shared && cx.sharedWith(f.before as string) !== null;
      const why = sharing ? 'sharing' : same(now, f.after) ? undefined : 'changed';
      return [
        {
          field: f.field,
          before: now,
          after: f.before,
          on: !why,
          ...(why ? { why } : {}),
        },
      ];
    });
    if (!fields.length) continue;
    tasks.push({
      id: t.id,
      title: t.title,
      listId: t.listId,
      sharedWith: cx.sharedWith(t.listId),
      fields,
      left: [],
    });
  }
  return { tasks, more: 0 };
}
