import { weekStartsOn } from './format.svelte';
import {
  eventSchedule,
  META_EVENT_REMINDERS,
  META_REMINDERS_UPLOADED,
  readEventReminders,
  rememberReminderKey,
  reminderSchedule,
  watchedLists,
  type LocalRecord,
  type SyncEngine,
} from '@ensydo/kernel';
import * as api from './api';
import { sameReminderTimes } from './reminder-records';

/** Cleared by the engine's restart: a restored server has the dump's schedule (gP07sTwa). */
const META = META_REMINDERS_UPLOADED;
/** The records (and this device's event reminders) the reminders were last uploaded from */
let uploaded: LocalRecord[] | null = null;
let uploadedEvents: string | undefined;
let uploadedWatched = '';
let uploadedAt = 0;
const RECHECK_MS = 10 * 60 * 1000;

/** Short, non-cryptographic fingerprint (FNV-1a), to skip uploads when nothing changed. */
function fingerprint(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return `${s.length}:${(h >>> 0).toString(16)}`;
}

/**
 * Tells the server when this user's reminders fire (it sends them as Web Push). Call only after
 * a successful sync, with the engine unlocked, so a device with stale data doesn't overwrite a
 * newer schedule. The server learns times and opaque tokens, never which task.
 */
export async function uploadReminders(
  engine: SyncEngine,
  records: LocalRecord[],
  /**
   * Send this device's external calendar event reminders too (Rv6Ratd8): only the open app, which
   * works them out anew from the calendars it reads; a background run's copy may be days old.
   * Left out, or none worked out here yet, the server keeps what was sent before.
   */
  withEvents = false,
): Promise<void> {
  const storage = engine.storage;
  // Empty: this device doesn't load every notifying calendar (a browser), so it sends none.
  const events = withEvents
    ? (await storage.getMeta(META_EVENT_REMINDERS)) || undefined
    : undefined;
  // Lists this user may only look at remind of nothing, nudge included (6p0xZrPZ, TZUZD20X)
  const watched = watchedLists(await engine.spaces());
  const watchedNow = [...watched].sort().join();
  // Nothing that moves a reminder changed since the last upload, and it's recent: what's upcoming
  // moves on with time.
  if (
    uploaded &&
    events === uploadedEvents &&
    watchedNow === uploadedWatched &&
    Date.now() - uploadedAt < RECHECK_MS &&
    sameReminderTimes(uploaded, records) &&
    // (Cleared: the server was restored and has the dump's schedule.)
    (await storage.getMeta(META))
  )
    return;
  const key = await engine.reminderKey();
  await rememberReminderKey(storage, key, await engine.oldReminderKey());
  const reminders = await reminderSchedule(
    records,
    key,
    undefined,
    undefined,
    weekStartsOn(),
    watched,
  );
  const eventTimes =
    events === undefined ? undefined : await eventSchedule(readEventReminders(events), key);
  const fp = fingerprint(JSON.stringify([reminders, eventTimes ?? null]));
  if ((await storage.getMeta(META)) !== fp) {
    await api.putReminders(reminders, eventTimes);
    await storage.setMeta(META, fp);
  }
  uploaded = records;
  uploadedEvents = events;
  uploadedWatched = watchedNow;
  uploadedAt = Date.now();
}
