import { allSaved } from './saving';

/**
 * Typed text held back by a debounce (TaskDetail's title and description) is saved before the
 * page goes away: when it's hidden (Android may freeze or kill the WebView after Home), on
 * `pagehide`, and before the update reload (update.ts), which waits for it.
 */
const flushers = new Set<() => unknown>();

/** Registers a function that saves what's pending; returns its removal. */
export function holdUnsaved(flush: () => unknown): () => void {
  flushers.add(flush);
  return () => flushers.delete(flush);
}

/** Saves everything pending; resolves when the saves are done (or failed). */
export async function saveUnsaved(): Promise<void> {
  await Promise.allSettled([...flushers].map(async (flush) => flush()));
}

/** How long a reload waits at most for what's still being stored */
export const STORE_WAIT_MS = 2000;

/**
 * Before the app reloads or leaves the page on its own (an update, a logout, `reloadPage`):
 * typed text held back is saved, then every edit still in the edit queue (`saving`) is stored.
 * Since every change shows in the frame of the tap, before it's stored (gMAtEoIl), a reload in
 * between lost it with nothing on screen saying so (9iibZyYQ). At most `max` ms: a write that
 * hangs mustn't keep the update or logout from happening.
 */
export async function storePending(max = STORE_WAIT_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    saveUnsaved().then(allSaved),
    new Promise((r) => (timer = setTimeout(r, max))),
  ]);
  clearTimeout(timer);
}

const going = new Set<() => void>();

/**
 * `fn` runs as the page goes away, right after what's typed was handed on to be saved, in the
 * same turn: a page reloaded or closed gets no other one (kept-edits.ts).
 */
export function onGoing(fn: () => void) {
  going.add(fn);
}

const shown = new Set<() => void>();

/** `fn` runs when the page, hidden before, is looked at again: it didn't go away after all. */
export function onShown(fn: () => void) {
  shown.add(fn);
}

function goingAway() {
  const keep = () => going.forEach((fn) => fn());
  void saveUnsaved();
  keep();
  // A new task being written hands on its text a moment after its title's field (NewTaskDraft).
  queueMicrotask(keep);
}

// (Without the DOM's types: the service worker's check sees this file through native/platform.ts.)
// Every page imports it (native/platform.ts): unit tests' stand-ins for the page may lack listeners.
const page = globalThis as Partial<EventTarget> & {
  document?: Partial<EventTarget> & { visibilityState?: string };
};
const doc = page.document;
if (typeof doc?.addEventListener === 'function')
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') goingAway();
    else shown.forEach((fn) => fn());
  });
if (doc && typeof page.addEventListener === 'function')
  page.addEventListener('pagehide', goingAway);
