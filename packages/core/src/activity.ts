import { parseHlc } from './hlc';
import { timeOf } from './merge';
import type { NotifyLevel, Payload, SettingsFields } from './schema';
import type { Received } from './sync/engine';
import type { LocalRecord } from './sync/storage';
import type { Task, View } from './view';

/**
 * Activity notifications (docs/decisions.md): each device works them out from what a
 * sync brings in, so the server learns nothing new. Who hears what: the assignee when someone
 * else assigns them; a task's followers on someone else's comment; whoever assigned a task when
 * it's done; with "All activity", every new task, comment and completion by someone else.
 */

export type ActivityKind = 'assigned' | 'comment' | 'completed' | 'added';

export interface Activity {
  /** The same on every device for the same event: notified once per device by it */
  key: string;
  kind: ActivityKind;
  listId: string;
  itemId: string;
  /** For a comment */
  commentId?: string;
  /** For `completed`: closed as "Won't do" */
  cancelled?: boolean;
  /** Who did it (a user ID), when known */
  by: string | null;
  /** When it happened (ms) */
  at: number;
  /** The space and server seq of the record it came in (seen records cover it: isSeen) */
  space?: string;
  seq?: number;
}

/** What this user wants to hear about, where a list doesn't say otherwise */
export interface ActivityPrefs {
  assigned: boolean;
  comments: boolean;
  completed: boolean;
  all: boolean;
}

/** The defaults from the synced settings: everything but All activity is on. */
export function activityPrefs(f: Partial<SettingsFields> | undefined): ActivityPrefs {
  return {
    assigned: f?.notifyAssigned ?? true,
    comments: f?.notifyComments ?? true,
    completed: f?.notifyCompleted ?? true,
    all: f?.notifyAll ?? false,
  };
}

/**
 * Whether this user follows a task: on purpose (follow records), else when it concerns them
 * (assigned to them or by them, made by them, or they commented on it).
 */
export function follows(view: View, task: Task, me: string): boolean {
  const chosen = view.follows.get(task.id);
  if (chosen !== undefined) return chosen;
  return (
    task.assignee === me ||
    task.assignedBy === me ||
    task.createdBy === me ||
    task.comments.some((c) => c.author === me)
  );
}

const wallOf = (ts: string) => (ts ? parseHlc(ts).wall : 0);

/**
 * The events in records a sync brought in, for this user (`me`), as of `view` (after them).
 * Only events at or after `since` (ms): a first sync or a device back after days brings in old
 * news, which isn't worth a notification.
 */
