/// <reference lib="webworker" />
// Reminders arrive as Web Push with only an opaque token and the time (see docs/architecture.md).
// The device finds the task from the token, and its title in the decrypted local copy in
// IndexedDB, so the server never sees either.
import {
  completeItem,
  fetchTransport,
  findReminder,
  LockedError,
  META_EVENT_REMINDERS,
  markReminderSeen,
  readEventReminders,
  markSeen,
  reminderSeenRecordId,
  checkInOnce,
  resolveHabits,
  shortId,
  storedIdKey,
  storedSpaces,
  watchedLists,
  storedOldReminderKey,
  storedReminderKey,
  SyncEngine,
  updateItem,
  type ReminderPush,
  type ReminderPushData,
} from '@ensydo/kernel';
import { ready } from '@ensydo/kernel/ready';
import { localDate } from '#lib/dates.js';
import { unlockFromSession } from '#lib/device.js';
import {
  asksAgain,
  claimReminder,
  eventFor,
  eventNotification,
  isEvent,
  isNudge,
  joinRoutines,
  LATER_MINUTES,
  listName,
  reminderNotification,
  streakContext,
  SNOOZE_MINUTES,
  stillCurrent,
  type RoutineData,
} from '#lib/reminder-notification.js';
import { nudgeNotification } from '#lib/nudge-text.js';
import { uploadReminders } from '#lib/reminders.js';
import { dbName, DexieStorage, EnsydoDb } from '#lib/storage.js';

declare const self: ServiceWorkerGlobalScope;

function storageFor(userId: string) {
  return new DexieStorage(new EnsydoDb(dbName(userId)));
}

async function readRecord(msg: ReminderPush) {
  const storage = storageFor(msg.userId);
  try {
    return (await storage.get(msg.itemId))?.payload ?? null;
  } finally {
    storage.db.close();
  }
}

/**
 * The task a push is about: its token matched against the local tasks with the reminder key
 * this device kept. Not found (not synced here yet, or this device wasn't unlocked since it got
 * tokens): no task, a plain reminder.
 */
async function resolve(storage: DexieStorage, data: ReminderPushData): Promise<ReminderPush> {
  const msg = { type: 'reminder' as const, userId: data.userId, fireAt: data.fireAt };
  const [key, oldKey] = [await storedReminderKey(storage), await storedOldReminderKey(storage)];
  const events = readEventReminders(await storage.getMeta(META_EVENT_REMINDERS));
  const found =
    (key || oldKey) &&
    (await findReminder(await storage.all(), key, data.token, data.fireAt, oldKey, events));
  return { ...msg, spaceId: found ? found.spaceId : '', itemId: found ? found.itemId : '' };
}

/** How long a reminder waits for the sync before it, at most (ms) */
const CATCH_UP_MS = 10_000;

/** Syncs, and tells the server the times that are left; not reached, it's as this device knows. */
async function catchUp(storage: DexieStorage, userId: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const sync = async () => {
    const mk = await unlockFromSession(storage, userId);
    if (!mk) return;
    const engine = await SyncEngine.create({
      storage,
      transport: fetchTransport('/api', (url, init) => fetch(url, init)),
      userId,
    });
    engine.unlock(mk);
    await engine.sync();
    await uploadReminders(engine, await storage.all());
  };
  const late = new Promise<void>((done) => (timer = setTimeout(done, CATCH_UP_MS)));
  await Promise.race([
    sync().catch((err: Error) => console.warn('sync before a reminder failed:', err.message)),
    late,
  ]);
  clearTimeout(timer);
}

