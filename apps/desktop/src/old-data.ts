import { lstatSync, realpathSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

/**
 * The data folder's name before the rename to Ensydo (origin.ts DATA_DIR is `com.ensydo.app` now).
 * Nothing reads it any more, but it can still hold a copy of the user's database (with the records
 * in plain text if the last build that used it predates encryption at rest) and its copies before
 * updates.
 */
export const OLD_DATA_DIR = 'me.schorn.todo';

/** The real path of `p`, or `p` resolved where it doesn't exist (yet). */
function real(p: string) {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

/** Whether `inner` is `outer` or inside it. */
function within(inner: string, outer: string) {
  const r = relative(outer, inner);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
}

/**
 * At start, before any window: deletes `<appData>/me.schorn.todo`, the data folder from before
 * the rename. Only a real directory of exactly that name: a symlink is left alone (never followed
 * out of appData), and nothing is deleted when the running app's own data folder is that folder or
 * inside it. Never throws; a failure is only logged. True when it deleted the folder.
 */
export function dropOldDataFolder(
  appData: string,
  userData: string,
  log: (message: string, err?: unknown) => void = console.warn,
): boolean {
  try {
    const old = join(appData, OLD_DATA_DIR);
    let stat;
    try {
      stat = lstatSync(old);
    } catch {
      return false;
    }
    if (stat.isSymbolicLink()) {
      log(`${old} is a symlink: left alone`);
      return false;
    }
    if (!stat.isDirectory()) return false;
    if (within(resolve(userData), resolve(old)) || within(real(userData), real(old))) {
      log(`${old} is the app's own data folder: left alone`);
      return false;
    }
    // Recursive rm deletes links inside the folder, never what they point to.
    rmSync(old, { recursive: true, force: true });
    log(`deleted the data folder from before the rename, ${old}`);
    return true;
  } catch (err) {
    log('deleting the data folder from before the rename failed', err);
    return false;
  }
}
