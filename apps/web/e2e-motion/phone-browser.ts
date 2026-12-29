/**
 * The browser on the Android emulator, started and closed with deadlines. Playwright's calls for it
 * (`_android.devices`, `launchBrowser`, `close`) have none: a browser that never opened its devtools
 * socket was waited for until the test's own 6 minutes were over, with nothing in the log saying
 * what was waited for (Et2q7WQj).
 */

/**
 * Switches for the browser on the emulator. Without this one it lays a bar of its own over the
 * page's top while it takes the phone for offline ("No internet connection", Chromium's
 * StatusIndicator), and the page is 21 px shorter until it goes: a machine whose network hiccuped
 * moved the card on the keyboard (AGvzrtMO).
 */
export const PHONE_ARGS = ['--force-online-connection-state-for-indicator'];

/** No answer before the deadline */
class Late extends Error {}

/** `work`, or an error naming `what` after `ms` */
export async function within<T>(what: string, ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Late(`${what}: no answer in ${ms / 1000} s`)), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The browser launched; once more with it stopped (`stop`) when that failed or hung: its start on a
 * busy emulator failed now and then (`launchBrowser: FAIL`, and fine on the next try; bX2Xckz4).
 */
export async function launchPhone<T>(
  launch: () => Promise<T>,
  stop: () => void,
  ms = 90_000,
): Promise<T> {
  const once = () => within('launchBrowser', ms, launch());
  return once().catch((e: unknown) => {
    console.log(`launchBrowser failed, once more: ${String(e)}`);
    stop();
    return once();
  });
}

/** Closed in turn; when one hangs, that's logged and the browser stopped: the checks are done by then */
export async function closePhone(
  closes: (() => Promise<unknown>)[],
  stop: () => void,
  ms = 30_000,
): Promise<void> {
  try {
    for (const close of closes) await within("closing the phone's browser", ms, close());
  } catch (e) {
    if (!(e instanceof Late)) throw e;
    console.log(`${String(e)}; stopping it`);
    stop();
  }
}