/** A reminder from Web Push, unless an open tab showed it already (tab-reminders.ts). */
export async function showReminder(data: ReminderPushData) {
  await ready; // the kernel's WASM (runtime-sw.ts)
  const storage = storageFor(data.userId);
  let shown: { title: string; options: NotificationOptions } | null;
  try {
    const msg = await resolve(storage, data);
    if (isEvent(msg)) {
      // An external calendar's event (Rv6Ratd8): its title and time from this device's copy
      const events = readEventReminders(await storage.getMeta(META_EVENT_REMINDERS));
      shown = eventNotification(msg, eventFor(events, msg));
      if (!(await claimReminder(storage, msg.itemId, msg.fireAt))) shown = null;
    } else if (isNudge(msg)) {
      // The daily overdue nudge: what's overdue now, unless nothing is or a tab showed it.
      shown = nudgeNotification(
        msg,
        await storage.all(),
        watchedLists(await storedSpaces(storage)),
      );
      if (shown && !(await claimReminder(storage, msg.itemId, msg.fireAt))) shown = null;
    } else if (!msg.itemId) {
      // Grouped by its token (the notification's tag), opens the app when tapped.
      shown = reminderNotification({ ...msg, itemId: data.token }, null)!;
      shown.options.data = msg;
    } else {
      let payload = (await storage.get(msg.itemId))?.payload;
      // A shared task may be done, deleted or shared no more by someone else, and none of this
      // user's devices was there to take its times back: it isn't asked for again unchecked.
      if (
        payload?.type === 'item' &&
        asksAgain(payload.fields, new Date(msg.fireAt)) &&
        (await storedSpaces(storage)).some((s) => s.id === msg.spaceId && s.members > 1)
      ) {
        await catchUp(storage, msg.userId);
        payload = (await storage.get(msg.itemId))?.payload;
        if (!payload) return;
      }
      const records = payload?.type === 'habit' ? await storage.all() : [];
      const habit =
        payload?.type === 'habit' ? resolveHabits(records, msg.userId).get(msg.itemId) : null;
      const list =
        payload?.type === 'item'
          ? await listName(storage, msg.spaceId, (await storage.get(msg.spaceId))?.payload)
          : null;
      shown = reminderNotification(
        msg,
        payload,
        habit,
        list,
        habit ? streakContext(records) : undefined,
      );
      // Seen on another device already (tapped or swiped away there, and synced here).
      // Only the personal space's (docs/decisions/).
      const idKey = await storedIdKey(storage);
      const r = idKey && (await storage.get(await reminderSeenRecordId(idKey, msg.itemId)));
      const seen = r?.spaceId === msg.userId ? r.payload : undefined;
      if (seen?.type === 'reminderSeen' && seen.fields.at >= Date.parse(msg.fireAt)) shown = null;
      if (shown && !(await claimReminder(storage, msg.itemId, msg.fireAt))) shown = null;
    }
  } finally {
    storage.db.close();
  }
  if (!shown) return;
  const joined = joinRoutines(shown, await self.registration.getNotifications().catch(() => []));
  for (const n of joined.close) n.close();
  await self.registration.showNotification(joined.shown.title, joined.shown.options);
}

/**
 * Edits the task like the app would (local write, then sync with the session-bound key), and
 * tells open windows to sync. Works even when no window is open.
 */
async function editTask(msg: { userId: string }, edit: (engine: SyncEngine) => Promise<unknown>) {
  const storage = storageFor(msg.userId);
  try {
    const engine = await SyncEngine.create({
      storage,
      transport: fetchTransport('/api', (url, init) => fetch(url, init)),
      userId: msg.userId,
    });
    let mk: Awaited<ReturnType<typeof unlockFromSession>> | undefined;
    try {
      await edit(engine);
    } catch (err) {
      // An app updated but not unlocked since: derived IDs (a check-in's, a seen mark's) need
      // its ID key (keys.ts), which the unlock brings.
      if (!(err instanceof LockedError)) throw err;
      mk = await unlockFromSession(storage, msg.userId);
      if (!mk) throw err;
      engine.unlock(mk);
      await edit(engine);
    }
    try {
      mk ??= await unlockFromSession(storage, msg.userId);
      if (mk) {
        engine.unlock(mk);
        await engine.sync();
        await uploadReminders(engine, await storage.all());
      }
    } catch (err) {
      // Offline: the change is saved locally and syncs when the app runs next.
      console.warn('sync after notification action failed:', (err as Error).message);
    }
  } finally {
    storage.db.close();
  }
  for (const client of await self.clients.matchAll({ type: 'window' })) {
    client.postMessage({ type: 'sync' });
  }
}

