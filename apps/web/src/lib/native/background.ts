import { fetchTransport, SyncEngine, type Me } from '@ensydo/kernel';
import { unlockFromSession } from '../device';
import { uploadReminders } from '../reminders';
import { reportDev, reportError } from '../report';
import { keyring } from '../local-key';
import { useLocalSealer } from '../sealed-local';
import { dbName, DexieStorage, EnsydoDb } from '../storage';
import { native } from './bridge';
import { apiFetch, token } from './platform';
import { applyQueue } from './queue';
import { buildSnapshot } from './snapshot';

const ME_KEY = 'ensydo:me';
const SYNC_TIMEOUT_MS = 30_000;

/**
 * One run of the extension's background page (/background, started by apps/extension/src/sw.ts now
 * and then and after an action in the popup): applies the queue, syncs if the server is reachable
 * and writes the snapshot. The same local database and session-bound unlock as the app
 * (docs/architecture.md).
 */
export async function runBackground(): Promise<string> {
  const cached = localStorage.getItem(ME_KEY);
  const me = cached ? (JSON.parse(cached) as Me & { local?: boolean }) : null;
  // Local mode has no token (and no server): the queue and the snapshot all the same.
  if (!me || (!token() && !me.local)) return 'logged out';
  const storage = new DexieStorage(new EnsydoDb(dbName(me.id)));
  try {
    // Members' names in localStorage are sealed with the database's key (sealed-local.ts).
    useLocalSealer(await keyring(storage.db).get());
    const engine = await SyncEngine.create({
      storage,
      transport: fetchTransport('/api', (input, init) =>
        apiFetch(input, { ...init, signal: AbortSignal.timeout(SYNC_TIMEOUT_MS) }),
      ),
      userId: me.id,
    });
    const applied = await applyQueue(engine, !!me.local);
    // Shown at once, before the network: the popup doesn't wait for a sync.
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
              await uploadReminders(engine, await storage.all());
              return 'synced';
            },
          );
        }
      } catch (err) {
        // Offline, signed out or the server is away: the snapshot is what's local.
        synced = `not synced (${err instanceof Error ? `${err.name}: ${err.message}` : String(err)})`;
      }
    await snapshot(engine, storage);
    // The applied edits' history is written after them: not lost to the close below.
    await engine.historyWritten();
    return `${synced}, ${applied} applied`;
  } finally {
    storage.db.close();
  }
}

async function snapshot(engine: SyncEngine, storage: DexieStorage) {
  await native.setSnapshot(buildSnapshot(await storage.all(), { spaces: await engine.spaces() }));
}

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