export function activityFrom(
  received: Received[],
  view: View,
  me: string,
  prefs: ActivityPrefs,
  since = 0,
): Activity[] {
  const out: Activity[] = [];
  const levelOf = (listId: string): NotifyLevel => view.notifyLevels.get(listId) ?? 'default';
  /** All activity in this list */
  const all = (level: NotifyLevel) => level === 'all' || (level === 'default' && prefs.all);

  for (const { spaceId, id, before, after, seq } of received) {
    const where = seq ? { space: spaceId, seq } : {};
    if (after.type === 'item') {
      const task = view.tasks.get(id);
      if (!task || task.deletedAt || task.listId !== spaceId) continue;
      const level = levelOf(spaceId);
      if (level === 'off') continue;
      const f = after.fields;
      const was = before?.type === 'item' ? before : null;
      const events: Activity[] = [];
      // Assigned to me by someone else (newly, or again).
      const assignedAt = timeOf(after, 'assignee');
      if (
        f.assignee === me &&
        f.assignedBy &&
        f.assignedBy !== me &&
        !f.completedAt &&
        assignedAt > (was ? timeOf(was, 'assignee') : '') &&
        (level !== 'default' || prefs.assigned)
      )
        events.push({
          key: `assigned:${id}:${assignedAt}`,
          kind: 'assigned',
          listId: spaceId,
          itemId: id,
          by: f.assignedBy,
          at: wallOf(assignedAt),
          ...where,
        });
      // Done by someone else: a task I follow (made by me, assigned to or by me, commented on,
      // or followed on purpose: an agent finishing a task I wrote), or any with All activity. Newly
      // done here, or new and done already: a repeating task's record of an occurrence (not a
      // moved copy, which keeps its former IDs).
      const justDone = was ? !was.fields.completedAt : !f.formerIds?.length;
      // Older tasks don't say who completed them: the assignee, most likely.
      const doneBy = f.completedBy ?? (f.assignee && f.assignee !== me ? f.assignee : null);
      if (f.completedAt && justDone && doneBy !== me) {
        const mine = follows(view, task, me);
        if ((mine && (level !== 'default' || prefs.completed)) || all(level))
          events.push({
            key: `completed:${id}:${f.completedAt}`,
            kind: 'completed',
            ...(f.cancelled ? { cancelled: true } : {}),
            listId: spaceId,
            itemId: id,
            by: doneBy,
            at: Date.parse(f.completedAt),
            ...where,
          });
      }
      // New, by someone else, with All activity (unless it was assigned to me: said already; or
      // it's done already: a repeating task's record, said as done).
      if (
        !was &&
        !f.completedAt &&
        f.createdBy &&
        f.createdBy !== me &&
        all(level) &&
        !events.length
      )
        events.push({
          key: `added:${id}`,
          kind: 'added',
          listId: spaceId,
          itemId: id,
          by: f.createdBy,
          // Written once, when it was made.
          at: wallOf(timeOf(after, 'createdBy')),
          ...where,
        });
      out.push(...events);
      continue;
    }
    if (after.type === 'comment') {
      const f = after.fields;
      if (before || f.deletedAt || f.author === me) continue;
      const task = view.tasks.get(f.item);
      if (!task || task.deletedAt) continue;
      const level = levelOf(task.listId);
      const wanted =
        level === 'all' ||
        (level === 'mine' && task.assignee === me) ||
        (level === 'default' &&
          (prefs.all ||
            (follows(view, task, me) && (prefs.comments || view.follows.get(task.id) === true))));
      if (!wanted || view.follows.get(task.id) === false) continue;
      out.push({
        key: `comment:${id}`,
        kind: 'comment',
        listId: task.listId,
        itemId: task.id,
        commentId: id,
        by: f.author,
        at: Date.parse(f.createdAt),
        ...where,
      });
    }
  }
  return out.filter((e) => e.at >= since);
}

/**
 * The events since `since` (ms) in the records as they are now, newest first: for a device that
 * asks after the fact (the CLI's `ensydo activity`) rather than as syncs bring them in. Each record
 * counts as just arrived, and a done task as just done.
 */
export function recentActivity(
  records: Iterable<LocalRecord>,
  view: View,
  me: string,
  prefs: ActivityPrefs,
  since: number,
): Activity[] {
  const arrived: Received[] = [];
  const done: Received[] = [];
  for (const { id, spaceId, payload: p, seq } of records) {
    if (p?.type !== 'item' && p?.type !== 'comment') continue;
    arrived.push({ spaceId, id, before: null, after: p, seq });
    if (p.type === 'item' && p.fields.completedAt) {
      const open = { ...p, fields: { ...p.fields, completedAt: null } } as Payload;
      done.push({ spaceId, id, before: open, after: p, seq });
    }
  }
  const events = [
    ...activityFrom(arrived, view, me, prefs, since),
    ...activityFrom(done, view, me, prefs, since).filter((e) => e.kind === 'completed'),
  ];
  // A done task can count in both.
  return [...new Map(events.map((e) => [e.key, e])).values()].sort((a, b) => b.at - a.at);
}

/**
 * Whether the user has seen an event on some device (docs/decisions.md): its record
 * is at or before the seen mark of its space. Events without a sync position (never synced)
 * aren't covered.
 */
export function isSeen(e: Pick<Activity, 'space' | 'seq'>, seen: ReadonlyMap<string, number>) {
  return !!e.space && !!e.seq && e.seq <= (seen.get(e.space) ?? 0);
}
