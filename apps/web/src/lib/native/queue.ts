import {
  addedAs,
  changeItem,
  completeItem,
  createItem,
  defaultReminder,
  createList,
  LockedError,
  orderAtEnd,
  orderBetween,
  RecordTooLargeError,
  checkInOnce,
  trashTree,
  UnsupportedSchemaError,
  withDefaultReminder,
  type Due,
  type LocalRecord,
  type SyncEngine,
} from '@ensydo/kernel';
import { addedBefore } from '../added-before';
import { localDate } from '../dates';
import { parseMarks, parseQuickAdd, silentReading } from '../quickadd';
import { reportError } from '../report';
import { withLink } from '../share';
import { hotListFromStorage, inboxFor } from '../tasks';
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
 * Returns how many entries were applied. `local`: there is no account; `lists`: the lists' records
 * (`listRecords`), for adds.
 */
export async function applyQueue(
  engine: SyncEngine,
  local: boolean,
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
          result = await apply(engine, local, e, lists);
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
        // (What was typed is never dropped.)
        if (result === 'wait' && (e.type === 'add' || Date.now() - e.at < WAIT_MS)) continue;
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
  local: boolean,
  e: QueueEntry,
  lists: () => Promise<LocalRecord[]>,
): Promise<'done' | 'wait'> {
  if (e.type === 'add') {
    return add(engine, local, e, await lists());
  }
  // Moved to another list since: what's written to its old ID goes to where it is.
  const here = await addedAs(engine, e.itemId);
  const p = here === undefined ? undefined : (await engine.storage.get(here))?.payload;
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
    // One more check-in that day, like tapping it (and not past the day's goal).
    await checkInOnce(engine, e.itemId, e.occ || localDate(new Date(e.at)));
    return 'done';
  }
  if (p.type !== 'item') return 'done';
  // A repeating task already past this occurrence (done on another device, or this entry
  // applied by a run whose ack didn't make it): not moved on once more.
  const due = p.fields.start?.date;
  if (p.fields.repeat && e.occ && due && due > e.occ) return 'done';
  // A repeating task moves on to its next date, like ticking it off in the app.
  // As of when it was tapped: an on-schedule repeat moves past what was due then.
  if (!p.fields.completedAt && !p.fields.deletedAt)
    await completeItem(engine, e.itemId, new Date(Math.min(e.at, Date.now())));
  return 'done';
}

/** An entry's start date; older entries call it `due` (docs/decisions.md) */
const queuedStart = (e: { start?: string | null; due?: string | null }) =>
  e.start !== undefined ? e.start : (e.due ?? null);

function dueOf(s: string): Due {
  return { date: s.slice(0, 10), time: s.length > 10 ? s.slice(11, 16) : null };
}

/**
 * The Inbox's ID from the lists' records (or all records); created if there is none (as
 * Launch.inboxId does). Null while it may still be on its way (`inboxFor`).
 */
async function ensureInbox(
  engine: SyncEngine,
  local: boolean,
  records: LocalRecord[],
): Promise<string | null> {
  const inbox = await inboxFor(engine, local, records);
  if (inbox.id || inbox.wait) return inbox.id;
  return createList(engine, { name: 'Inbox', order: orderBetween(null, null), inbox: true });
}

/**
 * A task from quick add, as the app's add bar makes one: "~list", "#tag", "!high", dates. Also
 * the desktop app's quick-add window's (desktop-quick-add.ts), which writes without the queue.
 * `records`: the lists' records (`StorageAdapter.listRecords`); other records are passed over.
 * Reads no list's done tasks, comments or history (boJce3yp): only its open tasks, for the end.
 * 'wait': it's for the Inbox, which may still be on its way; nothing was written.
 */
export async function add(
  engine: SyncEngine,
  local: boolean,
  e: Extract<QueueEntry, { type: 'add' }>,
  records: LocalRecord[],
): Promise<'done' | 'wait'> {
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
  const title = e.title.trim();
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
  const listId = known(e.list) ?? known(q.listId) ?? (await ensureInbox(engine, local, records));
  if (!listId) return 'wait';
  const inList = await hotListFromStorage(engine.storage, listId);
  const queued = queuedStart(e);
  const start = queued ? dueOf(queued) : q.when;
  // Added once only, also if the queue's ack got lost after a crash mid-way
  if (e.id && (await addedBefore(engine, e.id))) return 'done';
  const values = {
    // A date picked in the dialog wins, and the date words stay then, as in the app.
    ...withLink(
      (queued && !e.literal ? parseMarks(title, lists).rest.replace(/\s+/g, ' ').trim() : q.text) ||
        title,
      e.link ?? '',
      e.body?.trim() ?? '',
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
  return 'done';
}
