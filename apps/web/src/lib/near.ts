/**
 * Elements with `content-visibility: auto` (task rows, board columns; layout.css) get `data-near`
 * while the browser renders what's in them, i.e. while they're on or near the screen. Animations
 * that only make sense in sight (rows fading back) run only there: hundreds of rows animating
 * out of sight cost a phone a restyle of each on every frame.
 *
 * Taken away only once skipped for two frames: an element whose `content-visibility` goes back to
 * `auto` (lib/motion/measure.svelte.ts `drawn`, after a card closed into its row) is called skipped for a
 * frame and then not, though it's in sight. Its `data-near` dropped for that frame lit the row out
 * of the others' dimming, 0.45 → 1, and it faded back over 380 ms (motion:check phone-link-back ›
 * follow-link, 3 in 20, noUI98ZI).
 */
export function trackNear(): () => void {
  // (A frame's handle per element waiting to lose it.)
  const leaving = new Map<HTMLElement, number>();
  const stay = (el: HTMLElement) => {
    const frame = leaving.get(el);
    if (frame === undefined) return;
    cancelAnimationFrame(frame);
    leaving.delete(el);
  };
  const changed = (e: Event) => {
    const el = e.target;
    if (!(el instanceof HTMLElement)) return;
    stay(el);
    if (!(e as Event & { skipped: boolean }).skipped) {
      near(el);
      return;
    }
    // (The event comes as a frame is drawn: the next one's callbacks come before it's drawn, so the
    // one after that's.)
    leaving.set(
      el,
      requestAnimationFrame(() =>
        leaving.set(
          el,
          requestAnimationFrame(() => {
            leaving.delete(el);
            delete el.dataset.near;
          }),
        ),
      ),
    );
  };
  // Not bubbling: caught on the way down.
  document.addEventListener('contentvisibilityautostatechange', changed, true);
  return () => {
    document.removeEventListener('contentvisibilityautostatechange', changed, true);
    for (const el of [...leaving.keys()]) stay(el);
  };
}

/** What waits for an element to be drawn (`whenNear`) */
const waiting = new WeakMap<Element, Set<() => void>>();

/** `el` is drawn: marked, and what waited for that runs */
function near(el: HTMLElement) {
  el.dataset.near = '';
  const fns = waiting.get(el);
  if (!fns) return;
  waiting.delete(el);
  for (const fn of fns) fn();
}

/** Rows drawn in full for now (`drawnUntilAway`), watched until they're out of sight */
let away: IntersectionObserver | undefined;

/**
 * Draws `el` (an element with `content-visibility: auto` in layout.css) in full until it's out of
 * sight, then lets the browser skip it again. Put back to `auto` while in sight, Chromium counts
 * it skipped for its next frame, and on a busy phone that frame stays up while the page works: a
 * task just added vanished for ~400 ms, checkbox and all, a second after it landed (motion:check
 * title-glide phone-new, w7KCMvKf). Out of sight, nobody sees that frame.
 */
export function drawnUntilAway(el: HTMLElement) {
  el.style.contentVisibility = 'visible';
  // (Drawn now, as data-near says: the rows stepping back go by it.)
  near(el);
  away ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) continue;
      away!.unobserve(e.target);
      (e.target as HTMLElement).style.removeProperty('content-visibility');
    }
  });
  away.observe(el);
}

/**
 * Runs `fn` once the browser draws `el` (an element with `content-visibility: auto`, while
 * trackNear runs): now if it's near, else when it comes near. Measuring what's in it before then
 * would make the browser lay out what it skips (a chunk of rows coming in a screen ahead of the
 * scroll, 0oEBKe3X). Returns a function that drops `fn` if it hasn't run.
 */
export function whenNear(el: HTMLElement, fn: () => void): () => void {
  if ('near' in el.dataset) {
    fn();
    return () => {};
  }
  let fns = waiting.get(el);
  if (!fns) waiting.set(el, (fns = new Set()));
  fns.add(fn);
  return () => fns.delete(fn);
}
