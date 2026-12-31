/**
 * Between the extension's background page and a sign-out in its app tab: both hold this Web Lock,
 * so a run is over before the local database goes, and the next one starts once the sign-out is
 * through and finds nobody logged in. A run that went on opened the deleted database again, with
 * records sealed with the key that went with it, and the next login couldn't read them.
 */

const LOCK = 'ensydo:background';
const CHANNEL = 'ensydo:background-stop';
/** A run is asked to stop again this often: one that waited for another starts only then */
const ASK_MS = 100;
/**
 * A run that hasn't stopped by then loses the lock. (So does another tab's sign-out that takes
 * longer: a run starting then still closes when the database is deleted, native/background.ts.)
 */
const WAIT_MS = 5_000;

export interface Stops {
  /** A sign-out waits: finish what's being stored and end */
  asked: AbortSignal;
  /** The lock is taken away: nothing may be written any more */
  taken: AbortSignal;
}

/** Runs `run` as the background page's only run, once no other and no sign-out is going. */
export async function asBackground<T>(run: (stops: Stops) => Promise<T>): Promise<T> {
  const asked = new AbortController();
  const taken = new AbortController();
  let running = false;
  const channel = new BroadcastChannel(CHANNEL);
  // Still waiting for the lock, it goes on: it reads who is logged in once it's its turn.
  channel.onmessage = () => running && asked.abort();
  try {
    return await navigator.locks.request(LOCK, () => {
      running = true;
      return run({ asked: asked.signal, taken: taken.signal });
    });
  } catch (err) {
    // Rejects at once when the lock is stolen, with `run` still going.
    taken.abort();
    throw err;
  } finally {
    channel.close();
  }
}

/**
 * Asks a background run to stop, waits until it has (at most `waitMs`), and keeps others from
 * starting until the returned function is called (or the page goes).
 */
export function stopBackground(waitMs = WAIT_MS): Promise<() => void> {
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel(CHANNEL);
    const late = new AbortController();
    const asking = setInterval(() => channel.postMessage('stop'), ASK_MS);
    const waiting = setTimeout(() => late.abort(), waitMs);
    const over = () => {
      clearInterval(asking);
      clearTimeout(waiting);
      channel.close();
    };
    const hold = () =>
      new Promise<void>((release) => {
        over();
        resolve(release);
      });
    navigator.locks
      .request(LOCK, { signal: late.signal }, hold)
      .catch((err: unknown) => {
        if (!late.signal.aborted) throw err;
        return navigator.locks.request(LOCK, { steal: true }, hold);
      })
      .catch((err: unknown) => {
        over();
        reject(err as Error);
      });
    channel.postMessage('stop');
  });
}
