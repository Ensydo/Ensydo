/**
 * Keeps a logout from deleting a change stored while it runs (9oIYPZqK). Every write to the user's
 * database goes through `writing`; a logout closes the gate (`closeWrites`) before it counts what
 * hasn't reached the server, and opens it only once the data is gone or the user stays logged in.
 * So a change is either stored before the count, or it waits: stored after a logout that was
 * called off, refused (the database is closed) after one that went through.
 *
 * A Web Lock, shared by the writes and exclusive for the logout: it holds for every tab, one that
 * sleeps too, covers a write until its transaction is done, and goes by itself when the tab that
 * holds it is closed or crashes. Where there are no locks, there's one tab (as in waiting-files.ts).
 */

/** How long a logout waits at most for writes under way: one that hangs mustn't hold it up */
export const CLOSE_MS = 5000;

const nameOf = (db: { name: string }) => `ensydo:writes:${db.name}`;
// (Without the DOM's types: the service worker's check sees this file too.)
const locks = () => (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;

/** Without locks, by database: the logout that closed it in this page, and the writes under way */
const closed = new Map<string, Promise<void>>();
const under = new Map<string, Set<Promise<unknown>>>();

/**
 * Runs `write` while no logout is closing the database, or once one is over. Not from inside
 * another `writing` or a transaction: a logout asked for in between would wait for the outer one
 * and the inner one for the logout.
 */
export async function writing<T>(db: { name: string }, write: () => PromiseLike<T>): Promise<T> {
  const l = locks();
  if (l) return (await l.request(nameOf(db), { mode: 'shared' }, () => write())) as T;
  while (closed.has(db.name)) await closed.get(db.name);
  const run = Promise.resolve(write());
  const here = under.get(db.name) ?? new Set();
  under.set(db.name, here.add(run));
  try {
    return await run;
  } finally {
    here.delete(run);
    if (!here.size) under.delete(db.name);
  }
}

/**
 * Closes the gate once the writes under way are done; returns what opens it again. Null when they
 * weren't done after `max` ms: it's open then.
 */
export async function closeWrites(
  db: { name: string },
  max = CLOSE_MS,
): Promise<(() => void) | null> {
  let open!: () => void;
  const until = new Promise<void>((r) => (open = r));
  const l = locks();
  if (l)
    return new Promise((done, failed) => {
      l.request(nameOf(db), { signal: AbortSignal.timeout(max) }, () => {
        done(open);
        return until;
      }).catch((err: unknown) =>
        (err as Error | null)?.name === 'TimeoutError' ? done(null) : failed(err as Error),
      );
    });
  closed.set(db.name, until);
  const reopen = () => {
    closed.delete(db.name);
    open();
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const done = await Promise.race([
    Promise.allSettled(under.get(db.name) ?? []).then(() => true),
    new Promise<boolean>((r) => (timer = setTimeout(() => r(false), max))),
  ]);
  clearTimeout(timer);
  if (done) return reopen;
  reopen();
  return null;
}

/** For the next start of this page: a change was refused as a logout deleted the database */
const REFUSED_KEY = 'ensydo:change-refused';
export function noteRefused() {
  // (Without storage for it, only the note is missing: what failed is still what its caller says.)
  try {
    sessionStorage.setItem(REFUSED_KEY, '1');
  } catch {
    /* as said */
  }
}
/** Whether one was, once */
export function takeRefused(): boolean {
  // (Called as the app starts: blocked storage has no note, and mustn't stop it.)
  try {
    const was = sessionStorage.getItem(REFUSED_KEY) !== null;
    if (was) sessionStorage.removeItem(REFUSED_KEY);
    return was;
  } catch {
    return false;
  }
}
