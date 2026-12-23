/**
 * How late a timer may fire and still count as on time, in ms: later, the main thread was busy
 * when it should have.
 */
const LATE = 50;
/** How long input that waited for the main thread gets to arrive, in ms */
const GRACE = 120;
/** How often it's given that, while the main thread stays busy */
const TRIES = 3;

/**
 * Runs `fn` for a timer that was due at `due` (performance.now()): at once if it fired on time,
 * else a little later, if nothing cancels it until then. The main thread was busy, so a finger
 * lifted long ago may not have been heard of yet: Android sends a touch's end only once its start
 * has been handled, so after a long frame the timer came first and a quick tap on a row was a hold
 * (it opened nothing), one on + opened the menu (IkdPATd9, 9qxqPXkC). Returns a cancel.
 */
export function unlessLate(due: number, fn: () => void, tries = TRIES): () => void {
  if (!tries || performance.now() - due <= LATE) {
    fn();
    return () => {};
  }
  const again = performance.now() + GRACE;
  let cancel = () => clearTimeout(timer);
  const timer = setTimeout(() => (cancel = unlessLate(again, fn, tries - 1)), GRACE);
  return () => cancel();
}

/** Runs `fn` once a finger has been held for `ms` (see `unlessLate`). Returns a cancel. */
export function holdTimer(fn: () => void, ms: number): () => void {
  const due = performance.now() + ms;
  let cancel = () => clearTimeout(timer);
  const timer = setTimeout(() => (cancel = unlessLate(due, fn)), ms);
  return () => cancel();
}