export async function openTask(msg: { itemId?: string }) {
  await ready; // the kernel's WASM (runtime-sw.ts)
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const win = windows[0];
  // The overdue nudge opens Today, where the overdue ones are on top; an event the calendar.
  const view = isNudge(msg) ? 'today' : isEvent(msg) ? 'calendar' : null;
  if (win) {
    await win.focus();
    if (view) win.postMessage({ type: 'focus', view });
    else if (msg.itemId) win.postMessage({ type: 'focus', taskId: msg.itemId });
  } else {
    await self.clients.openWindow(
      view ? `/${view}` : msg.itemId ? `/?task=${shortId(msg.itemId)}` : '/',
    );
  }
}

/** An activity notification's data (ActivityWatch.svelte) */
export interface ActivityData {
  type: 'activity';
  userId?: string;
  itemId?: string;
  told?: { s: string; q: number }[];
}

/**
 * A notification tapped or swiped away (docs/decisions/): what it told is seen,
 * on every device. Activity: up to its events' sync positions; a reminder: up to when it was due.
 */
export async function markNotificationSeen(msg: ReminderPush | ActivityData) {
  await ready; // the kernel's WASM (runtime-sw.ts)
  // The overdue nudge has no task to mark (it comes again tomorrow anyway), nor an event.
  if (!msg.userId || isNudge(msg) || isEvent(msg)) return;
  if (msg.type === 'reminder') {
    // Routines shown as one: each of them seen
    const members = (msg as RoutineData).members;
    if (members?.length) {
      await editTask(msg as ReminderPush, async (engine) => {
        for (const r of members) await markReminderSeen(engine, r.itemId, Date.parse(r.fireAt));
      });
      return;
    }
    // A plain reminder whose task this device didn't find
    if (!msg.itemId) return;
    await editTask(msg as ReminderPush, (engine) =>
      markReminderSeen(engine, msg.itemId, Date.parse(msg.fireAt)),
    );
    return;
  }
  const marks: Record<string, number> = {};
  for (const t of msg.told ?? []) if (t.q > (marks[t.s] ?? 0)) marks[t.s] = t.q;
  if (Object.keys(marks).length)
    await editTask({ userId: msg.userId }, (engine) => markSeen(engine, marks));
}

export async function onNotificationClick(action: string, msg: ReminderPush) {
  await ready; // the kernel's WASM (runtime-sw.ts)
  if (isNudge(msg)) await openTask(msg);
  else if (action === 'done' && (await readRecord(msg))?.type === 'habit') {
    // One more check-in today, like tapping it in the app.
    await editTask(msg, (engine) => checkInOnce(engine, msg.itemId, localDate()));
  } else if (action === 'done') {
    // A repeating task moves on to its next date, like ticking it off in the app (unless it did
    // already, on another device).
    await editTask(msg, async (engine) => {
      const p = (await engine.storage.get(msg.itemId))?.payload;
      if (p?.type === 'item' && !p.fields.completedAt && stillCurrent(p.fields, msg.fireAt))
        await completeItem(engine, msg.itemId);
    });
  } else if (action === 'snooze' || action === 'later') {
    const minutes = action === 'later' ? LATER_MINUTES : SNOOZE_MINUTES;
    const until = new Date(Date.now() + minutes * 60_000).toISOString();
    await editTask(msg, (engine) => updateItem(engine, msg.itemId, { snoozedUntil: until }));
  } else {
    await openTask(msg);
  }
}
