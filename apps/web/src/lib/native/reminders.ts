import type { EventReminder, LocalRecord, SpaceInfo } from '@ensydo/kernel';
import { seenPairs, type Told } from '../activity';
import { localDate } from '../dates';
import { weekStartsOn } from '../format.svelte';
import { getLocale } from '../i18n';
import { native } from './bridge';
import { isBackground, isExtension, isNative } from './platform';
import { buildSnapshot, finished } from './snapshot';

/**
 * Reminders in the Android app: shown by native code (Reminders.kt) from the snapshot, with
 * their titles, by exact alarms. They fire offline and without the app; Done and Snooze go
 * through the queue (queue.ts). See docs/architecture.md.
 */

const OFF_KEY = 'ensydo:reminders-off';

export type LocalState = 'on' | 'off' | 'blocked';

/** Turned off in Settings (the snapshot then carries no reminders). */
export const remindersOff = () => localStorage.getItem(OFF_KEY) === '1';

export async function localState(): Promise<LocalState> {
  const s = await native.plugin!.status();
  if (!s.notifications) return s.permission === 'denied' ? 'blocked' : 'off';
  return remindersOff() ? 'off' : 'on';
}

/** Asks for permission (once, on Android 13+). */
export async function enableLocal(): Promise<LocalState> {
  localStorage.removeItem(OFF_KEY);
  await native.plugin!.requestPermission();
  return localState();
}

export async function disableLocal(): Promise<LocalState> {
  localStorage.setItem(OFF_KEY, '1');
  return localState();
}

/**
 * Hands native code what it shows (reminders, the widget, quick add's lists); `spaces` (the last
 * sync's) tell the user's own lists from those shared with them, for the lists' areas.
 *
 * Once per change: an edit asks for it shortly after (snapshotSoon) and again after the sync it
 * starts, which stores the records it sent anew (same contents, new objects). The same contents,
 * settings and day as the last one written here, a little while ago: nothing to do (d9VL1pbI).
 */
export async function writeSnapshot(
  records: LocalRecord[],
  spaces: SpaceInfo[],
  now = Date.now(),
  /** This device's external calendar event reminders (Rv6Ratd8) */
  events: readonly EventReminder[] = [],
): Promise<void> {
  const reminders = isNative && !remindersOff();
  const key = JSON.stringify([
    events,
    reminders,
    isExtension,
    getLocale(),
    weekStartsOn(),
    localDate(new Date(now)),
    spaces,
  ]);
  if (last && last.key === key && now - last.at < FRESH_MS && sameRecords(last.records, records))
    return;
  last = null;
  const { nudgeText } = await import('../nudge-text');
  await native.setSnapshot(
    buildSnapshot(records, { reminders, links: isExtension, spaces, now, nudgeText, events }),
  );
  await native.retract(finished(records, await native.displayed()));
  last = { key, at: now, records: new Map(records.filter(read).map((r) => [r.id, r])) };
}

/** The last snapshot written from this page: its settings, when, and the records it was from */
let last: { key: string; at: number; records: Map<string, LocalRecord> } | null = null;
/** Written again after this long anyway (what's due moves on with the clock) */
const FRESH_MS = 5 * 60_000;

/** What buildSnapshot and finished read; not the history a sync stores anew (log records) */
const READ = new Set([
  'item',
  'list',
  'placement',
  'habit',
  'habitLog',
  'habitPrefs',
  'reminderSeen',
]);
const read = (r: LocalRecord) => READ.has(r.payload?.type ?? '');

/** The same records with the same contents (most the very same objects: the view keeps those) */
function sameRecords(before: Map<string, LocalRecord>, records: LocalRecord[]): boolean {
  let n = 0;
  for (const r of records) {
    if (!read(r)) {
      if (before.has(r.id)) return false;
      continue;
    }
    n++;
    const b = before.get(r.id);
    if (b === r) continue;
    if (!b || b.spaceId !== r.spaceId || JSON.stringify(b.payload) !== JSON.stringify(r.payload))
      return false;
  }
  return n === before.size;
}

/**
 * Shows a notification now (activity in a shared list while the app is in the background), one
 * per task: a burst of comments shows as its latest. A tap opens the task like a reminder's.
 */
export async function notifyNow(
  title: string,
  body: string,
  itemId: string | null,
  listId?: string,
  /** What it tells: swiping it away marks it seen (activity.ts) */
  told: Told[] = [],
  o: { key?: string; quiet?: boolean } = {},
) {
  // Android only (not the browser extension's background page).
  if (!isNative) return;
  // The background page has no plugin to ask; native code skips it without the permission.
  if (isBackground ? remindersOff() : (await localState()) !== 'on') return;
  // Tapping opens the task; one about a list (someone joined) just opens the app.
  await native.notifyActivity({
    key: o.key ?? itemId ?? `list:${listId}`,
    title,
    body,
    ...(itemId ? { itemId } : {}),
    ...(told.length ? { seen: seenPairs(told) } : {}),
    ...(o.quiet ? { quiet: true } : {}),
  });
}

const ASKED_KEY = 'ensydo:reminders-asked';

/** Reminders are on by default in the app: ask for permission once, on first start. */
export async function askOnce() {
  if (localStorage.getItem(ASKED_KEY)) return;
  localStorage.setItem(ASKED_KEY, '1');
  await enableLocal();
}
