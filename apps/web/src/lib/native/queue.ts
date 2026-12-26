import {
  changeItem,
  completeItem,
  createItem,
  defaultReminder,
  createList,
  markReminderSeen,
  markSeen,
  inboxIdOf,
  LockedError,
  orderAtEnd,
  orderBetween,
  RecordTooLargeError,
  checkInOnce,
  trashTree,
  UnsupportedSchemaError,
  updateItem,
  withDefaultReminder,
  type Due,
  type LocalRecord,
  type SyncEngine,
} from '@ensydo/kernel';
import { noteOwnMarks } from '../activity';
import { localDate } from '../dates';
import { parseMarks, parseQuickAdd, silentReading } from '../quickadd';
import { reportError } from '../report';
import { sharedTask, withLink } from '../share';
import { hotListFromStorage } from '../tasks';
import { native, type QueueEntry } from './bridge';

/** The queue's entries already applied (IDs), in case the ack didn't make it. */
const APPLIED = 'nativeApplied';
const KEEP_APPLIED = 200;
/** An action on a task this device doesn't have yet waits for a sync, but not forever. */
const WAIT_MS = 7 * 24 * 60 * 60 * 1000;
/** Failed tries per entry (qid), for errors that may go away (a closed database, a full disk). */
const TRIES = 'nativeTries';
const MAX_TRIES = 5;

/** Errors that come back on every try: the entry can't be applied, so it's dropped. */
const permanent = (err: unknown) =>
  err instanceof RecordTooLargeError ||
  err instanceof UnsupportedSchemaError ||
  (err instanceof Error && err.name === 'ValiError');

/**
 * Applies what the user did outside the app (bridge.ts's queue), in order, and acknowledges each
 * entry. Works locked (offline): the edits are saved locally and go up with the next sync.
 * One at a time across the app and the background page (a Web Lock), so nothing is applied twice.
 * Returns how many entries were applied. `lists`: the lists' records (`listRecords`), for adds.
 */
export async function applyQueue(
  engine: SyncEngine,
  lists: () => Promise<LocalRecord[]> = () => engine.storage.listRecords(),
): Promise<number> {
  if (!native.available) return 0;
  return navigator.locks.request('ensydo:native-queue', async () => {
    const entries = await native.queue();
    if (!entries.length) return 0;
    const applied = new Set<string>(JSON.parse((await engine.storage.getMeta(APPLIED)) ?? '[]'));
    const tries: Record<string, number> = JSON.parse((await engine.storage.getMeta(TRIES)) ?? '{}');
    let n = 0;
    for (const e of entries) {
      if (!applied.has(e.qid)) {
        let result: 'done' | 'wait';
        try {
          result = await apply(engine, e, lists);
        } catch (err) {
          // An app updated but not unlocked since: derived IDs need its ID key (keys.ts), which
          // comes with the next unlock. Not a try: kept, and the entries after it wait too.
          if (err instanceof LockedError) break;
          const tried = (tries[e.qid] ?? 0) + 1;
          if (!permanent(err) && tried < MAX_TRIES) {
            // Maybe gone next time (the database was closed in the background, the disk full):
            // kept, and the entries after it wait too, so they still apply in order.
            tries[e.qid] = tried;
            await engine.storage.setMeta(TRIES, JSON.stringify(tries));
            break;
          }
          // Bad data, or a bug: reported, and dropped rather than tried forever.
          reportError(`native queue ${e.type}`, err);
          result = 'done';
        }
        if (result === 'wait' && Date.now() - e.at < WAIT_MS) continue;
        applied.add(e.qid);
        await engine.storage.setMeta(APPLIED, JSON.stringify([...applied].slice(-KEEP_APPLIED)));
        if (e.qid in tries) {
          delete tries[e.qid];
          await engine.storage.setMeta(TRIES, JSON.stringify(tries));
        }
        n++;
      }
      await native.ack([e.qid]);
    }
    return n;
  });
}

async function apply(
  engine: SyncEngine,
  e: QueueEntry,
  lists: () => Promise<LocalRecord[]>,
): Promise<'done' | 'wait'> {
  if (e.type === 'add') {
    await add(engine, e, await lists());
    return 'done';
  }
  // Swiped away: seen, on every device (activity.ts, docs/decisions.md).
  // This device's own: the other notices here stay (noteOwnMarks).
  if (e.type === 'activitySeen') {
    const marks = marksOf(e.marks);
    noteOwnMarks(engine.personalSpace, marks);
    await markSeen(engine, marks);
    return 'done';
  }
  if (e.type === 'reminderSeen') {
    if (e.fireAt > 0) await markReminderSeen(engine, e.itemId, e.fireAt);
    return 'done';
  }
  const record = await engine.storage.get(e.itemId);
  const p = record?.payload;
  if (!p) return 'wait';
  if (e.type === 'edit' || e.type === 'trash') {
    if (p.type !== 'item' || p.fields.deletedAt) return 'done';
    if (e.type === 'trash') await trashTree(engine, e.itemId);
    else {
      const start = queuedStart(e);
      await changeItem(engine, e.itemId, { start: start ? dueOf(start) : null });
    }
    return 'done';
  }
  if (p.type === 'habit') {
    if (e.type !== 'done') return 'done';
    // One more check-in that day, like tapping it (and not past the day's goal).
    await checkInOnce(engine, e.itemId, e.occ || localDate(new Date(e.at)));
    return 'done';
  }
  if (p.type !== 'item') return 'done';
  if (e.type === 'done') {
    // A repeating task already past this occurrence (done on another device, or this entry
    // applied by a run whose ack didn't make it): not moved on once more.
    const due = p.fields.start?.date;
    if (p.fields.repeat && e.occ && due && due > e.occ) return 'done';
    // A repeating task moves on to its next date, like ticking it off in the app.
    // As of when it was tapped: an on-schedule repeat moves past what was due then.
    if (!p.fields.completedAt && !p.fields.deletedAt)
      await completeItem(engine, e.itemId, new Date(Math.min(e.at, Date.now())));
  } else {
    await updateItem(engine, e.itemId, { snoozedUntil: new Date(e.until).toISOString() });
    // Snoozed: this reminder was seen (and goes away on other devices), up to when it was due: by
    // this device's clock, one that runs ahead would hide a later one there (8O5Exzuz).
    await markReminderSeen(engine, e.itemId, e.fireAt || e.at);
  }
  return 'done';
}

