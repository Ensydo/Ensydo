/** The disk closed the database, and it hasn't opened again since (`diskFull`). */
let full = false;

/** The browser closed the database under the app (true), or it opened again (false). */
export function diskFull(is: boolean) {
  full = is;
}

/**
 * Whether a failed write failed because the device (or the browser's share of it) is full:
 * a `QuotaExceededError`, as IndexedDB throws it or as Dexie wraps it (`inner`, `cause`). Chrome
 * throws that only for its own quota: on a disk without room a write fails with an `UnknownError`
 * that names it ("… FILE_ERROR_NO_SPACE …"), or not at all: Chrome closes the database, which then
 * doesn't open ("Internal error opening backing store …"), and what was being written is given up
 * (`endWhenClosed`).
 */
export function storageFull(err: unknown): boolean {
  const seen = new Set<unknown>();
  let e: unknown = err;
  while (e && typeof e === 'object' && !seen.has(e)) {
    seen.add(e);
    const { name, message, inner, cause } = e as Record<string, unknown>;
    if (name === 'QuotaExceededError') return true;
    if (name === 'UnknownError') {
      const text = String(message);
      if (/_NO_SPACE|full disk/i.test(text) || (full && /opening backing store/.test(text)))
        return true;
    }
    // A file (anything over 64 KB goes to one of its own): Chrome says only that it couldn't.
    if (name === 'DataError' && /write blobs \(IOError\)/.test(String(message))) return true;
    if (full && name === 'AbortError') return true;
    e = inner ?? cause;
  }
  return false;
}

/** How long a transaction may take to end by itself once its database was closed under it */
export const CLOSED_MS = 1000;
/** The transactions running on each open database */
const running = new WeakMap<IDBDatabase, Set<IDBTransaction>>();

/**
 * Ends `tx` when the browser closes its database (a full disk): in Chrome some of those running
 * then get no event any more, neither `complete` nor `abort`. The sync waited for one until the
 * page loaded again, and an edit would hold up every one after it.
 */
export function endWhenClosed(tx: IDBTransaction) {
  const db = tx.db;
  let all = running.get(db);
  if (!all) {
    const txs = (all = new Set<IDBTransaction>());
    running.set(db, txs);
    db.addEventListener('close', () => {
      diskFull(true);
      setTimeout(() => {
        for (const t of [...txs]) {
          try {
            t.abort(); // Its open requests fail.
          } catch {
            // Committing already.
          }
          if (txs.has(t)) t.dispatchEvent(new Event('abort'));
        }
      }, CLOSED_MS);
    });
  }
  all.add(tx);
  const ended = () => all.delete(tx);
  tx.addEventListener('complete', ended);
  tx.addEventListener('abort', ended);
}
