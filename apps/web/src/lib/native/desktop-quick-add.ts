import { fetchTransport, randomUuid, SyncEngine, type Me } from '@ensydo/kernel';
import { dbName, DexieStorage, EnsydoDb } from '../storage';
import { desktop } from './desktop';
import { apiFetch } from './platform';
import { add } from './queue';
// Wraps the database's local key with the OS keyring (local-key.ts)
import './vault';

const ME_KEY = 'ensydo:me';

/** Who the app is signed in as (or local mode), as the main window left it; null before that. */
export const quickAddUser = (): string | null => knownMe()?.id ?? null;

function knownMe() {
  try {
    return JSON.parse(localStorage.getItem(ME_KEY) ?? 'null') as (Me & { local?: boolean }) | null;
  } catch {
    return null;
  }
}

/**
 * The desktop app's quick-add window (/quick-add) saves a task to the Inbox: straight into the
 * local database it shares with the main window (the same origin), through the same parser as
 * Android's quick add (queue.ts `add`). Locked or offline alike, like the Android background page:
 * it goes up with the main window's next sync, which it's told about. Fails, so the window keeps
 * the text, while the Inbox may still be on its way (a first sync that isn't through).
 */
export async function saveQuickAdd(title: string, at = Date.now()): Promise<'saved' | 'no user'> {
  const me = knownMe();
  if (!me?.id) return 'no user';
  const userId = me.id;
  const db = new EnsydoDb(dbName(userId));
  // The main window logs out meanwhile: this fails, and the window keeps the text. Dexie's own
  // default would open the database again, and so make a new one with the task in it.
  db.on('versionchange', () => {
    db.close({ disableAutoOpen: true });
    return false;
  });
  const storage = new DexieStorage(db);
  try {
    const engine = await SyncEngine.create({
      storage,
      // Never syncs here: the main window does.
      transport: fetchTransport('/api', apiFetch),
      userId,
    });
    const id = randomUuid();
    // The lists' records only: every record was opened here per save (boJce3yp).
    const entry = { qid: id, id, at, type: 'add', title } as const;
    if ((await add(engine, !!me.local, entry, await storage.listRecords())) === 'wait')
      throw new Error('the first sync is not through');
    // Its history entry is written after the edit: closing first would lose it.
    await engine.historyWritten();
  } finally {
    storage.db.close();
  }
  await desktop?.quickAdded();
  return 'saved';
}