/** `[space, seq]` pairs as marks, the furthest per space */
export function marksOf(pairs: [string, number][]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [space, seq] of pairs)
    if (typeof space === 'string' && typeof seq === 'number' && seq > (out[space] ?? 0))
      out[space] = seq;
  return out;
}

/** An entry's start date; older entries call it `due` (docs/decisions.md) */
const queuedStart = (e: { start?: string | null; due?: string | null }) =>
  e.start !== undefined ? e.start : (e.due ?? null);

function dueOf(s: string): Due {
  return { date: s.slice(0, 10), time: s.length > 10 ? s.slice(11, 16) : null };
}

/**
 * The Inbox's ID from the lists' records (or all records); created if this device has none (as
 * Launch.inboxId does).
 */
export async function ensureInbox(engine: SyncEngine, records: LocalRecord[]): Promise<string> {
  return (
    inboxIdOf(records) ??
    (await createList(engine, { name: 'Inbox', order: orderBetween(null, null), inbox: true }))
  );
}

/**
 * A task from quick add, as the app's add bar makes one: "~list", "#tag", "!high", dates. Also
 * the desktop app's quick-add window's (desktop-quick-add.ts), which writes without the queue.
 * `records`: the lists' records (`StorageAdapter.listRecords`); other records are passed over.
 * Reads no list's done tasks, comments or history (boJce3yp): only its open tasks, for the end.
 */
export async function add(
  engine: SyncEngine,
  e: Extract<QueueEntry, { type: 'add' }>,
  records: LocalRecord[],
) {
  // The lists a task can go into: never an area (it holds lists, no tasks), so "~Home" is the
  // list Home where an area has that name too.
  const lists = records.flatMap((r) =>
    r.payload?.type === 'list' &&
    r.id === r.spaceId &&
    !r.payload.fields.deletedAt &&
    r.payload.fields.kind !== 'area'
      ? [{ id: r.id, name: r.payload.fields.name }]
      : [],
  );
  const shared = e.shared ? sharedTask({ ...e.shared, url: '' }) : null;
  const title = e.title.trim() || shared?.title || '';
  // A page's title as it is: "#1" or "tomorrow" in a headline aren't a tag or a date.
  const q = e.literal
    ? {
        text: title,
        listId: null,
        when: null,
        repeat: null,
        evening: false,
        tags: [],
        priority: 0,
        deadline: null,
      }
    : parseQuickAdd(title, new Date(e.at), silentReading(), lists);
  const known = (id: string | null | undefined) =>
    id && lists.some((l) => l.id === id) ? id : null;
  const listId = known(e.list) ?? known(q.listId) ?? (await ensureInbox(engine, records));
  const inList = await hotListFromStorage(engine.storage, listId);
  const queued = queuedStart(e);
  const fallback =
    !e.literal && e.orStart && /^\d{4}-\d{2}-\d{2}$/.test(e.orStart) ? e.orStart : null;
  // A deadline named in the title: no page date as well.
  const start = queued
    ? dueOf(queued)
    : (q.when ?? (fallback && !q.deadline ? dueOf(fallback) : null));
  // Added once only, also if the queue's ack got lost after a crash mid-way
  if (e.id && (await engine.storage.get(e.id))) return;
  const values = {
    // A date picked in the dialog wins, and the date words stay then, as in the app.
    ...withLink(
      (queued && !e.literal ? parseMarks(title, lists).rest.replace(/\s+/g, ' ').trim() : q.text) ||
        title,
      e.link ?? '',
      e.body?.trim() || shared?.body || '',
    ),
    order: inList ? orderAtEnd(inList) : orderBetween(null, null),
    start,
    repeat: q.repeat,
    deadline: q.deadline,
    ...(q.evening && start ? { evening: true } : {}),
    tags: q.tags,
    priority: e.priority ?? q.priority,
  };
  await createItem(
    engine,
    listId,
    withDefaultReminder(null, values, await defaultReminder(engine)),
    e.id,
  );
}
