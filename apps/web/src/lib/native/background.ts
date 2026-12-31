import { fetchTransport, SyncEngine, type Me } from '@ensydo/kernel';
import { unlockFromSession } from '../device';
import { uploadReminders } from '../reminders';
import { reportDev, reportError } from '../report';
import { keyring } from '../local-key';
import { useLocalSealer } from '../sealed-local';
import { dbName, DexieStorage, EnsydoDb } from '../storage';
import { native } from './bridge';
import { apiFetch, token } from './platform';
import { asBackground, type Stops } from './background-lock';
import { applyQueue } from './queue';
import { buildSnapshot } from './snapshot';

const ME_KEY = 'ensydo:me';
const SYNC_TIMEOUT_MS = 30_000;

/**
 * One run of the extension's background page (/background, started by apps/extension/src/sw.ts now
 * and then and after an action in the popup): applies the queue, syncs if the server is reachable
 * and writes the snapshot. The same local database and session-bound unlock as the app
 * (docs/architecture.md). A sign-out in the app stops it (background-lock.ts).
 */
export const runBackground = (): Promise<string> => asBackground(run);

async function run({ asked, taken }: Stops): Promise<string> {
  const cached = localStorage.getItem(ME_KEY);
  const me = cached ? (JSON.parse(cached) as Me & { local?: boolean }) : null;
  // Local mode has no token (and no server): the queue and the snapshot all the same.
  if (!me || (!token() && !me.local)) return 'logged out';
  const db = new EnsydoDb(dbName(me.id));
  const storage = new DexieStorage(db);
  // For good: Dexie's own close opens a deleted database again at the next read, as a new one.
  const close = () => db.close({ disableAutoOpen: true });
  taken.addEventListener('abort', close);
  db.on('versionchange', () => {
    close();
    return false;
  });
  /** What's being stored: a stop waits for it */
  let storing: Promise<unknown> = Promise.resolve();
  const stopped = () => asked.aborted || taken.aborted || !db.isOpen();

  const snapshot = async (engine: SyncEngine) => {
    const next = buildSnapshot(await storage.all(), { spaces: await engine.spaces() });
    // Logged out meanwhile: the account's titles don't come back.
    if (stopped()) return;
    await (storing = native.setSnapshot(next));
  };

  const work = async (): Promise<string> => {
    // Members' names in localStorage are sealed with the database's key (sealed-local.ts).
    useLocalSealer(await keyring(db).get());
    const engine = await SyncEngine.create({
      storage,
      transport: fetchTransport('/api', (input, init) =>
        apiFetch(input, {
          ...init,
          signal: AbortSignal.any([AbortSignal.timeout(SYNC_TIMEOUT_MS), asked, taken]),
        }),
      ),
      userId: me.id,
    });
    if (stopped()) return 'stopped';
    const applying = applyQueue(engine, !!me.local);
    // The applied edits' history is written after them.
    storing = applying.then(() => engine.historyWritten());
    storing.catch(() => {}); // awaited by a stop only
    const applied = await applying;
    await storing;
    // Shown at once, before the network: the popup doesn't wait for a sync.
    if (applied) await snapshot(engine);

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
              await uploadReminders(engine, await storage.all());
              return 'synced';
            },
          );
        }
      } catch (err) {
        // Offline, signed out or the server is away: the snapshot is what's local.
        synced = `not synced (${err instanceof Error ? `${err.name}: ${err.message}` : String(err)})`;
      }
    if (stopped()) return 'stopped';
    await snapshot(engine);
    await engine.historyWritten();
    return `${synced}, ${applied} applied`;
  };

  try {
    const working = work();
    working.catch(() => {}); // awaited below, unless it's stopped first
    return await Promise.race([
      working,
      // Not held up by a request that's still going: what comes after it finds the database closed.
      aborted(asked).then(async () => {
        await storing.catch(() => {});
        return 'stopped';
      }),
    ]);
  } finally {
    close();
  }
}

const aborted = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });

/** Runs once and tells the extension it's finished, whatever happens. */
export function startBackground() {
  void runBackground()
    .catch((err: unknown) => {
      reportError('background run', err);
      return `failed: ${err instanceof Error ? err.message : String(err)}`;
    })
    .then((result) => {
      reportDev('background run', result);
      native.finish(result);
    });
}
