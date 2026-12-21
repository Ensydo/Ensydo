import {
  fetchTransport,
  HttpError,
  META_EVENT_REMINDERS,
  readEventReminders,
  project,
  settingsRecordId,
  SyncEngine,
  type Me,
  type Received,
} from '@ensydo/kernel';
import { UnauthorizedError } from '@ensydo/client';
import {
  awaySummary,
  AWAY_KEY,
  backgroundNotices,
  notePosted,
  retractPosted,
  type Told,
} from '../activity';
import { getMembers } from '../api';
import { readMembers } from '../app/sharing.svelte';
import { unlockFromSession } from '../device';
import { uploadReminders } from '../reminders';
import { reportDev, reportError } from '../report';
import { keyring } from '../local-key';
import { useLocalSealer } from '../sealed-local';
import { dbName, DexieStorage, EnsydoDb } from '../storage';
import { BridgeGone, native } from './bridge';
import { apiFetch, isExtension, isNative, token } from './platform';
import { nudgeText } from '../nudge-text';
import { applyQueue } from './queue';
import { notifyNow, remindersOff } from './reminders';
import { buildSnapshot, finished } from './snapshot';
import { loadToken } from './vault';
import { syncWake } from './wake';

const ME_KEY = 'ensydo:me';
const SYNC_TIMEOUT_MS = 30_000;

/**
 * One run of the Android app's background page (/background, started by BackgroundRunner.kt
 * every 15 minutes and after an action outside the app): applies the queue, syncs if the server
 * is reachable, writes the snapshot, retracts reminders of tasks done elsewhere. The same local
 * database and session-bound unlock as the app (docs/architecture.md).
 */
export async function runBackground(): Promise<string> {
  const cached = localStorage.getItem(ME_KEY);
  const me = cached ? (JSON.parse(cached) as Me & { local?: boolean }) : null;
  // Local mode has no token (and no server): the queue and the snapshot all the same.
  if (!me?.local) await loadToken();
  if (!me || (!token() && !me.local)) return 'logged out';
  const storage = new DexieStorage(new EnsydoDb(dbName(me.id)));
  /** What others changed, from this run's sync: news to tell (assigned, comments, done) */
  const received: Received[] = [];
  try {
    // Members' names in localStorage are sealed with the database's key (sealed-local.ts).
    useLocalSealer(await keyring(storage.db).get());
    const engine = await SyncEngine.create({
      storage,
      onReceived: (records) => received.push(...records),
      transport: fetchTransport('/api', (input, init) =>
        apiFetch(input, { ...init, signal: AbortSignal.timeout(SYNC_TIMEOUT_MS) }),
      ),
      userId: me.id,
    });
    const applied = await applyQueue(engine);
    // Shown at once, before the network: the widget and the reminders don't wait for a sync.
    if (applied) await snapshot(engine, storage);

    let synced = me.local ? 'local' : 'offline';
    if (!me.local)
      try {
        const mk = await unlockFromSession(storage, me.id);
        if (!mk) synced = 'not bound';
        else {
          engine.unlock(mk);
          // Not while the app syncs (it just came to the front): it does the same.
          synced = await navigator.locks.request(
            'ensydo:sync',
            { ifAvailable: true },
            async (lock) => {
              if (!lock) return 'app syncing';
              await engine.sync();
              native.signedOut(false);
              await uploadReminders(engine, await storage.all());
              // Instant sync: a new endpoint or token reaches the server from here too.
              await syncWake().catch((err: unknown) => reportError('wake subscription', err));
              return 'synced';
            },
          );
        }
      } catch (err) {
        // The session expired or was revoked: reminders of what's here go on, nothing new comes.
        // (The unlock asks first: its refusal is an UnauthorizedError.)
        if ((err instanceof HttpError && err.status === 401) || err instanceof UnauthorizedError)
          native.signedOut(true);
        // Offline or the server is away: the snapshot is what's local.
        synced = `not synced (${err instanceof Error ? `${err.name}: ${err.message}` : String(err)})`;
      }
    await snapshot(engine, storage);
    const told = await tell(engine, storage, me.id, received).catch((err: unknown) => {
      reportError('background activity', err);
      return 0;
    });
    // The applied edits' history is written after them: not lost to the close below.
    await engine.historyWritten();
    return `${synced}, ${applied} applied${told ? `, ${told} told` : ''}`;
  } finally {
    storage.db.close();
  }
}

/**
 * Notifications about what others did, as the app would show them while in the background, and
 * away with the ones seen on another device meanwhile (activity.ts).
 */
async function tell(engine: SyncEngine, storage: DexieStorage, me: string, received: Received[]) {
  if (!received.length) return 0;
  const records = await storage.all();
  const settings = (await engine.personalRecord(await settingsRecordId(engine)))?.payload;
  const { notices, late } = await backgroundNotices(
    received,
    records,
    me,
    settings?.type === 'settings' ? settings.fields : undefined,
    readMembers(),
    async (listId) => (await getMembers(listId)).members,
  );
  for (const n of notices) {
    const told = n.told ? notePosted(me, n.key, [n.told]) : [];
    await notifyNow(n.title, n.body, n.itemId, n.listId, told);
  }
  if (late.length) await notifyAway(me, notePosted(me, AWAY_KEY, late));
  const retracted = await retractSeen(me, project(records).seen);
  reportDev(
    'background tell',
    JSON.stringify({
      received: received.map((r) => `${r.after.type}:${r.id.slice(0, 8)}`),
      // What was told, by item: never the notices' titles and texts (task content).
      told: notices.map((n) => (n.itemId ? `item:${n.itemId.slice(0, 8)}` : 'list')),
      late: late.length,
      retracted,
    }),
  );
  return notices.length + late.length;
}

/** The catch-up summary on Android: quiet, one for everything a catch-up brought late. */
export async function notifyAway(me: string, told: Told[]) {
  const { title, body } = awaySummary(told);
  await notifyNow(title, body, null, undefined, told, { key: AWAY_KEY, quiet: true });
}

/**
 * Android: cancels the notices seen on another device, and counts the catch-up summary down.
 * Returns how many went.
 */
export async function retractSeen(me: string, seen: ReadonlyMap<string, number>) {
  const { cancel, away } = retractPosted(me, seen);
  await native.cancelActivity(cancel);
  if (away) await notifyAway(me, away);
  return cancel.length;
}

async function snapshot(engine: SyncEngine, storage: DexieStorage) {
  const records = await storage.all();
  await native.setSnapshot(
    buildSnapshot(records, {
      reminders: isNative && !remindersOff(),
      links: isExtension,
      spaces: await engine.spaces(),
      nudgeText,
      events: readEventReminders(await storage.getMeta(META_EVENT_REMINDERS)),
    }),
  );
  await native.retract(finished(records, await native.displayed()));
}

/** Runs once and tells native code it's finished, whatever happens. */
export function startBackground() {
  void runBackground()
    .catch((err: unknown) => {
      // Native code ended the run (timeout, worker stopped): nothing went wrong in here.
      if (err instanceof BridgeGone) return 'bridge gone';
      reportError('background run', err);
      return `failed: ${err instanceof Error ? err.message : String(err)}`;
    })
    .then((result) => {
      reportDev('background run', result);
      native.finish(result);
    });
}
